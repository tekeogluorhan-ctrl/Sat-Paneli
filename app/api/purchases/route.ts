import type { z } from "zod";
import { authorize, forbidden, ledgerRead } from "@/app/access";
import { allows, needs, permits } from "@/lib/commerce/access";
import { purchaseCommand } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";
import { purchasePlatforms, type PurchasePlatform } from "@/lib/commerce/purchase";
import {
  acceptRead, checkPurchase, deleteDraft, isUuid, listPurchases, postPurchase, PurchaseBlocked, purchaseHistory, readPurchase, readSuppliers, saveDraft,
  saveSupplier, searchProducts,
} from "@/lib/commerce/purchase-store";
import { triggerStockSync } from "@/lib/commerce/stock-sync";
import { readTermChanges, setInvoiceTerms } from "@/lib/commerce/payables-store";

// Satın alma (#114): her çağrıda oturum sahibine sınırlı. Yanıtlar özel ve önbelleksizdir.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
const fail = (e: unknown, fallback: string) => e instanceof PurchaseBlocked ? json({error: e.message, check: e.check}, e.status)
  : e instanceof PanelError ? json({error: e.message}, e.status) : json({error: fallback}, 503);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const date = (v: string | null) => v && datePattern.test(v) ? v : undefined;

/**
 * GET: `?search=<metin>&offset=` ürün arama (ilk 20); `?id=` fatura; `?check=` kontrol/önizleme; `?history=1&product=&q=&from=&to=&offset=`
 * alış geçmişi; aksi halde fatura listesi (`status`, `supplier`, `platform`, `from`, `to`, `q`) ve satıcılar.
 */
export async function GET(request: Request) {
  const auth=await authorize();
  if(auth.kind==="anon")return json({error: "Satın almaları görmek için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  const p = new URL(request.url).searchParams, owner = auth.access.owner;
  // #127: ürün araması ve alış geçmişi Ürünler'den de açılır; fatura listesi, fatura ve kontrol yalnız Satın alma.
  if (!permits(auth.access, p.get("search") !== null ? needs.purchases.search : p.get("history") !== null && p.get("id") === null && p.get("check") === null
    ? needs.purchases.history : needs.purchases.read)) return forbidden();
  try {
    const search = p.get("search");
    if (search !== null) {
      const offset = Number(p.get("offset") ?? 0);
      if (search.length > 100 || !Number.isSafeInteger(offset) || offset < 0) return json({error: "Arama geçersiz."}, 400);
      return json(await ledgerRead(auth.access, () => searchProducts(owner, search, offset)));
    }
    const id = p.get("id"), check = p.get("check");
    if (id !== null) {
      if (!isUuid(id)) return json({error: "Fatura seçimi geçersiz."}, 400);
      const purchase = await readPurchase(owner, id);
      return purchase ? json({purchase, suppliers: await readSuppliers(owner), terms: await readTermChanges(owner, id)}) : json({error: "Fatura bulunamadı."}, 404);
    }
    if (check !== null) {
      if (!isUuid(check)) return json({error: "Fatura seçimi geçersiz."}, 400);
      return json({check: await ledgerRead(auth.access, () => checkPurchase(owner, check))});
    }
    const q = p.get("q")?.slice(0, 100) || undefined, from = date(p.get("from")), to = date(p.get("to"));
    const supplier = p.get("supplier"), supplierId = isUuid(supplier) ? supplier : undefined;
    if (p.get("history") !== null) {
      const product = p.get("product"), offset = Number(p.get("offset") ?? 0);
      if ((product !== null && !isUuid(product)) || !Number.isSafeInteger(offset) || offset < 0) return json({error: "Filtre geçersiz."}, 400);
      return json(await purchaseHistory(owner, {productId: product ?? undefined, supplierId, from, to, q, offset}));
    }
    const status = p.get("status"), platform = p.get("platform");
    return json({
      invoices: await listPurchases(owner, {status: status === "draft" || status === "posted" ? status : undefined, supplierId, from, to, q,
        platform: purchasePlatforms.includes(platform as PurchasePlatform) ? platform as PurchasePlatform : undefined}),
      suppliers: await readSuppliers(owner),
    });
  } catch (e) { return fail(e, "Satın alma kayıtları yüklenemedi."); }
}

export async function POST(request: Request) {
  const auth=await authorize(needs.purchases.save);
  if(auth.kind==="anon")return json({error: "Satın alma kaydetmek için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  const limit = 400_000;
  if (Number(request.headers.get("content-length")) > limit) return json({error: "Fatura formu çok büyük."}, 413);
  let input: z.infer<typeof purchaseCommand>;
  try {
    const raw = await request.text();
    if (raw.length > limit) return json({error: "Fatura formu çok büyük."}, 413);
    input = purchaseCommand.parse(JSON.parse(raw));
  } catch { return json({error: "Fatura bilgileri geçersiz. Tarih, tutar, adet ve kodları kontrol edin."}, 400); }
  // #148: faturayla ödeme mevcut cari ödeme yetkisini ister.
  const owner = auth.access.owner, canPay = allows(auth.access, "cari", "write");
  try {
    if (input.action === "save-supplier") return json({supplier: await saveSupplier(owner, input.id, input.name, input.taxNo), suppliers: await readSuppliers(owner)});
    if (input.action === "delete-draft") { await deleteDraft(owner, input.id, input.revision); return json({deleted: input.id}); }
    if (input.action === "accept-read") {
      await acceptRead(owner, input.id, input.revision, input.fingerprint);
      return json({purchase: await readPurchase(owner, input.id), check: await checkPurchase(owner, input.id)});
    }
    // #137: işlenmiş faturanın ödenecek toplamı/vadesi; kim ve neden izlenebilir kayıtta.
    if (input.action === "set-terms") {
      await setInvoiceTerms(owner, auth.access.actor.email, input);
      return json({purchase: await readPurchase(owner, input.id), terms: await readTermChanges(owner, input.id)});
    }
    if (input.action === "save-draft") {
      await saveDraft(owner, input.draft, canPay);
      return json({purchase: await readPurchase(owner, input.draft.id)});
    }
    const {repeated} = await postPurchase(owner, input.id, input.revision, input.stock, input.acknowledge, {actor: auth.access.actor.email, canPay});
    // Mağaza stok eşitlemesi yerel onaydan sonra mevcut akışla tetiklenir.
    if (!repeated) triggerStockSync(owner);
    return json({check: await checkPurchase(owner, input.id), repeated});
  } catch (e) { return fail(e, "Satın alma kaydedilemedi. Biraz sonra yeniden deneyin."); }
}
