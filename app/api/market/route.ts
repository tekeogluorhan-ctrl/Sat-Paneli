import { env } from "cloudflare:workers";
import { z } from "zod";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { marketQuery } from "@/lib/commerce/market";
import { MarketError, searchMarket } from "@/lib/commerce/market-search";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers:{
  "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
}});
const input = z.object({query:z.string().max(400)});

/**
 * Piyasa Analizi araması: POST /api/market {query}. Salt okunur; mağaza bağlantısı gerekmez, doğrulanmış oturum gerekir.
 * Arama sağlayıcı kotası harcadığı için başka kökenden gelen istek reddedilir.
 */
export async function POST(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error:"Piyasa Analizi için ChatGPT ile oturum açın.", code:"unauthorized"}, 401);
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error:"İstek kaynağı doğrulanamadı.", code:"origin"}, 403);
  const body = input.safeParse(await request.json().catch(() => null));
  const query = body.success ? marketQuery(body.data.query) : null;
  if (!query) return json({error:"Aramak için 2–120 karakterlik bir ürün adı, marka/model veya 8–14 haneli barkod yazın.", code:"invalid_query"}, 400);
  try {
    const result = await searchMarket(query.query, query.kind, {apiKey: env.SERPAPI_API_KEY});
    return json({result});
  } catch (e) {
    if (e instanceof MarketError) return json({error:e.message, code:e.code}, e.status);
    return json({error:"Fiyat arama servisine şu an ulaşılamıyor. Biraz sonra yeniden deneyin.", code:"unavailable"}, 503);
  }
}
