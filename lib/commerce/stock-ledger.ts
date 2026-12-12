/**
 * Fiziki stokta hareketli ağırlıklı ortalama maliyet (#112). Saf hesap: D1, demo ve testler aynı kuralları kullanır.
 *
 * - Para KDV hariç TRY kuruştur. Hesap BigInt ile yapılır; kalıcı ve JSON temsilde kanonik kuruş metnidir ("-12", "0", "600000").
 * - Havuz ürün başına tektir: kalan adet ve kalan toplam değer. Görünen birim maliyet toplamdan türetilir, saklanmaz.
 * - Çıkış maliyeti = çıkış adedi × işlem öncesi toplam değer ÷ işlem öncesi adet; en yakın kuruşa, eşitlikte yukarı.
 *   Son adet çıkarken kalan değerin tamamı aktarılır.
 * - Değer bilinmiyorsa (`unknown`: maliyetsiz açılış, kaynağı belirsiz artı sayım, stok açığı) veya geç gelen bir çıkış
 *   geçmiş değeri etkilediyse (`review`) ortalama türetilmez; çıkışlar "Maliyet bekliyor" olur. Adet sıfıra inince
 *   havuz temiz başlar (değer 0, durum `known`).
 */

export type CostState = "known" | "unknown" | "review";
export type Pool = {units: bigint; value: bigint | null; state: CostState};
export type AllocationState = "final" | "pending" | "review";
export type PendingReason = "unknown-cost" | "shortage" | "late" | "review";

export const emptyPool = (): Pool => ({units: BigInt(0), value: BigInt(0), state: "known"});

