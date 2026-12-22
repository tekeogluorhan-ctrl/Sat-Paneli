import { and, eq, sql, type SQL } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { getD1, getDb } from "@/db";
import { directProducts, directSaleCancellations, directSales, marketChecks, priceTolerances } from "@/db/schema";
import {
  checkCancelReason, directAccount, directSaleOrder, maxDirectStock,
  type DirectPanel, type DirectProduct, type DirectProductInput, type DirectSaleInput, type DirectSaleLine, type DirectSaleRecord,
} from "./direct-sale";
import { dateFloor, istanbulDate } from "./management";
import { recordKey, type Channel } from "./model";
import { physicalStock, sharedStock } from "./physical-stock";
import { archivedCard } from "./product-archive";
import { activeCards, requireActive } from "./product-archive-store";
import { PanelError } from "./provider-http";
import { importMessages, type ImportResult, type ImportRow } from "./stock-import";
import { averageCost, moneyText, parseMoney } from "./stock-ledger";
import { newBalance, poolOf, StockConflict, StockPlan, type StockBalance } from "./stock-plan";
import {
  allocationOpenCondition, commitStock, ensureBalances, ledgerPreviewStatements, parseLedgerPreview, readBalances, readProductLedger, readMovementsBy, readStockSummary, readStockView, statement as nativeStatement,
  StockReplay, testPause,
} from "./stock-store";
import { allocationShare, simulateMovements } from "./stock-view";
import { ledgerMaintenanceAllowed, ledgerNotOpen, ledgerPending } from "./ledger-scope";

/**
 * Doğrudan satış paneli. Fiziki stok, mağaza stoğu ve satış/iptal satırları tek D1 batch'inde okunur (#106 inceleme
 * 4898082474, 4898177993): batch tek işlem olarak çalışır, yanıt tek bir veritabanı durumunu gösterir (eşzamanlı iptal
 * "iptal + eski adet" üretmez). Satışlar satır satır döner; geçmiş tek bir metin alanına toplanmadığı için D1'in satır/değer
 * başına 2 MB sınırı toplam geçmişi sınırlamaz.
 */
const dialect=new SQLiteAsyncDialect();
type ProductRow = {id:string; sku:string; name:string; barcode:string; revision:string; countedAt:number|null; quantity:number; shortage:number;
  price:number; replacementCost:number|null; replacementAt:number|null; leadDays:number|null; tolerance:string|null; archivedAt:number|null;
  units:number|null; stockValue:string|null; costState:StockBalance["costState"]|null; stockRevision:string|null; cutoverAt:number|null;
  valuedSince:number|null; legacyPending:0|1; packUnit:string|null; packContent:number|null};
type StoreRow = {channel:Channel; account:string; id:string; quantity:number|null; linked:0|1; physicalId:string|null};
type SaleRow = {id:string; sourceChannel:DirectSaleRecord["sourceChannel"]; sourceAccount:string; currency:string; at:number; lines:string;
  reason:string|null; cancelledAt:number|null; restock:0|1|null};
