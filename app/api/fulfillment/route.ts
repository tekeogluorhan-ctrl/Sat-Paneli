import type { z } from "zod";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { readFulfillment, removePackage, requestDispatch, saveInvoiceNumber, savePackage } from "@/lib/commerce/fulfillment-store";
import { fulfillmentCommand } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";

// Sipariş faturası ve paket kargosu (#104). Yalnız panelde saklar; gönderim talebi kuyruğa iş açar, mağazaya yazmaz.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
}});

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error: "Fatura ve kargo kayıtları için oturum açın."}, 401);
  try { return json(await readFulfillment(user.userId)); }
  catch { return json({error: "Fatura ve kargo kayıtları yüklenemedi."}, 503); }
}

export async function POST(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: "Fatura ve kargo kaydetmek için oturum açın."}, 401);
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  if (Number(request.headers.get("content-length")) > 8_000) return json({error: "İstek çok büyük."}, 413);
  let input: z.infer<typeof fulfillmentCommand>;
  try {
    const raw = await request.text();
    if (raw.length > 8_000) return json({error: "İstek çok büyük."}, 413);
    input = fulfillmentCommand.parse(JSON.parse(raw));
  } catch { return json({error: "Fatura veya kargo bilgisi geçersiz."}, 400); }
  const owner = user.userId;
  try {
    let extra: Record<string, unknown> = {};
    if (input.action === "set-invoice-number") await saveInvoiceNumber(owner, input);
    else if (input.action === "save-package") extra = {package: await savePackage(owner, input)};
    else if (input.action === "remove-package") await removePackage(owner, input);
    else extra = await requestDispatch(owner, input);
    return json({...await readFulfillment(owner), ...extra});
  } catch (e) {
    if (e instanceof PanelError) return json({error: e.message}, e.status);
    return json({error: "Kayıt doğrulanamadı. Aynı işlemi yeniden deneyin."}, 503);
  }
}
