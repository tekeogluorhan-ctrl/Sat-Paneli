import { minor } from "./management";
import { states, type Order, type Status } from "./model";
import { combineOrderParts, type OrderCharges, type OrderProfit } from "./order-profit";

// Sipariş detayı salt okunurdur. Tutarlar siparişin para biriminde, iki ondalık ölçekte tam sayı (kuruş) olarak tutulur.
// Kanalın paylaşmadığı tutar null kalır; eksik tutar sıfır kabul edilmez.
export type DetailLine = {
  id: string; name: string; variant: string | null; sku: string; barcode: string | null;
  quantity: number | null; unitPrice: number | null; total: number | null; status: string | null;
};
export type PackageItem = { name: string; sku: string; quantity: number | null };
export type TrackingEvent = { at: number | null; status: string };
export type DetailPackage = {
  id: string; state: Status; status: string; carrier: string | null; barcode: string | null;
  trackingNumber: string | null; trackingUrl: string | null;
  shippedAt: number | null; deliveredAt: number | null; estimatedAt: number | null;
  items: PackageItem[]; events: TrackingEvent[];
};
export type DetailAddress = {
  name: string | null; company: string | null; lines: string[]; phone: string | null; email: string | null;
  taxNumber: string | null; taxOffice: string | null;
};
export type DetailTotals = {
  products: number | null; discount: number | null; tax: number | null; customerShipping: number | null; total: number | null;
};
export type OrderDetailData = {
  number: string; currency: string; lines: DetailLine[];
  /** true: kayıtta siparişin bütün kalemleri yok (ör. yalnızca ilk ürün bilinir). */
  linesPartial: boolean;
  /**
   * Kanal toplamlarının kapsadığı paket kimlikleri (panelin paket anahtarıyla aynı biçimde).
   * Boşsa kanal sipariş düzeyinde çalışır veya kapsam bilinmez.
   */
  scopeIds: string[];
  /** false: kanal paket veya kargo bilgisi paylaşmadı. true ve packages boşsa kargo henüz oluşmadı. */
  packagesShared: boolean; packages: DetailPackage[];
  customer: string | null; delivery: DetailAddress | null; invoice: DetailAddress | null;
  totals: DetailTotals; notes: string[]; handover: boolean;
  /** İptal edilen doğrudan satış (#106): teslimat kartı ve aktif gönderim denetimleri gösterilmez. */
  cancelled?: boolean;
};
type OrderRef = Pick<Order, "number" | "currency"> & Partial<Pick<Order, "at" | "customerShipping">>;

type Bag = Record<string, unknown>;
const bag = (value: unknown): Bag | null => value && typeof value === "object" && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key.toLowerCase(), item])) : null;
function pick(source: Bag | null, ...keys: string[]) {
  for (const key of keys) {
    const value = source?.[key.toLowerCase()];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}
function text(source: Bag | null, ...keys: string[]): string | null {
  const value = pick(source, ...keys);
  const raw = typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  return raw.trim().slice(0, 300) || null;
}
function num(source: Bag | null, ...keys: string[]): number | null {
  const value = pick(source, ...keys);
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}
const list = (source: Bag | null, ...keys: string[]) => {
  const value = pick(source, ...keys);
  return Array.isArray(value) ? value : [];
};
const nested = (source: Bag | null, ...keys: string[]) => bag(pick(source, ...keys));
function time(value: unknown, shift = 0): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Date.parse(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n - shift : null;
}
const cents = (value: number | null) => value === null ? null : minor(value);
const add = (values: (number | null)[]) => values.length && values.every(v => v !== null)
  ? values.reduce<number>((total, v) => total + v!, 0) : null;
const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(" ").trim() || null;

/** Yalnızca doğrulanabilen https bağlantıları gösterilir. */
export function safeTrackingUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
  return url.href;
}