export async function readDirectPanel(owner:string):Promise<DirectPanel> {
  // Parametreli `db.all(sql…)` Drizzle D1 batch'inde desteklenmez (SQLiteRaw'da stmt yok, #106 inceleme 4898218472).
  // Üç sorgu native D1 prepare/bind/batch ile tek işlemde (aynı görünüm) çalışır; satışlar satır bazında döner.
  const d1=getD1();
  await ensureBalances(owner);
  const statement=(query:SQL)=>{const {sql:text,params}=dialect.sqlToQuery(query);return d1.prepare(text).bind(...params);};
  // #127 inceleme 7860849337: salt okunur okumada defter önizlemesi de aynı batch'te (aynı işlem/görünüm) okunur; kart ve bağlı
  // ilan adedi ile bekleme durumu birbirinden farklı anlara ait olamaz.
  const readOnly=!ledgerMaintenanceAllowed();
  const [productResult,storeResult,saleResult,openResult,pendingResult]=await d1.batch([
    statement(sql`
      WITH ${physicalStock(owner)}
      SELECT s.id,s.sku,s.name,s.barcode,s.revision,s.counted_at AS countedAt,MAX(0,s.balance) AS quantity,MAX(0,-s.balance) AS shortage,
        s.sale_minor/100.0 AS price,s.replacement_cost_minor AS replacementCost,s.replacement_at AS replacementAt,
        s.lead_days AS leadDays,s.archived_at AS archivedAt,CASE WHEN t.revision IS NULL THEN NULL
          ELSE json_object('lowerBp',t.lower_bp,'upperBp',t.upper_bp,'revision',t.revision) END AS tolerance,
        b.units,b.value_minor AS stockValue,b.cost_state AS costState,b.revision AS stockRevision,b.cutover_at AS cutoverAt,
        b.valued_since AS valuedSince,
        -- Eski kayıttan türetilmiş değer (açılış veya eski sürüm alımı) sonraki bir değer mutabakatıyla doğrulanmadıysa işaretlenir.
        EXISTS (SELECT 1 FROM stock_movements AS m WHERE m.owner=${owner} AND m.product_id=s.id AND m.note LIKE '%"legacy":1%'
          AND m.value_minor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM stock_movements AS r WHERE r.owner=m.owner AND r.product_id=m.product_id
            AND r.kind='revalue' AND r.seq>m.seq)) AS legacyPending,
        -- #125: satış birimi ve paket içeriği (ürün yapısı sınıflandırması); aynı sorguda, hesap sahibine göre sınırlı.
        k.unit AS packUnit,k.content AS packContent
      FROM physical_stock AS s
      LEFT JOIN price_tolerances AS t ON t.owner=${owner} AND t.physical_product_id=s.id
      LEFT JOIN product_skus AS k ON k.owner=${owner} AND k.product_id=s.id
      LEFT JOIN stock_balances AS b ON b.owner=${owner} AND b.product_id=s.id
      ORDER BY s.name
    `),
    statement(sql`
      WITH ${sharedStock(owner)}
      SELECT channel,account,id,available AS quantity,physical_id IS NOT NULL AS linked,physical_id AS physicalId FROM store_stock
    `),
    statement(sql`
      SELECT d.id,d.source_channel AS sourceChannel,d.source_account AS sourceAccount,d.currency,d.sold_at AS at,d.lines,
        c.reason,c.cancelled_at AS cancelledAt,c.restock
      FROM direct_sales AS d
      LEFT JOIN direct_sale_cancellations AS c ON c.owner=d.owner AND c.sale_id=d.id
      WHERE d.owner=${owner} ORDER BY d.sold_at DESC, d.id DESC
    `),
    ...(readOnly?ledgerPreviewStatements(owner):[]),
  ]);
  await testPause("ledger_read");
  const productRows=productResult.results as ProductRow[], storeRows=storeResult.results as StoreRow[];
  const saleRows=saleResult.results as SaleRow[];
  const products=productRows.map(({tolerance,legacyPending,units,stockValue,costState,stockRevision,cutoverAt,valuedSince,packUnit,packContent,...row})=>{
    const pool=costState?poolOf({units:units??row.quantity-row.shortage,value:stockValue,costState}):null;
    const average=pool?averageCost(pool):null;
    return {...row,tolerance:tolerance?JSON.parse(tolerance) as DirectProduct["tolerance"]:null,
      pack:packUnit?{unit:packUnit,content:packContent??0}:null,
      unitCost:average===null||average>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(average),
      stock:{value:costState==="known"?stockValue:null,costState:costState??"unknown",revision:stockRevision??"",cutoverAt,valuedSince,
        legacyOpening:!!legacyPending&&(units??0)>0&&costState==="known"}};
  });
  const stores=storeRows;
  const sales:DirectSaleRecord[]=saleRows.map(row=>({id:row.id,sourceChannel:row.sourceChannel,sourceAccount:row.sourceAccount,
    currency:row.currency,at:row.at,lines:JSON.parse(row.lines) as DirectSaleLine[],
    cancellation:row.reason===null||row.cancelledAt===null?null:{reason:row.reason,at:row.cancelledAt,restock:!!row.restock}}));
  const used=new Map<string,number>();
  for(const sale of sales){
    // Stoğa dönüşlü iptal (#106) mağaza düşümünü de geri alır.
    if(sale.sourceChannel==="manual"||sale.cancellation?.restock)continue;
    for(const line of sale.lines){
      const key=recordKey({channel:sale.sourceChannel,account:sale.sourceAccount,id:line.productId});
      used.set(key,(used.get(key)??0)+line.units);
    }
  }
  const summary=await readStockSummary(owner,new Map(products.map(p=>[p.id,p.sku])));
  // #127 inceleme 7860387049: bakım yapılmayan (salt okunur) okumada defter durumu yazmadan çözülür. Açılmamış kart açılış
  // formülüyle güncel adet/değer alır; eski kayıtları aktarılmamış kartın eski defter değerleri gösterilmez (doğrulanmayı bekler).
  const preview=readOnly?parseLedgerPreview(openResult,pendingResult):null;
  const shown=preview?products.map(p=>{
    const open=preview.opening.get(p.id);
    if(open){
      const pool=poolOf({units:open.units,value:open.value,costState:open.costState}),average=open.units>0?averageCost(pool):null;
      return {...p,ledger:"opening" as const,unitCost:average===null||average>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(average),
        stock:{...p.stock,value:open.costState==="known"?open.value:null,costState:open.costState,legacyOpening:false}};
    }
    // #127 inceleme 7860681269: bekleyen kartın eski defter adedi yanıta hiç girmez (0 + `pending`); tüketiciler durumu okur.
    return preview.pending.has(p.id)?{...p,ledger:"pending" as const,quantity:0,shortage:0,unitCost:null,stock:{...p.stock,value:null}}:p;
  }):products;
  // Bağlı mağaza ilanı aynı fiziki adedi taşır: kart beklerken fiziki adet gönderilmez. Mağazanın kendi bildirdiği adet
  // istemcide `reportedQuantity` olarak ayrı kalır.
  const pendingIds=preview?.pending??new Set<string>();
  return {
    stock:summary,
    products:shown.map(product=>({...product,channel:"manual",account:directAccount,currency:"TRY"})),
    orders:sales.map(directSaleOrder),
    deductions:Object.fromEntries(used),
    storeStock:Object.fromEntries(stores.map(store=>[
      recordKey(store),store.physicalId!==null&&pendingIds.has(store.physicalId)
        ?{quantity:null,linked:true,pending:true}:{quantity:store.quantity,linked:!!store.linked},
    ])),
  };
}

/** İlk stoklu kartta toplam KDV hariç alış maliyeti zorunlu; açık 0,00 geçerli; adetsiz kart maliyetsiz açılabilir (#112). */
export function checkNewCard(quantity:number,totalCost:string|null){
  if(quantity>0&&totalCost===null)throw new PanelError("Gelen toplam adet için toplam alış maliyetini (KDV hariç, TL) girin. Ücretsiz girişte 0,00 yazın.",422);
  if(quantity===0&&totalCost!==null&&totalCost!=="0")throw new PanelError("Adetsiz kartta alış maliyeti girilmez.",422);
}
const sameCard=(a:{sku:string;name:string;barcode:string},b:{sku:string;name:string;barcode:string})=>a.sku===b.sku&&a.name===b.name&&a.barcode===b.barcode;

/**
 * Fiziki kart (#112): kart, stok bakiyesi ve (adet varsa) açılış girişi aynı batch'te yazılır. Aynı kimlikle aynı içerik
 * tekrar gelirse önceki sonuç döner; farklı içerik veya kullanılan SKU 409.
 */
