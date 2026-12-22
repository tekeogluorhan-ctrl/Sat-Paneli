"use client";
// Ürünler ve stok → Ürün Yapısı Bakımı (#118). Solda kategori ağacı; sağda seçili grubun alanları, izinli seçenekleri,
// modelleri, SKU kombinasyonları ve ürün adı önizlemesi. Her tanım değişikliği önce sunucuda önizlenir (etkilenen kartlar,
// incelemeye kalanlar), sonra açık onayla uygulanır. Hesap ve doğrulama sunucudadır; demo aynı planlayıcıyı bellekte çalıştırır.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, CircleAlert, Download, FileSpreadsheet, FolderTree, Plus, Search, Trash2 } from "lucide-react";
import {
  attributesOf, axesOf, childLevel, kindNames, levelNames, nodeUsable, optionsOf, standardName, StructureError, visible, checkCombo,
  type ClassifyRow, type Condition, type Effects, type FieldKind, type Level, type PField, type PModel, type PNode, type Structure,
  type StructureView,
} from "@/lib/commerce/product-structure";
import { classifyTemplate, classifyTemplateName, readClassifyFile } from "@/lib/commerce/product-structure-sheet";
import type { SheetRow } from "@/lib/commerce/product-structure";
import { Dialog } from "./panel-ui";
import { usePanelClient, type StructureClient } from "./panel-client";
import { ListingTitleButton } from "./listing-title";
import { productTabHash } from "./product-tabs";

type Pending = {title: string; command: Record<string, unknown>; effects: Effects & {token: string}; done?: (v: StructureView) => void; changed?: boolean};
type Table = "nodes" | "fields" | "options" | "units" | "models";
const uuid = () => crypto.randomUUID();
const tr = (s: string) => s.toLocaleLowerCase("tr");

/** Uygulanan değişiklik fiziki kartı (ekleme, ad/varyant) veya sınıflandırmayı (birim/içerik) değiştirdi mi? */
const touchesCards = (e: Effects | undefined) => !!e && (["cards", "skus"] as const).some(t => {
  const c = e.counts[t];
  return !!c && c.insert + c.update + c.delete > 0;
});
/** Fiziki envanter eşitlemesi (#123): idle → loading → ok | error. */
type InventorySync = "idle" | "loading" | "ok" | "error";

function useStructure(client: StructureClient, onCardsChanged?: () => Promise<boolean>) {
  const [data, setData] = useState<StructureView | null>(null);
  const [sync, setSync] = useState<InventorySync>("idle");
  const syncSeq = useRef(0);
  /**
   * Kart veya sınıflandırma değişikliği uygulandıktan sonra aynı oturumdaki fiziki envanter yeniden okunur (#123). Yalnız okuma:
   * yeniden deneme kartı veya stok hareketini tekrar yazmaz. Önizleme, iptal ve başarısız uygulama bunu tetiklemez.
   */
  const syncInventory = useCallback(async () => {
    if (!onCardsChanged) return;
    const mine = ++syncSeq.current;
    setSync("loading");
    let ok = false;
    try { ok = await onCardsChanged(); } catch { ok = false; }
    if (mine === syncSeq.current) setSync(ok ? "ok" : "error");
  }, [onCardsChanged]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    client.read().then(r => { if (!live) return; if (r.ok && r.body.structure) setData(r.body.structure); else setError(r.body.error || "Ürün yapısı yüklenemedi."); },
      () => live && setError("Ürün yapısı yüklenemedi."));
    return () => { live = false; };
  }, [client]);
  /** Önizle: sunucu planı yazmadan hesaplar. Hata kullanıcıya gösterilir; 409'da güncel yapı uygulanır. */
  const preview = useCallback(async (title: string, command: Record<string, unknown>, done?: Pending["done"]) => {
    setBusy(true); setError("");
    try {
      const r = await client.save({...command, preview: true});
      if (r.body.structure) setData(r.body.structure);
      if (!r.ok || !r.body.effects) { setError(r.body.error || "Önizleme yapılamadı."); return false; }
      setPending({title, command, effects: r.body.effects, done});
      return true;
    } catch { setError("Önizleme yapılamadı. Bağlantıyı kontrol edin."); return false; }
    finally { setBusy(false); }
  }, [client]);
  const apply = useCallback(async () => {
    if (!pending) return;
    setBusy(true); setError("");
    try {
      // Uygula kullanıcının gördüğü önizlemenin kimliğini taşır; etkiler değiştiyse sunucu yazmaz ve yeni önizlemeyi döndürür.
      const r = await client.save({...pending.command, preview: false, token: pending.effects.token});
      if (r.body.structure) setData(r.body.structure);
      if (!r.ok && r.status === 409 && r.body.effects) { setPending({...pending, effects: r.body.effects, changed: true}); return; }
      if (!r.ok) { setError(r.body.error || "Değişiklik uygulanamadı."); setPending(null); return; }
      pending.done?.(r.body.structure!);
      setPending(null);
      if (touchesCards(r.body.effects)) void syncInventory();
    } catch { setError("Değişiklik uygulanamadı. Bağlantıyı kontrol edin."); }
    finally { setBusy(false); }
  }, [client, pending, syncInventory]);
  return {data, error, setError, pending, setPending, busy, preview, apply, sync, syncInventory};
}

/** `onCardsChanged`: kart/sınıflandırma değişikliğinden sonra fiziki envanteri yeniden okur; okunup uygulandıysa true (#123). */
export default function ProductStructure({onCardsChanged}: {onCardsChanged?: () => Promise<boolean>}) {
  const client = usePanelClient().structure;
  if (!client) return <section className="panel record-panel structure-panel"><p className="empty">Ürün yapısı bu çalışma alanında kullanılamıyor.</p></section>;
  return <StructureScreen client={client} onCardsChanged={onCardsChanged}/>;
}

