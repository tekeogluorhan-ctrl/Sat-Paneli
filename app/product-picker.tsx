"use client";
// Ortak ürün seçici (#119): Satın alma satırı ve Fiziki envanter → Stok ekle. Üstte "Ürün ara" (tam SKU ve barkod önce), altında
// yedi adımlı seçim: Ana grup → Mal grubu → Harici mal grubu → Model → Varyant eksenleri → Satış birimi → Birim içeriği. Her
// adım yazılabilir seçim kutusudur; öneriler sunucudan (yalnız seçili üst kayda bağlı aktif kayıtlar) gelir. Üst seçim değişince
// alt seçimler temizlenir ve bekleyen eski yanıtlar yok sayılır. Ok tuşları + Enter, dokunma ve tıklama ile seçilir; Escape
// listeyi kapatır; F4 (isteğe bağlı) yazmadan listeyi açar.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, X } from "lucide-react";
import type { PickItem, PickOf, PickProduct, PickReply, PickStep, Selection } from "@/lib/commerce/product-picker";
import type { SearchItem } from "@/lib/commerce/purchase";
import { usePanelClient, type PurchaseClient } from "./panel-client";
import { ProductSearch } from "./purchases";

/** Seçilen ürün ve (sınıflandırılmışsa) birim ve paket içeriği. */
export type Picked = SearchItem & {pack: PickProduct | null; path: string};

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/**
 * Tek adım: yazılabilir seçim kutusu. Çağıran `key` olarak üst seçimi verir: üst seçim değişince bileşen yeniden kurulur;
 * metin, liste ve bekleyen istek (iptal edilir, yanıtı yok sayılır) sıfırlanır.
 */
export function Combo({label, selected, disabled, load, onSelect, placeholder}: {label: string; selected: PickItem | null; disabled: boolean;
  load: (q: string, offset: number, signal: AbortSignal) => Promise<PickReply>; onSelect: (item: PickItem | null) => void; placeholder?: string}) {
  // `draft` null iken kutuda seçili kaydın adı görünür; yazılan metin yalnız aramadır.
  const [draft, setDraft] = useState<string | null>(null), [open, setOpen] = useState(false), [items, setItems] = useState<PickItem[]>([]);
  const [next, setNext] = useState<number | null>(null), [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle"), [active, setActive] = useState(-1);
  const seq = useRef(0), controller = useRef<AbortController | null>(null);
  const id = useId();
  const q = draft ?? selected?.label ?? "";
  const run = useCallback(async (text: string, offset: number) => {
    const mine = ++seq.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setState("loading");
    try {
      const reply = await load(text, offset, abort.signal);
      if (mine !== seq.current) return;
      if (reply.error) { setState("error"); return; }
      setItems(prev => offset ? [...prev, ...(reply.items ?? [])] : reply.items ?? []);
      setNext(reply.next ?? null); setState("ready"); if (!offset) setActive(-1);
    } catch (e) { if (mine === seq.current && !isAbort(e)) setState("error"); }
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => void run(draft ?? "", 0), 150);
    return () => clearTimeout(timer);
  }, [open, draft, run]);
  useEffect(() => () => controller.current?.abort(), []);
  const pick = (item: PickItem) => { setDraft(null); setOpen(false); onSelect(item); };
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "F4" || (e.key === "ArrowDown" && !open)) { e.preventDefault(); setOpen(true); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(items.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === "Enter" && open && active >= 0 && items[active]) { e.preventDefault(); pick(items[active]); }
    else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  }
  return <div className="combo" data-disabled={disabled}>
    <label className="field-label" htmlFor={id + "-q"}>{label}</label>
    <div className="combo-box">
      <input id={id + "-q"} role="combobox" aria-expanded={open} aria-controls={id + "-list"} aria-autocomplete="list" autoComplete="off" disabled={disabled}
        aria-activedescendant={open && active >= 0 ? id + "-" + active : undefined} value={q} placeholder={placeholder ?? "Yazın veya listeden seçin"}
        onChange={e => {
          // Sorgu değişti: eski öneriler ve sayfalama hemen kaldırılır, bekleyen istek iptal edilir (yanıtı yok sayılır).
          seq.current++; controller.current?.abort(); setItems([]); setNext(null); setState("loading");
          setDraft(e.target.value); setActive(-1); setOpen(true); if (selected) onSelect(null);
        }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={key}/>
      {selected && !disabled ? <button className="combo-icon" type="button" aria-label={label + " seçimini temizle"} onMouseDown={e => e.preventDefault()}
        onClick={() => { setDraft(null); onSelect(null); }}><X size={14} aria-hidden="true"/></button>
        : <ChevronDown className="combo-icon" size={14} aria-hidden="true"/>}
    </div>
    {open && !disabled && <div className="search-results combo-results">
      {state === "loading" && !items.length && <p className="search-state" role="status">Aranıyor…</p>}
      {state === "error" && <p className="search-state inline-error" role="alert">Seçenekler yüklenemedi. <button className="text-btn" type="button"
        onMouseDown={e => e.preventDefault()} onClick={() => void run(draft ?? "", 0)}>Tekrar dene</button></p>}
      {state === "ready" && !items.length && <p className="search-state" role="status">Sonuç bulunamadı</p>}
      {!!items.length && <ul id={id + "-list"} role="listbox" aria-label={label + " seçenekleri"}>{items.map((item, i) =>
        <li key={item.value} id={id + "-" + i} role="option" aria-selected={i === active} data-active={i === active}
          onMouseDown={e => e.preventDefault()} onClick={() => pick(item)}>
          <strong>{item.code ? <span className="tree-code">{item.code} </span> : null}{item.label}</strong>{item.hint && <small>{item.hint}</small>}
        </li>)}</ul>}
      {next !== null && <button className="text-btn" type="button" onMouseDown={e => e.preventDefault()} onClick={() => void run(draft ?? "", next)}>Daha fazla</button>}
    </div>}
  </div>;
}

