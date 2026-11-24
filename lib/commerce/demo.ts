import { type Channel, type Snapshot, type Order, type Product, type Status, day, startOfDay } from "./model";

const items: [string,string,number,number,number][] = [
  ["Keten masa örtüsü · Kum","EV-104",849,24,24],
  ["Taş seramik kupa · Adaçayı","EV-207",369,4,12],
  ["Meşe servis tahtası","MT-132",695,18,18],
  ["Pamuklu koltuk şalı · Tarçın","EV-316",1190,22,22],
  ["El yapımı cam sürahi","MT-218",925,14,14],
  ["Çizgili yastık kılıfı","EV-231",459,8,6],
  ["Kahve demleme seti","MT-306",1540,12,12],
  ["Hasır ekmek sepeti","MT-411",595,5,5],
  ["Amber kokulu mum","EV-405",465,32,32],
  ["Emaye sütlük · Fildişi","MT-116",720,0,3],
  ["Bambu düzenleyici","EV-502",535,38,38],
  ["Keten peçete · İkili set","EV-118",329,26,26],
];
const quantities = [19, 16, 22, 15, 11, 14, 9, 15, 13, 17, 9, 12, 15, 10];
export function demoData(now: number): Snapshot {
  const products: Product[] = [];
  for (const [name, sku, price, ty, sh] of items) {
    for (const channel of ["trendyol","shopify"] as Channel[]) {
      products.push({ id: channel + "-" + sku, channel, name, sku, quantity: channel === "trendyol" ? ty : sh, price, currency: "TRY" });
    }
  }
  const orders: Order[] = [];
  const today = startOfDay(now);
  for (let d = 0; d < 14; d++) {
    const window = d === 0 ? Math.max(1, now - today) : 19 * 3600000;
    const base = d === 0 ? today : today - d * day + 4 * 3600000;
    for (let j = 0; j < quantities[d]; j++) {
      const index = d * 29 + j;
      const channel: Channel = ((j * 3 + d) % 8 < 5) ? "trendyol" : "shopify";
      const [title, sku, price] = items[(j * 5 + d * 3) % items.length];
      let status: Status = d < 2 ? (["new","preparing","shipped","preparing"] as Status[])[j % 4] : d < 4 ? "shipped" : "delivered";
      if (index % 31 === 19) status = "cancelled";
      if (index % 47 === 13 && d > 3) status = "returned";
      const number = channel === "trendyol" ? String(74813265 - index) : "#" + (10499 - index);
      orders.push({ id: channel + "-" + index, number, channel, at: Math.floor(base + window * (j + 0.5) / quantities[d]),
        amount: price * (index % 5 === 0 ? 2 : 1), currency: "TRY", status, raw: "", title, sku });
    }
  }
  return { products, orders: orders.sort((a,b) => b.at - a.at), partial: false };
}