function StructureScreen({client, onCardsChanged}: {client: StructureClient; onCardsChanged?: () => Promise<boolean>}) {
  const st = useStructure(client, onCardsChanged);
  const {data, error, pending, busy, preview} = st;
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"units" | "excel" | null>(null);
  const node = data?.nodes.find(n => n.id === selected) ?? null;
  const loaded = !!data?.templates.length;
  return <div className="structure-page">
    <section className="panel record-panel structure-panel" aria-labelledby="structure-title">
      <div className="section-heading"><h2 id="structure-title">Ürün Yapısı Bakımı</h2>
        <div className="structure-actions">
          <button className="btn subtle" type="button" disabled={busy || !data} onClick={() => void preview("Nalburiye kategori şablonunu yükle", {action: "load-template"})}>
            <FolderTree size={16} aria-hidden="true"/>{loaded ? "Şablonu yeniden yükle" : "Nalburiye şablonunu yükle"}</button>
          <button className="btn subtle" type="button" disabled={!data} onClick={() => setDialog("units")}>Satış birimleri</button>
          <button className="btn subtle" type="button" disabled={!data} onClick={() => setDialog("excel")}><FileSpreadsheet size={16} aria-hidden="true"/>Excel ile sınıflandır</button>
        </div></div>
      <p className="structure-help">Sıra: Ana grup → Mal grubu → Harici mal grubu → Model → Varyant eksenleri → Satış birimi → Birim içeriği. Her değişiklik önce
        önizlenir. Kullanımdaki kayıtlar silinmez, pasife alınır; pasif kayıtlar eski kartlarda görünür, yeni seçimlerde çıkmaz.</p>
      {error && <p className="notice warning structure-error" role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}</p>}
      {st.sync === "loading" && <p className="notice structure-sync" role="status">Fiziki envanter güncelleniyor…</p>}
      {st.sync === "ok" && <p className="notice success structure-sync" role="status">Fiziki envanter güncellendi; yeni kart &ldquo;Mevcut ürüne stok gir&rdquo;de seçilebilir.
        <a className="text-btn" href={productTabHash("envanter")}>Fiziki envantere dön</a></p>}
      {st.sync === "error" && <p className="notice warning structure-sync" role="alert"><CircleAlert size={16} aria-hidden="true"/>Değişiklik kaydedildi; fiziki envanter
        yenilenemedi. Stok girişinden önce envanteri yeniden okuyun (kart tekrar açılmaz).
        <button className="text-btn" type="button" onClick={() => void st.syncInventory()}>Envanteri yeniden oku</button></p>}
      {pending && <Confirm pending={pending} busy={busy} apply={() => void st.apply()} cancel={() => st.setPending(null)}/>}
      {!data ? !error && <p className="empty" role="status">Ürün yapısı yükleniyor…</p>
        : <div className="structure-layout">
          <Tree data={data} selected={selected} select={setSelected} preview={preview} busy={busy}/>
          <div className="structure-detail">
            {node ? <NodeDetail key={node.id} data={data} node={node} preview={preview} busy={busy} select={setSelected}/>
              : <p className="empty">{data.nodes.length ? "Soldaki ağaçtan bir kategori seçin." : "Ağaç boş. Nalburiye şablonunu yükleyin veya ana grup ekleyin."}</p>}
          </div>
        </div>}
    </section>
    {dialog === "units" && data && <Units data={data} preview={preview} busy={busy} close={() => setDialog(null)}/>}
    {dialog === "excel" && data && <Classify data={data} client={client} close={() => setDialog(null)} onApplied={() => void st.syncInventory()}/>}
  </div>;
}

// ── Önizleme / onay ────────────────────────────────────────────────────────────────────────────────────────────
const tableNames: Record<string, string> = {nodes: "kategori", fields: "alan", options: "seçenek", units: "birim", models: "model", skus: "sınıflandırma", cards: "kart", templates: "şablon kaydı"};
function Confirm({pending, busy, apply, cancel}: {pending: Pending; busy: boolean; apply: () => void; cancel: () => void}) {
  const e = pending.effects;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, [pending]);
  const counts = Object.entries(e.counts).flatMap(([t, c]) => [c.insert && `${c.insert} ${tableNames[t]} eklenir`, c.update && `${c.update} ${tableNames[t]} güncellenir`,
    c.delete && `${c.delete} ${tableNames[t]} silinir`].filter(Boolean) as string[]);
  const nothing = !counts.length || !!e.conflicts?.length;
  return <div className="structure-confirm" role="region" aria-labelledby="confirm-title" tabIndex={-1} ref={ref}>
    <h3 id="confirm-title">Önizleme · {pending.title}</h3>
    {pending.changed && <p className="notice warning" role="alert"><CircleAlert size={16} aria-hidden="true"/>Önizlemeden sonra ürün yapısı veya etkilenen kartlar değişti. Hiçbir şey yazılmadı; güncel önizlemeyi kontrol edip yeniden onaylayın.</p>}
    {!!e.conflicts?.length && <div><h4>Kod çakışması: şablon yüklenmez</h4>
      <ul className="structure-list warn">{e.conflicts.map(c => <li key={c}>{c}</li>)}</ul></div>}
    {e.sku && <p className={e.sku.existing ? "notice warning" : "notice success"}>{e.sku.existing ? "Bu kombinasyon zaten var: " : "Açılacak kart: "}
      <b>{e.sku.name}</b> · SKU <b>{e.sku.sku}</b></p>}
    {e.notes.map(n => <p key={n} className="structure-note">{n}</p>)}
    <p className="structure-note">{nothing ? "Yazılacak değişiklik yok." : counts.join(" · ") + "."}</p>
    {!!e.renamed.length && <div><h4>Adı güncellenecek kartlar (kimlik ve SKU aynı kalır)</h4>
      <ul className="structure-list">{e.renamed.map(r => <li key={r.productId}><b>{r.sku}</b>: {r.before} → {r.after}</li>)}</ul></div>}
    {!!e.review.length && <div><h4>İncelemeye kalacak kartlar</h4>
      <ul className="structure-list warn">{e.review.map(r => <li key={r.productId}><b>{r.sku}</b> {r.name}: {r.reason}</li>)}</ul></div>}
    <div className="dialog-actions">
      <button className="btn subtle" type="button" onClick={cancel} disabled={busy}>Vazgeç</button>
      {!nothing && <button className="btn primary" type="button" onClick={apply} disabled={busy}>{busy ? "Uygulanıyor…" : "Uygula"}</button>}
    </div>
  </div>;
}