const rawStates: Readonly<Record<string, Status>> = {
  created: "new", open: "new", unpacked: "new", awaiting: "pending", verified: "pending",
  picking: "preparing", invoiced: "preparing", packaged: "preparing", readytoship: "preparing",
  confirmed: "preparing", submitted: "preparing", label_printed: "preparing", label_purchased: "preparing",
  shipped: "shipped", intransit: "shipped", in_transit: "shipped", atcollectionpoint: "shipped",
  out_for_delivery: "shipped", attempted_delivery: "shipped", ready_for_pickup: "shipped",
  delivered: "delivered", picked_up: "delivered", fulfilled: "fulfilled", marked_as_fulfilled: "fulfilled",
  undelivered: "failed", failure: "failed", not_delivered: "failed", failed: "failed",
  cancelled: "cancelled", canceled: "cancelled", unsupplied: "cancelled", label_voided: "cancelled",
  returned: "returned",
};
export const packageStatus = (raw: string | null): Status => raw ? rawStates[raw.trim().toLowerCase()] ?? "other" : "other";
/** Kargo firması, takip numarası ve takip bağlantısı yoksa kargo henüz oluşmamıştır. */
export const cargoCreated = (p: DetailPackage) => !!(p.carrier || p.trackingNumber || p.trackingUrl || p.barcode);
export const packageLabel = (p: DetailPackage) => {
  const label = states[p.state];
  return p.status && p.status.toLowerCase() !== label.toLowerCase() && p.state === "other" ? p.status : label;
};

function address(source: Bag | null, extra: {email?: string | null; phone?: string | null} = {}): DetailAddress | null {
  // Adres ve iletişim izinleri ayrı olabilir: adres gelmese de izinli e-posta ve telefon gösterilir.
  if (!source && !extra.email && !extra.phone) return null;
  const name = text(source, "fullName", "name", "recipientName") ?? joined(text(source, "firstName"), text(source, "lastName"));
  const full = text(source, "fullAddress");
  const street = full ? [full] : [text(source, "address1", "address"), text(source, "address2")].filter((v): v is string => !!v);
  const area = [text(source, "neighborhood"), text(source, "district", "town"), text(source, "city", "province")]
    .filter((v, i, all): v is string => !!v && all.indexOf(v) === i);
  const lines = [...street, [area.join(" / "), text(source, "postalCode", "zip")].filter(Boolean).join(" "),
    text(source, "country", "countryCode")].filter((v): v is string => !!v);
  const result: DetailAddress = {
    name, company: text(source, "company", "companyName"), lines: [...new Set(lines)],
    phone: text(source, "phone", "phoneNumber", "gsm") ?? extra.phone ?? null, email: text(source, "email") ?? extra.email ?? null,
    taxNumber: text(source, "taxNumber", "taxId"), taxOffice: text(source, "taxOffice", "taxHouse"),
  };
  return result.name || result.company || result.lines.length || result.phone || result.email ? result : null;
}
const sortedEvents = (events: TrackingEvent[]) => events.filter(e => e.status)
  .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
const eventAt = (events: TrackingEvent[], state: Status) => events.find(e => packageStatus(e.status) === state)?.at ?? null;
function vatOf(total: number | null, rate: number | null) {
  return total === null || rate === null || rate < 0 || rate > 100 ? null : Math.round(total * rate / (100 + rate));
}
function totalsOf(products: number | null, discount: number | null, tax: number | null, shipping: number | null, total: number | null): DetailTotals {
  const computed = products !== null && discount !== null && shipping !== null ? products - discount + shipping : null;
  return {products, discount, tax, customerShipping: shipping, total: total ?? computed};
}
const cancelledLine = (status: string | null) => ["cancelled", "returned"].includes(packageStatus(status));

