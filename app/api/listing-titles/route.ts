import { authorize, forbidden } from "@/app/access";
import { needs, permits } from "@/lib/commerce/access";
import { ListingError, type ListingCommand } from "@/lib/commerce/listing-title";
import { applyListing, previewListing, readListing, settleListing } from "@/lib/commerce/listing-title-store";
import { listingCommand } from "@/lib/commerce/panel-commands";
import { PanelError } from "@/lib/commerce/provider-http";

// Shopify ilan başlığı (#120): her çağrı oturum sahibine sınırlı; anahtarlar yalnız sunucuda çözülür. Yanıtlar özel ve önbelleksiz.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
const failure = (e: unknown) => e instanceof ListingError || e instanceof PanelError ? json({error: e.message}, e.status)
  : json({error: "Shopify işlemi tamamlanamadı. Biraz sonra tekrar deneyin."}, 503);

/** GET `?product=<kart>`: kartın SKU'su, standart adı (veya neden yok) ve sahibin bağlı Shopify mağazaları. Mağazaya istek atmaz. */
export async function GET(request: Request) {
  const auth = await authorize();
  if (auth.kind === "anon") return json({error: "Shopify başlığını görmek için oturum açın."}, 401);
  if (auth.kind === "denied") return auth.response;
  if (!permits(auth.access, needs.listingTitles.read)) return forbidden();
  const product = new URL(request.url).searchParams.get("product");
  if (!product || product.length > 100) return json({error: "Ürün seçimi geçersiz."}, 400);
  try { return json(await readListing(auth.access.owner, product)); } catch (e) { return failure(e); }
}

/** POST `preview`: canlı Shopify okumasıyla önizleme (yazmaz). `apply`: önizleme kimliğiyle açık onay; yalnız başlık veya taslak. */
export async function POST(request: Request) {
  const auth = await authorize();
  if (auth.kind === "anon") return json({error: "Shopify başlığını değiştirmek için oturum açın."}, 401);
  if (auth.kind === "denied") return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  let command: ListingCommand;
  try {
    const raw = await request.text();
    if (raw.length > 4000) return json({error: "İstek çok büyük."}, 413);
    command = listingCommand.parse(JSON.parse(raw));
  } catch { return json({error: "Shopify başlık isteği geçersiz."}, 400); }
  if (!permits(auth.access, command.action === "preview" ? needs.listingTitles.preview : needs.listingTitles.apply)) return forbidden();
  try {
    if (command.action === "preview") return json(await previewListing(auth.access.owner, command));
    const r = command.action === "apply" ? await applyListing(auth.access.owner, command) : await settleListing(auth.access.owner, command);
    return json(r.body, r.status);
  } catch (e) { return failure(e); }
}