type PreviewFn = (title: string, command: Record<string, unknown>, done?: Pending["done"]) => Promise<boolean>;
const ActiveTag = ({active}: {active: boolean}) => active ? null : <span className="status-tag neutral">Pasif</span>;

function RowActions({table, k, revision, active, label, preview, busy}: {table: Table; k: string; revision: string; active: boolean; label: string; preview: PreviewFn; busy: boolean}) {
  return <>
    <button className="text-btn" type="button" disabled={busy} onClick={() => void preview((active ? "Pasife al: " : "Aktif yap: ") + label,
      {action: "set-active", table, key: k, revision, active: !active})}>{active ? "Pasife al" : "Aktif yap"}</button>
    <button className="icon-btn" type="button" disabled={busy} aria-label={"Sil: " + label}
      onClick={() => void preview("Sil: " + label, {action: "remove", table, key: k, revision})}><Trash2 size={16} aria-hidden="true"/></button>
  </>;
}

// ── Ağaç ───────────────────────────────────────────────────────────────────────────────────────────────────────
function Tree({data, selected, select, preview, busy}: {data: StructureView; selected: string | null; select: (id: string) => void; preview: PreviewFn; busy: boolean}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const children = (parent: string | null) => data.nodes.filter(n => n.parentId === parent).sort((a, b) => a.code.localeCompare(b.code, "tr"));
  const query = tr(q.trim());
  const matches = (n: PNode): boolean => !query || tr(n.code + " " + n.name).includes(query) || children(n.id).some(matches);
  const toggle = (id: string) => setOpen(o => { const x = new Set(o); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const item = (n: PNode): ReactNode => {
    if (!matches(n)) return null;
    const kids = children(n.id), expanded = !!query || open.has(n.id);
    return <li key={n.id}>
      <div className="tree-row" data-selected={selected === n.id} data-active={n.active}>
        {kids.length ? <button className="icon-btn tree-toggle" type="button" aria-expanded={expanded} aria-label={(expanded ? "Daralt: " : "Genişlet: ") + n.name}
          onClick={() => toggle(n.id)}><ChevronRight size={16} aria-hidden="true"/></button> : <span className="tree-toggle" aria-hidden="true"/>}
        <button className="tree-node" type="button" aria-current={selected === n.id ? "true" : undefined} onClick={() => select(n.id)}>
          <span className="tree-code">{n.code}</span>{n.name}{!n.active && <span className="sr-only"> (pasif)</span>}</button>
        <ActiveTag active={n.active}/>
      </div>
      {kids.length > 0 && expanded && <ul>{kids.map(item)}</ul>}
    </li>;
  };
  return <nav className="structure-tree" aria-label="Kategori ağacı">
    <label className="search-box"><Search size={16} aria-hidden="true"/><span className="sr-only">Kategori ara</span>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Kod veya ad ara"/></label>
    <ul className="tree-root">{children(null).map(item)}</ul>
    <NodeForm level="main" parent={null} data={data} preview={preview} busy={busy} done={id => select(id)}/>
  </nav>;
}

function NodeForm({level, parent, data, preview, busy, done, edit}: {level: Level; parent: PNode | null; data: StructureView; preview: PreviewFn; busy: boolean;
  done?: (id: string) => void; edit?: PNode}) {
  const siblings = data.nodes.filter(n => n.level === level && n.parentId === (parent?.id ?? null));
  const nextCode = () => {
    const width = level === "main" ? 2 : (parent?.code.length ?? 0) + 2;
    const used = new Set(data.nodes.filter(n => n.level === level).map(n => n.code));
    for (let i = siblings.length + 1; i < 100; i++) { const c = (parent?.code ?? "") + String(i).padStart(2, "0"); if (c.length === width && !used.has(c)) return c; }
    return "";
  };
  const [open, setOpen] = useState(!!edit);
  const [code, setCode] = useState(edit?.code ?? "");
  const [name, setName] = useState(edit?.name ?? "");
  if (!open) return <button className="text-btn" type="button" disabled={busy || (parent ? !nodeUsable(data as Structure, parent) : false)}
    onClick={() => { setOpen(true); setCode(nextCode()); }}><Plus size={16} aria-hidden="true"/>{levelNames[level]} ekle</button>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = edit?.id ?? uuid();
    void preview((edit ? "Düzenle: " : "Yeni " + tr(levelNames[level]) + ": ") + name, {action: "save-node", id, revision: edit?.revision ?? null, level,
      parentId: parent?.id ?? null, code, name}, () => { setOpen(false); if (!edit) { setName(""); done?.(id); } });
  };
  return <form className="structure-form" onSubmit={submit} aria-label={edit ? "Kategoriyi düzenle" : levelNames[level] + " ekle"}>
    <label className="field">Kod<input value={code} onChange={e => setCode(e.target.value)} required maxLength={32} inputMode="text"/></label>
    <label className="field">{levelNames[level]} adı<input value={name} onChange={e => setName(e.target.value)} required maxLength={120}/></label>
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={() => setOpen(false)}>Vazgeç</button>
      <button className="btn subtle" type="submit" disabled={busy}>Önizle</button></div>
  </form>;
}

// ── Seçili düğüm ───────────────────────────────────────────────────────────────────────────────────────────────
function NodeDetail({data, node, preview, busy, select}: {data: StructureView; node: PNode; preview: PreviewFn; busy: boolean; select: (id: string) => void}) {
  const [editing, setEditing] = useState(false);
  const path = useMemo(() => { const out: PNode[] = []; for (let n: PNode | undefined = node; n; n = data.nodes.find(x => x.id === n!.parentId)) out.unshift(n); return out; }, [data, node]);
  const child = childLevel[node.level];
  const kids = data.nodes.filter(n => n.parentId === node.id).sort((a, b) => a.code.localeCompare(b.code, "tr"));
  return <article className="structure-node" aria-labelledby="node-title">
    <p className="structure-path">{path.map((n, i) => <span key={n.id}>{i > 0 && " › "}{i < path.length - 1
      ? <button className="text-btn" type="button" onClick={() => select(n.id)}>{n.name}</button> : n.name}</span>)}</p>
    <div className="structure-node-head">
      <h3 id="node-title"><span className="tree-code">{node.code}</span>{node.name}</h3>
      <span className="status-tag neutral">{levelNames[node.level]}</span><ActiveTag active={node.active}/>
      <div className="structure-row-actions">
        <button className="text-btn" type="button" onClick={() => setEditing(e => !e)}>Düzenle</button>
        <RowActions table="nodes" k={node.id} revision={node.revision} active={node.active} label={node.name} preview={preview} busy={busy}/>
      </div>
    </div>
    {node.classCode && <p className="structure-note">Şablon sınıfı {node.classCode} · varyant ekseni notu: {node.axisNote || "—"}</p>}
    {editing && <NodeForm level={node.level} parent={data.nodes.find(n => n.id === node.parentId) ?? null} data={data} preview={preview} busy={busy} edit={node}/>}
    {child && <section className="structure-section" aria-label={levelNames[child] + " listesi"}>
      <h4>{levelNames[child]}</h4>
      {kids.length ? <ul className="structure-chips">{kids.map(k => <li key={k.id}><button className="chip" type="button" onClick={() => select(k.id)}>
        <span className="tree-code">{k.code}</span>{k.name}{!k.active && " · pasif"}</button></li>)}</ul> : <p className="structure-note">Henüz yok.</p>}
      <NodeForm level={child} parent={node} data={data} preview={preview} busy={busy} done={select}/>
    </section>}
    {node.level !== "group" && <Fields data={data} node={node} preview={preview} busy={busy}/>}
    {node.level === "external" && <Models data={data} node={node} preview={preview} busy={busy}/>}
  </article>;
}

const conditionText = (data: StructureView, w: Condition | null) => !w ? "Her zaman" : "unit" in w ? "Birim: " + w.unit.join(", ")
  : (data.fields.find(f => f.id === w.field)?.label ?? "?") + ": " + w.options.map(o => data.options.find(x => x.id === o)?.label ?? "?").join(", ");

function Fields({data, node, preview, busy}: {data: StructureView; node: PNode; preview: PreviewFn; busy: boolean}) {
  const fields = data.fields.filter(f => f.scopeId === node.id).sort((a, b) => a.sort - b.sort);
  const [edit, setEdit] = useState<PField | "new" | null>(null);
  const [options, setOptions] = useState<string | null>(null);
  const axis = node.level === "external";
  return <section className="structure-section" aria-labelledby={"fields-" + node.id}>
    <h4 id={"fields-" + node.id}>{axis ? "Varyant eksenleri (SKU'yu ayırır)" : "Model özellikleri (ana grup alanları)"}</h4>
    {fields.length ? <div className="table-wrap"><table className="structure-table">
      <thead><tr><th>Sıra</th><th>Alan</th><th>Tür</th><th>Zorunlu</th><th>Görünme koşulu</th><th><span className="sr-only">İşlemler</span></th></tr></thead>
      <tbody>{fields.map((f, i) => <FieldRow key={f.id} f={f} i={i} last={i === fields.length - 1} data={data} preview={preview} busy={busy}
        edit={() => setEdit(f)} toggleOptions={() => setOptions(o => o === f.id ? null : f.id)} showOptions={options === f.id}/>)}</tbody></table></div>
      : <p className="structure-note">{axis ? "Varyant ekseni yok: model tekil ürün (tek SKU) olarak açılır." : "Model özelliği tanımlanmamış."}</p>}
    {edit ? <FieldForm key={edit === "new" ? "new" : edit.id} data={data} node={node} field={edit === "new" ? null : edit} preview={preview} busy={busy} close={() => setEdit(null)}/>
      : <button className="text-btn" type="button" disabled={busy || !nodeUsable(data as Structure, node)} onClick={() => setEdit("new")}><Plus size={16} aria-hidden="true"/>{axis ? "Varyant ekseni ekle" : "Özellik ekle"}</button>}
  </section>;
}

function FieldRow({f, i, last, data, preview, busy, edit, toggleOptions, showOptions}: {f: PField; i: number; last: boolean; data: StructureView; preview: PreviewFn; busy: boolean;
  edit: () => void; toggleOptions: () => void; showOptions: boolean}) {
  const opts = optionsOf(data as Structure, f.id);
  return <>
    <tr data-active={f.active}>
      <td className="num">{i + 1}<span className="structure-move">
        <button className="icon-btn" type="button" disabled={busy || i === 0} aria-label={"Yukarı taşı: " + f.label}
          onClick={() => void preview("Sırayı değiştir: " + f.label, {action: "move-field", id: f.id, revision: f.revision, direction: -1})}><ArrowUp size={14} aria-hidden="true"/></button>
        <button className="icon-btn" type="button" disabled={busy || last} aria-label={"Aşağı taşı: " + f.label}
          onClick={() => void preview("Sırayı değiştir: " + f.label, {action: "move-field", id: f.id, revision: f.revision, direction: 1})}><ArrowDown size={14} aria-hidden="true"/></button></span></td>
      <td>{f.label} <ActiveTag active={f.active}/></td>
      <td>{kindNames[f.kind]}{f.kind === "number" && f.unit ? " (" + f.unit + ")" : ""}
        {f.kind === "option" && <> · <button className="text-btn" type="button" aria-expanded={showOptions} onClick={toggleOptions}>{opts.length} seçenek</button></>}</td>
      <td>{f.required ? "Evet" : "Hayır"}</td>
      <td>{conditionText(data, f.showWhen)}</td>
      <td className="structure-row-actions"><button className="text-btn" type="button" onClick={edit}>Düzenle</button>
        <RowActions table="fields" k={f.id} revision={f.revision} active={f.active} label={f.label} preview={preview} busy={busy}/></td>
    </tr>
    {showOptions && <tr><td colSpan={6}><Options data={data} field={f} preview={preview} busy={busy}/></td></tr>}
  </>;
}

function FieldForm({data, node, field, preview, busy, close}: {data: StructureView; node: PNode; field: PField | null; preview: PreviewFn; busy: boolean; close: () => void}) {
  const [label, setLabel] = useState(field?.label ?? "");
  const [kind, setKind] = useState<FieldKind>(field?.kind ?? "number");
  const [unit, setUnit] = useState(field?.unit ?? "");
  const [required, setRequired] = useState(field?.required ?? false);
  const w = field?.showWhen ?? null;
  const [mode, setMode] = useState<"none" | "unit" | "field">(!w ? "none" : "unit" in w ? "unit" : "field");
  const [units, setUnits] = useState<string[]>(w && "unit" in w ? w.unit : []);
  const [by, setBy] = useState(w && "field" in w ? w.field : "");
  const [byOptions, setByOptions] = useState<string[]>(w && "field" in w ? w.options : []);
  const optionFields = data.fields.filter(f => f.scopeId === node.id && f.kind === "option" && f.id !== field?.id);
  const toggle = (list: string[], v: string) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const showWhen = mode === "unit" ? {unit: units} : mode === "field" ? {field: by, options: byOptions} : null;
    void preview((field ? "Alanı düzenle: " : "Yeni alan: ") + label, {action: "save-field", id: field?.id ?? uuid(), revision: field?.revision ?? null, scopeId: node.id,
      label, kind, unit: kind === "number" ? unit : "", required, showWhen}, close);
  };
  return <form className="structure-form" onSubmit={submit} aria-label={field ? "Alanı düzenle" : "Alan ekle"}>
    <label className="field">Alan adı<input value={label} onChange={e => setLabel(e.target.value)} required maxLength={60}/></label>
    <label className="field">Tür<select value={kind} onChange={e => setKind(e.target.value as FieldKind)}>
      {(Object.keys(kindNames) as FieldKind[]).map(k => <option key={k} value={k}>{kindNames[k]}</option>)}</select></label>
    {kind === "number" && <label className="field">Ölçü birimi<input value={unit} onChange={e => setUnit(e.target.value)} maxLength={12} placeholder="mm, cm, V, Ah…"/></label>}
    <label className="check"><input type="checkbox" checked={required} onChange={e => setRequired(e.target.checked)}/>Zorunlu</label>
    <fieldset className="structure-condition"><legend>Görünme koşulu</legend>
      <label className="check"><input type="radio" name="when" checked={mode === "none"} onChange={() => setMode("none")}/>Her zaman</label>
      {node.level === "external" && <label className="check"><input type="radio" name="when" checked={mode === "unit"} onChange={() => setMode("unit")}/>Satış birimine göre</label>}
      {optionFields.length > 0 && <label className="check"><input type="radio" name="when" checked={mode === "field"} onChange={() => setMode("field")}/>Başka bir seçime göre</label>}
      {mode === "unit" && <div className="structure-checks">{data.units.map(u => <label key={u.code} className="check">
        <input type="checkbox" checked={units.includes(u.code)} onChange={() => setUnits(l => toggle(l, u.code))}/>{u.code}</label>)}</div>}
      {mode === "field" && <div className="structure-checks">
        <label className="field">Alan<select value={by} onChange={e => { setBy(e.target.value); setByOptions([]); }}><option value="">Seçin</option>
          {optionFields.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
        {optionsOf(data as Structure, by).map(o => <label key={o.id} className="check"><input type="checkbox" checked={byOptions.includes(o.id)}
          onChange={() => setByOptions(l => toggle(l, o.id))}/>{o.label}</label>)}</div>}
    </fieldset>
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
      <button className="btn subtle" type="submit" disabled={busy}>Önizle</button></div>
  </form>;
}

function Options({data, field, preview, busy}: {data: StructureView; field: PField; preview: PreviewFn; busy: boolean}) {
  const [label, setLabel] = useState("");
  const [edit, setEdit] = useState<{id: string; label: string; revision: string} | null>(null);
  const opts = optionsOf(data as Structure, field.id);
  return <div className="structure-options">
    <ul className="structure-chips">{opts.map(o => <li key={o.id} className="option-chip" data-active={o.active}>
      {edit?.id === o.id ? <form onSubmit={e => { e.preventDefault(); void preview("Seçeneği düzenle: " + edit.label, {action: "save-option", id: o.id, revision: o.revision,
        fieldId: field.id, label: edit.label}, () => setEdit(null)); }}>
        <label className="sr-only" htmlFor={"opt-" + o.id}>Seçenek adı</label>
        <input id={"opt-" + o.id} value={edit.label} onChange={e => setEdit({...edit, label: e.target.value})} maxLength={60}/>
        <button className="text-btn" type="submit" disabled={busy}>Önizle</button></form>
        : <><span>{o.label}</span><ActiveTag active={o.active}/>
          <button className="text-btn" type="button" onClick={() => setEdit({id: o.id, label: o.label, revision: o.revision})}>Düzenle</button>
          <RowActions table="options" k={o.id} revision={o.revision} active={o.active} label={o.label} preview={preview} busy={busy}/></>}
    </li>)}</ul>
    <form className="inline-input" onSubmit={e => { e.preventDefault(); void preview("Yeni seçenek: " + label, {action: "save-option", id: uuid(), revision: null, fieldId: field.id, label},
      () => setLabel("")); }}>
      <label className="sr-only" htmlFor={"new-opt-" + field.id}>{field.label} için yeni seçenek</label>
      <input id={"new-opt-" + field.id} value={label} onChange={e => setLabel(e.target.value)} placeholder={field.label + " seçeneği"} maxLength={60} required/>
      <button className="btn subtle" type="submit" disabled={busy}><Plus size={16} aria-hidden="true"/>Seçenek ekle</button>
    </form>
  </div>;
}

// ── Modeller ve SKU kombinasyonları ────────────────────────────────────────────────────────────────────────────
function Models({data, node, preview, busy}: {data: StructureView; node: PNode; preview: PreviewFn; busy: boolean}) {
  const models = data.models.filter(m => m.nodeId === node.id).sort((a, b) => a.code.localeCompare(b.code, "tr"));
  // Açık model: seçilmediyse ilk model (yeni eklenen ilk model de açılır); "" hepsi kapalı.
  const [picked, setPicked] = useState<string | null>(null);
  const open = picked ?? models[0]?.id ?? null;
  const setOpen = (f: (o: string | null) => string | null) => setPicked(f(open) ?? "");
  const [edit, setEdit] = useState<PModel | "new" | null>(null);
  return <section className="structure-section" aria-labelledby={"models-" + node.id}>
    <h4 id={"models-" + node.id}>Modeller ve SKU kombinasyonları</h4>
    {models.length ? <ul className="structure-models">{models.map(m => {
      const skus = data.skus.filter(k => k.modelId === m.id);
      return <li key={m.id} data-active={m.active}>
        <div className="structure-node-head">
          <button className="tree-node" type="button" aria-expanded={open === m.id} onClick={() => setOpen(o => o === m.id ? null : m.id)}>
            <span className="tree-code">{m.code}</span>{m.name}</button>
          <span className="status-tag neutral">{skus.length} SKU</span><ActiveTag active={m.active}/>
          <div className="structure-row-actions"><button className="text-btn" type="button" onClick={() => setEdit(m)}>Düzenle</button>
            <RowActions table="models" k={m.id} revision={m.revision} active={m.active} label={m.name} preview={preview} busy={busy}/></div>
        </div>
        {edit !== null && edit !== "new" && edit.id === m.id && <ModelForm data={data} node={node} model={m} preview={preview} busy={busy} close={() => setEdit(null)}/>}
        {open === m.id && <Skus data={data} model={m} preview={preview} busy={busy}/>}
      </li>;
    })}</ul> : <p className="structure-note">Bu grupta model yok.</p>}
    {edit === "new" ? <ModelForm data={data} node={node} model={null} preview={preview} busy={busy} close={() => setEdit(null)}/>
      : <button className="text-btn" type="button" disabled={busy || !nodeUsable(data as Structure, node)} onClick={() => setEdit("new")}><Plus size={16} aria-hidden="true"/>Model ekle</button>}
  </section>;
}

function ValueInput({data, f, value, set, idPrefix}: {data: StructureView; f: PField; value: string; set: (v: string) => void; idPrefix: string}) {
  const id = idPrefix + f.id;
  const label = f.label + (f.kind === "number" && f.unit ? " (" + f.unit + ")" : "") + (f.required ? " *" : "");
  if (f.kind === "option") return <label className="field" htmlFor={id}>{label}<select id={id} value={value} onChange={e => set(e.target.value)}>
    <option value="">Seçin</option>{optionsOf(data as Structure, f.id, false).map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>;
  if (f.kind === "bool") return <label className="field" htmlFor={id}>{label}<select id={id} value={value} onChange={e => set(e.target.value)}>
    <option value="">Seçin</option><option value="1">Evet</option><option value="0">Hayır</option></select></label>;
  return <label className="field" htmlFor={id}>{label}<input id={id} value={value} onChange={e => set(e.target.value)} inputMode={f.kind === "number" ? "decimal" : "text"}
    maxLength={80}/></label>;
}

function ModelForm({data, node, model, preview, busy, close}: {data: StructureView; node: PNode; model: PModel | null; preview: PreviewFn; busy: boolean; close: () => void}) {
  const group = data.nodes.find(n => n.id === node.parentId);
  const suggest = () => {
    const prefix = (group?.code ?? node.code) + "-", used = new Set(data.models.map(m => m.code));
    for (let i = 1; i < 10000; i++) { const c = prefix + String(i).padStart(4, "0"); if (!used.has(c)) return c; }
    return "";
  };
  const [code, setCode] = useState(model?.code ?? suggest());
  const [name, setName] = useState(model?.name ?? "");
  const [attrs, setAttrs] = useState<Record<string, string>>(model?.attrs ?? {});
  const fields = attributesOf(data as Structure, node.id).filter(f => f.active || model?.attrs[f.id] !== undefined);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const clean = Object.fromEntries(Object.entries(attrs).filter(([, v]) => v.trim() !== ""));
    void preview((model ? "Modeli düzenle: " : "Yeni model: ") + name, {action: "save-model", id: model?.id ?? uuid(), revision: model?.revision ?? null, nodeId: node.id,
      code, name, attrs: clean}, close);
  };
  return <form className="structure-form" onSubmit={submit} aria-label={model ? "Modeli düzenle" : "Model ekle"}>
    <label className="field">Model kodu<input value={code} onChange={e => setCode(e.target.value)} required maxLength={32}/></label>
    <label className="field">Model adı<input value={name} onChange={e => setName(e.target.value)} required maxLength={120} placeholder="Metal Gövdeli Maket Bıçağı"/></label>
    {fields.filter(f => visible(f, {unit: "", values: attrs})).map(f => <ValueInput key={f.id} data={data} f={f} value={attrs[f.id] ?? ""} idPrefix="attr-"
      set={v => setAttrs(a => ({...a, [f.id]: v}))}/>)}
    <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close}>Vazgeç</button>
      <button className="btn subtle" type="submit" disabled={busy}>Önizle</button></div>
  </form>;
}

