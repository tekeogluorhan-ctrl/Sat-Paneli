import { getChatGPTUser } from "@/app/chatgpt-auth";
import { connect, listChannels, updateChannel } from "@/lib/commerce/storage";
import { readDirectPanel } from "@/lib/commerce/direct-store";
import { PanelError } from "@/lib/commerce/providers";
import { channelIds } from "@/lib/commerce/model";
import { triggerStockSync } from "@/lib/commerce/stock-sync";
import { z } from "zod";

export const dynamic = "force-dynamic";
const json = (body: unknown, status=200) => Response.json(body,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const failure = (e: unknown) => e instanceof PanelError ? json({error:e.message},e.status) : json({error:"Panel verilerine erişilemedi. Biraz sonra yeniden deneyin."},503);
export async function GET() {
  const user=await getChatGPTUser();
  if (!user) return json({signedIn:false,channels:[]});
  try { return json({signedIn:true,channels:await listChannels(user.userId)}); } catch(e) {return failure(e);}
}
const bodySchema = z.object({action:z.enum(["connect","sync","disconnect"]),channel:z.enum(channelIds),values:z.unknown().optional(),
  revision:z.string().uuid().optional(),account:z.string().min(1).max(255).optional()});
export async function POST(request: Request) {
  const user=await getChatGPTUser();
  if (!user) return json({error:"Mağaza bağlamak için panelde oturum açın."},401);
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error:"İstek kaynağı doğrulanamadı."},403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error:"İstek biçimi geçersiz."},415);
  if (Number(request.headers.get("content-length")) > 8192) return json({error:"Form çok büyük."},413);
  let input;
  try {
    const raw=await request.text();
    if (raw.length>8192) return json({error:"Form çok büyük."},413);
    input = bodySchema.parse(JSON.parse(raw));
  } catch { return json({error:"Bağlantı formu geçersiz."},400); }
  try {
    if (input.action==="connect") await connect(user.userId,input.channel,input.values);
    else if (input.revision) await updateChannel(user.userId,input.channel,input.revision,input.action==="disconnect",input.account);
    else return json({error:"Paneli yenileyip tekrar deneyin."},409);
    triggerStockSync(user.userId);
    const [channels,panel]=await Promise.all([listChannels(user.userId),readDirectPanel(user.userId)]);
    return json({signedIn:true,channels,panel});
  } catch(e) {return failure(e);}
}
