import { authorize } from "@/app/access";
import { needs } from "@/lib/commerce/access";
import { maxPdfBytes, pdfType } from "@/lib/commerce/fulfillment";
import { readFulfillment, readInvoiceFile, saveInvoiceFile } from "@/lib/commerce/fulfillment-store";
import { fulfillmentFileQuery, fulfillmentFileTarget } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";

// Fatura PDF'i (#104): özel R2 nesnesi. Her erişimde oturum ve sipariş sahipliği doğrulanır; yanıt önbelleğe alınmaz ve
// kalıcı açık bağlantı üretilmez.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
}});
const fail = (e: unknown, fallback: string) => e instanceof PanelError ? json({error: e.message}, e.status) : json({error: fallback}, 503);

/** GET /api/fulfillment/file?channel=&account=&order= → PDF (tarayıcıda açılır). */
export async function GET(request: Request) {
  const auth=await authorize(needs.fulfillment.read);
  if(auth.kind==="anon")return json({error: "Faturayı açmak için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  const input = fulfillmentFileTarget.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return json({error: "Sipariş seçimi geçersiz."}, 400);
  try {
    const file = await readInvoiceFile(auth.access.owner, input.data);
    return new Response(file.body, {headers: {
      "Content-Type": pdfType, "Content-Length": String(file.size),
      "Content-Disposition": "inline; filename=\"fatura.pdf\"; filename*=UTF-8''" + encodeURIComponent(file.name),
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    }});
  } catch (e) { return fail(e, "Belge açılamadı. Biraz sonra yeniden deneyin."); }
}

/** POST /api/fulfillment/file?channel=&account=&order=&revision=&name= ; gövde: PDF baytları (application/pdf). */
export async function POST(request: Request) {
  const auth=await authorize(needs.fulfillment.save);
  if(auth.kind==="anon")return json({error: "Fatura yüklemek için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== pdfType) return json({error: "Yalnız PDF fatura yüklenebilir."}, 415);
  if (Number(request.headers.get("content-length")) > maxPdfBytes) return json({error: "PDF en fazla 5 MB olabilir."}, 413);
  const input = fulfillmentFileQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return json({error: "Sipariş seçimi geçersiz."}, 400);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch { return json({error: "Dosya okunamadı."}, 400); }
  if (bytes.length > maxPdfBytes) return json({error: "PDF en fazla 5 MB olabilir."}, 413);
  const {revision, name, ...target} = input.data;
  try {
    await saveInvoiceFile(auth.access.owner, target, revision || null, name ?? "fatura.pdf", bytes);
    return json(await readFulfillment(auth.access.owner));
  } catch (e) { return fail(e, "Belge kaydedilemedi; önceki belge korunuyor. Yeniden deneyin."); }
}