function Skus({data, model, preview, busy}: {data: StructureView; model: PModel; preview: PreviewFn; busy: boolean}) {
  const skus = data.skus.filter(k => k.modelId === model.id);
  // #120: Shopify başlığı yalnız istemci verildiyse (üretim veya demo) ve kullanıcının Ürünler yazma yetkisi varsa (sunucu denetler).
  const listing = !!usePanelClient().listingTitles;
  const axes = axesOf(data as Structure, model.nodeId, false);
  const units = data.units.filter(u => u.active);
  const [values, setValues] = useState<Record<string, string>>({});
  const [unit, setUnit] = useState(units[0]?.code ?? "");
  const [content, setContent] = useState("");
  const [sku, setSku] = useState("");
  const [barcode, setBarcode] = useState("");
  const packaged = !!data.units.find(u => u.code === unit)?.packaged;
  const shown = axes.filter(f => visible(f, {unit, values}));
  const input = {modelId: model.id, values: Object.fromEntries(shown.flatMap(f => values[f.id]?.trim() ? [[f.id, values[f.id]]] : [])), unit,
    content: packaged ? (/^\d+$/.test(content) ? Number(content) : null) : null};
  // Ekrandaki ad önizlemesi sunucudaki aynı fonksiyonla hesaplanır; kesin ad ve SKU sunucu önizlemesinde gelir.
  let name = "", problem = "";
  try { name = standardName(data as Structure, checkCombo(data as Structure, input, false)); }
  catch (e) { problem = e instanceof StructureError ? e.message : ""; }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void preview("SKU kombinasyonu: " + (name || model.name), {action: "add-sku", productId: uuid(), combo: input, sku: sku.trim() || null, barcode},
      () => { setValues({}); setContent(""); setSku(""); setBarcode(""); });
  };
  return <div className="structure-skus">
    {skus.length ? <div className="table-wrap"><table className="structure-table">
      <thead><tr><th>SKU</th><th>Kart adı</th><th>Standart ad</th><th>Birim</th><th className="num">İçerik</th><th>Durum</th>{listing && <th>Shopify</th>}</tr></thead>
      <tbody>{skus.map(k => {
        const card = data.cards.find(c => c.id === k.productId);
        const issue = k.status === "review" || data.problems[k.productId];
        return <tr key={k.productId}><td>{card?.sku ?? "—"}</td><td>{card?.name ?? "—"}{card?.archived && <> <span className="status-tag">Arşivde</span></>}</td><td>{data.names[k.productId]}</td><td>{k.unit}</td>
          <td className="num">{k.content || "—"}</td>
          <td>{issue ? <span className="status-tag warning" title={data.problems[k.productId]}>İnceleme: {data.problems[k.productId] ?? "tanım değişti"}</span>
            : <span className="status-tag success">Tamam</span>}</td>
          {listing && <td>{card && <ListingTitleButton product={card.id} label={data.names[k.productId] ?? card.name}/>}</td>}</tr>;
      })}</tbody></table></div> : <p className="structure-note">Bu modelde SKU yok.</p>}
    {model.active && <form className="structure-form" onSubmit={submit} aria-label={model.name + " için SKU kombinasyonu"}>
      <h5>SKU kombinasyonu ekle</h5>
      {shown.map(f => <ValueInput key={f.id} data={data} f={f} value={values[f.id] ?? ""} idPrefix={"sku-" + model.id + "-"} set={v => setValues(x => ({...x, [f.id]: v}))}/>)}
      <label className="field">Satış birimi<select value={unit} onChange={e => setUnit(e.target.value)}>
        {units.map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></label>
      {packaged && <label className="field">Birim içeriği (adet)<input value={content} onChange={e => setContent(e.target.value.replace(/\D/g, ""))} inputMode="numeric" required/></label>}
      <label className="field">SKU kodu (boşsa önerilir)<input value={sku} onChange={e => setSku(e.target.value)} maxLength={150}/></label>
      <label className="field">Barkod (isteğe bağlı)<input value={barcode} onChange={e => setBarcode(e.target.value)} maxLength={64} inputMode="numeric"/></label>
      <p className="structure-name" aria-live="polite">{name ? <>Ürün adı: <b>{name}</b></> : problem ? <span className="muted">{problem}</span> : null}</p>
      <div className="dialog-actions"><button className="btn subtle" type="submit" disabled={busy || !name}>Önizle</button></div>
    </form>}
  </div>;
}

