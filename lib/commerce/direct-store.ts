import { and, eq, sql, type SQL } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { getD1, getDb } from "@/db";
import { channels, directProducts, directSaleCancellations, directSales, marketChecks, priceTolerances } from "@/db/schema";
import {
  checkCancelReason, directAccount, directSaleOrder, maxDirectStock,
  type DirectPanel, type DirectProduct, type DirectProductInput, type DirectSaleInput, type DirectSaleLine, type DirectSaleRecord,
} from "./direct-sale";
import { dateFloor, istanbulDate } from "./management";
import { recordKey, type Channel, type Product, type Snapshot } from "./model";
import { physicalStock, sharedStock } from "./physical-stock";
import { PanelError } from "./provider-http";
import { importMessages, type ImportResult, type ImportRow } from "./stock-import";

/**
 * Doğrudan satış paneli. Fiziki stok, mağaza stoğu ve satış/iptal satırları tek D1 batch'inde okunur (#106 inceleme
 * 4898082474, 4898177993): batch tek işlem olarak çalışır, yanıt tek bir veritabanı durumunu gösterir (eşzamanlı iptal
 * "iptal + eski adet" üretmez). Satışlar satır satır döner; geçmiş tek bir metin alanına toplanmadığı için D1'in satır/değer
 * başına 2 MB sınırı toplam geçmişi sınırlamaz.
 */
const dialect=new SQLiteAsyncDialect();
type ProductRow = {id:string; sku:string; name:string; barcode:string; revision:string; countedAt:number|null; quantity:number; shortage:number;
  price:number; unitCost:number|null; replacementCost:number|null; replacementAt:number|null; leadDays:number|null; tolerance:string|null};
type StoreRow = {channel:Channel; account:string; id:string; quantity:number|null; linked:0|1};
type SaleRow = {id:string; sourceChannel:DirectSaleRecord["sourceChannel"]; sourceAccount:string; currency:string; at:number; lines:string;
  reason:string|null; cancelledAt:number|null; restock:0|1|null};
export async function readDirectPanel(owner:string):Promise<DirectPanel> {
  // Parametreli `db.all(sql…)` Drizzle D1 batch'inde desteklenmez (SQLiteRaw'da stmt yok, #106 inceleme 4898218472).
  // Üç sorgu native D1 prepare/bind/batch ile tek işlemde (aynı görünüm) çalışır; satışlar satır bazında döner.
  const d1=getD1();
  const statement=(query:SQL)=>{const {sql:text,params}=dialect.sqlToQuery(query);return d1.prepare(text).bind(...params);};
  const [productResult,storeResult,saleResult]=await d1.batch([
    statement(sql`
      WITH ${physicalStock(owner)}
      SELECT s.id,s.sku,s.name,s.barcode,s.revision,s.counted_at AS countedAt,MAX(0,s.balance) AS quantity,MAX(0,-s.balance) AS shortage,
        s.sale_minor/100.0 AS price,s.cost_minor AS unitCost,s.replacement_cost_minor AS replacementCost,s.replacement_at AS replacementAt,
        s.lead_days AS leadDays,CASE WHEN t.revision IS NULL THEN NULL
          ELSE json_object('lowerBp',t.lower_bp,'upperBp',t.upper_bp,'revision',t.revision) END AS tolerance
      FROM physical_stock AS s
      LEFT JOIN price_tolerances AS t ON t.owner=${owner} AND t.physical_product_id=s.id
      ORDER BY s.name
    `),
    statement(sql`
      WITH ${sharedStock(owner)}
      SELECT channel,account,id,available AS quantity,physical_id IS NOT NULL AS linked FROM store_stock
    `),
    statement(sql`
      SELECT d.id,d.source_channel AS sourceChannel,d.source_account AS sourceAccount,d.currency,d.sold_at AS at,d.lines,
        c.reason,c.cancelled_at AS cancelledAt,c.restock
      FROM direct_sales AS d
      LEFT JOIN direct_sale_cancellations AS c ON c.owner=d.owner AND c.sale_id=d.id
      WHERE d.owner=${owner} ORDER BY d.sold_at DESC, d.id DESC
    `),
  ]);
  const productRows=productResult.results as ProductRow[], storeRows=storeResult.results as StoreRow[];
  const saleRows=saleResult.results as SaleRow[];
  const products=productRows.map(({tolerance,...row})=>({...row,tolerance:tolerance?JSON.parse(tolerance) as DirectProduct["tolerance"]:null}));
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
  return {
    products:products.map(product=>({...product,channel:"manual",account:directAccount,currency:"TRY"})),
    orders:sales.map(directSaleOrder),
    deductions:Object.fromEntries(used),
    storeStock:Object.fromEntries(stores.map(store=>[
      recordKey(store),{quantity:store.quantity,linked:!!store.linked},
    ])),
  };
}

