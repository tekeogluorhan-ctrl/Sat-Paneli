// Kullanıcılar ve yetkiler (#127): yalnız çalışma alanı sahibi. GET üyeler ve değişiklik kaydı; POST invite / set-permissions /
// disable / enable. Üye (yetkileri ne olursa olsun) bu uca ulaşamaz; kendi veya başka üyenin durumunu değiştiremez.
import { authorize } from "@/app/access";
import { memberCommand, needs } from "@/lib/commerce/access";
import { listMembers, runMemberCommand } from "@/lib/commerce/members-store";
import { PanelError } from "@/lib/commerce/provider-http";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
const unauth = () => json({error: "Kullanıcıları yönetmek için oturum açın."}, 401);

export async function GET() {
  const auth = await authorize(needs.members);
  if (auth.kind === "anon") return unauth();
  if (auth.kind === "denied") return auth.response;
  try { return json(await listMembers(auth.access.owner)); }
  catch { return json({error: "Üyeler yüklenemedi."}, 503); }
}

export async function POST(request: Request) {
  const auth = await authorize(needs.members);
  if (auth.kind === "anon") return unauth();
  if (auth.kind === "denied") return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  if (Number(request.headers.get("content-length")) > 4096) return json({error: "Form çok büyük."}, 413);
  let command;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return json({error: "Form çok büyük."}, 413);
    command = memberCommand.parse(JSON.parse(raw));
  } catch { return json({error: "E-posta adresi veya yetkiler geçersiz."}, 400); }
  const {owner, actor} = auth.access;
  try {
    const result = await runMemberCommand(owner, actor, command);
    return json({...result, ...await listMembers(owner)});
  } catch (e) {
    if (e instanceof PanelError) return json({error: e.message, ...(e.status === 409 ? await listMembers(owner).catch(() => ({})) : {})}, e.status);
    return json({error: "Üye kaydedilemedi. Listeyi yenileyip tekrar deneyin."}, 503);
  }
}
