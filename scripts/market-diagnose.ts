/**
 * Piyasa Analizi teşhis aracı (#30) · salt okunur, tek seferlik, yerel.
 *
 * Canlı (yetkili operatör; sorgu başına 1 SerpApi araması harcar):
 *   SERPAPI_API_KEY=... npx tsx scripts/market-diagnose.ts --live
 *   SERPAPI_API_KEY=... npx tsx scripts/market-diagnose.ts --live "Apple iPhone 15 128GB"
 * Kaydedilmiş ham yanıtla (ağ yok, kota yok):
 *   npx tsx scripts/market-diagnose.ts --input yanit.json "Mipo M17 128 GB"
 *
 * İstek panelle aynıdır (serpApiUrl). Ham yanıt yalnızca bellekte işlenir; diske ve loga yazılmaz.
 * Çıktı Markdown'dır; anahtar, URL, bağlantı ve mağaza adı her dinamik alanda maskelenir
 * (lib/commerce/market-diagnose.ts). Anahtar komut satırından alınmaz.
 */
import { readFileSync } from "node:fs";
import { diagnoseLive, diagnoseMarket, diagnosisMarkdown } from "../lib/commerce/market-diagnose";

export const defaultQueries = ["Arçelik TKM 3341 Türk Kahve Makinesi", "Apple iPhone 15 128GB", "Mipo M17 128 GB"];
/** Yalnızca bu araca ait mesajlar olduğu gibi yazılır; diğer hatalar (girdi veya adres parçası içerebilir) genel mesajla. */
class UsageError extends Error {}
const usage = "Kullanım: --live [sorgu…] (SERPAPI_API_KEY ortam değişkeniyle) veya --input <yanıt.json> <sorgu>";

async function main(argv: string[]) {
  const key = process.env.SERPAPI_API_KEY?.trim() ?? "";
  if (argv[0] === "--input" && argv[1] && argv[2]) {
    const body = JSON.parse(readFileSync(argv[1], "utf8")) as unknown;
    return [diagnosisMarkdown(diagnoseMarket(argv.slice(2).join(" "), body, key ? [key] : []))];
  }
  if (argv[0] === "--live") {
    if (!key) throw new UsageError("SERPAPI_API_KEY ortam değişkeni yok. Anahtarı komut satırına yazmayın.");
    return diagnoseLive(argv.length > 1 ? [argv.slice(1).join(" ")] : defaultQueries, key);
  }
  throw new UsageError(usage);
}

main(process.argv.slice(2)).then(
  parts => { process.stdout.write(`# Piyasa Analizi teşhisi · ${new Date().toISOString().slice(0, 16)} UTC\n\n${parts.join("\n\n")}\n`); },
  (e: unknown) => { process.stderr.write(`${e instanceof UsageError ? e.message : "Teşhis başarısız: yanıt alınamadı veya okunamadı."}\n`); process.exitCode = 1; },
);
