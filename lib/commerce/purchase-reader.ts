/**
 * Yapay zekâ destekli PDF okuma (#114). Kayıtlı fatura PDF'i (özel R2) Claude Messages API'ye belge bloğu olarak gider; metin
 * katmanlı ve taranmış sayfaları model birlikte okur. Yanıt yapılandırılmış JSON'dur (`output_config.format`) ve sunucuda
 * `readSchema` ile ayrıca doğrulanır. Okuma yalnız taslak önerisi üretir: stok, fatura satırı veya hareket yazmaz.
 *
 * - Anahtar: `ANTHROPIC_API_KEY` (Sites sunucu sırrı). Yoksa 503 ve manuel taslak yolu çalışır. Anahtar tarayıcıya, kayda veya
 *   loga girmez.
 * - Aynı belge (SHA-256 özeti aynı) yeniden okunursa kayıtlı sonuç döner, model çağrılmaz. Belge değişirse önceki sonuç geçersizdir.
 * - Ürün önerisi: sahibin envanterinde benzersiz SKU/barkod eşleşmesi veya aynı satıcının önceden onaylanmış eşleşmesi.
 *   Belirsiz adlarda eşleşme önerilmez; satır "Ürün eşleşmesi belirsiz" işaretiyle adaylarla döner.
 */
import Anthropic from "@anthropic-ai/sdk";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { PanelError } from "./provider-http";
import { docKey, fold, type LineMatch, type ReadLine, type ReadReply, type SearchItem } from "./purchase";
import { readInstructions, readJsonSchema, readSchema, suggestionFromRead, type InvoiceRead, type ReadSuggestion } from "./purchase-read";
export type { ReadReply };
import { readPurchase, searchProducts } from "./purchase-store";
import { statement } from "./stock-store";

export const readerModel = "claude-opus-5-5";
export const readerUnavailable = "PDF okuma bu ortamda yapılandırılmadı. Taslağı elle doldurabilirsiniz.";
export const readerFailed = "Fatura okunamadı. Belge ve taslak korunuyor; alanları elle doldurabilirsiniz.";

type ReaderEnv = {ANTHROPIC_API_KEY?: string};
const base64 = (bytes: Uint8Array) => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

/** Modeli çağırır ve sonucu doğrular. Ret, kesik yanıt veya şemaya uymayan çıktı okuma hatasıdır. */
export async function callReader(bytes: Uint8Array, apiKey: string): Promise<InvoiceRead> {
  const client = new Anthropic({apiKey, maxRetries: 1, timeout: 120_000});
  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await client.beta.messages.create({
      model: readerModel,
      max_tokens: 16000,
      // Güvenlik sınıflandırıcısı reddederse istek sunucu tarafında önerilen modele düşer.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {effort: "medium", format: {type: "json_schema", schema: readJsonSchema as unknown as Record<string, unknown>}},
      system: readInstructions,
      messages: [{role: "user", content: [
        {type: "document", source: {type: "base64", media_type: "application/pdf", data: base64(bytes)}},
        {type: "text", text: "Bu faturayı kurallara göre çıkar."},
      ]}],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new PanelError("Okuma kotası doldu. Biraz sonra yeniden deneyin veya elle doldurun.", 429);
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new PanelError(readerUnavailable, 503);
    if (e instanceof Anthropic.BadRequestError) throw new PanelError(readerFailed, 422);
    throw new PanelError(readerFailed, 502);
  }
  if (response.stop_reason !== "end_turn") throw new PanelError(readerFailed, 422);
  const text = response.content.flatMap(b => b.type === "text" ? [b.text] : []).join("");
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new PanelError(readerFailed, 422); }
  const result = readSchema.safeParse(parsed);
  if (!result.success) throw new PanelError(readerFailed, 422);
  return result.data;
}


