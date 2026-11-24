import { z } from "zod";
import { type Channel, type Credentials, type Order, type Product, type Snapshot, type Status, since } from "./model";

export class PanelError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const invalidReply = () => new PanelError("Kanalın yanıtı okunamadı. Son başarılı aktarım korunuyor.", 502);
const limit = 400;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const id = z.union([z.string().min(1), z.number()]).transform(String);
const optNumber = z.union([z.number(), z.string().trim().min(1)]).nullish().transform(v => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
});
const currency = z.string().regex(/^[A-Z]{3}$/);
const short = (s: string | undefined | null, n = 150) => (s ?? "").slice(0,n).trim();
const schemaCreds = z.object({
  account: z.string().trim().min(1).max(255),
  key: z.string().trim().min(1).max(512),
  secret: z.string().trim().min(1).max(1024),
});
export function validateCredentials(channel: Channel, input: unknown): Credentials {
  const parsed = schemaCreds.safeParse(input);
  if (!parsed.success) throw new PanelError("Mağaza bilgilerini ve iki API alanını doldurun.");
  const data = parsed.data;
  if (channel === "trendyol") {
    if (!/^\d{1,18}$/.test(data.account) || /[^\x21-\x7E]/.test(data.key + data.secret) || data.key.includes(":")) {
      throw new PanelError("Sayısal satıcı ID’sini ve Trendyol API bilgilerini kontrol edin.");
    }
  } else {
    const host = data.account.toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
    const slug = host.replace(/\.myshopify\.com$/, "");
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
      throw new PanelError("Mağazanızın magaza.myshopify.com biçimindeki Shopify adresini girin.");
    }
    data.account = slug + ".myshopify.com";
  }
  return data;
}
async function providerJson(url: string | URL, options: RequestInit): Promise<unknown> {
  let response: Response;
  try { response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(18000) }); }
  catch { throw new PanelError("Mağaza servisine ulaşılamadı. Biraz sonra tekrar deneyin.",502); }
  if ([400,401,403].includes(response.status)) throw new PanelError("Mağaza erişimi reddetti. Hesap bilgilerini, kurulumu ve okuma izinlerini kontrol edin.",422);
  if (response.status === 429) throw new PanelError("Mağazanın istek sınırına ulaşıldı. Biraz sonra tekrar deneyin.",429);
  if (!response.ok) throw new PanelError("Mağaza servisi yanıt veremedi (HTTP " + response.status + ").",502);
  try { return await response.json(); } catch { throw invalidReply(); }
}
const tyOrder = z.object({
  shipmentPackageId: id.optional(), id: id.optional(), orderNumber: id, orderDate: z.number(),
  packageTotalPrice: optNumber, currencyCode: currency, shipmentPackageStatus: z.string().optional(), status: z.string().optional(),
  lines: z.array(z.object({ productName: z.string().nullish(), stockCode: z.string().nullish() })).optional(),
});
const tyProduct = z.object({
  title: z.string(), variants: z.array(z.object({
    variantId: id.optional(), barcode: id.optional(), stockCode: z.string().nullish(),
    stock: z.object({quantity:optNumber}).nullish(), price: z.object({salePrice:optNumber}).nullish(),
    archived: z.boolean().optional(),
  })),
});
const tyMap: Record<string,Status> = {
  Created:"new", Picking:"preparing", Invoiced:"preparing", Shipped:"shipped", AtCollectionPoint:"shipped",
  Delivered:"delivered", UnDelivered:"failed", Returned:"returned", Cancelled:"cancelled", UnSupplied:"cancelled",
  Awaiting:"pending", Verified:"pending",
};
async function loadTrendyol(c: Credentials, now: number): Promise<Snapshot> {
  const headers = { Accept:"application/json", Authorization:"Basic " + btoa(c.key + ":" + c.secret), "User-Agent":c.account + " - SelfIntegration" };
  const base = "https://apigw.trendyol.com/integration/";
  const start = since(now,14);
  const orders = new Map<string,Order>(), products = new Map<string,Product>();
  let partial = false;
  let cursor: string | null = null;
  for (let page = 0; page < 2; page++) {
    const url = new URL(base + "order/sellers/" + c.account + "/orders/stream");
    url.searchParams.set("size","200");
    url.searchParams.set("lastModifiedStartDate",String(start));
    url.searchParams.set("lastModifiedEndDate",String(now));
    if (cursor) url.searchParams.set("nextCursor", cursor);
    const res = z.object({content:z.array(tyOrder),hasMore:z.boolean(),nextCursor:z.string().nullish()}).parse(await providerJson(url,{headers}));
    for (const row of res.content) {
      const raw = row.shipmentPackageStatus || row.status || "";
      const identifier = row.shipmentPackageId || row.id;
      if (!identifier) throw invalidReply();
      // Trendyol encodes the local GMT+3 order time as an epoch value.
      const at = row.orderDate - 3 * 3600000;
      if (at < start || at > now || raw === "UnPacked") continue;
      const line = row.lines?.[0];
      orders.set(identifier, { id:identifier,number:row.orderNumber,channel:"trendyol",at,
        amount:row.packageTotalPrice,currency:row.currencyCode,status:tyMap[raw] || "other",raw:short(raw),
        title:short(line?.productName),sku:short(line?.stockCode) });
    }
    if (!res.hasMore) break;
    if (page === 1) { partial = true; break; }
    if (!res.nextCursor || cursor === res.nextCursor) throw invalidReply();
    cursor = res.nextCursor;
    await pause(5000);
  }
  for (let page = 0; page < 4; page++) {
    const url = new URL(base + "product/sellers/" + c.account + "/products/approved");
    url.searchParams.set("page",String(page)); url.searchParams.set("size","100");
    const res = z.object({ content:z.array(tyProduct),totalPages:z.number() }).parse(await providerJson(url,{headers}));
    for (const row of res.content) {
      for (const variant of row.variants) {
        if (variant.archived) continue;
        const identifier = variant.variantId || variant.barcode;
        if (!identifier) throw invalidReply();
        if (products.size === limit && !products.has(identifier)) { partial = true; continue; }
        products.set(identifier,{ id:identifier,channel:"trendyol",name:short(row.title),sku:short(variant.stockCode),
          quantity:variant.stock?.quantity ?? null,price:variant.price?.salePrice ?? null,currency:"TRY" });
      }
    }
    if (page+1 >= res.totalPages) break;
    if (page === 3 || products.size === limit) { partial=true; break; }
  }
  return { orders:[...orders.values()],products:[...products.values()],partial };
}
const queryOrders = 'query Orders($cursor:String,$filter:String!) { orders(first:80,after:$cursor,sortKey:CREATED_AT,reverse:true,query:$filter) { nodes { id name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus currentTotalPriceSet { shopMoney { amount currencyCode } } lineItems(first:1) { nodes { title sku } } } pageInfo { hasNextPage endCursor } } }';
const queryProducts = 'query Products($cursor:String) { shop { currencyCode } productVariants(first:100,after:$cursor,query:"product_status:ACTIVE") { nodes { id displayName price inventoryQuantity inventoryItem { sku tracked } } pageInfo { hasNextPage endCursor } } }';
const pageInfo = z.object({hasNextPage:z.boolean(),endCursor:z.string().nullable()});
const spOrder = z.object({
  id:z.string(), name:z.string(), createdAt:z.string().datetime({offset:true}), cancelledAt:z.string().nullable(),
  test:z.boolean(), displayFinancialStatus:z.string().nullable(), displayFulfillmentStatus:z.string(),
  currentTotalPriceSet:z.object({shopMoney:z.object({amount:optNumber,currencyCode:currency})}),
  lineItems:z.object({nodes:z.array(z.object({title:z.string(),sku:z.string().nullish()}))}),
});
const spProduct = z.object({
  id:z.string(), displayName:z.string(), price:optNumber, inventoryQuantity:optNumber,
  inventoryItem:z.object({sku:z.string().nullish(),tracked:z.boolean()}),
});
const statusShopify = (cancelled: boolean, financial: string | null, fulfillment: string): Status => {
  if (cancelled || financial === "VOIDED") return "cancelled";
  if (financial === "REFUNDED") return "returned";
  if (financial === "PENDING" || financial === "AUTHORIZED" || financial === "EXPIRED") return "pending";
  const map: Record<string,Status> = { FULFILLED:"fulfilled", PARTIALLY_FULFILLED:"preparing", IN_PROGRESS:"preparing",
    UNFULFILLED:"new", ON_HOLD:"pending", SCHEDULED:"preparing", OPEN:"new" };
  return map[fulfillment] || "other";
};
async function loadShopify(c: Credentials, now: number): Promise<Snapshot> {
  const base = "https://" + c.account;
  const token = z.object({access_token:z.string().min(1)}).parse(await providerJson(base+"/admin/oauth/access_token",{
    method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({grant_type:"client_credentials",client_id:c.key,client_secret:c.secret}).toString(),
  })).access_token;
  async function query(document: string, variables: Record<string,unknown>) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = z.object({data:z.unknown(),errors:z.array(z.object({extensions:z.object({code:z.string().optional()}).optional()})).optional()})
        .parse(await providerJson(base+"/admin/api/2026-10/graphql.json", {
          method:"POST",headers:{"Content-Type":"application/json","X-Shopify-Access-Token":token},
          body:JSON.stringify({query:document,variables}),
        }));
      if (!res.errors?.length) return res.data;
      const codes = res.errors.map(e => e.extensions?.code);
      if (codes.includes("THROTTLED") && attempt === 0) { await pause(3500); continue; }
      if (codes.includes("THROTTLED")) throw new PanelError("Shopify istek sınırına ulaşıldı. Biraz sonra tekrar deneyin.",429);
      if (codes.includes("ACCESS_DENIED")) throw new PanelError("Shopify okuma izni eksik. Uygulamanın sipariş, ürün ve envanter izinlerini kontrol edin.",422);
      throw invalidReply();
    }
    throw invalidReply();
  }
  const orders = new Map<string,Order>(), products = new Map<string,Product>();
  const filter = "created_at:>='" + new Date(since(now,14)).toISOString() + "'";
  let cursor: string | null = null, partial=false;
  for (let page=0; page<5; page++) {
    const { orders:connection } = z.object({ orders:z.object({ nodes:z.array(spOrder),pageInfo }) }).parse(await query(queryOrders,{cursor,filter}));
    for (const row of connection.nodes) {
      if (row.test) continue;
      const line=row.lineItems.nodes[0];
      const money=row.currentTotalPriceSet.shopMoney;
      orders.set(row.id,{id:row.id,number:short(row.name),channel:"shopify",at:Date.parse(row.createdAt),amount:money.amount,
        currency:money.currencyCode,status:statusShopify(!!row.cancelledAt,row.displayFinancialStatus,row.displayFulfillmentStatus),
        raw:[row.displayFinancialStatus,row.displayFulfillmentStatus].filter(Boolean).join(" / "),title:short(line?.title),sku:short(line?.sku)});
    }
    if (!connection.pageInfo.hasNextPage) break;
    if (!connection.pageInfo.endCursor || cursor === connection.pageInfo.endCursor) throw invalidReply();
    cursor=connection.pageInfo.endCursor;
    if (page===4) partial=true;
  }
  cursor=null;
  for (let page=0;page<4;page++) {
    const {shop,productVariants:connection} = z.object({shop:z.object({currencyCode:currency}),productVariants:z.object({ nodes:z.array(spProduct),pageInfo })}).parse(await query(queryProducts,{cursor}));
    for (const row of connection.nodes) products.set(row.id,{id:row.id,channel:"shopify",name:short(row.displayName),sku:short(row.inventoryItem.sku),
      quantity:row.inventoryItem.tracked ? row.inventoryQuantity : null,price:row.price,currency:shop.currencyCode});
    if (!connection.pageInfo.hasNextPage) break;
    if (!connection.pageInfo.endCursor || cursor === connection.pageInfo.endCursor) throw invalidReply();
    cursor=connection.pageInfo.endCursor;
    if (page===3) partial=true;
  }
  return {orders:[...orders.values()],products:[...products.values()],partial};
}
export async function loadChannel(channel: Channel, credentials: Credentials, now = Date.now()): Promise<Snapshot> {
  const c = validateCredentials(channel,credentials);
  try { return channel === "trendyol" ? await loadTrendyol(c,now) : await loadShopify(c,now); }
  catch (e) { if (e instanceof PanelError) throw e; throw invalidReply(); }
}