export async function addDirectProduct(owner:string,input:DirectProductInput) {
  const db=getDb(),{id,sku,name,barcode,quantity,price,unitCost}=input;
  const saved=await db.insert(directProducts).values({
    id,sku,name,barcode,price,unitCost,owner,received:quantity,countedAt:Date.now(),revision:crypto.randomUUID(),
  }).onConflictDoNothing().returning({id:directProducts.id}).get();
  if(saved)return;
  const prior=await db.select().from(directProducts).where(and(eq(directProducts.owner,owner),eq(directProducts.id,input.id))).get();
  if(prior&&prior.sku===input.sku&&prior.name===input.name&&prior.barcode===input.barcode&&
    prior.price===input.price&&prior.unitCost===input.unitCost)return;
  throw new PanelError("Fiziki envanterde bu ürün kodu zaten kullanılıyor.",409);
}

export async function addDirectStock(owner:string,id:string,revision:string,units:number) {
  const changed=await getDb().get<{id:string}>(sql`
    WITH ${physicalStock(owner)}
    UPDATE direct_products SET received_units=received_units+${units},revision=${crypto.randomUUID()}
    WHERE owner=${owner} AND id=${id} AND revision=${revision}
      AND (SELECT balance FROM physical_stock WHERE id=${id})+${units}<=${maxDirectStock}
    RETURNING id
  `);
  if(!changed)throw new PanelError("Stok değişti. Güncel adedi kontrol edip stok ekleme penceresini yeniden açın.",409);
}

/**
 * Fiziki ürünün birim alış maliyetini (KDV hariç, TRY, kuruş) günceller. Yalnızca oturum sahibinin kaydında ve aynı
 * revizyonda yazar; adet, satış kayıtlarındaki maliyetler ve mağaza fiyat/stoku değişmez (#26).
 */
