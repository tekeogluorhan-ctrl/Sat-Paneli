// Stok satış senaryosunun (#38) canlı veri istemcisi: oturumdaki kullanıcının kârlılık kayıtları (`GET /api/profits`)
// ve komisyon kuralları ile kategori eşlemeleri (`GET /api/commissions`). Yalnızca okuma yapar; yalnızca panel
// (`app/dashboard.tsx`) kullanır. Statik demo bu modülü içe aktarmaz, bu yüzden demo paketinde istek kodu bulunmaz.
import type { ScenarioData } from "./stock-scenario";

export async function loadScenarioData(signal?: AbortSignal): Promise<ScenarioData> {
  const [profits, commissions] = await Promise.all([
    fetch("/api/profits", {cache: "no-store", signal}),
    fetch("/api/commissions", {cache: "no-store", signal}),
  ]);
  const p = await profits.json().catch(() => null) as {records?: unknown; error?: string} | null;
  const c = await commissions.json().catch(() => null) as {rules?: unknown; mappings?: unknown; error?: string} | null;
  if (!profits.ok || !Array.isArray(p?.records)) throw new Error(p?.error || "Kârlılık kayıtları okunamadı.");
  if (!commissions.ok || !Array.isArray(c?.rules) || !Array.isArray(c?.mappings)) throw new Error(c?.error || "Komisyon kuralları okunamadı.");
  return {records: p.records, rules: c.rules, mappings: c.mappings} as ScenarioData;
}
