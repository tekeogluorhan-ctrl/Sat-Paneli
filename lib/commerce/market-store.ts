// Satış fiyatları (#98): kullanıcıya ait piyasa özeti deposu. Her sorgu doğrulanmış oturum sahibine göre sınırlanır.
// Ham sağlayıcı yanıtı, arama metni, anahtar veya kişisel veri yazılmaz; yalnız `marketCheckOf` özeti (arındırılmış satıcı
// adı ve ürün bağlantısıyla) ve aynı kontrolün teklif detayları (#100; satıcı, ürün bedeli, kargo, toplam, bağlantı) saklanır.
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { directProducts, marketChecks } from "@/db/schema";
import { storedOffers, type MarketCheck } from "./profit";

type Row = typeof marketChecks.$inferSelect;
const toCheck = (r: Row): MarketCheck => ({productId: r.productId, status: r.status, checkedAt: r.checkedAt,
  total: r.totalMinor, price: r.priceMinor, shipping: r.shippingMinor, seller: r.seller, link: r.link, note: r.note,
  // #100: aynı kontrolün teklif detayları; sütun eklenmeden önce yazılmış kayıtta null.
  offers: storedOffers(r.offers), checkRevision: r.startedAt});

/** Oturum sahibinin hâlâ var olan fiziki kartlarına ait bütün özetler (toplu okuma; sağlayıcıya istek yok). */
export async function readMarketChecks(owner: string): Promise<MarketCheck[]> {
  const rows = await getDb().select({check: marketChecks}).from(marketChecks)
    .innerJoin(directProducts, and(eq(directProducts.owner, marketChecks.owner), eq(directProducts.id, marketChecks.productId)))
    .where(eq(marketChecks.owner, owner)).all();
  return rows.map(r => toCheck(r.check));
}

export async function readMarketCheck(owner: string, productId: string): Promise<MarketCheck | null> {
  const row = await getDb().select().from(marketChecks).where(and(eq(marketChecks.owner, owner), eq(marketChecks.productId, productId))).get();
  return row ? toCheck(row) : null;
}

/** Oturum sahibinin fiziki kartı (sorgu ve doğrulama için); başkasının kartı bulunmaz. */
export async function readCard(owner: string, id: string) {
  return await getDb().select({id: directProducts.id, name: directProducts.name, barcode: directProducts.barcode}).from(directProducts)
    .where(and(eq(directProducts.owner, owner), eq(directProducts.id, id))).get() ?? null;
}

/**
 * Özeti yazar ve saklanan güncel özeti döner. Tek ifade: kart oturum sahibinde yoksa yazmaz; bu istek kayıttaki kontrolden
 * önce başladıysa (`startedAt`, sunucunun isteği aldığı an) üzerine yazmaz. Böylece geciken eski yanıt yeni sonucu ezmez.
 */
export async function saveMarketCheck(owner: string, startedAt: number, c: MarketCheck): Promise<MarketCheck | null> {
  await getDb().run(sql`
    INSERT INTO market_checks (owner,physical_product_id,status,started_at,checked_at,total_minor,price_minor,shipping_minor,seller,link,note,offers)
    SELECT ${owner},${c.productId},${c.status},${startedAt},${c.checkedAt},${c.total},${c.price},${c.shipping},${c.seller},${c.link},${c.note},${JSON.stringify(c.offers ?? [])}
    WHERE EXISTS (SELECT 1 FROM direct_products WHERE owner=${owner} AND id=${c.productId})
    ON CONFLICT(owner,physical_product_id) DO UPDATE SET status=excluded.status,started_at=excluded.started_at,
      checked_at=excluded.checked_at,total_minor=excluded.total_minor,price_minor=excluded.price_minor,
      shipping_minor=excluded.shipping_minor,seller=excluded.seller,link=excluded.link,note=excluded.note,offers=excluded.offers
    WHERE excluded.started_at>market_checks.started_at
  `);
  return readMarketCheck(owner, c.productId);
}
