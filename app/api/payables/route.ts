import type { z } from "zod";
import { authorize } from "@/app/access";
import { allows, needs } from "@/lib/commerce/access";
import { istanbulDate } from "@/lib/commerce/management";
import { payableCommand } from "@/lib/commerce/panel-commands";
import { addSupplier, readPayables, recordPayment, recordReturn, readSupplierHistory, reversePayment, reverseReturn, saveCard } from "@/lib/commerce/payables-store";
import { PanelError } from "@/lib/commerce/provider-http";
import { isUuid } from "@/lib/commerce/purchase-store";
import { parseHistoryFilter } from "@/lib/commerce/supplier-history";

// Cari İşlemler (#137): her çağrıda doğrulanmış çalışma alanına sınırlı. Yanıtlar özel ve önbelleksizdir.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
const fail = (e: unknown, fallback: string) => e instanceof PanelError ? json({error: e.message}, e.status) : json({error: fallback}, 503);

/**
 * GET: satıcı cari hesapları (kart, para birimi başına toplamlar, faturalar, ödeme geçmişi) ve bugünün tarihi.
 * `?history=<satıcı>` (#138): o satıcının alış ve ödeme geçmişi; `from`, `to`, `product`, `invoice`, `method`, `state`, `offset` veya
 * bütün sonuç için `all=1` (CSV).
 */
export async function GET(request: Request) {
  const auth = await authorize(needs.payables.read);
  if (auth.kind === "anon") return json({error: "Cari hesapları görmek için oturum açın."}, 401);
  if (auth.kind === "denied") return auth.response;
  const today = istanbulDate(Date.now()), query = new URL(request.url).searchParams, supplier = query.get("history");
  if (supplier !== null) {
    const filter = parseHistoryFilter(key => query.get(key)), offset = Number(query.get("offset") ?? 0);
    if (!isUuid(supplier) || !filter || !Number.isSafeInteger(offset) || offset < 0) return json({error: "Geçmiş filtresi geçersiz."}, 400);
    try { return json({history: await readSupplierHistory(auth.access.owner, supplier, filter, query.get("all") === "1" ? null : offset, today, allows(auth.access, "satin-alma"))}); }
    catch (e) { return fail(e, "Alış ve ödeme geçmişi yüklenemedi."); }
  }
  try { return json({accounts: await readPayables(auth.access.owner, today, allows(auth.access, "satin-alma")), today}); }
  catch (e) { return fail(e, "Cari hesaplar yüklenemedi."); }
}

export async function POST(request: Request) {
  const auth = await authorize(needs.payables.save);
  if (auth.kind === "anon") return json({error: "Cari kayıt için oturum açın."}, 401);
  if (auth.kind === "denied") return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  const limit = 40_000;
  if (Number(request.headers.get("content-length")) > limit) return json({error: "Form çok büyük."}, 413);
  let input: z.infer<typeof payableCommand>;
  try {
    const raw = await request.text();
    if (raw.length > limit) return json({error: "Form çok büyük."}, 413);
    input = payableCommand.parse(JSON.parse(raw));
  } catch { return json({error: "Cari bilgileri geçersiz. Tarih, tutar, yöntem ve e-postayı kontrol edin."}, 400); }
  const {owner, actor} = auth.access, today = istanbulDate(Date.now());
  try {
    let repeated: boolean | undefined;
    if (input.action === "save-card") await saveCard(owner, input);
    else if (input.action === "pay") repeated = (await recordPayment(owner, actor.email, input, today)).repeated;
    else if (input.action === "add-supplier") repeated = (await addSupplier(owner, input)).repeated;
    else if (input.action === "return") repeated = (await recordReturn(owner, actor.email, input, today)).repeated;
    else if (input.action === "reverse-return") repeated = (await reverseReturn(owner, actor.email, input.id, input.entry, input.reason, today)).repeated;
    else repeated = (await reversePayment(owner, actor.email, input.id, input.payment, input.reason, today)).repeated;
    return json({accounts: await readPayables(owner, today, allows(auth.access, "satin-alma")), today, repeated});
  } catch (e) { return fail(e, "Cari kayıt yapılamadı. Biraz sonra yeniden deneyin."); }
}