/** Ürün önerisi: benzersiz SKU/barkod → önceden onaylanmış tedarikçi eşleşmesi → (öneri yok) ad adayları. */
async function suggestMatches(owner: string, supplierId: string | null, lines: ReadSuggestion["lines"]): Promise<ReadLine[]> {
  const out: ReadLine[] = [];
  for (const l of lines) {
    let match: LineMatch = null, candidates: SearchItem[] = [];
    const code = l.docCode.trim();
    if (code) {
      const {results} = await statement(sql`SELECT id FROM direct_products WHERE owner=${owner} AND (barcode=${code} OR sku=${code}) LIMIT 2`).all<{id: string}>();
      if (results.length === 1) match = {product: results[0].id};
    }
    if (!match && supplierId) {
      const prior = await statement(sql`SELECT m.product_id AS id FROM supplier_product_matches AS m JOIN direct_products AS p ON p.owner=m.owner AND p.id=m.product_id
        WHERE m.owner=${owner} AND m.supplier_id=${supplierId} AND m.doc_key=${docKey(l)}`).first<{id: string}>();
      if (prior) match = {product: prior.id};
    }
    const review = [...l.review];
    if (!match && l.docName) {
      // Ad yalnız aday getirir; birden çok benzer kart (varyant) varsa satır belirsiz işaretlenir, kullanıcı seçer.
      candidates = (await searchProducts(owner, fold(l.docName).split(" ").slice(0, 3).join(" "))).items.slice(0, 5);
      if (candidates.length) review.push("match");
    }
    const product = match && "product" in match ? await statement(sql`SELECT id, name, sku, barcode, variant FROM direct_products
      WHERE owner=${owner} AND id=${match.product}`).first<{id: string; name: string; sku: string; barcode: string; variant: string}>() : null;
    out.push({...l, review: [...new Set(review)], match, candidates, product});
  }
  return out;
}

/** Faturanın kayıtlı PDF'ini okur (veya aynı belgenin kayıtlı sonucunu döner) ve öneriyi hazırlar. Taslağı değiştirmez. */
export async function readPurchaseDocument(owner: string, id: string): Promise<ReadReply> {
  const purchase = await readPurchase(owner, id);
  if (!purchase) throw new PanelError("Fatura bulunamadı.", 404);
  if (purchase.status !== "draft") throw new PanelError("Stoğa dahil edilmiş fatura yeniden okunmaz.", 409);
  const row = await statement(sql`SELECT file_key AS k, file_sha AS sha, read_json AS json, read_sha AS readSha FROM purchase_invoices
    WHERE owner=${owner} AND id=${id}`).first<{k: string | null; sha: string | null; json: string | null; readSha: string | null}>();
  if (!row?.k || !row.sha) throw new PanelError("Önce fatura PDF'ini yükleyin.", 422);
  let read: InvoiceRead | null = null, cached = false;
  if (row.json && row.readSha === row.sha) {
    const prior = readSchema.safeParse(JSON.parse(row.json));
    if (prior.success) { read = prior.data; cached = true; }
  }
  if (!read) {
    const key = (env as unknown as ReaderEnv).ANTHROPIC_API_KEY;
    if (!key) throw new PanelError(readerUnavailable, 503);
    if (!env.BUCKET) throw new PanelError("Belge deposu bu ortamda bağlı değil. Yöneticiye bildirin.", 503);
    const object = await env.BUCKET.get(row.k);
    if (!object) throw new PanelError("Belge bulunamadı.", 404);
    const bytes = new Uint8Array(await object.arrayBuffer());
    read = await callReader(bytes, key);
    // Sonuç yalnız okunan belgenin özetine bağlanır; bu arada belge değiştiyse kaydedilmez.
    await statement(sql`UPDATE purchase_invoices SET read_json=${JSON.stringify(read)}, read_sha=${row.sha}, read_at=${Date.now()}
      WHERE owner=${owner} AND id=${id} AND file_sha=${row.sha} AND status='draft'`).run();
  }
  const suggestion = suggestionFromRead(read);
  let supplierId: string | null = null;
  if (suggestion.supplierName) {
    const s = await statement(sql`SELECT id FROM suppliers WHERE owner=${owner} AND name_key=${fold(suggestion.supplierName)}`).first<{id: string}>();
    supplierId = s?.id ?? null;
  }
  return {...suggestion, lines: await suggestMatches(owner, supplierId ?? purchase.supplierId, suggestion.lines), supplierId, cached};
}