export async function addDirectProduct(owner:string,input:DirectProductInput) {
  const {id,sku,name,barcode,quantity,price,totalCost}=input;
  checkNewCard(quantity,totalCost);
  const now=Date.now(),plan=new StockPlan(new Map([[id,newBalance(id,now,"")]]),now,()=>crypto.randomUUID());
  if(quantity>0)plan.receipt(id,quantity,parseMoney(totalCost),{type:"form"},"create:"+id,{kind:"opening",note:"Kart açılışı"});
  const db=getDb();
  try{
    await commitStock(owner,plan,{inserted:new Set([id]),receivedDelta:new Map([[id,quantity]]),before:[nativeStatement(sql`
      INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor)
      VALUES (${owner},${id},${crypto.randomUUID()},${sku},${name},${barcode},${quantity},${now},${price},NULL)`)]});
    return;
  }catch(e){
    if(!(e instanceof StockReplay)&&!/UNIQUE|constraint/i.test(String((e as Error)?.message)))throw e;
  }
  const prior=await db.select().from(directProducts).where(and(eq(directProducts.owner,owner),eq(directProducts.id,id))).get();
  if(prior&&sameCard(prior,input)&&prior.price===price)return;
  const holder=await db.select({name:directProducts.name,archivedAt:directProducts.archivedAt}).from(directProducts)
    .where(and(eq(directProducts.owner,owner),eq(directProducts.sku,sku))).get();
  if(holder&&holder.archivedAt!==null)throw new PanelError("Bu ürün kodu arşivdeki "+holder.name+" kartında. Yeni kart açmak yerine kartı arşivden çıkarın.",409);
  throw new PanelError("Fiziki envanterde bu ürün kodu zaten kullanılıyor.",409);
}

/** Stok önizlemesi (#112): işlem öncesi ve sonrası adet, değer ve ortalama. */
export type StockPreview = {revision:string; units:number; value:string|null; costState:StockBalance["costState"]; average:string|null};
export const previewOf=(b:StockBalance):StockPreview=>{const a=averageCost(poolOf(b));return {revision:b.revision,units:b.units,
  value:b.costState==="known"?b.value:null,costState:b.costState,average:a===null?null:moneyText(a)};};
export class StockChanged extends PanelError {
  constructor(readonly current:StockPreview|null,message="Stok bu arada değişti (satış, sayım veya başka bir giriş). Güncel önizlemeyi kontrol edip yeniden onaylayın."){super(message,409);}
}
async function currentPreview(owner:string,id:string){
  const b=(await readBalances(owner,[id])).get(id);
  return b?previewOf(b):null;
}

/**
 * Stok ekle (#112): gelen toplam adet ve bu girişin toplam KDV hariç alış maliyeti tek hareketle kaydolur. Yeni ortalama
 * = (kalan değer + gelen tutar) ÷ (kalan adet + gelen adet). Önizlenen bakiye revizyonu değiştiyse (arada satış/sayım/giriş)
 * yazılmaz; 409 güncel önizlemeyi döner. Aynı istek kimliğiyle tekrar tek giriş yazar.
 */
export async function addDirectStock(owner:string,id:string,revision:string,requestId:string,units:number,totalCost:string) {
  const opKey="receipt:"+requestId,hash=JSON.stringify([id,units,totalCost]);
  const prior=async()=>{
    const [m]=await readMovementsBy(owner,sql`op_key=${opKey}`);
    if(!m)return false;
    if(m.requestHash!==hash||m.productId!==id)throw new PanelError("Bu işlem numarasıyla farklı bir stok girişi kaydedilmiş.",409);
    return true;
  };
  if(await prior())return;
  await requireActive(owner,[id]);
  const balances=await readBalances(owner,[id]);
  const b=balances.get(id);
  if(!b)throw new PanelError("Fiziki ürün bulunamadı.",404);
  // Aynı isteğin eşzamanlı eşi ilk okumadan sonra yazmış olabilir: revizyon onun yüzünden değiştiyse yanıt başarıdır.
  if(b.revision!==revision){if(await prior())return;throw new StockChanged(previewOf(b));}
  if(b.units+units>maxDirectStock)throw new PanelError("Fiziki stok üst sınırı aşılıyor.",422);
  const plan=new StockPlan(balances,Date.now(),()=>crypto.randomUUID(),hash);
  plan.receipt(id,units,parseMoney(totalCost),{type:"form"},opKey);
  try{
    await commitStock(owner,plan,{conditions:[activeCards(owner,[id])],receivedDelta:new Map([[id,units]]),after:[nativeStatement(sql`UPDATE direct_products SET received_units=received_units+${units}
      WHERE owner=${owner} AND id=${id}`)]});
  }catch(e){
    if((e instanceof StockReplay||e instanceof StockConflict)&&await prior())return;
    if(e instanceof StockConflict){await requireActive(owner,[id]);throw new StockChanged(await currentPreview(owner,id));}
    throw e;
  }
}

/**
 * Değer mutabakatı (#112): elde kalan adedin toplam değeri belgeyle belirlenir (maliyetsiz açılış, kaynağı belirsiz artı
 * sayım, eski kayıttan açılışın doğrulanması). Adet ve kayıtlı satış tahsisleri değişmez; bekleyen eski satışlar açık kalır.
 */
export async function revalueStock(owner:string,id:string,revision:string,value:string,note:string) {
  const balances=await readBalances(owner,[id]),b=balances.get(id);
  if(!b)throw new PanelError("Fiziki ürün bulunamadı.",404);
  if(b.revision!==revision)throw new StockChanged(previewOf(b));
  if(b.units<=0)throw new PanelError("Değer mutabakatı için önce sayımla pozitif fiziki adedi doğrulayın.",422);
  if(b.costState==="review")throw new PanelError("Geç gelen satış doğrulama bekliyor; kronolojik düzeltmeyi kullanın.",422);
  const plan=new StockPlan(balances,Date.now(),()=>crypto.randomUUID());
  plan.revalue(id,parseMoney(value)!,{type:"reconcile"},"revalue:"+revision,note);
  try{await commitStock(owner,plan);}
  catch(e){
    if(e instanceof StockConflict||e instanceof StockReplay)throw new StockChanged(await currentPreview(owner,id));
    throw e;
  }
}

/** Tedarik süresi (#71): revizyonlu; adet, maliyet ve satışlar değişmez, stok senkronu tetiklenmez. */
/** Tedarik süresi (#71): revizyonlu. Bu güncellemenin ürettiği revizyonu döner (UPDATE … RETURNING; #86 inceleme 7580735789). */
export async function setLeadTime(owner:string,id:string,revision:string,leadDays:number|null):Promise<string> {
  const changed=await getDb().update(directProducts).set({leadDays,revision:crypto.randomUUID()})
    .where(and(eq(directProducts.owner,owner),eq(directProducts.id,id),eq(directProducts.revision,revision)))
    .returning({revision:directProducts.revision}).get();
  if(!changed)throw new PanelError("Ürün kaydı değişti veya bulunamadı. Güncel tedarik süresini kontrol edip yeniden kaydedin.",409);
  return changed.revision;
}