export async function setDirectProductCost(owner:string,id:string,revision:string,unitCost:number|null) {
  const changed=await getDb().update(directProducts).set({unitCost,revision:crypto.randomUUID()})
    .where(and(eq(directProducts.owner,owner),eq(directProducts.id,id),eq(directProducts.revision,revision)))
    .returning({id:directProducts.id}).get();
  if(!changed)throw new PanelError("Ürün kaydı değişti veya bulunamadı. Güncel maliyeti kontrol edip yeniden kaydedin.",409);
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
 * Excel'den stok yükleme (#100): planın bir parçası, satır satır. Her satır kendi koşullu yazımıdır; bir satırın çakışması
 * diğerlerini durdurmaz ve sonuç satır numarasıyla döner.
 * - count: adet mutlak sayımdır (`countPhysicalStock` ile aynı kural); kart oturum sahibinde, aynı SKU, revizyon ve bakiyede
 *   olmalıdır. Yeni revizyon plandaki `next`tir: yeniden denemede kart bu revizyondaysa sayım önceki denemede yazılmıştır,
 *   tekrar uygulanmaz (`repeated`). Fiyat ve alış maliyeti değişmez.
 * - create: yeni kart plandaki kimlikle açılır (satış fiyatı 0, maliyet boş); aynı kimlikle tekrar gelen satır ikinci kart açmaz.
 *   Barkod doluysa oturum sahibinin başka kartında aynı barkod olmadığı aynı INSERT içinde denetlenir (#100 inceleme 4886598593):
 *   önizlemeden sonra barkod başka SKU'ya bağlandıysa kart açılmaz, satır `conflict` döner.
 */
export async function importStockRows(owner:string,rows:ImportRow[]):Promise<ImportResult[]> {
  const db=getDb(),results:ImportResult[]=[];
  for(const r of rows){
    const done=(status:ImportResult["status"],extra:Partial<ImportResult>={})=>results.push({row:r.row,sku:r.sku,status,...extra});
    if(r.kind==="count"){
      const changed=await db.get<{id:string}>(sql`
        WITH ${physicalStock(owner)}
        UPDATE direct_products SET received_units=received_units+${r.quantity}-${r.balance},revision=${r.next},counted_at=${Date.now()}
        WHERE owner=${owner} AND id=${r.id} AND sku=${r.sku} AND revision=${r.revision}
          AND (SELECT balance FROM physical_stock WHERE id=${r.id})=${r.balance}
        RETURNING id
      `);
      if(changed){done("counted");continue;}
      const now=await db.select({sku:directProducts.sku,revision:directProducts.revision}).from(directProducts)
        .where(and(eq(directProducts.owner,owner),eq(directProducts.id,r.id))).get();
      if(now?.sku===r.sku&&now.revision===r.next)done("counted",{repeated:true});
      else if(!now||now.sku!==r.sku)done("error",{message:importMessages.missing});
      else done("conflict",{message:importMessages.conflict});
      continue;
    }
    const inserted=await db.get<{id:string}>(sql`
      INSERT INTO direct_products (owner,id,revision,sku,name,barcode,received_units,counted_at,sale_minor,cost_minor)
      SELECT ${owner},${r.id},${crypto.randomUUID()},${r.sku},${r.name},${r.barcode},${r.quantity},${Date.now()},0,NULL
      WHERE ${r.barcode}='' OR NOT EXISTS (SELECT 1 FROM direct_products WHERE owner=${owner} AND barcode=${r.barcode})
      ON CONFLICT DO NOTHING
      RETURNING id
    `);
    if(inserted){done("created");continue;}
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

export async function countPhysicalStock(owner:string,id:string,revision:string,balance:number,quantity:number) {
  const changed=await getDb().get<{id:string}>(sql`
    WITH ${physicalStock(owner)}
    UPDATE direct_products SET received_units=received_units+${quantity}-${balance},
      revision=${crypto.randomUUID()},counted_at=${Date.now()}
    WHERE owner=${owner} AND id=${id} AND revision=${revision}
      AND (SELECT balance FROM physical_stock WHERE id=${id})=${balance}
    RETURNING id
  `);
  if(!changed)throw new PanelError("Sayım sırasında stok değişti. Güncel adedi kontrol edip sayım penceresini yeniden açın.",409);
}

export async function recordDirectSale(owner:string,input:DirectSaleInput):Promise<string> {
  const db=getDb(),{id,source,currency,date,lines}=input;
  const signature=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([source,currency,date,lines])));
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
  const at=date===today?now:dateAt;
  let catalog:Pick<Product,"id"|"name"|"sku"|"barcode"|"currency">[];
  const products=await db.select().from(directProducts).where(eq(directProducts.owner,owner));
  const productsBySku=new Map(products.map(product=>[product.sku,product.id]));
  const stockCtes=source.channel==="manual"?physicalStock(owner):sharedStock(owner);
  let stock;
  if(source.channel==="manual"){
    if(source.account!==directAccount||currency!=="TRY")throw new PanelError("Fiziki envanteri ve para birimini kontrol edin.",422);
    catalog=products.map(p=>({...p,currency:"TRY"}));
    stock=sql`SELECT id,id AS physical_id,balance AS quantity FROM physical_stock`;
  }else{
    const connection=await db.select({snapshot:channels.snapshot,revision:channels.revision}).from(channels)
      .where(and(eq(channels.owner,owner),eq(channels.channel,source.channel),eq(channels.label,source.account))).get();
    if(!connection)throw new PanelError("Seçilen mağaza bağlantısı bulunamadı.",404);
    catalog=(JSON.parse(connection.snapshot) as Snapshot).products;
    stock=sql`SELECT id,physical_id,available AS quantity FROM store_stock
      WHERE channel=${source.channel} AND account=${source.account} AND revision=${connection.revision}`;
  }
  const items:DirectSaleLine[]=lines.map(line=>{
    const matches=catalog.filter(product=>product.id===line.productId);
    if(matches.length!==1||matches[0].currency!==currency)
      throw new PanelError("Ürün, mağaza veya para birimi doğrulanamadı.",422);
    const {name,sku,barcode}=matches[0];
    const physicalProductId=productsBySku.get(sku);
    if(!physicalProductId)throw new PanelError("Önce bu SKU’yu fiziki envantere ekleyin.",422);
    return {...line,name,sku,barcode,physicalProductId};
  });
  const payload=JSON.stringify(items);
  // The stock check and receipt insertion run in one SQLite write, including concurrent sales.
  const result=await db.get<{id:string}>(sql`
    WITH ${stockCtes}, stock AS (${stock})
    INSERT INTO direct_sales (owner,id,request_hash,source_channel,source_account,currency,sold_at,lines)
    SELECT ${owner},${id},${requestHash},${source.channel},${source.account},${currency},${at},${payload}
    WHERE NOT EXISTS (
      SELECT 1 FROM json_each(${payload}) AS item
      LEFT JOIN stock ON stock.id=json_extract(item.value,'$.productId')
      GROUP BY json_extract(item.value,'$.physicalProductId')
      HAVING COUNT(stock.quantity)<>COUNT(*) OR
        MAX(stock.physical_id IS NOT json_extract(item.value,'$.physicalProductId'))=1 OR
        MIN(stock.quantity)<SUM(json_extract(item.value,'$.units'))
    )
    ON CONFLICT(owner,id) DO NOTHING
    RETURNING id
  `);
  if(result||replay(await priorSale()))return id;
  throw new PanelError("Stok yetersiz veya mağaza verisi yenilendi. Mevcut stoğu kontrol edin.",409);
}

/**
 * Satışı iptal et (#106). Oturum sahibinin satışına tek iptal kaydı yazar (INSERT … SELECT … ON CONFLICT DO NOTHING):
 * - Stoğa dönüşte bütün kalemlerin orijinal fiziki ürün bağı aynı yazmada doğrulanır (`physicalProductId`; eski fiziki
 *   kaynaklı kayıtta `productId`). Bağı çözülemeyen veya artık bulunmayan kalem varsa kayıt yazılmaz (kısmi artış yok);
 *   SKU veya bağlı mağaza üzerinden tahmin yapılmaz. Stok, iptal kaydının kendisinden türer (`physicalStock`), ayrı adet
 *   yazımı yoktur: aynı satış ikinci kez stoğa eklenemez.
 * - Aynı neden ve stok kararıyla tekrar `repeated` döner; farklı içerikle tekrar ilk kaydı değiştirmez (409).
 * - Başka kullanıcının veya olmayan satış 404.
 * Satışın orijinal kaydı ve satırları değişmez; özgün satış isteğinin tekrarı iptali geri almaz.
 */
export async function cancelDirectSale(owner:string,id:string,rawReason:string,restock:boolean):Promise<{repeated:boolean}> {
  const checked=checkCancelReason(rawReason);
  if(checked.error!==undefined)throw new PanelError(checked.error,400);
  const reason=checked.value,db=getDb();
  const resolvable=restock?sql`AND NOT EXISTS (
      SELECT 1 FROM json_each(sale.lines) AS line
      WHERE NOT EXISTS (SELECT 1 FROM direct_products AS p WHERE p.owner=sale.owner AND p.id=COALESCE(
        json_extract(line.value,'$.physicalProductId'),
        CASE WHEN sale.source_channel='manual' THEN json_extract(line.value,'$.productId') END)))`:sql``;
  const saved=await db.get<{id:string}>(sql`
    INSERT INTO direct_sale_cancellations (owner,sale_id,reason,restock,cancelled_at)
    SELECT ${owner},${id},${reason},${restock?1:0},${Date.now()} FROM direct_sales AS sale
    WHERE sale.owner=${owner} AND sale.id=${id} ${resolvable}
    ON CONFLICT DO NOTHING
    RETURNING sale_id AS id
  `);
  if(saved)return {repeated:false};
  const prior=await db.select().from(directSaleCancellations)
    .where(and(eq(directSaleCancellations.owner,owner),eq(directSaleCancellations.saleId,id))).get();
  if(prior){
    if(prior.reason===reason&&prior.restock===restock)return {repeated:true};
    throw new PanelError("Bu satış daha önce "+(prior.restock?"stoğa geri eklenerek":"stoğa geri eklenmeden")+
      " iptal edildi. Kayıtlı iptal değiştirilmedi; güncel durumu kontrol edin.",409);
  }
  const sale=await db.select({id:directSales.id}).from(directSales).where(and(eq(directSales.owner,owner),eq(directSales.id,id))).get();
  if(!sale)throw new PanelError("Satış bulunamadı.",404);
  throw new PanelError("Satıştaki bazı ürünlerin fiziki stok bağı doğrulanamadı; stoğa hiçbir kalem eklenmedi. "+
    "Satışı “Stoğa geri ekleme” seçeneğiyle iptal edebilir veya fiziki envanteri kontrol edebilirsiniz.",422);
}

/** İptal edilmiş doğrudan satış mı (#106, fatura/kargo yazma koruması için). */
export async function directSaleCancelled(owner:string,id:string):Promise<boolean> {
  return !!await getDb().select({id:directSaleCancellations.saleId}).from(directSaleCancellations)
    .where(and(eq(directSaleCancellations.owner,owner),eq(directSaleCancellations.saleId,id))).get();
}