// Trendyol siparişin yerel saatini UTC epoch olarak gönderir.
const trendyolLocal = 3 * 3_600_000;
/** Trendyol Order v2: /order/sellers/{id}/v2/orders?orderNumber= yanıtındaki paketler. */
export function trendyolOrderDetail(content: unknown[], order: OrderRef): OrderDetailData {
  const packages = content.map(bag).filter((p): p is Bag => !!p && text(p, "orderNumber") === order.number);
  const replaced = new Set(packages.flatMap(p => ["split", "cancel", "transfer"].includes(text(p, "createdBy") ?? "")
    ? list(p, "originPackageIds").map(String).filter(id => id !== text(p, "shipmentPackageId", "id")) : []));
  const current = packages.filter(p => !replaced.has(text(p, "shipmentPackageId", "id") ?? "") &&
    text(p, "shipmentPackageStatus", "status") !== "UnPacked");
  const lines: DetailLine[] = [], notes: string[] = [], taxes: (number | null)[] = [];
  const result: DetailPackage[] = [];
  for (const [index, p] of current.entries()) {
    const id = text(p, "shipmentPackageId", "id") ?? "paket-" + (index + 1);
    const items: PackageItem[] = [];
    for (const [i, raw] of list(p, "lines").entries()) {
      const l = bag(raw);
      const quantity = num(l, "quantity");
      const unitPrice = cents(num(l, "lineUnitPrice", "price"));
      // Adet bazlı fiyat dökümü tamsa toplam ondan hesaplanır; böylece adet başına indirimler kaybolmaz.
      const perUnit = list(l, "discountDetails").map(bag).map(d => cents(num(d, "lineItemPrice")));
      const total = quantity !== null && perUnit.length === quantity && perUnit.every(v => v !== null)
        ? perUnit.reduce<number>((sum, v) => sum + v!, 0)
        : unitPrice === null || quantity === null ? null : unitPrice * quantity;
      const status = text(l, "orderLineItemStatusName");
      const name = text(l, "productName") ?? "";
      const variant = [text(l, "productColor"), text(l, "productSize")].filter(Boolean).join(" · ") || null;
      lines.push({id: text(l, "lineId", "id") ?? id + ":" + i, name, variant, sku: text(l, "stockCode", "merchantSku") ?? "",
        barcode: text(l, "barcode"), quantity, unitPrice, total, status});
      items.push({name, sku: text(l, "stockCode", "merchantSku") ?? "", quantity});
      if (!cancelledLine(status)) taxes.push(vatOf(total, num(l, "vatRate")));
      if (cancelledLine(status)) notes.push(name + ": " + (packageStatus(status) === "returned" ? "İade" : "İptal") +
        (text(l, "cancelReason") ? " (" + text(l, "cancelReason") + ")" : ""));
    }
    const events = sortedEvents(list(p, "packageHistories").map(bag).map(h => ({
      at: time(pick(h, "createdDate"), trendyolLocal), status: text(h, "status") ?? ""})));
    const status = text(p, "shipmentPackageStatus", "status") ?? "";
    result.push({id, state: packageStatus(status), status, carrier: text(p, "cargoProviderName"),
      barcode: text(p, "cargoSenderNumber"), trackingNumber: text(p, "cargoTrackingNumber"),
      trackingUrl: safeTrackingUrl(pick(p, "cargoTrackingLink")),
      shippedAt: eventAt(events, "shipped"), deliveredAt: eventAt(events, "delivered"),
      estimatedAt: time(pick(p, "estimatedDeliveryEndDate"), trendyolLocal), items, events});
  }
  const first = current[0] ?? null;
  const sumOf = (...keys: string[]) => add(current.map(p => cents(num(p, ...keys))));
  return {
    number: order.number, currency: text(first, "currencyCode") ?? order.currency, lines,
    packagesShared: current.length > 0, packages: result, scopeIds: result.map(p => p.id),
    customer: joined(text(first, "customerFirstName"), text(first, "customerLastName")),
    delivery: address(nested(first, "shipmentAddress"), {email: text(first, "customerEmail")}),
    invoice: address(nested(first, "invoiceAddress")),
    // Trendyol paket yanıtında müşterinin ödediği kargo ücreti yer almaz.
    totals: totalsOf(sumOf("packageGrossAmount", "grossAmount"), sumOf("packageTotalDiscount", "totalDiscount"),
      add(taxes), null, sumOf("packageTotalPrice", "totalPrice")),
    notes, linesPartial: false, handover: false,
  };
}