/** Kanonik kuruş metni: işaret, baştaki sıfır olmadan rakamlar. */
export const moneyText = (value: bigint) => value.toString();
export function parseMoney(text: string | null | undefined): bigint | null {
  if (text === null || text === undefined) return null;
  if (!/^-?(0|[1-9]\d{0,30})$/.test(text) || text === "-0") throw new Error("Geçersiz kuruş metni: " + text);
  return BigInt(text);
}
/** JS Number'a yalnız güvenli tam sayı aralığında çevirir; dışında null (çağıran "bekliyor" sayar). */
export function safeNumber(value: bigint | null): number | null {
  if (value === null) return null;
  return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

/** a ÷ b, en yakın tam sayıya; eşitlikte yukarı (a ≥ 0, b > 0). */
export function divideRound(a: bigint, b: bigint): bigint {
  if (b <= BigInt(0) || a < BigInt(0)) throw new Error("divideRound: negatif olmayan pay ve pozitif payda gerekir");
  return (BigInt(2) * a + b) / (BigInt(2) * b);
}

/** Görünen ortalama birim maliyet (kuruş); değer bilinmiyorsa veya adet yoksa null. */
export function averageCost(pool: Pool): bigint | null {
  return pool.state === "known" && pool.value !== null && pool.units > BigInt(0) ? divideRound(pool.value, pool.units) : null;
}

const known = (pool: Pool) => pool.state === "known" && pool.value !== null;
const settle = (units: bigint, value: bigint | null, state: CostState): Pool =>
  units === BigInt(0) ? emptyPool() : {units, value: state === "known" && units > BigInt(0) ? value : null, state: units < BigInt(0) && state === "known" ? "unknown" : state};

/** Çıkışa düşen maliyet: havuz bilinen ve yeterliyse kesin tutar, değilse null. */
export function exitCost(pool: Pool, units: bigint): bigint | null {
  if (units <= BigInt(0)) throw new Error("Çıkış adedi pozitif olmalı");
  if (!known(pool) || pool.units < units) return null;
  return units === pool.units ? pool.value! : divideRound(pool.value! * units, pool.units);
}

/** Bekleyen çıkışın nedeni (havuz durumundan). */
export function pendingReason(pool: Pool, units: bigint): PendingReason | null {
  if (pool.state === "review") return "review";
  if (pool.state === "unknown" || pool.value === null) return "unknown-cost";
  if (pool.units < units) return "shortage";
  return null;
}

export type ExitResult = {pool: Pool; cost: bigint | null; state: AllocationState; reason: PendingReason | null};
/**
 * Fiziki çıkış (satış). `late`: çıkışın olay tarihi havuzun son maliyet hareketinden önce; bugünkü ortalama atanmaz,
 * tahsis ve havuz değeri doğrulama bekler. Adet her durumda bir kez düşer (stok açığında eksiye iner).
 */
export function applyExit(pool: Pool, units: bigint, late = false): ExitResult {
  if (late) {
    const next = settle(pool.units - units, null, "review");
    return {pool: next.units === BigInt(0) ? {units: BigInt(0), value: null, state: "review"} : next, cost: null, state: "review", reason: "late"};
  }
  const reason = pendingReason(pool, units);
  const cost = reason ? null : exitCost(pool, units);
  const remaining = pool.units - units;
  if (cost !== null) return {pool: settle(remaining, pool.value! - cost, "known"), cost, state: "final", reason: null};
  // Bekleyen havuz: adet düşer, değer bilinmez. İnceleme bekleyen havuz sıfıra inse de doğrulama sürer.
  const state: CostState = pool.state === "review" ? "review" : "unknown";
  const next = remaining === BigInt(0) && state === "unknown" ? emptyPool() : {units: remaining, value: null, state};
  return {pool: next, cost: null, state: state === "review" ? "review" : "pending", reason};
}

/** Giriş (alım, satılabilir dönüş, artı sayım). `value` null ise girişin değeri bilinmiyor. */
export function applyReceipt(pool: Pool, units: bigint, value: bigint | null): Pool {
  if (units <= BigInt(0)) throw new Error("Giriş adedi pozitif olmalı");
  if (value !== null && value < BigInt(0)) throw new Error("Giriş tutarı negatif olamaz");
  const total = pool.units + units;
  if (pool.state === "review") return total === BigInt(0) ? {units: BigInt(0), value: null, state: "review"} : {units: total, value: null, state: "review"};
  if (pool.units === BigInt(0)) return value === null ? {units: total, value: null, state: "unknown"} : {units: total, value, state: "known"};
  if (!known(pool) || pool.units < BigInt(0) || value === null) return settle(total, null, "unknown");
  return {units: total, value: pool.value! + value, state: "known"};
}

/**
 * Değer mutabakatı: elde kalan adedin toplam değerini belgeyle belirler (maliyetsiz açılış, kaynağı belirsiz artı sayım).
 * Adet değişmez; yalnız pozitif adette yapılır. Geç çıkışı bekleyen (`review`) havuz kronolojik düzeltmeyle çözülür.
 */
export function applyRevalue(pool: Pool, value: bigint): Pool {
  // Sıfır adette yalnız sıfır değer (kronolojik düzeltmenin temiz kapanışı); eksi adet önce sayımla düzeltilir.
  if (pool.units === BigInt(0) && value === BigInt(0)) return emptyPool();
  if (pool.units <= BigInt(0)) throw new Error("Değer mutabakatı için pozitif fiziki adet gerekir");
  if (value < BigInt(0)) throw new Error("Stok değeri negatif olamaz");
  return {units: pool.units, value, state: "known"};
}

/**
 * Bir tutarı ağırlıklara en büyük kalan yöntemiyle böler (sabit sıra: eşit kalanda önce gelen satır). Toplam korunur.
 */
export function splitAmount(amount: bigint, weights: bigint[]): bigint[] {
  const total = weights.reduce((a, b) => a + b, BigInt(0));
  if (amount < BigInt(0) || weights.some(w => w < BigInt(0))) throw new Error("splitAmount: negatif olmayan değerler gerekir");
  if (total === BigInt(0)) return weights.map((_, i) => i === 0 ? amount : BigInt(0));
  const shares = weights.map((w, i) => ({i, n: amount * w / total, rest: amount * w % total}));
  let leftover = amount - shares.reduce((s, p) => s + p.n, BigInt(0));
  for (const share of [...shares].sort((a, b) => a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1)) {
    if (leftover === BigInt(0)) break;
    share.n++; leftover--;
  }
  return shares.map(s => s.n);
}

/**
 * Kısmi iade/dönüşte orijinal tahsisten geri alınacak tutar. Birikimli hesap: dönen adet toplamı `before`'dan `after`'a
 * çıkınca bu dönüşün payı = pay(after) − pay(before). Tüm adet dönünce tahsisin tamamı; toplam orijinal tutarı aşmaz.
 */
export function returnShare(cost: bigint, units: bigint, before: bigint, after: bigint): bigint {
  if (units <= BigInt(0) || before < BigInt(0) || after < before || after > units) throw new Error("returnShare: geçersiz adet");
  const share = (n: bigint) => n === units ? cost : divideRound(cost * n, units);
  return share(after) - share(before);
}

// ── Kronolojik düzeltme (geç gelen sipariş) ─────────────────────────────────────────────────────────────────────

export type LedgerEvent = {
  id: string; seq: number; occurredAt: number;
  /** opening/receipt/return/count-in: giriş; sale/count-out/loss-out: çıkış; revalue: değer belirleme. */
  kind: "in" | "out" | "revalue" | "reset";
  units: bigint; value: bigint | null;
  /** Çıkışta kaydedilmiş tahsis (değişmez) ve durumu. */
  recorded?: {cost: bigint | null; state: AllocationState};
};
export type SimulatedExit = {id: string; recorded: bigint | null; state: AllocationState; simulated: bigint | null; difference: bigint | null};
export type Simulation = {pool: Pool; exits: SimulatedExit[]; resolvable: boolean};

/**
 * Hareketleri olay tarihine (eşitlikte kayıt sırasına) göre yeniden oynatır. Kesin (`final`) tahsisler değiştirilmez;
 * yalnız fark olarak raporlanır. Bekleyen/inceleme tahsisleri simülasyon tutarını alır. `resolvable`: bütün bekleyen
 * çıkışlar ve son havuz değeri bilinen tutara ulaştı (maliyetsiz açılış veya stok açığı yoksa).
 */
export function simulate(events: LedgerEvent[]): Simulation {
  const ordered = [...events].sort((a, b) => a.occurredAt - b.occurredAt || a.seq - b.seq);
  let pool = emptyPool();
  const exits: SimulatedExit[] = [];
  for (const e of ordered) {
    if (e.kind === "reset") { pool = e.value === null ? {units: e.units, value: null, state: e.units === BigInt(0) ? "known" : "unknown"} : settle(e.units, e.value, "known"); continue; }
    if (e.kind === "revalue") { pool = pool.units > BigInt(0) && e.value !== null ? applyRevalue(pool, e.value) : pool; continue; }
    if (e.kind === "in") { pool = applyReceipt(pool, e.units, e.value); continue; }
    const result = applyExit(pool, e.units);
    pool = result.pool;
    const recorded = e.recorded ?? {cost: null, state: "pending" as AllocationState};
    exits.push({id: e.id, recorded: recorded.cost, state: recorded.state, simulated: result.cost,
      difference: recorded.state === "final" && recorded.cost !== null && result.cost !== null ? result.cost - recorded.cost : null});
  }
  const resolvable = pool.state === "known" && exits.every(x => x.state === "final" || x.simulated !== null);
  return {pool, exits, resolvable};
}