/**
 * Güncel tedarik fiyatı (#56): revizyonlu; adet, kayıtlı maliyet ve satışlar değişmez. Bu güncellemenin ürettiği revizyonu
 * döner (UPDATE … RETURNING): sonraki panel okumasına başka oturumun yazması girse de istemci kendi yazmasının revizyonunu alır.
 */
export async function setReplacementCost(owner:string,id:string,revision:string,replacementCost:number|null):Promise<string> {
  const changed=await getDb().update(directProducts)
    .set({replacementCost,replacementAt:replacementCost===null?null:Date.now(),revision:crypto.randomUUID()})
    .where(and(eq(directProducts.owner,owner),eq(directProducts.id,id),eq(directProducts.revision,revision)))
    .returning({revision:directProducts.revision}).get();
  if(!changed)throw new PanelError("Ürün kaydı değişti veya bulunamadı. Güncel tedarik fiyatını kontrol edip yeniden kaydedin.",409);
  return changed.revision;
}

/**
 * Satış fiyatım (#98): fiziki kartın KDV dahil TRY satış fiyatı (kuruş). Yalnız oturum sahibinin kaydında ve aynı revizyonda
 * yazar; adet, stok hareketi, mağaza ilan fiyatları ve kayıtlı satışlar değişmez. Bu yazmanın revizyonunu döner (RETURNING).
 */
export async function setDirectProductPrice(owner:string,id:string,revision:string,price:number):Promise<string> {
  const changed=await getDb().update(directProducts).set({price,revision:crypto.randomUUID()})
    .where(and(eq(directProducts.owner,owner),eq(directProducts.id,id),eq(directProducts.revision,revision)))
    .returning({revision:directProducts.revision}).get();
  if(!changed)throw new PanelError("Ürün kaydı başka bir oturumda değişti veya bulunamadı. Güncel satış fiyatını kontrol edip yeniden kaydedin.",409);
  return changed.revision;
}

/**
 * Piyasa fiyatına eşitle (#100): onaylanan tutar, oturum sahibinin bu kart için kayıtlı son piyasa kontrolündeki
 * (`found`) en düşük doğrulanmış kargo dahil TRY toplamıyla aynıysa KDV dahil satış fiyatı olur. Kart revizyonu, ekranda
 * onaylanan kontrolün kimliği (`started_at`, #100 inceleme 4886598605) ve tutar tek UPDATE içinde denetlenir: arada teklif
 * (toplam aynı kalsa da) veya kart değiştiyse yazılmaz ve neden 409 ile bildirilir. Adet, stok senkronu, mağaza ilan
 * fiyatları ve kayıtlı satışlar değişmez. Bu yazmanın revizyonunu döner.
 */
export async function matchMarketPrice(owner:string,id:string,revision:string,total:number,check:number):Promise<string> {
  const next=crypto.randomUUID();
  const changed=await getDb().get<{revision:string}>(sql`
    UPDATE direct_products SET sale_minor=${total},revision=${next}
    WHERE owner=${owner} AND id=${id} AND revision=${revision} AND sale_minor<>${total}
      AND EXISTS (SELECT 1 FROM market_checks WHERE owner=${owner} AND physical_product_id=${id}
        AND status='found' AND total_minor=${total} AND started_at=${check})
    RETURNING revision
  `);
  if(changed)return changed.revision;
  const db=getDb();
  const [card,saved]=await Promise.all([
    db.select({revision:directProducts.revision,price:directProducts.price}).from(directProducts)
      .where(and(eq(directProducts.owner,owner),eq(directProducts.id,id))).get(),
    db.select({status:marketChecks.status,total:marketChecks.totalMinor,startedAt:marketChecks.startedAt}).from(marketChecks)
      .where(and(eq(marketChecks.owner,owner),eq(marketChecks.productId,id))).get(),
  ]);
  if(!card)throw new PanelError("Fiziki ürün bulunamadı.",404);
  if(saved?.status!=="found"||saved.total!==total||saved.startedAt!==check)
    throw new PanelError("Piyasa teklifi değişti veya artık doğrulanmış teklif yok. Güncel teklifi kontrol edip yeniden onaylayın.",409);
  if(card.revision!==revision)
    throw new PanelError("Ürün kaydı başka bir oturumda değişti. Güncel satış fiyatını kontrol edip yeniden onaylayın.",409);
  throw new PanelError("Satış fiyatı zaten piyasa fiyatına eşit.",409);
}

/**
 * Excel'den stok yükleme (#100, #112): planın bir parçası, satır satır. Her satır kendi koşullu stok yazmasıdır; bir satırın
 * çakışması diğerlerini durdurmaz ve sonuç satır numarasıyla döner.
 * - count: Excel satırı girişten sonraki hedef fiziki adettir (sayım kuralı): azalış ortalamayla stok farkına çıkar, artış
 *   maliyet bekler. Kart oturum sahibinde, aynı SKU, stok revizyonu ve bakiyede olmalıdır. Hareket `excel:<next>` anahtarıyla
 *   yazılır: yeniden denemede aynı satır ikinci kez uygulanmaz (`repeated`). Fiyat değişmez.
 * - create: yeni kart plandaki kimlikle açılır (satış fiyatı 0); adet varsa açılışın değeri bilinmez (maliyet bekler).
 *   Barkod doluysa oturum sahibinin başka kartında aynı barkod olmadığı aynı batch'te denetlenir (#100 inceleme 4886598593).
 */