const shopMoney = (value: unknown) => {
  const money = nested(bag(value), "shopMoney");
  return {amount: cents(num(money, "amount")), currency: text(money, "currencyCode")};
};
const shopAmount = (value: unknown, currency: string) => {
  const money = shopMoney(value);
  return money.currency === currency ? money.amount : null;
};
/** Shopify Admin GraphQL order(id:) yanıtı; iletişim bilgisi ayrı sorgudan gelir ve izin yoksa null olur. */
export function shopifyOrderDetail(raw: unknown, contact: unknown, order: OrderRef): OrderDetailData {
  const o = bag(raw);
  const currency = shopMoney(pick(o, "currentTotalPriceSet")).currency ?? order.currency;
  const lines: DetailLine[] = list(nested(o, "lineItems"), "nodes").map(bag).map((l, i) => {
    const quantity = num(l, "quantity");
    const unitPrice = shopAmount(pick(l, "originalUnitPriceSet"), currency);
    return {id: text(l, "id") ?? "line-" + i, name: text(l, "title") ?? "", variant: text(l, "variantTitle"),
      sku: text(l, "sku") ?? "", barcode: null, quantity, unitPrice,
      total: shopAmount(pick(l, "discountedTotalSet"), currency) ?? (unitPrice === null || quantity === null ? null : unitPrice * quantity),
      status: num(l, "currentQuantity") === 0 && quantity ? "Çıkarıldı" : null};
  });
  const packages: DetailPackage[] = list(o, "fulfillments").map(bag).map((f, i) => {
    const tracking = list(f, "trackingInfo").map(bag);
    const events = sortedEvents(list(nested(f, "events"), "nodes").map(bag).map(e => ({
      at: time(pick(e, "happenedAt")), status: text(e, "status") ?? ""})));
    const status = text(f, "displayStatus", "status") ?? "";
    return {id: text(f, "id") ?? "fulfillment-" + i, state: packageStatus(status), status,
      carrier: tracking.map(t => text(t, "company")).find(Boolean) ?? null, barcode: null,
      trackingNumber: tracking.map(t => text(t, "number")).filter(Boolean).join(", ") || null,
      trackingUrl: tracking.map(t => safeTrackingUrl(pick(t, "url"))).find(Boolean) ?? null,
      shippedAt: time(pick(f, "inTransitAt")), deliveredAt: time(pick(f, "deliveredAt")),
      estimatedAt: time(pick(f, "estimatedDeliveryAt")),
      items: list(nested(f, "fulfillmentLineItems"), "nodes").map(bag).map(item => {
        const line = nested(item, "lineItem");
        return {name: text(line, "title") ?? "", sku: text(line, "sku") ?? "", quantity: num(item, "quantity")};
      }), events};
  });
  const c = bag(contact);
  const notes = [
    pick(o, "cancelledAt") ? "Sipariş iptal edildi" + (text(o, "cancelReason") ? " (" + text(o, "cancelReason") + ")" : "") : null,
    ...list(o, "refunds").map(bag).map(r => {
      const amount = shopAmount(pick(r, "totalRefundedSet"), currency);
      return amount === null ? "İade kaydı" : "İade: " + (amount / 100).toLocaleString("tr-TR", {minimumFractionDigits: 2}) + " " + currency;
    }),
  ].filter((n): n is string => !!n);
  return {
    number: text(o, "name") ?? order.number, currency, lines, packagesShared: true, packages, scopeIds: [],
    customer: text(nested(c, "shippingAddress"), "name") ?? text(nested(c, "billingAddress"), "name"),
    delivery: address(nested(c, "shippingAddress"), {email: text(c, "email"), phone: text(c, "phone")}),
    invoice: address(nested(c, "billingAddress")),
    totals: totalsOf(shopAmount(pick(o, "subtotalPriceSet"), currency) === null ? null
      : shopAmount(pick(o, "subtotalPriceSet"), currency)! + (shopAmount(pick(o, "totalDiscountsSet"), currency) ?? 0),
      shopAmount(pick(o, "totalDiscountsSet"), currency), shopAmount(pick(o, "totalTaxSet"), currency),
      shopAmount(pick(o, "totalShippingPriceSet"), currency), shopAmount(pick(o, "currentTotalPriceSet"), currency)),
    notes, linesPartial: false, handover: false,
  };
}

const hbMoney = (value: unknown, currency: string) => {
  const money = bag(value);
  const code = text(money, "currency") === "TL" ? "TRY" : text(money, "currency");
  return code && code !== currency ? null : cents(num(money, "amount"));
};
/**
 * Hepsiburada kalem indirimi: platform (totalHBDiscount, eski biçimde hbDiscount.totalPrice) ve satıcı
 * (totalMerchantDiscount, eski biçimde merchantDiscount.totalPrice) indirimlerinin toplamı. Kalemde hiçbir
 * indirim alanı yoksa tutar bilinmiyor sayılır; sıfır kabul edilmez.
 */
