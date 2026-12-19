// #127 inceleme 7852694611: alan seçimi saf fonksiyonları. Piyasa Analizi gibi maliyet göstermeyen sekmede kart maliyetsiz;
// Yönetim/Genel bakış yetkisi olmayan üyenin sipariş geçmişi talep girdisine daraltılır ve stok planı aynı satış adedini bulur.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fullPermissions, noPermissions, type Permissions } from "../lib/commerce/access";
import { demandOrders, filterDirect, fullHistory, publicCard } from "../lib/commerce/access-filter";
import type { DirectPanel, DirectProduct } from "../lib/commerce/direct-sale";
import { stockCoverage } from "../lib/commerce/insights";
import type { Shipment } from "../lib/commerce/management";
import { salesLineReport } from "../lib/commerce/sales-lines";

const member = (p: Partial<Permissions>) => ({role: "member" as const, permissions: {...noPermissions(), ...p}});
const card: DirectProduct = {id: "c1", channel: "manual", account: "İşletme stoğu", currency: "TRY", sku: "EKIP-1", name: "Kupa", barcode: "869",
  revision: "r1", countedAt: 1, quantity: 15, shortage: 0, price: 150, unitCost: 10000, replacementCost: 9876, replacementAt: 5, leadDays: 7,
  tolerance: {lowerBp: 100, upperBp: 200, revision: "t"}, pack: null,
  stock: {value: "150000", costState: "known", revision: "s1", cutoverAt: null, valuedSince: null, legacyOpening: false}};
const panel: DirectPanel = {products: [card], orders: [], deductions: {}, storeStock: {}};

test("#127: Piyasa Analizi/Doğrudan satış kartı maliyetsiz; maliyet sekmesi açıksa tam; sahip değişmez", () => {
  const safe = filterDirect(member({piyasa: "view"}), panel).products[0];
  assert.deepEqual(Object.keys(safe).sort(), ["account", "barcode", "channel", "countedAt", "currency", "id", "name", "pack", "price", "quantity", "revision",
    "shortage", "sku", "unitCost"].sort());
  assert.equal(safe.unitCost, null);
  assert.ok(!JSON.stringify(safe).includes("150000") && !JSON.stringify(safe).includes("9876"));
  assert.deepEqual(filterDirect(member({"dogrudan-satis": "write"}), panel).products[0], publicCard(card));
  for (const s of ["urunler", "satin-alma", "karlilik", "yonetim", "ozet"] as const)
    assert.equal(filterDirect(member({[s]: "view"}), panel).products[0], card, s + " maliyeti görür");
  assert.equal(filterDirect({role: "owner", permissions: fullPermissions()}, panel), panel);
});

test("#127: Ürünler'in talep geçmişi tutarsız; stok planı aynı satış adedini hesaplar", () => {
  const now = Date.UTC(2026, 11, 18, 9);
  const order = (id: string, at: number, units: number, status: Shipment["status"] = "delivered"): Shipment => ({id, number: id, channel: "trendyol",
    account: "5127", at, status, amount: 500 * units, currency: "TRY", raw: status, title: "Kupa", sku: "EKIP-1", parcel: "P" + id, invoiceNumber: "F" + id,
    lines: [{id: id + "-l", name: "Kupa", sku: "EKIP-1", currency: "TRY", ordered: units, units, sales: 500 * units, shippedValue: 500 * units,
      category: {id: "KUPA", name: "Kupa"}}]});
  const full = [order("a", now - 3 * 86_400_000, 2), order("b", now - 5 * 86_400_000, 3), order("c", now - 6 * 86_400_000, 4, "cancelled"),
    order("d", now - 2 * 86_400_000, 1, "pending")];
  const demand = demandOrders(full);
  const text = JSON.stringify(demand);
  assert.ok(!text.includes("500") && !text.includes("invoiceNumber") && !text.includes("parcel") && !text.includes("category"), text);
  assert.deepEqual(demand.map(o => [o.id, o.status, o.lines?.[0].units, o.lines?.[0].sku]), full.map(o => [o.id, o.status, o.lines?.[0].units, "EKIP-1"]));
  const coverage = (orders: Shipment[]) => stockCoverage({rows: salesLineReport({shipments: orders, products: [], entries: [], commission: () => undefined}).rows,
    cards: [{id: "c1", sku: "EKIP-1", name: "Kupa", quantity: 15, unitCost: null}], stores: [{channel: "trendyol", label: "5127"}],
    windows: [{channel: "trendyol", account: "5127", from: now - 40 * 86_400_000, syncedAt: now, partial: false}], now});
  const a = coverage(full).items[0], b = coverage(demand).items[0];
  assert.deepEqual([b.units, b.unknown, b.daily, b.remaining], [a.units, a.unknown, a.daily, a.remaining]);
  assert.equal(b.units, 5, "teslim edilen 2 + 3; iptal ve onay bekleyen sayılmaz");
  assert.equal(fullHistory(member({urunler: "write", siparisler: "view"})), false);
  assert.equal(fullHistory(member({yonetim: "view"})), true);
  assert.equal(fullHistory(member({ozet: "view"})), true);
});
