"use client";
// Ürünler ve stok › Envanter › Excel'den stok yükle (#100). Dosya tarayıcıda ayrıştırılır ve önizleme anındaki fiziki
// kartlarla karşılaştırılır; yazma yalnız kullanıcı onayıyla başlar. Onaylanan plan (`importPlan`) parçalar hâlinde
// `import-stock` komutuyla gönderilir; plan kimlikleri ve revizyonları yeniden denemede aynı kalır, böylece önceki denemede
// yazılmış sayım tekrarlanmaz. Sonunda mağaza stok eşitlemesinin güncel durumu gösterilir. Üretim ve statik demo aynı bileşeni
// `PanelClient` üzerinden kullanır.
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { CircleAlert, CircleCheck, Download, FileSpreadsheet, RefreshCw, Upload } from "lucide-react";
import type { DirectProduct } from "@/lib/commerce/direct-sale";
import { countText, dateTime, salesNames } from "@/lib/commerce/model";
import {
  chunks, importPlan, maxImportRows, previewCounts, previewImport, readStockFile, stockTemplate, templateName,
  type ImportResult, type ImportRow, type PreviewRow,
} from "@/lib/commerce/stock-import";
import type { StockSyncState, StockSyncStatus } from "@/lib/commerce/stock-sync-model";
import { Dialog } from "./panel-ui";
import { usePanelClient } from "./panel-client";

/** Bir parçanın sonucu: done → satır sonuçları; rejected → parça işlenmedi (kesin); unknown → yanıt alınamadı (durum belirsiz). */
export type ImportOutcome = {kind: "done"; results: ImportResult[]} | {kind: "rejected" | "unknown"; error: string};
export type ImportStock = (rows: ImportRow[]) => Promise<ImportOutcome>;

const kindNames: Record<PreviewRow["kind"], string> = {create: "Yeni kart", count: "Adet değişecek", unchanged: "Değişmeyecek", error: "Hatalı"};
const syncNames: Record<StockSyncState, string> = {matched: "Eşitlendi", sending: "Gönderiliyor", pending: "Bekliyor", waiting: "Bekliyor", error: "Başarısız"};