const hepsiburadaDiscount = (currency: string) => (l: Bag | null) => {
  const parts = [pick(l, "totalHBDiscount") ?? pick(nested(l, "hbDiscount"), "totalPrice"),
    pick(l, "totalMerchantDiscount") ?? pick(nested(l, "merchantDiscount"), "totalPrice")].filter(v => v !== undefined);
  return parts.length ? add(parts.map(v => hbMoney(v, currency))) : null;
};
/** Hepsiburada sipariş detayındaki paket numaraları; paket bilgisi bu numaralarla ayrıca okunur. */
export function hepsiburadaPackageNumbers(raw: unknown): string[] {
  const o = bag(raw);
  return [...new Set([...list(o, "items").map(bag).map(l => text(l, "packageNumber")),
    ...list(o, "shipments").map(bag).map(s => text(s, "packageNumber"))].filter((n): n is string => !!n))];
}
/** Hepsiburada OMS sipariş detayı ve paket numarasına göre okunan paket bilgileri. */
export function hepsiburadaOrderDetail(raw: unknown, packageInfo: Record<string, unknown>, order: OrderRef): OrderDetailData {
  const o = bag(raw);
  const currency = order.currency;
  const items = list(o, "items").map(bag);
  const lines: DetailLine[] = items.map((l, i) => {
    const quantity = num(l, "quantity");
    return {id: text(l, "id", "lineItemId") ?? "line-" + i, name: text(l, "productName", "name") ?? "", variant: null,
      sku: text(l, "merchantSku") ?? text(l, "sku") ?? "", barcode: text(l, "productBarcode"), quantity,
      unitPrice: hbMoney(pick(l, "unitPrice"), currency), total: hbMoney(pick(l, "totalPrice"), currency), status: text(l, "status")};
  });
  const packages: DetailPackage[] = hepsiburadaPackageNumbers(raw).map(number => {
    const reply = packageInfo[number];
    const info = bag(Array.isArray(reply) ? reply[0] : reply);
    const own = items.filter(l => text(l, "packageNumber") === number);
    const model = nested(own[0] ?? null, "cargoCompanyModel");
    const status = text(info, "status") ?? text(own[0] ?? null, "status") ?? "";
    return {id: number, state: packageStatus(status), status,
      carrier: text(info, "cargoCompany") ?? text(own[0] ?? null, "cargoCompany") ?? text(model, "name"),
      barcode: text(info, "barcode") ?? text(own[0] ?? null, "barcode") ??
        text(list(o, "shipments").map(bag).find(s => text(s, "packageNumber") === number) ?? null, "barcode"),
      trackingNumber: text(info, "trackingInfoCode", "trackingNumber"),
      trackingUrl: safeTrackingUrl(pick(info, "trackingInfoUrl", "trackingUrl")),
      shippedAt: time(pick(info, "shippedDate")), deliveredAt: time(pick(info, "deliveredDate")), estimatedAt: null,
      items: own.map(l => ({name: text(l, "productName", "name") ?? "", sku: text(l, "merchantSku") ?? text(l, "sku") ?? "",
        quantity: num(l, "quantity")})), events: []};
  });
  const invoice = nested(o, "invoice");
  const live = items.filter(l => !cancelledLine(text(l, "status")));
  const productTotal = add(live.map(l => hbMoney(pick(l, "totalPrice"), currency)));
  const discount = add(live.map(hepsiburadaDiscount(currency)));
  return {
    number: text(o, "orderNumber") ?? order.number, currency, lines, packagesShared: true, packages,
    // Panelde paket numarası olmayan kalemler "" paket anahtarında toplanır; kapsam karşılaştırması aynı biçimi kullanır.
    scopeIds: [...hepsiburadaPackageNumbers(raw), ...(items.some(l => !text(l, "packageNumber")) ? [""] : [])],
    customer: text(nested(o, "customer"), "name") ?? text(items[0] ?? null, "customerName"),
    delivery: address(nested(o, "deliveryAddress", "shippingAddress") ?? nested(items[0] ?? null, "shippingAddress")),
    invoice: invoice ? address({...(nested(invoice, "address") ?? {}), taxnumber: pick(invoice, "taxNumber"), taxoffice: pick(invoice, "taxOffice")}) : null,
    // Hepsiburada sipariş satırları müşterinin ödediği kargo ücretini içermez.
    totals: totalsOf(productTotal, discount, add(live.map(l => cents(num(l, "vat")))), null,
      productTotal === null || discount === null ? null : productTotal - discount),
    notes: items.filter(l => cancelledLine(text(l, "status"))).map(l => (text(l, "productName", "name") ?? "Ürün") + ": " +
      (packageStatus(text(l, "status")) === "returned" ? "İade" : "İptal")),
    linesPartial: false, handover: false,
  };
}

