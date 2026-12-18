import type { z } from "zod";
import { authorize, forbidden } from "@/app/access";
import { needs, permits } from "@/lib/commerce/access";
import { pickQuery, structureCommand } from "@/lib/commerce/panel-commands";
import { runPick, type PickQuery } from "@/lib/commerce/product-picker";
import { effectsToken, StructureError, view, type StructureCommand } from "@/lib/commerce/product-structure";
import { readStructure, readStructureView, runStructure } from "@/lib/commerce/product-structure-store";

// Ürün yapısı (#118): her çağrıda oturum sahibine sınırlı. Yanıtlar özel ve önbelleksizdir.
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});

/**
 * GET: sahibin kategori ağacı, alanları, seçenekleri, birimleri, modelleri ve sınıflandırılmış kartları.
 * `?pick=<JSON>` (#119): ortak ürün seçicinin adım önerileri, seçimle eşleşen kartlar veya kartın seçimi; yalnız sahibin aktif kayıtları.
 */
export async function GET(request: Request) {
  const auth=await authorize();
  if(auth.kind==="anon")return json({error: "Ürün yapısını görmek için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  const pick = new URL(request.url).searchParams.get("pick");
  if (!permits(auth.access, pick !== null ? needs.structure.pick : needs.structure.read)) return forbidden();
  if (pick !== null) {
    let query: PickQuery;
    try { if (pick.length > 4000) throw new Error(); query = pickQuery.parse(JSON.parse(pick)) as PickQuery; }
    catch { return json({error: "Seçim isteği geçersiz."}, 400); }
    try { return json(runPick(await readStructure(auth.access.owner), query)); }
    catch (e) { return e instanceof StructureError ? json({error: e.message}, e.status) : json({error: "Seçenekler yüklenemedi."}, 503); }
  }
  try { return json({structure: await readStructureView(auth.access.owner)}); }
  catch { return json({error: "Ürün yapısı yüklenemedi."}, 503); }
}

/** POST: `preview: true` yazmadan etkileri döndürür; aksi halde uygular ve güncel yapıyı döndürür. */
export async function POST(request: Request) {
  const auth=await authorize();
  if(auth.kind==="anon")return json({error: "Ürün yapısını düzenlemek için oturum açın."}, 401);
  if(auth.kind==="denied")return auth.response;
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error: "İstek kaynağı doğrulanamadı."}, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({error: "İstek biçimi geçersiz."}, 415);
  const limit = 600_000;
  if (Number(request.headers.get("content-length")) > limit) return json({error: "İstek çok büyük."}, 413);
  let input: z.infer<typeof structureCommand>;
  try {
    const raw = await request.text();
    if (raw.length > limit) return json({error: "İstek çok büyük."}, 413);
    input = structureCommand.parse(JSON.parse(raw));
  } catch { return json({error: "Ürün yapısı bilgileri geçersiz."}, 400); }
  const {preview, token, ...command} = input;
  // #127: önizleme görüntüleme, uygulama Ürünler yazma yetkisi ister.
  if (!permits(auth.access, preview ? needs.structure.preview : needs.structure.apply)) return forbidden();
  try {
    const result = await runStructure(auth.access.owner, command as StructureCommand, preview, token);
    return json({effects: {...result.effects, token: effectsToken(result.effects)}, structure: preview ? undefined : await readStructureView(auth.access.owner)});
  } catch (e) {
    if (e instanceof StructureError) {
      // Çakışmada güncel yapı da döner; ekran kullanıcıya güncel hâli gösterir.
      const structure = e.status === 409 ? view(await readStructure(auth.access.owner)) : undefined;
      return json({error: e.message, structure, effects: e.effects}, e.status);
    }
    return json({error: "Ürün yapısı kaydedilemedi. Biraz sonra yeniden deneyin."}, 503);
  }
}
