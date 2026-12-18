import { authorize, forbidden } from "@/app/access";
import { needs, permits } from "@/lib/commerce/access";
import { filterChannels, filterDirect } from "@/lib/commerce/access-filter";
import { connect, listChannels, updateChannel } from "@/lib/commerce/storage";
import { readDirectPanel } from "@/lib/commerce/direct-store";
import { PanelError } from "@/lib/commerce/providers";
import { channelCommand } from "@/lib/commerce/panel-commands";
import { triggerStockSync } from "@/lib/commerce/stock-sync";

export const dynamic = "force-dynamic";
const json = (body: unknown, status=200) => Response.json(body,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const failure = (e: unknown) => e instanceof PanelError ? json({error:e.message},e.status) : json({error:"Panel verilerine erişilemedi. Biraz sonra yeniden deneyin."},503);
export async function GET() {
  const auth=await authorize(needs.channels.read);
  if (auth.kind==="anon") return json({signedIn:false,channels:[]});
  if (auth.kind==="denied") return auth.response;
  try { return json({signedIn:true,channels:filterChannels(auth.access,await listChannels(auth.access.owner))}); } catch(e) {return failure(e);}
}
const bodySchema = channelCommand;
export async function POST(request: Request) {
  const auth=await authorize();
  if (auth.kind==="anon") return json({error:"Mağaza bağlamak için panelde oturum açın."},401);
  if (auth.kind==="denied") return auth.response;
  const access=auth.access, owner=access.owner;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error:"İstek kaynağı doğrulanamadı."},403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error:"İstek biçimi geçersiz."},415);
  if (Number(request.headers.get("content-length")) > 8192) return json({error:"Form çok büyük."},413);
  let input;
  try {
    const raw=await request.text();
    if (raw.length>8192) return json({error:"Form çok büyük."},413);
    input = bodySchema.parse(JSON.parse(raw));
  } catch { return json({error:"Bağlantı formu geçersiz."},400); }
  // #127: bağlama/ayırma sahibe ayrılmış; verileri yenileme Bağlantılar yazma yetkisi ister.
  if (!permits(access,needs.channels[input.action])) return forbidden();
  try {
    if (input.action==="connect") await connect(owner,input.channel,input.values);
    else if (input.revision) await updateChannel(owner,input.channel,input.revision,input.action==="disconnect",input.account);
    else return json({error:"Paneli yenileyip tekrar deneyin."},409);
    triggerStockSync(owner);
    const [channels,panel]=await Promise.all([listChannels(owner),readDirectPanel(owner)]);
    return json({signedIn:true,channels:filterChannels(access,channels),panel:filterDirect(access,panel)});
  } catch(e) {return failure(e);}
}