/** n11 /rest/delivery/v1/shipmentPackages?orderNumber= yanıtındaki paketler. */
export function n11OrderDetail(content: unknown[], order: OrderRef): OrderDetailData {
  const packages = content.map(bag).filter((p): p is Bag => !!p && text(p, "orderNumber") === order.number &&
    text(p, "shipmentPackageStatus") !== "Unpacked");
  const lines: DetailLine[] = [], notes: string[] = [];
  const result = packages.map((p, index): DetailPackage => {
    const id = text(p, "id") ?? "paket-" + (index + 1);
    const items: PackageItem[] = [];
    for (const [i, raw] of list(p, "lines").entries()) {
      const l = bag(raw);
      const quantity = num(l, "quantity");
      const unitPrice = cents(num(l, "price"));
      const status = text(l, "orderItemLineItemStatusName");
      const name = text(l, "productName") ?? "";
      const variant = list(l, "variantAttributes").map(bag).map(a => joined(text(a, "name") ? text(a, "name") + ":" : null, text(a, "value")))
        .filter(Boolean).join(" · ") || null;
      lines.push({id: text(l, "orderLineId") ?? id + ":" + i, name, variant, sku: text(l, "stockCode") ?? "", barcode: text(l, "barcode"),
        quantity, unitPrice, total: cents(num(l, "dueAmount")) ?? (unitPrice === null || quantity === null ? null : unitPrice * quantity), status});
      items.push({name, sku: text(l, "stockCode") ?? "", quantity});
      if (cancelledLine(status)) notes.push(name + ": " + (packageStatus(status) === "returned" ? "İade" : "İptal"));
    }
    const events = sortedEvents(list(p, "packageHistories").map(bag).map(h => ({at: time(pick(h, "createdDate")), status: text(h, "status") ?? ""})));
    const status = text(p, "shipmentPackageStatus") ?? "";
    // n11 Sipariş Listeleme Servisi: cargoSenderNumber takip numarası, cargoTrackingNumber barkod/kampanya kodudur.
    return {id, state: packageStatus(status), status, carrier: text(p, "cargoProviderName", "shipmentCompanyName"),
      barcode: text(p, "cargoTrackingNumber"), trackingNumber: text(p, "cargoSenderNumber"),
      trackingUrl: safeTrackingUrl(pick(p, "cargoTrackingLink")),
      shippedAt: eventAt(events, "shipped"), deliveredAt: eventAt(events, "delivered"), estimatedAt: null, items, events};
  });
  const first = packages[0] ?? null;
  const allLines = packages.flatMap(p => list(p, "lines").map(bag)).filter(l => !cancelledLine(text(l, "orderItemLineItemStatusName")));
  const products = add(allLines.map(l => {
    const price = cents(num(l, "price")), quantity = num(l, "quantity");
    return price === null || quantity === null ? null : price * quantity;
  }));
  const discounts = allLines.map(l => {
    const seller = num(l, "totalSellerDiscountPrice"), mall = num(l, "totalMallDiscountPrice");
    return seller === null && mall === null ? null : cents((seller ?? 0) + (mall ?? 0));
  });
  return {
    number: order.number, currency: order.currency, lines, packagesShared: packages.length > 0, packages: result, scopeIds: result.map(p => p.id),
    customer: text(first, "customerfullName", "customerFullName"),
    delivery: address(nested(first, "shippingAddress"), {email: text(first, "customerEmail")}),
    invoice: address(nested(first, "billingAddress")),
    totals: totalsOf(products, add(discounts), add(allLines.map(l => vatOf(cents(num(l, "dueAmount")), num(l, "vatRate"))) ), null,
      add(packages.map(p => cents(num(p, "totalAmount"))))),
    notes, linesPartial: false, handover: false,
  };
}