// ── Satış birimleri ────────────────────────────────────────────────────────────────────────────────────────────
function Units({data, preview, busy, close}: {data: StructureView; preview: PreviewFn; busy: boolean; close: () => void}) {
  const [code, setCode] = useState(""), [name, setName] = useState(""), [packaged, setPackaged] = useState(false);
  const [edit, setEdit] = useState<string | null>(null);
  const start = (c: string) => { const u = data.units.find(x => x.code === c)!; setEdit(c); setCode(u.code); setName(u.name); setPackaged(u.packaged); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const u = data.units.find(x => x.code === edit);
    void preview((u ? "Birimi düzenle: " : "Yeni birim: ") + code, {action: "save-unit", code, revision: u?.revision ?? null, name, packaged},
      () => { setEdit(null); setCode(""); setName(""); setPackaged(false); close(); });
  };
  return <Dialog title="Satış birimleri" onClose={close} className="structure-dialog">
    <p className="structure-note">{"Paketli birimde (ör. PAK) birim içeriği zorunludur ve SKU'yu ayırır; ADT'de içerik uygulanmaz."} Kesirli miktar (KG, LT, MT) bu sürümde yok.</p>
    <div className="table-wrap"><table className="structure-table"><thead><tr><th>Kod</th><th>Ad</th><th>Paketli</th><th>Durum</th><th><span className="sr-only">İşlemler</span></th></tr></thead>
      <tbody>{data.units.map(u => <tr key={u.code}><td>{u.code}</td><td>{u.name}</td><td>{u.packaged ? "Evet" : "Hayır"}</td><td>{u.active ? "Aktif" : "Pasif"}</td>
        <td className="structure-row-actions"><button className="text-btn" type="button" onClick={() => start(u.code)}>Düzenle</button>
          <RowActions table="units" k={u.code} revision={u.revision} active={u.active} label={u.code} preview={async (t, c, d) => { close(); return preview(t, c, d); }} busy={busy}/></td></tr>)}</tbody></table></div>
    <form className="structure-form" onSubmit={submit} aria-label="Birim ekle veya düzenle">
      <label className="field">Kod<input value={code} onChange={e => setCode(e.target.value.toLocaleUpperCase("tr"))} required maxLength={8} disabled={!!edit}/></label>
      <label className="field">Ad<input value={name} onChange={e => setName(e.target.value)} required maxLength={30}/></label>
      <label className="check"><input type="checkbox" checked={packaged} onChange={e => setPackaged(e.target.checked)}/>Paketli (birim içeriği ister)</label>
      <div className="dialog-actions">{edit && <button className="btn subtle" type="button" onClick={() => { setEdit(null); setCode(""); setName(""); setPackaged(false); }}>Yeni birim</button>}
        <button className="btn subtle" type="submit" disabled={busy}>Önizle</button></div>
    </form>
  </Dialog>;
}