export async function importStockRows(owner:string,rows:ImportRow[]):Promise<ImportResult[]> {
  const db=getDb(),results:ImportResult[]=[];
  for(const r of rows){
    const done=(status:ImportResult["status"],extra:Partial<ImportResult>={})=>results.push({row:r.row,sku:r.sku,status,...extra});
    if(r.kind==="count"){
      const opKey="excel:"+r.next;
      if((await readMovementsBy(owner,sql`op_key=${opKey}`)).length){done("counted",{repeated:true});continue;}
      const balances=await readBalances(owner,[r.id]),b=balances.get(r.id);
      const card=await db.select({sku:directProducts.sku}).from(directProducts).where(and(eq(directProducts.owner,owner),eq(directProducts.id,r.id))).get();
      if(!card||card.sku!==r.sku||!b){done("error",{message:importMessages.missing});continue;}
      if(b.revision!==r.revision||b.units!==r.balance){done("conflict",{message:importMessages.conflict});continue;}
      const now=Date.now(),plan=new StockPlan(balances,now,()=>crypto.randomUUID());
      plan.count(r.id,r.quantity,{type:"excel"},opKey);
      if(!plan.movements.length){
        await db.update(directProducts).set({countedAt:now,revision:r.next}).where(and(eq(directProducts.owner,owner),eq(directProducts.id,r.id)));
        done("counted");continue;
      }
      try{
        await commitStock(owner,plan,{receivedDelta:new Map([[r.id,r.quantity-r.balance]]),conditions:[sql`EXISTS (SELECT 1 FROM direct_products WHERE owner=${owner} AND id=${r.id} AND sku=${r.sku})`],
          after:[nativeStatement(sql`UPDATE direct_products SET received_units=received_units+${r.quantity-r.balance},counted_at=${now},
            revision=${r.next} WHERE owner=${owner} AND id=${r.id}`)]});
        done("counted");
      }catch(e){
        if(e instanceof StockReplay){done("counted",{repeated:true});continue;}
        if(e instanceof StockConflict){done("conflict",{message:importMessages.conflict});continue;}
        throw e;
      }
      continue;
    }
    const now=Date.now(),plan=new StockPlan(new Map([[r.id,newBalance(r.id,now,"")]]),now,()=>crypto.randomUUID());
    if(r.quantity>0)plan.receipt(r.id,r.quantity,null,{type:"excel"},"create:"+r.id,{kind:"opening",note:"Excel'den kart açılışı; maliyet bekliyor"});
    try{
      await commitStock(owner,plan,{inserted:new Set([r.id]),receivedDelta:new Map([[r.id,r.quantity]]),
        conditions:[sql`${r.barcode}='' OR NOT EXISTS (SELECT 1 FROM direct_products WHERE owner=${owner} AND barcode=${r.barcode})`],
        before:[nativeStatement(sql`INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor)
          VALUES (${owner},${r.id},${crypto.randomUUID()},${r.sku},${r.name},${r.barcode},${r.quantity},${now},0,NULL)`)]});
      done("created");continue;
    }catch(e){
      if(!(e instanceof StockConflict)&&!(e instanceof StockReplay)&&!/UNIQUE|constraint/i.test(String((e as Error)?.message)))throw e;
    }
    const prior=await db.select({sku:directProducts.sku,name:directProducts.name,barcode:directProducts.barcode}).from(directProducts)
      .where(and(eq(directProducts.owner,owner),eq(directProducts.id,r.id))).get();
    if(prior&&prior.sku===r.sku&&prior.name===r.name&&prior.barcode===r.barcode){done("created",{repeated:true});continue;}
    const holder=r.barcode?await db.select({sku:directProducts.sku}).from(directProducts)
      .where(and(eq(directProducts.owner,owner),eq(directProducts.barcode,r.barcode))).get():undefined;
    if(holder&&holder.sku!==r.sku)done("conflict",{message:importMessages.barcodeTaken(holder.sku)});
    else done("conflict",{message:importMessages.skuTaken});
  }
  return results;
}

/**
 * Tolerans aralığı (#102): oturum sahibinin fiziki kartına özel alt/üst yüzde. `revision` null ise yalnız özel ayar yokken
 * eklenir; doluysa yalnız aynı revizyondaki ayar güncellenir. Kart başka kullanıcınınsa 404, eşzamanlı değişiklikte 409.
 * Satış fiyatı, kart revizyonu, stok ve stok senkronu değişmez. Yazmanın tolerans revizyonunu döner.
 */
export async function setPriceTolerance(owner:string,id:string,revision:string|null,lowerBp:number,upperBp:number):Promise<string> {
  const next=crypto.randomUUID(),now=Date.now(),db=getDb();
  const saved=revision===null
    ? await db.get<{revision:string}>(sql`
        INSERT INTO price_tolerances (owner,physical_product_id,lower_bp,upper_bp,revision,updated_at)
        SELECT ${owner},${id},${lowerBp},${upperBp},${next},${now}
        WHERE EXISTS (SELECT 1 FROM direct_products WHERE owner=${owner} AND id=${id})
        ON CONFLICT DO NOTHING RETURNING revision`)
    : await db.get<{revision:string}>(sql`
        UPDATE price_tolerances SET lower_bp=${lowerBp},upper_bp=${upperBp},revision=${next},updated_at=${now}
        WHERE owner=${owner} AND physical_product_id=${id} AND revision=${revision} RETURNING revision`);
  if(saved)return saved.revision;
  await requireCard(owner,id);
  throw new PanelError("Tolerans başka bir oturumda değişti. Güncel aralığı kontrol edip yeniden kaydedin.",409);
}

/** Varsayılana dön (#102): yalnız bu kartın aynı revizyondaki özel ayarını siler; silinen revizyonu döner. */
export async function resetPriceTolerance(owner:string,id:string,revision:string):Promise<string> {
  const removed=await getDb().delete(priceTolerances)
    .where(and(eq(priceTolerances.owner,owner),eq(priceTolerances.productId,id),eq(priceTolerances.revision,revision)))
    .returning({revision:priceTolerances.revision}).get();
  if(removed)return removed.revision;
  await requireCard(owner,id);
  throw new PanelError("Tolerans başka bir oturumda değişti. Güncel aralığı kontrol edip yeniden deneyin.",409);
}

