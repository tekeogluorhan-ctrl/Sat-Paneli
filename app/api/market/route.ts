import { env } from "cloudflare:workers";
import { z } from "zod";
import { authorize } from "@/app/access";
import { needs } from "@/lib/commerce/access";
import { marketQuery } from "@/lib/commerce/market";
import { MarketError, searchMarket } from "@/lib/commerce/market-search";
import { readCard, readMarketCheck, readMarketChecks, saveMarketCheck } from "@/lib/commerce/market-store";
import { cardMarketQuery, marketCheckOf, ownCardQuery } from "@/lib/commerce/profit";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers:{
  "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
}});
/**
 * query: Piyasa Analizi araması. productId (#98): fiziki kart. Yalnız productId → kartın kendi sorgusuyla satır yenilemesi;
 * query + productId → Kendi ürünüm araması, sorgu kartın barkodu veya adıysa sonucu kartın özetine de yazılır.
 */
const input = z.object({query:z.string().max(400).optional(), productId:z.string().uuid().optional()}).strict()
  .refine(i => i.query !== undefined || i.productId !== undefined);
const invalid = "Aramak için 2–120 karakterlik bir ürün adı, marka/model veya 8–14 haneli barkod yazın.";

/** Satış fiyatları (#98): oturumdaki kullanıcının saklanan piyasa özetleri. Sağlayıcıya istek göndermez. */
export async function GET() {
  const auth=await authorize(needs.market.read);
  if(auth.kind==="anon")return json({error:"Piyasa özetleri için ChatGPT ile oturum açın.", code:"unauthorized"}, 401);
  if(auth.kind==="denied")return auth.response;
  try { return json({checks: await readMarketChecks(auth.access.owner)}); }
  catch { return json({error:"Piyasa özetleri yüklenemedi.", code:"unavailable"}, 503); }
}

/**
 * Piyasa Analizi araması: POST /api/market. Mağaza bağlantısı gerekmez, doğrulanmış oturum gerekir.
 * Arama sağlayıcı kotası harcadığı için başka kökenden gelen istek reddedilir. Sağlayıcı hatasında özet yazılmaz;
 * yanıt kayıtlı son özeti (`check`) taşır.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();
  const auth=await authorize(needs.market.run);
  if(auth.kind==="anon")return json({error:"Piyasa Analizi için ChatGPT ile oturum açın.", code:"unauthorized"}, 401);
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error:"İstek kaynağı doğrulanamadı.", code:"origin"}, 403);
  const body = input.safeParse(await request.json().catch(() => null));
  if (!body.success) return json({error:invalid, code:"invalid_query"}, 400);
  const owner = auth.access.owner, {productId} = body.data;
  let card: Awaited<ReturnType<typeof readCard>> = null;
  if (productId) {
    try { card = await readCard(owner, productId); }
    catch { return json({error:"Ürün kaydı okunamadı. Biraz sonra yeniden deneyin.", code:"unavailable"}, 503); }
    if (!card) return json({error:"Fiziki ürün bulunamadı.", code:"not_found"}, 404);
  }
  const query = body.data.query !== undefined ? marketQuery(body.data.query) : card ? cardMarketQuery(card) : null;
  if (!query) return json({error: card && body.data.query === undefined
    ? "Bu ürünün barkodu veya adı piyasa araması için uygun değil." : invalid, code:"invalid_query"}, 400);
  // Bağımsız sorgu (kartın barkodu veya adı değil) karta yazılmaz.
  const target = card && ownCardQuery(card, query.query) ? card : null;
  try {
    const result = await searchMarket(query.query, query.kind, {apiKey: env.SERPAPI_API_KEY});
    // Satır yenilemesi her sonucu yazar ("Doğrulanmış teklif yok" dahil). Kendi ürünüm araması yalnız bağ ve model
    // doğrulandığında (gerekçesiz sonuç) yazar; doğrulanmamış ad araması kayıtlı sonucu silmez.
    const summary = target ? marketCheckOf(target, result) : null;
    const write = summary && (body.data.query === undefined || summary.note === null);
    const check = target ? write ? await saveMarketCheck(owner, startedAt, summary) : await readMarketCheck(owner, target.id) : undefined;
    return json({result, ...(target ? {check} : {})});
  } catch (e) {
    const check = target ? await readMarketCheck(owner, target.id).catch(() => null) : undefined;
    const extra = target ? {check} : {};
    if (e instanceof MarketError) return json({error:e.message, code:e.code, ...extra}, e.status);
    return json({error:"Fiyat arama servisine şu an ulaşılamıyor. Biraz sonra yeniden deneyin.", code:"unavailable", ...extra}, 503);
  }
}
