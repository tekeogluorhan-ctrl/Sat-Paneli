import { z } from "zod";
import { authorize } from "@/app/access";
import { needs } from "@/lib/commerce/access";
import { channelIds } from "@/lib/commerce/model";
import { loadOrderDetail, PanelError } from "@/lib/commerce/providers";
import { readStoreOrder } from "@/lib/commerce/storage";

export const dynamic = "force-dynamic";
// Yanıt adres ve iletişim bilgisi içerebilir: özel ve önbelleksiz.
const json = (body: unknown, status = 200) => Response.json(body, {status, headers:{
  "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
}});
const query = z.object({channel:z.enum(channelIds), account:z.string().min(1).max(255), id:z.string().min(1).max(400)});

/** Salt okunur sipariş detayı: GET /api/orders?channel=&account=&id= */
export async function GET(request: Request) {
  const auth=await authorize(needs.orders.read);
  if(auth.kind==="anon")return json({error:"Sipariş ayrıntısı için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return json({error:"Sipariş seçimi geçersiz."}, 400);
  try {
    const {channel, account, id} = input.data;
    const {order, credentials} = await readStoreOrder(auth.access.owner, channel, account, id);
    const detail = await loadOrderDetail(channel, credentials, order);
    return json({detail});
  } catch (e) {
    if (e instanceof PanelError) return json({error:e.message}, e.status);
    return json({error:"Sipariş ayrıntısı alınamadı. Biraz sonra yeniden deneyin."}, 503);
  }
}