async function requireCard(owner:string,id:string) {
  const card=await getDb().select({id:directProducts.id}).from(directProducts)
    .where(and(eq(directProducts.owner,owner),eq(directProducts.id,id))).get();
  if(!card)throw new PanelError("Fiziki ürün bulunamadı.",404);
}

/**
 * Sayım (#112): hedef fiziki adede getirir. Azalış işlem anındaki ortalamayla stok farkına (kayıp) çıkar; artışın kaynağı ve
 * değeri bilinmediğinden havuz maliyet bekler. `balance` önizlenen adettir; bakiye revizyonu değiştiyse yazılmaz.
 */
export async function countPhysicalStock(owner:string,id:string,revision:string,balance:number,quantity:number) {
  const balances=await readBalances(owner,[id]),b=balances.get(id);
  const fail=()=>new PanelError("Sayım sırasında stok değişti. Güncel adedi kontrol edip sayım penceresini yeniden açın.",409);
  if(!b||b.revision!==revision||b.units!==balance)throw fail();
  const now=Date.now(),plan=new StockPlan(balances,now,()=>crypto.randomUUID());
  plan.count(id,quantity,{type:"form"},"count:"+revision);
  try{
    await commitStock(owner,plan,{receivedDelta:new Map([[id,quantity-balance]]),conditions:[sql`EXISTS (SELECT 1 FROM stock_balances WHERE owner=${owner} AND product_id=${id} AND revision=${revision})`],
      after:[nativeStatement(sql`UPDATE direct_products SET received_units=received_units+${quantity-balance},counted_at=${now},revision=${crypto.randomUUID()}
        WHERE owner=${owner} AND id=${id}`)]});
  }catch(e){
    if(e instanceof StockConflict||e instanceof StockReplay)throw fail();
    throw e;
  }
}

/**
 * Doğrudan satış (#112). Stok denetimi, satış kaydı, fiziki çıkış hareketi ve maliyet tahsisi tek koşullu batch'tedir: aynı son
 * adedi iki satış tüketemez (ikinci satış güncel bakiyeyle yeniden denetlenir). Maliyet sunucuda stoktan ayrılır; formdan
 * gelen birim maliyet yok sayılır. Geçmiş tarihli satış, olay tarihinden sonra bir maliyet hareketi varsa bugünkü ortalamayı
 * almaz (inceleme). Aynı ürüne bağlı birden çok satırın maliyeti bir kez hesaplanır ve satırlara bölünür.
 */
export async function recordDirectSale(owner:string,input:DirectSaleInput):Promise<string> {
  const db=getDb(),{id,source,currency,date}=input;
  // Formdan gelen birim maliyet (eski istemci) yazılmaz; maliyet stoktan ayrılır.
  const lines=input.lines.map(line=>({productId:line.productId,units:line.units,price:line.price,vatBp:line.vatBp}));
  const signature=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([source,currency,date,input.lines])));
  const requestHash=Array.from(new Uint8Array(signature),byte=>byte.toString(16).padStart(2,"0")).join("");
  const priorSale=()=>db.select({requestHash:directSales.requestHash}).from(directSales)
    .where(and(eq(directSales.owner,owner),eq(directSales.id,id))).get();
  const replay=(prior:{requestHash:string}|undefined)=>{
    if(!prior)return false;
    if(prior.requestHash!==requestHash)throw new PanelError("Bu işlem numarasıyla bir satış kaydedilmiş. Siparişler listesini kontrol edin.",409);
    return true;
  };
  if(replay(await priorSale()))return id;
  const now=Date.now(),today=istanbulDate(now),dateAt=dateFloor(date);
  if(!Number.isFinite(dateAt)||date>today||istanbulDate(dateAt)!==date)
    throw new PanelError("Bugün veya daha önceki bir satış tarihi girin.",422);
  // #136: yeni satışın stok kaynağı yalnız fiziki envanterdir; ürün fiziki katalogdan (kart kimliği) seçilir. Mağaza kaynaklı
  // eski satışlar okunur ve iptal edilir; aynı kimlikle tekrarı yukarıdaki kuralla döner (ikinci düşüm yok). Mağaza ilanları
  // satıştan sonra mevcut SKU eşitlemesiyle fiziki bakiyeye çekilir.
  if(source.channel!=="manual")
    throw new PanelError("Yeni satış yalnız fiziki envanterden kaydedilir. Ürünü fiziki envanterden seçin.",422);
  if(source.account!==directAccount||currency!=="TRY")throw new PanelError("Fiziki envanteri ve para birimini kontrol edin.",422);
  const at=date===today?now:dateAt;
  for(let attempt=0;;attempt++){
    const products=await db.select().from(directProducts).where(eq(directProducts.owner,owner));
    const cards=new Map(products.map(product=>[product.id,product]));
    const items:DirectSaleLine[]=lines.map(line=>{
      const card=cards.get(line.productId);
      if(!card)throw new PanelError("Ürün fiziki envanterde bulunamadı. Listeyi yenileyip yeniden seçin.",422);
      if(card.archivedAt!==null)throw new PanelError(archivedCard(card.name),422);
      const {name,sku,barcode}=card;
      return {...line,unitCost:null,name,sku,barcode,physicalProductId:card.id};
    });
    const byCard=new Map<string,DirectSaleLine[]>();
    for(const item of items)byCard.set(item.physicalProductId!,[...(byCard.get(item.physicalProductId!)??[]),item]);
    const balances=await readBalances(owner,[...byCard.keys()]);
    for(const [card,group] of byCard){
      const b=balances.get(card);
      if(!b||b.units<group.reduce((n,l)=>n+l.units,0))
        throw new PanelError("Fiziki stok yetersiz. Güncel stoğu kontrol edin.",409);
    }
    const plan=new StockPlan(balances,now,()=>crypto.randomUUID(),requestHash);
    for(const [card,group] of byCard)
      plan.exit(card,group.reduce((n,l)=>n+l.units,0),at,{type:"direct-sale",channel:source.channel,account:source.account,ref:id},
        "sale:"+id+":"+card,group.map(l=>({line:l.productId,units:l.units})));
    try{
      await commitStock(owner,plan,{conditions:[activeCards(owner,[...byCard.keys()])],before:[nativeStatement(sql`
        INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines)
        VALUES (${owner},${id},${requestHash},${source.channel},${source.account},${currency},${at},${JSON.stringify(items)})`)]});
      return id;
    }catch(e){
      if(replay(await priorSale()))return id;
      if(e instanceof StockConflict&&attempt<2)continue;
      if(e instanceof StockConflict||e instanceof StockReplay)throw new PanelError("Fiziki stok yetersiz. Güncel stoğu kontrol edin.",409);
      throw e;
    }
  }
}