/** Liste özetinden veya doğrudan satıştan, kanal çağrısı yapmadan oluşturulan ayrıntı. */
export function summaryOrderDetail(order: Order): OrderDetailData {
  const direct = order.channel === "manual";
  // İptal edilen doğrudan satış (#106): orijinal kalemler ve tutar tarihçeden; teslimat/gönderim kartı yok.
  if (direct && order.cancellation) {
    const lines: DetailLine[] = order.cancellation.lines.map(l => ({id: l.id, name: l.name, variant: null, sku: l.sku, barcode: null,
      quantity: l.units, unitPrice: l.units && l.gross % l.units === 0 ? l.gross / l.units : null, total: l.gross, status: null}));
    return {
      number: order.number, currency: order.currency, lines, packagesShared: false, packages: [],
      customer: null, delivery: null, invoice: null, scopeIds: [],
      totals: {products: order.cancellation.gross, discount: null, tax: null, customerShipping: 0, total: order.cancellation.gross},
      notes: [], linesPartial: false, handover: false, cancelled: true,
    };
  }
  const known: DetailLine[] = (order.lines ?? []).map(l => {
    const total = direct ? l.shippedValue : null;
    return {id: l.id, name: l.name, variant: null, sku: l.sku, barcode: l.barcode ?? null, quantity: l.ordered,
      unitPrice: total === null || !l.ordered || total % l.ordered ? null : total / l.ordered, total, status: null};
  });
  // Satır ayrıntısı olmayan kayıtta yalnızca listede bilinen ilk ürün gösterilir; adet ve tutar doldurulmaz.
  const first = !known.length && (order.title || order.sku);
  const lines: DetailLine[] = first ? [{id: "ilk-urun", name: order.title, variant: null, sku: order.sku, barcode: null,
    quantity: null, unitPrice: null, total: null, status: null}] : known;
  const shipping = order.customerShipping == null ? null : cents(order.customerShipping);
  const total = cents(order.amount);
  return {
    number: order.number, currency: order.currency, lines, packagesShared: direct,
    packages: direct ? [{id: order.id, state: "delivered", status: "Elden teslim", carrier: null, barcode: null, trackingNumber: null,
      trackingUrl: null, shippedAt: order.at, deliveredAt: order.at, estimatedAt: null,
      items: lines.map(l => ({name: l.name, sku: l.sku, quantity: l.quantity})), events: []}] : [],
    customer: null, delivery: null, invoice: null, scopeIds: [],
    totals: {products: direct ? add(lines.map(l => l.total)) : null, discount: null, tax: null,
      customerShipping: direct ? 0 : shipping, total},
    notes: [], linesPartial: !!first, handover: direct,
  };
}

/**
 * Sayfalı kanal yanıtının bütün sayfalarını okur. Sınır aşılırsa complete false döner;
 * çağıran eksik kalan kısmı ayrıntıda açıkça belirtir.
 */
export async function allPages<T>(first: {content: T[]; totalPages?: number | null}, next: (page: number) => Promise<T[]>, limit = 10) {
  const total = Math.max(1, Math.floor(first.totalPages ?? 1));
  const content = [...first.content];
  for (let page = 1; page < Math.min(total, limit); page++) content.push(...await next(page));
  return {content, complete: total <= limit};
}

type CursorPage<T> = {nodes: T[]; pageInfo: {hasNextPage: boolean; endCursor?: string | null}};
/** Shopify bağlantı sayfalarını imleçle sonuna kadar okur; tekrarlanan imleç veya sınır eksik sonuç sayılır. */
export async function allCursorPages<T>(first: CursorPage<T>, next: (cursor: string) => Promise<CursorPage<T>>, limit = 40) {
  let page = first, pages = 1;
  const nodes = [...first.nodes], seen = new Set<string>();
  while (page.pageInfo.hasNextPage) {
    const cursor = page.pageInfo.endCursor;
    if (!cursor || seen.has(cursor) || pages >= limit) return {nodes, complete: false};
    seen.add(cursor);
    page = await next(cursor);
    pages++;
    nodes.push(...page.nodes);
  }
  return {nodes, complete: true};
}

/**
 * Shopify iletişim sorgusunun yanıtı. Korunan bir alan reddedildiğinde Shopify o alanı null bırakıp
 * errors ile birlikte kısmi data döndürür; izinli alanlar korunur. data hiç yoksa iletişim bilgisi yoktur.
 */
export function shopifyContact(reply: unknown): unknown {
  return bag(reply) ? pick(bag(reply), "order") ?? null : null;
}

/** Panel satırının kanaldaki paket anahtarı: Hepsiburada satırında [sipariş, paket, para birimi] içindeki paket numarası. */
export function channelPackageKey(order: Pick<Order, "channel" | "id">): string {
  if (order.channel !== "hepsiburada") return order.id;
  try {
    const key: unknown = JSON.parse(order.id);
    return Array.isArray(key) && typeof key[1] === "string" ? key[1] : order.id;
  } catch { return order.id; }
}

