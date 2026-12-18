// İşletme giderleri (#54): GET liste, POST save/remove. Köken, biçim, boyut ve revizyon denetimi diğer uçlarla aynıdır.
import type { z } from "zod";
import { authorize } from "@/app/access";
import { needs } from "@/lib/commerce/access";
import { listExpenses, removeExpense, saveExpense } from "@/lib/commerce/expense-store";
import { expenseCommand } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
const unauth = () => json({error: "İşletme giderleri için oturum açın."}, 401);

export async function GET() {
  const auth=await authorize(needs.expenses.read);
  if(auth.kind==="anon")return unauth();
  if(auth.kind==="denied")return auth.response;
  try { return json({expenses: await listExpenses(auth.access.owner)}); }
  catch { return json({error: "İşletme giderleri yüklenemedi."}, 503); }
}

export async function POST(request: Request) {
  const auth=await authorize(needs.expenses.save);
  if(auth.kind==="anon")return unauth();
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  if (Number(request.headers.get("content-length")) > 4096) return json({error: "Form çok büyük."}, 413);
  let m: z.infer<typeof expenseCommand>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return json({error: "Form çok büyük."}, 413);
    m = expenseCommand.parse(JSON.parse(raw));
  } catch { return json({error: "Ay, kategori, tutar veya mağaza geçersiz. Girdiğiniz değerleri kontrol edin."}, 400); }
  const owner = auth.access.owner;
  try {
    if (m.action === "remove") await removeExpense(owner, m.id, m.revision);
    else await saveExpense(owner, m);
    return json({expenses: await listExpenses(owner)});
  } catch (e) {
    if (e instanceof PanelError) return json({error: e.message}, e.status);
    return json({error: "Gider kaydedilemedi. Listeyi yenileyip tekrar deneyin."}, 503);
  }
}
