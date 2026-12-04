import { and, eq, getTableColumns, gte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { commissionRules as rules, commissionCategories as categories, commissionFacts as facts } from "@/db/schema";
import { commissionEligible, commissionKey, commissionProduct, commissionReview, commissionSnapshot,
  categoryFor, hasRefund, selectCommissionRule, type CategoryMapping, type CommissionResult, type CommissionRule } from "./commission";
import { type Shipment, type SalesLine } from "./management";
import type { Connected } from "./model";

const {owner:ruleOwner,...publicRule}=getTableColumns(rules);
const {owner:categoryOwner,...publicCategory}=getTableColumns(categories);
type NewRule=Omit<CommissionRule,"id"|"revision">;
type RuleFields=typeof rules.$inferSelect;

export async function commissionSettings(owner:string){
  const db=getDb();
  const [items,mappings]=await Promise.all([
    db.select(publicRule).from(rules).where(eq(rules.owner,owner)).orderBy(sql`${rules.from} DESC`),
    db.select(publicCategory).from(categories).where(eq(categories.owner,owner)),
  ]);
  return {rules:items,mappings};
}

export async function saveCommissionRule(owner:string,r:NewRule){
  const db=getDb(),id=crypto.randomUUID(),revision=crypto.randomUUID();
  // SQLite evaluates the overlap test inside the write statement, including concurrent inserts.
  return db.get<RuleFields>(sql`
    INSERT INTO commission_rules (owner,id,revision,channel,account,category_id,category_name,currency,
      starts_at,ends_at,minimum_minor,maximum_minor,basis,rate_bp,included_vat_bp,note)
    SELECT ${owner},${id},${revision},${r.channel},${r.account},${r.categoryId},${r.categoryName},${r.currency},
      ${r.from},${r.until},${r.minimum},${r.maximum},${r.basis},${r.rateBp},${r.includedVatBp},${r.note}
    WHERE NOT EXISTS (
      SELECT 1 FROM commission_rules AS existing
      WHERE existing.owner=${owner} AND existing.channel=${r.channel} AND existing.account=${r.account}
        AND existing.category_id=${r.categoryId} AND existing.currency=${r.currency}
        AND (existing.ends_at IS NULL OR ${r.from}<existing.ends_at)
        AND (${r.until} IS NULL OR existing.starts_at<${r.until})
        AND (existing.basis<>${r.basis} OR (
          (existing.maximum_minor IS NULL OR ${r.minimum}<existing.maximum_minor)
          AND (${r.maximum} IS NULL OR existing.minimum_minor<${r.maximum})
        ))
    ) RETURNING id
  `);
}

export async function closeCommissionRule(owner:string,id:string,revision:string,until:number){
  return getDb().update(rules).set({until,revision:crypto.randomUUID()})
    .where(and(eq(rules.owner,owner),eq(rules.id,id),eq(rules.revision,revision),
      sql`${rules.from}<${until} AND (${rules.until} IS NULL OR ${until}<${rules.until})`))
    .returning({id:rules.id}).get();
}

export async function saveCategoryMapping(owner:string,m:CategoryMapping){
  await getDb().insert(categories).values({...m,owner}).onConflictDoUpdate({
    target:[categories.owner,categories.channel,categories.account,categories.productId],
    set:{categoryId:m.categoryId,categoryName:m.categoryName},
  });
}

export async function saveVerifiedCommission(owner:string,s:Shipment,l:SalesLine,amount:number,reference:string,revision:string|null){
  const db=getDb(),key=commissionKey(s,l),snapshot=commissionSnapshot(s,l);
  const verification={amount,reference,snapshot,revision:crypto.randomUUID()};
  return db.insert(facts).values({owner,key,at:s.at,...verification}).onConflictDoUpdate({
    target:[facts.owner,facts.key],set:verification,
    setWhere:revision===null?sql`${facts.revision} IS NULL`:eq(facts.revision,revision),
  }).returning({key:facts.key}).get();
}

/**
 * Satır komisyonlarını değerlendirir. Öncelik: geçerli doğrulanmış kesinti → sabitlenmiş kural → seçilen kural (tahmini).
 * `pin` (varsayılan, Yönetim Raporu ve Komisyon raporu) seçilen kuralı satıra D1'de sabitler. `pin:false` (Genel Bakış
 * kokpiti, #46) aynı değerlendirmeyi salt okunur yapar: hiçbir yazma yapılmaz, sabitlenmemiş satırda seçilen kural
 * sonucu döner (source "rule", tahmini).
 */
export async function readCommissionReport(owner:string,connections:Connected[],{pin=true}:{pin?:boolean}={}):Promise<CommissionResult[]>{
  const shipments=connections.flatMap(c=>c.orders.filter(o=>o.status!=="pending").map(o=>({
    shipment:{...o,account:c.label},products:c.products,
  })));
  if(!shipments.length)return [];
  const db=getDb(),first=Math.min(...shipments.map(s=>s.shipment.at));
  const [{rules:available,mappings},saved]=await Promise.all([
    commissionSettings(owner),db.select().from(facts).where(and(eq(facts.owner,owner),gte(facts.at,first))),
  ]);
  const byId=new Map(available.map(rule=>[rule.id,rule]));
  const pinned=new Map(saved.map(fact=>[fact.key,fact]));
  const candidates=shipments.flatMap(({shipment,products})=>(shipment.lines??[]).map(line=>{
    const key=commissionKey(shipment,line);
    const category=line.category??categoryFor(commissionProduct(shipment,line,products),shipment,mappings);
    let rule:CommissionRule|undefined;
    if(category&&commissionEligible(shipment,line)&&!hasRefund(shipment,line)&&line.units!==null&&!pinned.get(key)?.ruleId){
      rule=selectCommissionRule(available,{...shipment,categoryId:category.id, at:shipment.commissionAt??shipment.at,
        units:line.units,net:line.sales,gross:line.commissionGross??null});
    }
    return {key,shipment,line,category,rule};
  }));
  const inserts=pin?candidates.flatMap(c=>c.rule?[{key:c.key,at:c.shipment.at,ruleId:c.rule.id}]:[]):[];
  if(inserts.length){
    // One JSON binding per chunk stays within the D1 bind limit for multi-line orders.
    for(let i=0;i<inserts.length;i+=150){
      await db.run(sql`
        INSERT INTO commission_facts (owner,line_key,order_at,rule_id)
        SELECT ${owner},json_extract(value,'$.key'),json_extract(value,'$.at'),json_extract(value,'$.ruleId')
        FROM json_each(${JSON.stringify(inserts.slice(i,i+150))}) WHERE 1
        ON CONFLICT(owner,line_key) DO UPDATE SET rule_id=excluded.rule_id
        WHERE commission_facts.rule_id IS NULL
      `);
    }
    const current=await db.select().from(facts).where(and(eq(facts.owner,owner),gte(facts.at,first)));
    for(const fact of current)pinned.set(fact.key,fact);
  }
  return candidates.map(({key,shipment,line,category,rule:selected})=>{
    const fact=pinned.get(key),rule=fact?.ruleId?byId.get(fact.ruleId):pin?undefined:selected;
    const result=commissionReview(shipment,line,rule,category);
    if(fact?.amount!=null&&fact.snapshot===result.snapshot){
      return {...result,amount:fact.amount,source:"verified",reason:undefined,verifiedNote:fact.reference??undefined,
        revision:fact.revision??undefined};
    }
    if(fact?.revision)return {...result,amount:null,source:"missing",reason:"Satış değişti, kesinti yeniden teyit edilmeli",revision:fact.revision};
    return result;
  });
}
