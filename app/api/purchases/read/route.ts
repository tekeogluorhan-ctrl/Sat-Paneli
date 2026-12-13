import { getChatGPTUser } from "@/app/chatgpt-auth";
import { PanelError } from "@/lib/commerce/provider-http";
import { readPurchaseDocument } from "@/lib/commerce/purchase-reader";
import { isUuid } from "@/lib/commerce/purchase-store";

// PDF'den taslak önerisi (#114): yalnız öneri döner; taslak, stok ve fatura satırı değişmez. Oturum ve fatura sahipliği denetlenir.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});

/** POST /api/purchases/read?id= */
export async function POST(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: "Faturayı okumak için oturum açın."}, 401);
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  const id = new URL(request.url).searchParams.get("id");
  if (!isUuid(id)) return json({error: "Fatura seçimi geçersiz."}, 400);
  try { return json({read: await readPurchaseDocument(user.userId, id)}); }
  catch (e) { return e instanceof PanelError ? json({error: e.message}, e.status) : json({error: "Fatura okunamadı. Alanları elle doldurabilirsiniz."}, 502); }
}
