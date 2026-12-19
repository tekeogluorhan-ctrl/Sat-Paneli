// Mağaza ödeme vadeleri (#58): GET liste, POST save/remove. Köken, biçim, boyut ve revizyon denetimi diğer uçlarla aynıdır.
import type { z } from "zod";
import { authorize } from "@/app/access";
import { needs } from "@/lib/commerce/access";
import { listPayoutTerms, removePayoutTerm, savePayoutTerm } from "@/lib/commerce/payout-store";
import { payoutCommand } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
const unauth = () => json({error: "Ödeme vadeleri için oturum açın."}, 401);
const limit = 1024;

export async function GET() {
  const auth=await authorize(needs.payoutTerms.read);
  if(auth.kind==="anon")return unauth();
  if(auth.kind==="denied")return auth.response;
  try { return json({terms: await listPayoutTerms(auth.access.owner)}); }
  catch { return json({error: "Ödeme vadeleri yüklenemedi."}, 503); }
}

export async function POST(request: Request) {
  const auth=await authorize(needs.payoutTerms.save);
  if(auth.kind==="anon")return unauth();
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  if (Number(request.headers.get("content-length")) > limit) return json({error: "Form çok büyük."}, 413);
  let m: z.infer<typeof payoutCommand>;
  try {
    const raw = await request.text();
    if (raw.length > limit) return json({error: "Form çok büyük."}, 413);
    m = payoutCommand.parse(JSON.parse(raw));
  } catch { return json({error: "Mağaza veya vade geçersiz. Vade 0 ile 120 gün arasında tam sayı olmalı."}, 400); }
  const owner = auth.access.owner;
  try {
    if (m.action === "remove") await removePayoutTerm(owner, m.channel, m.account, m.revision);
    else await savePayoutTerm(owner, m);
    return json({terms: await listPayoutTerms(owner)});
  } catch (e) {
    if (e instanceof PanelError) return json({error: e.message}, e.status);
    return json({error: "Vade kaydedilemedi. Listeyi yenileyip tekrar deneyin."}, 503);
  }
}