// ── Excel sınıflandırma ────────────────────────────────────────────────────────────────────────────────────────
const statusNames: Record<ClassifyRow["status"], [string, string]> = {ready: ["Hazır", "success"], review: ["Onay gerekli", "warning"], unchanged: ["Değişmez", "neutral"], error: ["Uygulanmaz", "danger"]};
function Classify({data, client, close, onApplied}: {data: StructureView; client: StructureClient; close: () => void; onApplied: () => void}) {
  const [rows, setRows] = useState<SheetRow[] | null>(null);
  const [result, setResult] = useState<Omit<ClassifyRow, "combo">[] | null>(null);
  const [approve, setApprove] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const download = () => {
    const blob = new Blob([classifyTemplate(data.cards) as BlobPart], {type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = classifyTemplateName; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const run = async (sheet: SheetRow[], apply: boolean) => {
    setBusy(true); setError("");
    try {
      const expect = apply && result ? Object.fromEntries(result.map(r => [String(r.row), r.fingerprint])) : {};
      const command = {action: "classify", rows: sheet, approve: apply ? approve : [], expect};
      // Uygula: kullanıcının gördüğü satır parmak izleri (`expect`) ve onay seçimiyle önizlenir; önizleme kimliğiyle yazılır.
      const checked = apply ? await client.save({...command, preview: true}) : null;
      const r = checked && !checked.ok ? checked : await client.save({...command, preview: !apply, ...(checked ? {token: checked.body.effects?.token} : {})});
      if (!r.ok) { setError(r.body.error || "Sınıflandırma yapılamadı."); if (r.status === 409) { setResult(null); void run(sheet, false); } return; }
      if (apply) { const n = (r.body.effects?.counts.skus?.insert ?? 0) + (r.body.effects?.counts.skus?.update ?? 0); if (touchesCards(r.body.effects)) onApplied(); setDone(n + " kart sınıflandırıldı. Kart kimliği, SKU, bakiye, maliyet ve fatura geçmişi değişmedi."); setResult(null); setRows(null); return; }
      setResult(r.body.effects?.classify ?? []); setApprove([]);
    } catch { setError("Sınıflandırma yapılamadı. Bağlantıyı kontrol edin."); }
    finally { setBusy(false); }
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setDone(""); setResult(null);
    const read = await readClassifyFile(new Uint8Array(await file.arrayBuffer()));
    if ("error" in read) { setError(read.error); return; }
    setRows(read.rows); void run(read.rows, false);
  };
  const appliable = result ? result.filter(r => r.status === "ready").length + approve.length : 0;
  return <Dialog title="Mevcut kartları Excel ile sınıflandır" onClose={close} freeze={busy} className="structure-dialog wide">
    <p className="structure-note">Eşleşme tam SKU ile yapılır; barkod yalnız doğrulamadır. Çelişkili veya belirsiz satırlar onayınıza kalır. Yalnız sınıflandırma yazılır:
      kart kimliği, SKU, ad, bakiye, stok değeri, ağırlıklı maliyet ve fatura geçmişi değişmez.</p>
    <div className="structure-actions">
      <button className="btn subtle" type="button" onClick={download}><Download size={16} aria-hidden="true"/>Şablonu indir ({data.cards.length} kart)</button>
      <label className="btn subtle file-btn"><FileSpreadsheet size={16} aria-hidden="true"/>Dosya seç (.xlsx)
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={e => void pick(e.target.files?.[0])}/></label>
    </div>
    {error && <p className="notice warning" role="alert">{error}</p>}
    {done && <p className="notice success" role="status">{done}</p>}
    {busy && <p className="empty" role="status">Önizleme hazırlanıyor…</p>}
    {result && <>
      <div className="table-wrap"><table className="structure-table">
        <caption className="sr-only">Sınıflandırma önizlemesi</caption>
        <thead><tr><th className="num">Satır</th><th>SKU</th><th>Kart</th><th>Standart ad</th><th>Durum</th><th>Açıklama</th></tr></thead>
        <tbody>{result.map(r => <tr key={r.row}><td className="num">{r.row}</td><td>{r.sku}</td><td>{r.cardName || "—"}</td><td>{r.standard || "—"}</td>
          <td><span className={"status-tag " + statusNames[r.status][1]}>{statusNames[r.status][0]}</span>
            {r.status === "review" && <label className="check"><input type="checkbox" checked={approve.includes(r.row)}
              onChange={e => setApprove(a => e.target.checked ? [...a, r.row] : a.filter(x => x !== r.row))}/>Onayla</label>}</td>
          <td>{r.reasons.join(" ")}</td></tr>)}</tbody></table></div>
      <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close} disabled={busy}>Vazgeç</button>
        <button className="btn primary" type="button" disabled={busy || !appliable || !rows} onClick={() => rows && void run(rows, true)}>{appliable} satırı uygula</button></div>
    </>}
  </Dialog>;
}