/**
 * Satışı iptal et (#106, #112). Oturum sahibinin satışına tek iptal kaydı yazılır; iptal, stok ve maliyet aynı batch'tedir:
 * - Stoğa dönüşte her fiziki ürünün orijinal çıkışı, orijinal tahsis maliyetiyle bir kez geri alınır (dönüş hareketi). Bütün
 *   kalemlerin orijinal fiziki bağı doğrulanır; çözülemeyen kalem varsa hiçbir kalem eklenmez. Geçiş öncesi satışta kayıtlı
 *   satır maliyeti (varsa) kullanılır.
 * - Stoğa dönüşsüz iptalde adet artmaz; geri kazanılmayan ürün maliyeti stok kaybı olarak ayrı yazılır. Sipariş kârı 0 kalır.
 * - Aynı neden ve stok kararıyla tekrar `repeated` döner; farklı içerikle tekrar ilk kaydı değiştirmez (409). Başka
 *   kullanıcının veya olmayan satış 404.
 */
export async function cancelDirectSale(owner:string,id:string,rawReason:string,restock:boolean):Promise<{repeated:boolean}> {
  const checked=checkCancelReason(rawReason);
  if(checked.error!==undefined)throw new PanelError(checked.error,400);
  const reason=checked.value,db=getDb();
  const priorCancel=async()=>{
    const prior=await db.select().from(directSaleCancellations)
      .where(and(eq(directSaleCancellations.owner,owner),eq(directSaleCancellations.saleId,id))).get();
    if(!prior)return null;
    if(prior.reason===reason&&prior.restock===restock)return {repeated:true};
    throw new PanelError("Bu satış daha önce "+(prior.restock?"stoğa geri eklenerek":"stoğa geri eklenmeden")+
      " iptal edildi. Kayıtlı iptal değiştirilmedi; güncel durumu kontrol edin.",409);
  };
  const done=await priorCancel();
  if(done)return done;
  const sale=await db.select().from(directSales).where(and(eq(directSales.owner,owner),eq(directSales.id,id))).get();
  if(!sale)throw new PanelError("Satış bulunamadı.",404);
  for(let attempt=0;;attempt++){
    const exits=await readMovementsBy(owner,sql`source_type='direct-sale' AND source_ref=${id} AND kind='sale'`);
    const cards=new Set((await db.select({id:directProducts.id}).from(directProducts).where(eq(directProducts.owner,owner))).map(p=>p.id));
    // Geçiş öncesi satış: fiziki bağ satırdan, maliyet kayıtlı satır maliyetinden (yoksa bilinmez).
    const legacy=exits.length?[]:sale.lines.map(line=>({product:line.physicalProductId??(sale.sourceChannel==="manual"?line.productId:undefined),
      units:line.units,cost:line.unitCost==null?null:BigInt(line.unitCost)*BigInt(line.units)}));
    if(restock&&legacy.some(l=>!l.product||!cards.has(l.product)))
      throw new PanelError("Satıştaki bazı ürünlerin fiziki stok bağı doğrulanamadı; stoğa hiçbir kalem eklenmedi. "+
        "Satışı “Stoğa geri ekleme” seçeneğiyle iptal edebilir veya fiziki envanteri kontrol edebilirsiniz.",422);
    const ids=[...new Set([...exits.map(m=>m.productId),...legacy.map(l=>l.product).filter((p):p is string=>!!p&&cards.has(p))])];
    const balances=await readBalances(owner,ids);
    const plan=new StockPlan(balances,Date.now(),()=>crypto.randomUUID());
    const src={type:"cancel" as const,channel:sale.sourceChannel,account:sale.sourceAccount,ref:id};
    for(const m of exits){
      const fixed=(await readMovementsBy(owner,sql`kind='cost-fix' AND reverses=${m.id}`)).at(-1);
      const cost=parseMoney(fixed?.cost??(m.costState==="final"?m.cost:null));
      if(restock)plan.restore(m.productId,-m.units,cost,src,"cancel:"+id+":"+m.productId,m.id);
      else plan.loss(m.productId,-m.units,cost,src,"cancel:"+id+":"+m.productId,m.id);
    }
    legacy.forEach((l,i)=>{
      if(!l.product||!cards.has(l.product))return;
      if(restock)plan.restore(l.product,l.units,l.cost,src,"cancel:"+id+":"+i,null,"Geçiş öncesi satış");
      else plan.loss(l.product,l.units,l.cost,src,"cancel:"+id+":"+i,null,JSON.stringify({lostUnits:l.units,legacy:true}));
    });
    try{
      await commitStock(owner,plan,{conditions:[sql`NOT EXISTS (SELECT 1 FROM direct_sale_cancellations WHERE owner=${owner} AND sale_id=${id})`],
        before:[nativeStatement(sql`INSERT INTO direct_sale_cancellations (owner,sale_id,reason,restock,cancelled_at)
          VALUES (${owner},${id},${reason},${restock?1:0},${Date.now()})`)]});
      return {repeated:false};
    }catch(e){
      const prior=await priorCancel();
      if(prior)return prior;
      if(e instanceof StockConflict&&attempt<2)continue;
      throw e;
    }
  }
}

/**
 * Depoya dönüş (#112): pazaryeri iadesi/iptali veya doğrudan satış dışı fiziki kabul. Para iadesi finansal olaydır; bu kayıt
 * depoya kabuldür. Satılabilir ürün tahsisin dönen adede düşen orijinal maliyetiyle (birikimli, toplamı aşmaz) stoğa girer;
 * satılabilir olmayan ürünün maliyeti stok kaybına yazılır. Dönen + kaybedilen adet tahsis adedini aşamaz; aynı istek tekrarında
 * ikinci hareket yazılmaz. Pazaryeri dönüşü eski fiziki hesapla da mutabık kalsın diye alınan adede eklenir.
 */