type Labels = Record<string, PickItem>;
const stepLabels: Record<Exclude<PickStep, "axis">, string> = {main: "Ana grup", group: "Mal grubu", external: "Harici mal grubu", model: "Model", unit: "Satış birimi",
  content: "Birim içeriği (adet)"};
const keyOf = (sel: Selection) => JSON.stringify([sel.main, sel.group, sel.external, sel.model, sel.values ?? {}, sel.unit, sel.content]);
export const pathText = (of: PickOf) => !of ? "" : [of.labels.main, of.labels.group, of.labels.external].join(" › ");

/**
 * Ortak seçici. `onPick`: seçilen kart (ürün aramasından veya adımlarla tek karta inince). Ürün aramasıyla seçilen kart
 * sınıflandırılmışsa adımlar o kartın kategori, model, varyant, birim ve içeriğiyle dolar.
 */
export function ProductPicker({purchases, label, onPick, onNew, stepsNote}: {purchases: PurchaseClient; label: string;
  /** #125: kategori adımlarının üstünde açıklama (ör. stok girişinde yalnız kayıtlı kartlar arasında arandığı). */
  stepsNote?: string;
  /** null: önceki seçim artık geçerli değil (üst seçim değişti veya yeni arama seçimi bekleniyor); çağıran onayı kapatır. */
  onPick: (item: Picked | null) => void; onNew?: (text: string) => void}) {
  const structure = usePanelClient().structure;
  const [sel, setSel] = useState<Selection>({});
  const [labels, setLabels] = useState<Labels>({});
  // Model seçimindeki eksenler ve eşleşen kartlar; yalnız güncel seçime ait yanıt kullanılır.
  const [resolved, setResolved] = useState<{key: string; axes: {field: string; label: string}[]; found: PickProduct[]}>({key: "", axes: [], found: []});
  const current = keyOf(sel);
  const fresh = !!sel.model && resolved.key === current;
  const axes = useMemo(() => fresh ? resolved.axes : [], [fresh, resolved]);
  const found = useMemo(() => fresh ? resolved.found : [], [fresh, resolved]);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState<SearchItem | null>(null);
  // Adımlar bölümü kullanıcı açtığında açık kalır; ürün aramasıyla sınıflandırılmış kart seçilince dolu hâliyle açılır.
  const [stepsOpen, setStepsOpen] = useState(false);
  const gen = useRef(0);
  const auto = useRef(true);
  // Seçim nesli: her kategori seçimi ve her arama seçimi yeni nesil açar; eski neslin (geciken) yanıtı yok sayılır.
  const pickGen = useRef(0);
  // Seçici kaldırılınca (Vazgeç, satır silme, pencere kapatma) bekleyen arama ve kategori yanıtları geçersiz: sonradan gelen
  // yanıt çağırana seçim bildirmez (#119 inceleme 7736125695).
  useEffect(() => () => { pickGen.current++; gen.current++; auto.current = false; }, []);
  // Model seçiliyken eksenler ve eşleşen kartlar; eski seçimin yanıtı yok sayılır.
  useEffect(() => {
    const mine = ++gen.current;
    if (!structure || !sel.model) return;
    const abort = new AbortController(), key = keyOf(sel);
    structure.pick({kind: "resolve", selection: sel}, abort.signal).then(r => {
      if (mine !== gen.current || !r.ok) return;
      setResolved({key, axes: r.body.axes ?? [], found: r.body.products ?? []});
    }, () => undefined);
    return () => abort.abort();
  }, [structure, sel]);
  const finished = !!sel.model && !!sel.unit && axes.every(a => sel.values?.[a.field] !== undefined)
    && (found.length === 1 && (found[0].content === 0 || sel.content !== undefined));
  useEffect(() => {
    if (!finished || !auto.current) return;
    const p = found[0];
    auto.current = false;
    onPick({id: p.productId, name: p.name, sku: p.sku, barcode: p.barcode, variant: p.variant, units: 0, exact: false, pack: p,
      path: [labels.main?.label, labels.group?.label, labels.external?.label].filter(Boolean).join(" › ")});
  }, [finished, found, labels, onPick]);
  if (!structure) return <ProductSearch client={purchases} initial="" label={label} onPick={item => onPick({...item, pack: null, path: ""})} onNew={onNew}/>;

  const order = (k: string) => k === "main" ? 0 : k === "group" ? 1 : k === "external" ? 2 : k === "model" ? 3 : k.startsWith("axis:") ? 4 + axes.findIndex(a => "axis:" + a.field === k) / 100 : k === "unit" ? 5 : 6;
  /** Adım seçimi: bu adımdan sonraki bütün seçimler temizlenir. */
  function choose(step: string, item: PickItem | null) {
    auto.current = true; setMessage(""); setRetry(null);
    // Önceki kart geçersiz: onay yalnız son geçerli seçimle açılır; bekleyen arama seçimi bu seçimi geri alamaz.
    pickGen.current++;
    onPick(null);
    const rank = order(step);
    setLabels(l => Object.fromEntries(Object.entries({...l, [step]: item}).filter(([k, v]) => v && order(k) <= rank)) as Labels);
    setSel(s => {
      const keep = (k: string) => order(k) < rank;
      const values = Object.fromEntries(Object.entries(s.values ?? {}).filter(([f]) => keep("axis:" + f)));
      const next: Selection = {main: keep("main") ? s.main : undefined, group: keep("group") ? s.group : undefined, external: keep("external") ? s.external : undefined,
        model: keep("model") ? s.model : undefined, values, unit: keep("unit") ? s.unit : undefined, content: keep("content") ? s.content : undefined};
      if (!item) return next;
      if (step.startsWith("axis:")) next.values = {...values, [step.slice(5)]: item.value};
      else if (step === "content") next.content = Number(item.value);
      else (next as Record<string, unknown>)[step] = item.value;
      return next;
    });
  }
  const loader = (step: PickStep, field?: string) => (q: string, offset: number, signal: AbortSignal) =>
    structure.pick({kind: "options", step, field, selection: sel, q, offset}, signal).then(r => r.ok ? r.body : {error: r.body.error ?? "Seçenekler yüklenemedi."});
  /** Ürün aramasından seçim: kart sınıflandırılmışsa adımlar dolar. */
  async function fromSearch(item: SearchItem) {
    const mine = ++pickGen.current;
    // Bekleyen kategori çözümü (resolve) ve otomatik seçim de geçersiz (#119 inceleme 7734588265): A'nın geciken çözümü,
    // B'nin yanıtı beklenirken A'yı yeniden seçemez.
    gen.current++; auto.current = false;
    onPick(null); setMessage("");
    let of: PickOf = null, failed = false;
    try { const r = await structure!.pick({kind: "of", product: item.id}); if (r.ok) of = r.body.of ?? null; else failed = true; } catch { failed = true; }
    // Bu arada başka bir ürün veya kategori seçildiyse geciken yanıt yeni seçimi ezmez.
    if (mine !== pickGen.current) return;
    if (failed) {
      // Kategori alanları okunamadı. Arama yanıtı kartın birimini taşıyorsa (unit null → sınıflandırılmamış) kart yine seçilir;
      // taşımıyorsa birim bilinmeden seçilmez, yeniden deneme sunulur.
      if (item.unit === undefined) { setRetry(item); setMessage("Kartın ürün yapısı okunamadı; birim bilinmeden seçilmez."); return; }
      setSel({}); setLabels({}); setMessage("Kategori alanları okunamadı; kart arama sonucundaki birimle seçildi.");
      onPick({...item, pack: item.unit ? {productId: item.id, sku: item.sku, name: item.name, barcode: item.barcode, variant: item.variant, unit: item.unit,
        content: item.content ?? 0, packLabel: item.unit + (item.content ? " · " + item.content + " ADT" : "")} : null, path: ""});
      return;
    }
    setRetry(null);
    gen.current++;
    auto.current = false;
    if (of) {
      setStepsOpen(true);
      setSel(of.selection);
      setLabels(Object.fromEntries(Object.entries(of.labels).map(([k, v]) => [k, {value: k === "content" ? String(of!.selection.content) : k.startsWith("axis:")
        ? of!.selection.values![k.slice(5)] : String((of!.selection as Record<string, unknown>)[k]), label: v}])));
    } else { setSel({}); setLabels({}); setMessage("Bu kart henüz ürün yapısında sınıflandırılmamış; kategori alanları boş kalır."); }
    onPick({...item, pack: of?.product ?? null, path: pathText(of)});
  }
  const dep = (upto: string) => keyOf({...sel, ...(order(upto) <= 0 ? {main: undefined} : {}), ...(order(upto) <= 1 ? {group: undefined} : {}),
    ...(order(upto) <= 2 ? {external: undefined} : {}), ...(order(upto) <= 3 ? {model: undefined} : {}),
    values: Object.fromEntries(Object.entries(sel.values ?? {}).filter(([f]) => order("axis:" + f) < order(upto))), ...(order(upto) <= 5 ? {unit: undefined} : {}), content: undefined});
  const showContent = !!sel.unit && found.some(p => p.unit === sel.unit && p.content > 0);
  return <div className="product-picker">
    <ProductSearch client={purchases} initial="" label={label} onPick={item => void fromSearch(item)} onNew={onNew}/>
    <details className="picker-steps" open={stepsOpen} onToggle={e => setStepsOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Kategoriden bul</summary>
      {stepsNote && <p className="field-help">{stepsNote}</p>}
      <div className="picker-grid" role="group" aria-label="Kategoriden ürün bul">
        {(["main", "group", "external", "model"] as const).map((step, i) => <Combo key={step + dep(step)} label={stepLabels[step]} selected={labels[step] ?? null}
          disabled={i > 0 && !sel[(["main", "group", "external"] as const)[i - 1]]} load={loader(step)} onSelect={item => choose(step, item)}/>)}
        {sel.model && axes.map(a => <Combo key={a.field + dep("axis:" + a.field)} label={a.label} selected={labels["axis:" + a.field] ?? null} disabled={false}
          load={loader("axis", a.field)} onSelect={item => choose("axis:" + a.field, item)}/>)}
        {sel.model && <Combo key={"unit" + dep("unit")} label={stepLabels.unit} selected={labels.unit ?? null} disabled={false} load={loader("unit")} onSelect={item => choose("unit", item)}/>}
        {showContent && <Combo key={"content" + dep("content")} label={stepLabels.content} selected={labels.content ?? null} disabled={false} load={loader("content")}
          onSelect={item => choose("content", item)}/>}
      </div>
      {sel.model && !found.length && <p className="search-state" role="status">Bu seçimle eşleşen kart yok.</p>}
      {sel.model && found.length > 1 && !finished && <p className="field-help">{found.length} kart eşleşiyor; kalan adımları seçin.</p>}
      {message && !retry && <p className="field-help">{message}</p>}
    </details>
    {retry && <p className="field-help inline-error" role="alert">{message} <button className="text-btn" type="button" onClick={() => void fromSearch(retry)}>Tekrar dene</button></p>}
  </div>;
}

export { usePacks } from "./product-packs";