function saveFile(name: string, data: Uint8Array) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], {type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const amount = (n: number | null) => n === null ? "Sayım bekliyor" : countText(n);

function PreviewList({rows}: {rows: PreviewRow[]}) {
  return <ol className="import-rows" aria-label="Önizleme satırları">
    {rows.map(r => <li key={r.row} className={"import-row import-" + r.kind} data-row={r.row} data-kind={r.kind}>
      <span className="import-row-no">{r.row}. satır</span>
      <span className="import-row-product"><b>{r.name || "Ad yok"}</b><small className="mono">{r.sku || "SKU yok"}{r.barcode ? " · " + r.barcode : ""}</small></span>
      <span className="import-row-change">{r.kind === "create" ? <>Yeni · <b>{countText(r.after ?? 0)}</b> adet</>
        : r.kind === "error" ? kindNames.error
          : <><span>{amount(r.before)}</span> → <b>{countText(r.after ?? 0)}</b>{r.kind === "unchanged" && <small> değişmiyor</small>}</>}</span>
      {r.problems.length > 0 && <ul className="import-problems">{r.problems.map(p => <li key={p}>{p}</li>)}</ul>}
    </li>)}
  </ol>;
}

function SyncStatus({status, error, onRefresh, loading}: {status: StockSyncStatus | null; error: string; onRefresh: () => void; loading: boolean}) {
  return <section className="import-sync" aria-labelledby="import-sync-title">
    <h3 id="import-sync-title">Mağaza stok eşitlemesi</h3>
    {error ? <p className="inline-error" role="alert">{error}</p>
      : !status ? <p className="direct-help">Eşitleme durumu okunuyor…</p>
        : !status.stores.length ? <p className="direct-help">{status.running ? "Eşitleme sürüyor." : "Eşitlenecek bağlı mağaza ilanı yok."}</p>
          : <ul className="import-sync-list">{status.stores.map(st => <li key={st.channel + st.account} data-state={st.state}>
            <b>{salesNames[st.channel]} · {st.account}</b>
            <span className={st.state === "error" ? "negative-amount" : undefined}>{syncNames[st.state]}{st.detail ? " · " + st.detail : ""}</span>
          </li>)}</ul>}
    {status?.running && status.stores.length > 0 && <p className="direct-help">Eşitleme sürüyor; durum birkaç saniye içinde güncellenir.</p>}
    {status?.finishedAt && <p className="direct-help">Son eşitleme {dateTime(status.finishedAt, {dateStyle: "short", timeStyle: "short"})}</p>}
    <button type="button" className="btn subtle" onClick={onRefresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" className={loading ? "spin" : undefined}/> Durumu yenile</button>
  </section>;
}

type Run = {plan: ImportRow[]; results: Map<number, ImportResult>; busy: boolean; problem: string; unknown: number[]};

export function StockImportDialog({cards, close, importStock}: {cards: DirectProduct[]; close: () => void; importStock: ImportStock}) {
  const client = usePanelClient();
  const [file, setFile] = useState(""), [reading, setReading] = useState(false), [error, setError] = useState("");
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [sync, setSync] = useState<{status: StockSyncStatus | null; error: string; loading: boolean}>({status: null, error: "", loading: false});
  const lock = useRef(false), live = useRef(true), input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { live.current = false; }, []);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked) return;
    setFile(picked.name); setError(""); setPreview(null); setRun(null); setReading(true);
    try {
      const read = await readStockFile(new Uint8Array(await picked.arrayBuffer()));
      if (!live.current) return;
      // Önizleme bu andaki kartlarla dondurulur; onaydan önce kart değişirse sunucu satırı çakışma diye reddeder.
      if ("error" in read) setError(read.error); else setPreview(previewImport(read.lines, cards));
    } catch { if (live.current) setError("Dosya okunamadı. Excel'de .xlsx olarak yeniden kaydedip deneyin."); }
    finally { if (live.current) setReading(false); }
  }

  async function readSync() {
    setSync(s => ({...s, loading: true, error: ""}));
    const controller = new AbortController();
    try {
      const reply = await client.stockSync.read(controller.signal);
      if (!live.current) return;
      if (!reply.ok) setSync({status: null, error: reply.body.error ?? "Eşitleme durumu okunamadı.", loading: false});
      else setSync({status: reply.body, error: "", loading: false});
    } catch { if (live.current) setSync({status: null, error: "Eşitleme durumu okunamadı. Bağlantınızı kontrol edin.", loading: false}); }
  }

  /** Planı gönderir. Yeniden denemede yalnız sonucu kesin olmayan satırlar aynı kimlik ve revizyonlarla tekrar gönderilir. */
  async function send(current: Run) {
    if (lock.current) return;
    lock.current = true;
    const results = new Map(current.results);
    const pending = current.plan.filter(r => !results.has(r.row));
    setRun({...current, busy: true, problem: "", unknown: []});
    let problem = "", unknown: number[] = [];
    for (const part of chunks(pending)) {
      let outcome: ImportOutcome;
      try { outcome = await importStock(part); }
      catch (e) { outcome = {kind: "unknown", error: e instanceof Error ? e.message : "Bağlantı kesildi."}; }
      if (outcome.kind === "done") {
        for (const r of outcome.results) results.set(r.row, r);
        if (live.current) setRun(r => r && {...r, results: new Map(results)});
        continue;
      }
      problem = outcome.error;
      if (outcome.kind === "unknown") unknown = part.map(r => r.row);
      break;
    }
    lock.current = false;
    if (!live.current) return;
    setRun({...current, results, busy: false, problem, unknown});
    if (!problem || results.size) void readSync();
  }

  function confirm() {
    if (!preview || lock.current) return;
    const plan = importPlan(preview);
    if (!plan.length) return;
    void send({plan, results: new Map(), busy: false, problem: "", unknown: []});
  }

  const counts = preview ? previewCounts(preview) : null, actionable = counts ? counts.create + counts.count : 0;
  const results = run ? [...run.results.values()] : [];
  const done = (status: ImportResult["status"]) => results.filter(r => r.status === status);
  const finished = !!run && !run.busy && run.results.size === run.plan.length;
  const remaining = run ? run.plan.length - run.results.size : 0;
  return <Dialog title="Excel'den stok yükle" onClose={close} freeze={!!run?.busy} className="import-dialog">
    {!run && <>
      <p className="dialog-help">Excel’deki adet <b>yeni fiziki sayım adedidir</b>: mevcut 34, dosyada 30 ise sonuç 30 olur. Ürünler SKU ile eşleşir; yeni SKU için ürün adı gerekir, barkod isteğe bağlıdır. Dosyada olmayan kart, mevcut kartın satış fiyatı ve alış maliyeti değişmez.</p>
      <div className="import-actions">
        <button type="button" className="btn subtle" onClick={() => saveFile(templateName, stockTemplate(cards))}><Download size={16} aria-hidden="true"/> Şablonu indir (.xlsx)</button>
        <button type="button" className="btn primary" onClick={() => input.current?.click()} disabled={reading}><Upload size={16} aria-hidden="true"/> {reading ? "Okunuyor…" : file ? "Başka dosya seç" : "Dosya seç"}</button>
        <input ref={input} type="file" className="sr-only" aria-label="Stok dosyası (.xlsx)" tabIndex={-1}
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={choose}/>
      </div>
      <p className="direct-help">Sütunlar: SKU, Ürün adı, Barkod, Fiziki stok adedi. En çok 2 MB ve {countText(maxImportRows)} ürün satırı. SKU ve barkod metin olarak okunur; başındaki sıfır korunur. Formül, negatif veya ondalıklı adet ve tekrarlanan SKU işlenmez.</p>
      {file && <p className="direct-help"><FileSpreadsheet size={14} aria-hidden="true"/> {file}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {preview && counts && <section className="import-preview" aria-labelledby="import-preview-title">
        <h3 id="import-preview-title">Önizleme</h3>
        <ul className="import-counts" role="list">
          <li data-kind="create"><b>{countText(counts.create)}</b> yeni kart</li>
          <li data-kind="count"><b>{countText(counts.count)}</b> adedi değişecek</li>
          <li data-kind="unchanged"><b>{countText(counts.unchanged)}</b> değişmeyecek</li>
          <li data-kind="error"><b>{countText(counts.error)}</b> hatalı</li>
        </ul>
        {counts.error > 0 && <p className="notice warning"><CircleAlert size={16} aria-hidden="true"/>Hatalı satırlar işlenmez. Düzeltip dosyayı yeniden seçebilir veya yalnız geçerli satırları kaydedebilirsiniz.</p>}
        {counts.create > 0 && <p className="direct-help">Yeni kartların satış fiyatı 0,00 ve alış maliyeti boş açılır; Satış fiyatları sekmesinden girin.</p>}
        <PreviewList rows={preview}/>
        <div className="dialog-actions">
          <button type="button" className="btn subtle" onClick={close}>Vazgeç</button>
          <button type="button" className="btn primary" onClick={confirm} disabled={!actionable}>
            {actionable ? "Onayla ve " + countText(actionable) + " satırı kaydet" : "Kaydedilecek değişiklik yok"}</button>
        </div>
      </section>}
    </>}
    {run && <section className="import-result" aria-labelledby="import-result-title">
      <h3 id="import-result-title">{run.busy ? "Kaydediliyor…" : finished ? "Yükleme tamamlandı" : "Yükleme yarıda kaldı"}</h3>
      <p role="status" className="import-progress"><progress max={run.plan.length} value={run.results.size}/>
        <span>{countText(run.results.size)} / {countText(run.plan.length)} satırın sonucu kesin</span></p>
      <ul className="import-counts" role="list">
        <li data-kind="count"><b>{countText(done("counted").length)}</b> sayım kaydedildi</li>
        <li data-kind="create"><b>{countText(done("created").length)}</b> kart eklendi</li>
        <li data-kind="error"><b>{countText(done("conflict").length + done("error").length)}</b> işlenmedi</li>
      </ul>
      {run.problem && <p className="inline-error" role="alert">{run.problem}{" "}
        {run.unknown.length ? `Yanıt alınamadı: ${run.unknown.map(n => n + ".").join(", ")} satırın durumu bilinmiyor. Yeniden denemede aynı plan gönderilir; önceki denemede yazılmış sayım tekrarlanmaz.`
          : `${countText(remaining)} satır gönderilmedi.`}</p>}
      {results.some(r => r.status === "conflict" || r.status === "error" || r.repeated) && <ul className="import-problems">
        {results.filter(r => r.status === "conflict" || r.status === "error" || r.repeated).sort((a, b) => a.row - b.row).map(r =>
          <li key={r.row} data-row={r.row}>{r.row}. satır ({r.sku}): {r.repeated ? "Önceki denemede kaydedilmişti; tekrar uygulanmadı." : r.message}</li>)}
      </ul>}
      {!run.busy && remaining > 0 && <div className="dialog-actions">
        <button type="button" className="btn primary" onClick={() => void send(run)}><RefreshCw size={15} aria-hidden="true"/> Kalan {countText(remaining)} satırı yeniden dene</button>
      </div>}
      {!run.busy && run.results.size > 0 && <SyncStatus status={sync.status} error={sync.error} loading={sync.loading} onRefresh={() => void readSync()}/>}
      {finished && <div className="dialog-actions">
        <p className="price-saved" role="status"><CircleCheck size={15} aria-hidden="true"/> Önizlemedeki işlenebilir satırların hepsi sonuçlandı.</p>
        <button type="button" className="btn primary" onClick={close}>Kapat</button>
      </div>}
    </section>}
  </Dialog>;
}