/**
 * Ticari dökümdeki satıcı giderleri ve net kârın kapsamı. Kanalın sipariş toplamı bir paket kümesini kapsar;
 * panel bu kümenin tamamını aynı para birimiyle içeriyorsa giderler sipariş geneli için toplanır. Aksi halde
 * (eksik paket, fazladan paket, farklı para birimi, kanal isteği başarısız veya bekleniyor) yalnızca seçilen
 * paketin değerleri paket kapsamıyla gösterilir.
 */
export function chargeScope<T extends Order>(selected: T, siblings: T[], detail: OrderDetailData | null): {kind: "order" | "package"; parts: T[]} {
  if (selected.channel === "manual" || selected.channel === "shopify") return {kind: "order", parts: [selected]};
  if (!detail || !detail.scopeIds.length) return {kind: "package", parts: [selected]};
  const same = siblings.filter(o => o.channel === selected.channel && o.account === selected.account && o.number === selected.number);
  const panel = new Set(same.map(channelPackageKey)), channel = new Set(detail.scopeIds);
  const covered = same.includes(selected) && panel.size === same.length && panel.size === channel.size && [...channel].every(id => panel.has(id));
  return covered && same.every(o => o.currency === detail.currency) ? {kind: "order", parts: same} : {kind: "package", parts: [selected]};
}

export type MoneyPart = { order: Order; profit?: OrderProfit; charges?: OrderCharges };
export type MoneySummary = {
  /** Kanal ayrıntısı varsa veya kanal sipariş düzeyindeyse "Sipariş toplamı"; yoksa liste özetindeki "Bu paketin tutarı". */
  totalLabel: "Sipariş toplamı" | "Bu paketin tutarı";
  /** Kuruş; null ise "Eksik veri". Kanal toplamı bilinmiyorsa liste tutarına düşülmez. */
  total: number | null;
  currency: string;
  /** Kanal toplamının kapsadığı paket sayısı. */
  totalPackages: number;
  scope: "order" | "package";
  scopeLabel: string;
  charges?: OrderCharges;
  profit?: OrderProfit;
  note: string | null;
};
const perPackageChannels = new Set(["trendyol", "n11", "hepsiburada"]);

/**
 * Ticari dökümün tutar, kapsam ve gider satırları. Sipariş toplamı ile satıcı giderleri ve net kâr her zaman
 * aynı kapsamı anlatır: kanal ayrıntısı geldiyse toplam yalnızca kanaldan gelir (bilinmiyorsa eksik veri);
 * kanal ayrıntısı yoksa paket bazlı kanallarda liste özetindeki seçili paketin tutarı ve aynı paketin giderleri gösterilir.
 */
export function orderMoneySummary(order: Order, parts: MoneyPart[], detail: OrderDetailData | null): MoneySummary {
  const perPackage = perPackageChannels.has(order.channel);
  const infos = parts.some(part => part.order === order) ? parts : [{order}];
  const scope = chargeScope(order, infos.map(part => part.order), detail);
  const whole = combineOrderParts(infos.filter(part => scope.parts.includes(part.order))
    .map(part => ({currency: part.order.currency, profit: part.profit, charges: part.charges})));
  const fromChannel = !!detail;
  const listAmount = order.amount === null || !Number.isFinite(order.amount) ? null : minor(order.amount);
  const totalPackages = detail?.scopeIds.length ?? 0;
  const own = channelPackageKey(order).replace(/^gid:\/\/shopify\/\w+\//, "");
  const scopeLabel = scope.kind === "order"
    ? scope.parts.length > 1 ? "Sipariş geneli · " + scope.parts.length + " paket" : "Sipariş geneli"
    : "Yalnızca bu paket" + (own ? " · " + own : "");
  const note = scope.kind !== "package" || !perPackage ? null
    : fromChannel && totalPackages > 1
      ? "Sipariş toplamı kanaldaki " + totalPackages + " paketi kapsıyor. Panelde bu paketlerin tamamı aynı para birimiyle doğrulanamadığı için satıcı giderleri ve net kâr yalnızca seçilen paket için gösteriliyor."
      : !fromChannel ? "Kanal ayrıntısı alınamadığı için tutarlar yalnızca seçilen paketi kapsıyor." : null;
  return {
    totalLabel: fromChannel || !perPackage ? "Sipariş toplamı" : "Bu paketin tutarı",
    total: fromChannel ? detail.totals.total : listAmount,
    currency: detail?.currency || order.currency,
    totalPackages, scope: scope.kind, scopeLabel, charges: whole.charges, profit: whole.profit, note,
  };
}
