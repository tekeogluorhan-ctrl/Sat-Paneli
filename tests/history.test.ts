// Kalıcı sipariş geçmişi birleştirmesi (#52, inceleme 7579040753): sınır tekilleştirme ve sıralamadan sonra uygulanır;
// son aktarım, migration sonrası ilk yenilemeden önce de kapsam penceresi sayılır.
import assert from "node:assert/strict";
import { test } from "node:test";
import { historyLimit, mergeHistory, type HistoryWindow } from "../lib/commerce/history-store";
import { periodCoverage, periodOf } from "../lib/commerce/insights";
import { day, type Connected, type Order } from "../lib/commerce/model";

const now = Date.parse("2026-12-05T15:00:00+03:00");
const order = (id: string, at: number): Order =>
  ({id, number: id, channel: "trendyol", at, status: "delivered", currency: "TRY", raw: "", amount: 100, title: "", sku: "A"} as Order);
const store = (orders: Order[], syncedAt = now, partial = false): Connected =>
  ({channel: "trendyol", label: "TY", orders, products: [], partial, syncedAt, revision: "r", error: null});
const row = (o: Order) => ({channel: "trendyol" as const, account: "TY", payload: JSON.stringify(o)});
const range = [now - 400 * day, now + day] as const;

test("#52 inceleme: 5.000 arşiv + 1 yeni paket → 5.000 paket, yeni paket korunur, partial", () => {
  const archive = Array.from({length: historyLimit}, (_, i) => order("a" + i, now - day - i * 1000));
  const fresh = order("yeni", now - 1000);
  const result = mergeHistory(archive.map(row), [], [store([fresh])], ...range, false);
  assert.equal(result.orders.length, historyLimit);
  assert.equal(result.orders[0].id, "yeni");
  assert.equal(result.partial, true);
});

test("#52 inceleme: son aktarımdaki tekrar paket sınırı artırmaz, son hâli kullanılır", () => {
  const archive = Array.from({length: historyLimit}, (_, i) => order("a" + i, now - day - i * 1000));
  const again = {...archive[0], status: "returned"} as Order;
  const result = mergeHistory(archive.map(row), [], [store([again])], ...range, false);
  assert.equal(result.orders.length, historyLimit);
  assert.equal(result.partial, false);
  assert.equal(result.orders.find(o => o.id === "a0")?.status, "returned");
});

test("#52 inceleme: arşiv okuması kesildiyse tekilleştirme sonrası azalsa da partial", () => {
  const archive = Array.from({length: 3}, (_, i) => order("a" + i, now - day - i));
  assert.equal(mergeHistory(archive.map(row), [], [store([])], ...range, true).partial, true);
});

test("#52 inceleme: migration sonrası, ilk yenilemeden önce son aktarımın 14 günü kapsamda; bağlı olmayan mağaza yok sayılır", () => {
  const syncedAt = now - 3_600_000;
  const recent = order("s1", now - 2 * day);
  const other: HistoryWindow = {channel: "hepsiburada", account: "Eski", syncedAt, from: syncedAt - 14 * day, partial: false};
  const result = mergeHistory([], [other], [store([recent], syncedAt)], ...range, false);
  assert.deepEqual(result.orders.map(o => o.id), ["s1"]);
  assert.equal(result.windows.length, 1);
  const last7 = periodOf("2026-11-29", "2026-12-05");
  const coverage = periodCoverage(last7, [{channel: "trendyol", label: "TY"}], result.windows, now);
  assert.equal(coverage.status, "full");
  assert.equal(periodCoverage(periodOf("2026-10-01", "2026-10-31"), [{channel: "trendyol", label: "TY"}], result.windows, now).status, "none");
  // Kısmi son aktarım kapsamı "sınırlı" işaretler.
  const limited = mergeHistory([], [], [store([recent], syncedAt, true)], ...range, false);
  assert.equal(periodCoverage(last7, [{channel: "trendyol", label: "TY"}], limited.windows, now).limited, true);
});

import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import { archiveOrders, ordersPartial } from "../lib/commerce/history-store";

test("#52 inceleme 7580734923: partial:false + stockOrdersPartial:true → arşiv penceresi ve son aktarım penceresi kısmi", () => {
  // Ortak kural; bayrağı olmayan eski anlık görüntüde yalnız genel partial.
  assert.equal(ordersPartial({partial: false, stockOrdersPartial: true}), true);
  assert.equal(ordersPartial({partial: false, stockOrdersPartial: false}), false);
  assert.equal(ordersPartial({partial: false}), false, "eski anlık görüntü");
  assert.equal(ordersPartial({partial: true}), true, "eski anlık görüntü, genel kısmi");

  // Arşive yazma: pencere satırının partial değeri 1 (D1'e bağlanmadan yalnız SQL üretilir).
  const db = drizzle({} as never, {schema}) as never;
  const windowParams = (snapshot: {orders: Order[]; partial: boolean; stockOrdersPartial?: boolean}) => {
    const statements = archiveOrders(db, "u1", "n11", "N11", "r", snapshot, now) as {toSQL(): {sql: string; params: unknown[]}}[];
    const window = statements.at(-1)!.toSQL();
    assert.match(window.sql, /order_history_windows/);
    return window.params;
  };
  const partialAt = (params: unknown[]) => params[5];
  assert.equal(partialAt(windowParams({orders: [order("n1", now - day)], partial: false, stockOrdersPartial: true})), 1);
  assert.equal(partialAt(windowParams({orders: [order("n1", now - day)], partial: false, stockOrdersPartial: false})), 0);
  assert.equal(partialAt(windowParams({orders: [], partial: false})), 0, "eski anlık görüntü tam kalır");
  assert.equal(partialAt(windowParams({orders: [], partial: true})), 1);

  // Yanıta eklenen son aktarım penceresi de kısmi; arşivden okunan kısmi pencere korunur.
  const n11 = {...store([order("n1", now - day)]), stockOrdersPartial: true};
  const stored: HistoryWindow = {channel: "trendyol", account: "TY", syncedAt: now - 20 * day, from: now - 33 * day, partial: true};
  const result = mergeHistory([], [stored], [n11], ...range, false);
  assert.deepEqual(result.windows.map(w => w.partial), [true, true]);
  // Stok planı bu pencereyi doğrulanmış sayamaz: kapsam sınırlı.
  assert.equal(periodCoverage(periodOf("2026-11-28", "2026-12-04"), [n11], result.windows, now).limited, true);
  assert.equal(mergeHistory([], [], [store([order("n1", now - day)])], ...range, false).windows[0].partial, false, "bayraksız aktarım tam");
});
