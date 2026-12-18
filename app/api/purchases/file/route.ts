import { authorize } from "@/app/access";
import { needs } from "@/lib/commerce/access";
import { maxPdfBytes, pdfType } from "@/lib/commerce/fulfillment";
import { purchaseFileQuery } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";
import { isUuid, readPurchase, readPurchaseFile, savePurchaseFile } from "@/lib/commerce/purchase-store";

// Satın alma belgeleri (#114): fatura ve irsaliye PDF'i özel R2'de. Her erişimde oturum ve fatura sahipliği doğrulanır;
// kalıcı açık bağlantı üretilmez, yanıt önbelleğe alınmaz.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
const fail = (e: unknown, fallback: string) => e instanceof PanelError ? json({error: e.message}, e.status) : json({error: fallback}, 503);

/** GET /api/purchases/file?id=&kind=invoice|waybill → PDF. */
export async function GET(request: Request) {
  const auth=await authorize(needs.purchases.read);
  if(auth.kind==="anon")return json({error: "Belgeyi açmak için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  const p = new URL(request.url).searchParams, id = p.get("id"), kind = p.get("kind");
  if (!isUuid(id) || (kind !== "invoice" && kind !== "waybill")) return json({error: "Belge seçimi geçersiz."}, 400);
  try {
    const file = await readPurchaseFile(auth.access.owner, id, kind);
    return new Response(file.body, {headers: {
      "Content-Type": pdfType, "Content-Length": String(file.size),
      "Content-Disposition": "inline; filename=\"belge.pdf\"; filename*=UTF-8''" + encodeURIComponent(file.name),
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    }});
  } catch (e) { return fail(e, "Belge açılamadı. Biraz sonra yeniden deneyin."); }
}

/** POST /api/purchases/file?id=&kind=&revision=&name= ; gövde: PDF baytları. Yanıt güncel faturadır. */
export async function POST(request: Request) {
  const auth=await authorize(needs.purchases.save);
  if(auth.kind==="anon")return json({error: "Belge yüklemek için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== pdfType) return json({error: "Yalnız PDF belge yüklenebilir."}, 415);
  if (Number(request.headers.get("content-length")) > maxPdfBytes) return json({error: "PDF en fazla 5 MB olabilir."}, 413);
  const input = purchaseFileQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return json({error: "Belge seçimi geçersiz."}, 400);
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await request.arrayBuffer()); } catch { return json({error: "Dosya okunamadı."}, 400); }
  if (bytes.length > maxPdfBytes) return json({error: "PDF en fazla 5 MB olabilir."}, 413);
  try {
    await savePurchaseFile(auth.access.owner, input.data.id, input.data.kind, input.data.revision, input.data.name ?? "belge.pdf", bytes);
    return json({purchase: await readPurchase(auth.access.owner, input.data.id)});
  } catch (e) { return fail(e, "Belge kaydedilemedi; önceki belge korunuyor. Yeniden deneyin."); }
}