export async function returnStock(owner:string,allocation:string,requestId:string,units:number,sellable:boolean,note:string) {
  const opKey="return:"+requestId,hash=JSON.stringify([allocation,units,sellable]);
  const prior=async()=>{
    const [m]=await readMovementsBy(owner,sql`op_key=${opKey}`);
    if(!m)return false;
    if(m.requestHash!==hash)throw new PanelError("Bu işlem numarasıyla farklı bir depo dönüşü kaydedilmiş.",409);
    return true;
  };
  if(await prior())return;
  for(let attempt=0;;attempt++){
    // #112 inceleme 4899727145: tahsis özeti (açık adet) ve beklenen bakiye revizyonu aynı D1 görünümünden okunur.
    const {summary,balances}=await readStockView(owner);
    const a=summary.allocations.find(x=>x.key===allocation);
    if(!a)throw new PanelError("Stok tahsisi bulunamadı.",404);
    if(a.source==="direct")throw new PanelError("Doğrudan satışın stok dönüşü iptal işlemiyle yapılır.",422);
    const open=a.units-a.returnedUnits-a.lostUnits;
    if(units>open)throw new PanelError("Dönüş adedi tahsisin açık adedini ("+open+") aşıyor.",422);
    const cost=allocationShare(a,units);
    const plan=new StockPlan(new Map([[a.productId,balances.get(a.productId)!]]),Date.now(),()=>crypto.randomUUID(),hash);
    const src={type:"stock-return" as const,channel:a.channel,account:a.account,ref:a.ref};
    if(sellable)plan.restore(a.productId,units,cost,src,opKey,a.movements[0],note);
    else plan.loss(a.productId,units,cost,src,opKey,a.movements[0],JSON.stringify({lostUnits:units,note}));
    await testPause("return_stock");
    try{
      await commitStock(owner,plan,{receivedDelta:sellable?new Map([[a.productId,units]]):undefined,
        // Yazma içinde de: dönen + kaybedilen adet tahsis adedini aşmaz (eşzamanlı kabulde ikinci hareket geri alınır).
        postConditions:[allocationOpenCondition(owner,a)],
        after:sellable?[nativeStatement(sql`UPDATE direct_products SET received_units=received_units+${units}
        WHERE owner=${owner} AND id=${a.productId}`)]:[]});
      return;
    }catch(e){
      if(e instanceof StockReplay&&await prior())return;
      if(e instanceof StockConflict&&attempt<2)continue;
      if(e instanceof StockConflict)throw new PanelError("Depo dönüşü başka bir işlemde değişti. Güncel açık adedi kontrol edin.",409);
      throw e;
    }
  }
}

/**
 * Kronolojik maliyet düzeltmesi (#112): kartın hareketleri olay tarihine göre yeniden oynatılır (`simulate`). Kesinleşmiş
 * tahsisler değiştirilmez, yalnız farkları belgede raporlanır; bekleyen/inceleme tahsisleri simülasyon tutarını belgeli
 * `cost-fix` hareketiyle alır ve havuz değeri simülasyon sonucuna mutabık edilir (`revalue`). Maliyetsiz açılışta
 * `openingValue` (belgeli açılış değeri) açılış anına yazılır. Bütün bekleyenler çözülemiyorsa yazılmaz (422).
 */
export async function stockSimulation(owner:string,id:string,openingValue:string|null) {
  // #127: salt okunur okumada defteri açılmamış veya eski kayıtları aktarılmamış kartın önizlemesi yazmadan hesaplanamaz.
  // İnceleme 7860849337: bakiye, hareketler ve bekleme durumu aynı D1 batch'inden okunur.
  const {balance:b,movements,preview}=await readProductLedger(owner,id);
  if(preview?.opening.has(id))throw new PanelError(ledgerNotOpen,409);
  if(preview?.pending.has(id))throw new PanelError(ledgerPending,409);
  if(!b)throw new PanelError("Fiziki ürün bulunamadı.",404);
  return {balance:b,movements,...simulateMovements(movements,openingValue===null?null:parseMoney(openingValue))};
}
export async function resolveStock(owner:string,id:string,revision:string,openingValue:string|null,note:string) {
  const {balance,simulation,pending}=await stockSimulation(owner,id,openingValue);
  if(balance.revision!==revision)throw new StockChanged(previewOf(balance));
  if(!simulation.resolvable||simulation.pool.units!==BigInt(balance.units))
    throw new PanelError("Hareketler bilinen tutarla yeniden hesaplanamıyor (maliyetsiz açılış, stok açığı veya kaynağı belirsiz artı sayım). "+
      "Açılış değerini girin veya önce değer mutabakatı yapın.",422);
  if(!pending.length&&balance.costState==="known")throw new PanelError("Doğrulama bekleyen tahsis yok.",422);
  const plan=new StockPlan(new Map([[id,balance]]),Date.now(),()=>crypto.randomUUID());
  const src={type:"review" as const};
  for(const x of simulation.exits)if(x.state!=="final"&&x.simulated!==null)
    plan.costFix(id,x.id,x.simulated,src,"fix:"+revision+":"+x.id,note);
  const differences=simulation.exits.filter(x=>x.difference!==null&&x.difference!==BigInt(0)).map(x=>({movement:x.id,difference:moneyText(x.difference!)}));
  plan.revalue(id,simulation.pool.value!,src,"resolve:"+revision,JSON.stringify({note,openingValue,differences}));
  try{await commitStock(owner,plan);}
  catch(e){
    if(e instanceof StockConflict||e instanceof StockReplay)throw new StockChanged(await currentPreview(owner,id));
    throw e;
  }
}

/** İptal edilmiş doğrudan satış mı (#106, fatura/kargo yazma koruması için). */
export async function directSaleCancelled(owner:string,id:string):Promise<boolean> {
  return !!await getDb().select({id:directSaleCancellations.saleId}).from(directSaleCancellations)
    .where(and(eq(directSaleCancellations.owner,owner),eq(directSaleCancellations.saleId,id))).get();
}

