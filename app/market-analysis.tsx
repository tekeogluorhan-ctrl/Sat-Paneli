"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { CircleAlert, ExternalLink, Info, RefreshCw, Search, Store } from "lucide-react";
import { conditionLabel, marketQuery, offerPriceText, offerTotalText, shippingText, type MarketOffer, type MarketResult, type MarketSource } from "@/lib/commerce/market";
import { countText, dateTime, recordKey, salesNames, type Product } from "@/lib/commerce/model";
import { ownQuery, packLabel, suggestProducts } from "@/lib/commerce/market-suggest";
import { marketStats, type ProfitRecord } from "@/lib/commerce/profit";
import { linkedPhysical } from "@/lib/commerce/inventory";
import { exampleFor, exampleMarket, exampleProfitRecords, isExample } from "@/lib/commerce/demo";
import { CatalogPicker, MarketStatsPanel, PriceAdviceCard, RebuyCard, productQuery } from "./market-advice";
import type { MarketClient } from "./market-client";

type State =
  | { status: "idle" }
  | { status: "loading"; query: string }
  /** `product`: aramanın yapıldığı andaki Kendi ürünüm bağı (#139); sonradan değişen seçim bu sonuca bağlanmaz. */
  | { status: "done"; result: MarketResult; product: Product | null }
  | { status: "error"; error: string; code?: string }
  | { status: "sign-in" }
  | { status: "offline" };

const sourceNames: Record<MarketSource, string> = {trendyol: "Trendyol", hepsiburada: "Hepsiburada", n11: "n11", other: "Diğer mağaza"};
const failure = "Arama tamamlanamadı. Bağlantınızı kontrol edip yeniden deneyin.";

function OfferLinks({o, sample = false}: {o: MarketOffer; sample?: boolean}) {
  if (sample) return <span className="market-links"><span className="market-muted">Örnek teklif · bağlantı yok</span></span>;
  return <span className="market-links">
    {o.links.merchant && <a href={o.links.merchant} target="_blank" rel="noopener noreferrer">Satıcı sayfası<ExternalLink size={12} aria-hidden="true"/>
      <span className="sr-only"> (yeni sekmede açılır)</span></a>}
    {o.links.google && <a href={o.links.google} target="_blank" rel="noopener noreferrer">Google Shopping<ExternalLink size={12} aria-hidden="true"/>
      <span className="sr-only"> (yeni sekmede açılır)</span></a>}
    {!o.links.merchant && !o.links.google && <span className="market-muted">Bağlantı yok</span>}
  </span>;
}

function OfferTable({offers, winnerId, caption, sample = false}: {offers: MarketOffer[]; winnerId: string | null; caption: string; sample?: boolean}) {
  return <div className="market-table-wrap"><table className="market-table">
    <caption className="sr-only">{caption}</caption>
    <thead><tr><th>Mağaza</th><th>Ürün</th><th className="num">Fiyat</th><th>Kargo</th><th className="num">Toplam</th><th>Kaynak</th></tr></thead>
    <tbody>{offers.map(o => { const price = offerPriceText(o), total = offerTotalText(o);
      return <tr key={o.id} className={o.id === winnerId ? "market-winner" : undefined}>
      <td data-head="Mağaza"><strong>{o.store}</strong><small className={"market-source s-" + o.source}>{sourceNames[o.source]}</small>
        {o.id === winnerId && <small className="market-best">En düşük doğrulanmış toplam</small>}</td>
      <td data-head="Ürün"><span className="market-title">{o.title || "Ürün adı yok"}</span>
        <span className="market-tags">
          <small>{conditionLabel(o.condition)}</small>{o.storage && <small>{o.storage.replaceAll("+", " · ")}</small>}
          {o.pack > 1 && <small>{countText(o.pack)} adet</small>}{o.reason && <small className="market-reason">{o.reason}</small>}
        </span></td>
      {/* Para birimi belirsizse özgün metin gösterilir; ₺ varsayılmaz. */}
      <td data-head="Fiyat" className="num">{!price ? <span className="market-muted">Fiyat yok</span>
        : price.note ? <span className="market-missing">{price.text}<small>{price.note}</small></span> : price.text}</td>
      <td data-head="Kargo" className={o.shipping.kind === "unknown" || o.shipping.kind === "conditional" ? "market-warn" : undefined}>
        {shippingText(o.shipping)}{o.shipping.text && o.shipping.kind !== "unknown" && <small className="market-muted">{o.shipping.text}</small>}</td>
      <td data-head="Toplam" className="num">{total === null ? <span className="market-missing">—<small>Eksik veri</small></span>
        : <strong>{total}</strong>}</td>
      <td data-head="Kaynak"><OfferLinks o={o} sample={sample}/></td>
    </tr>; })}</tbody>
  </table></div>;
}

/**
 * request: Ürünler ve Stok detayındaki "Piyasada ara" ile gelen ürün. Katalogdaki aynı kayıt (kanal, mağaza, kayıt kimliği)
 * seçilir, tam ürün adı arama alanına yazılır; arama kullanıcı başlatana kadar yapılmaz.
 */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Seçili ürünün fiziki kartı (#98): mevcut kesin SKU bağı (`linkedPhysical`); örnek kartlar (uuid olmayan) gönderilmez. */
export function linkedCard(selected: Product | null, physical: Product[]): Product | null {
  const card = selected ? linkedPhysical(selected, physical) : null;
  return card && uuidPattern.test(card.id) ? card : null;
}
const recordsFailure = (e: unknown) => e instanceof Error ? e.message : "Kârlılık kayıtları yüklenemedi.";

/**
 * example: örnek hesap (#33). Arama metni seçili örnek ürünün (seçim yoksa katalogdaki bir örneğin) adı — harf, boşluk ve
 * noktalama farkları yok sayılarak — veya barkoduyken Ara, yerel ve sabit örnek teklifleri gösterir; sağlayıcıya, kârlılık
 * kayıtlarına veya kayıt uçlarına istek gitmez ve oturum gerekmez. Başka metinle yapılan arama bağımsız canlı aramadır:
 * oturum ister, örnek ürünün maliyet ve senaryo kartlarını göstermez.
 * client: canlı arama ve kârlılık kaydı istemcisi (`app/market-client.ts`). Verilmezse (statik demo, #35) canlı arama
 * kapalıdır: bağımsız sorgu "Canlı arama bu demoda kapalı" uyarısı verir ve hiçbir istek gönderilmez.
 */
export default function MarketAnalysis({example = false, signedIn, signInUrl = "", client, catalog, physical, request, clearRequest, saveReplacement}: {
  example?: boolean; signedIn: boolean; signInUrl?: string; client?: MarketClient; catalog: Product[]; physical: Product[];
  request: Product | null; clearRequest: () => void;
  /** #56: yeniden alım senaryosu tutarını fiziki kartın güncel tedarik fiyatı olarak kaydeder. */
  saveReplacement?: (card: {id: string; revision: string}, cost: number) => Promise<void>;
}) {
  // Sekme her açılışta yeniden kurulur; gelen ürün ilk değerden okunur.
  const [incoming] = useState(() => request ? {product: catalog.find(p => recordKey(p) === recordKey(request)) ?? null, name: request.name} : null);
  const [text, setText] = useState(() => incoming?.product ? productQuery(incoming.product) : "");
  const [state, setState] = useState<State>({status: "idle"});
  const [open, setOpen] = useState(false), [active, setActive] = useState(-1);
  const suggestions = useMemo(() => open ? suggestProducts(catalog, text) : [], [open, catalog, text]);
  // Örnek ürünlerin kârlılık girdileri bellekte türetilir (kanal, mağaza, SKU ve para birimiyle eşleşir); gerçek kayıt okunmaz.
  const sampleRecords = useMemo(() => example ? exampleProfitRecords(catalog) : [], [example, catalog]);
  // Kendi ürünüm: kârlılık kayıtları ilk seçimde bir kez okunur (oturumdaki kullanıcıya ait kayıtlar).
  const [product, setProduct] = useState<Product | null>(() => incoming?.product ?? null);
  const [records, setRecords] = useState<ProfitRecord[] | null>(null), [recordsError, setRecordsError] = useState("");
  const pending = useRef<AbortController | null>(null);
  // Kârlılık kayıtları oturumda bir kez okunur; okuma başarısız olursa sonraki seçimde yeniden denenir.
  const recordsLoaded = useRef(false);
  /** Kayıt isteği; state yalnızca yanıt geldiğinde (promise geri çağrısında) yazılır. */
  const requestRecords = useCallback(() => {
    if (recordsLoaded.current || !client) return null;
    recordsLoaded.current = true;
    return client.records().catch((e: unknown) => {
      recordsLoaded.current = false;
      throw e;
    });
  }, [client]);
  // Ürünler ve Stok'tan gelen istek dashboard'da bir kez temizlenir; seçim `incoming` ilk değerinde kalır.
  useEffect(() => {
    if (request) clearRequest();
  }, [request, clearRequest]);
  // Gelen ürün katalogda bulunduysa kârlılık kayıtları okunur. Piyasa araması burada başlatılmaz; kullanıcı Ara'ya basar.
  useEffect(() => {
    if (!incoming?.product || !signedIn || isExample(incoming.product)) return;
    requestRecords()?.then(
      list => { setRecords(list); setRecordsError(""); },
      (e: unknown) => setRecordsError(recordsFailure(e)));
  }, [incoming, signedIn, requestRecords]);
  // Sayfadan çıkınca süren arama iptal edilir.
  useEffect(() => {
    const request = pending;
    return () => request.current?.abort();
  }, []);

  const signIn = (text: string) => <div className="notice warning direct-sign-in" role={example ? "alert" : undefined}>
    <Store size={18} aria-hidden="true"/>
    <span>{text}</span>
    <a className="btn primary" href={signInUrl} target="_top">ChatGPT ile giriş yap</a>
  </div>;
  // Örnek hesapta örnek ürünler oturumsuz denenebilir; gerçek hesapta Piyasa Analizi oturum ister.
  if (!signedIn && !example) return signIn("Piyasa Analizi için panelin bağlı olduğu ChatGPT hesabınla giriş yap. Mağaza bağlantısı gerekmez.");

  async function search(raw: string, selected: Product | null = product) {
    // Örnek ürünün kendi araması: yerel örnek teklifler, ağ isteği yok, oturum gerekmez.
    const own = example ? exampleFor(raw, selected, catalog) : null;
    const sample = own ? exampleMarket(own, Date.now()) : null;
    if (own && sample) {
      pending.current?.abort();
      if (own !== selected) setProduct(own);
      setState({status: "done", result: sample, product: own});
      return;
    }
    const query = marketQuery(raw);
    if (!query) { setState({status: "error", error: "Aramak için 2–120 karakterlik bir ürün adı, marka/model veya 8–14 haneli barkod yazın.", code: "invalid_query"}); return; }
    // Canlı istemci yoksa (statik demo) bağımsız arama kapalıdır; istek gönderilmez.
    if (!client) { pending.current?.abort(); setState({status: "offline"}); return; }
    // Bağımsız canlı arama mevcut oturum denetiminden geçer; oturum yoksa sağlayıcıya istek gönderilmez.
    if (!signedIn) { pending.current?.abort(); setState({status: "sign-in"}); return; }
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setState({status: "loading", query: query.query});
    try {
      // #98: seçili ürünün kesin SKU bağlı fiziki kartı; sunucu sorgu kartın kendi barkodu veya adıysa sonucu kartın piyasa
      // özetine de yazar (Satış fiyatları), bağımsız sorguyu yazmaz.
      const card = linkedCard(selected, physical);
      const {ok, reply} = await client.search(query.query, controller.signal, card?.id);
      if (controller.signal.aborted) return;
      setState(ok && reply?.result ? {status: "done", result: reply.result, product: selected} : {status: "error", error: reply?.error || failure, code: reply?.code});
    } catch {
      if (!controller.signal.aborted) setState({status: "error", error: failure});
    }
  }

  function link(next: Product) {
    setProduct(next);
    if (!isExample(next) && signedIn) requestRecords()?.then(
      list => { setRecords(list); setRecordsError(""); },
      (e: unknown) => setRecordsError(recordsFailure(e)));
  }
  /**
   * #143 inceleme 4990985251: Kendi ürünüm açılır listesinden seçim öneriden seçimle aynıdır: ürün bağını kurar ve arama alanını
   * ürün adıyla doldurur; piyasa sorgusu kullanıcı Ara (veya Barkodla ara) dediğinde gider.
   */
  function choose(next: Product | null) {
    setOpen(false); setActive(-1);
    if (!next) { setProduct(null); return; }
    link(next);
    setText(productQuery(next));
  }
  /** #139: yazarken öneri listesi açılır; metin seçili ürünün kendi araması (ad, SKU, barkod) değilse Kendi ürünüm bağı kalkar. */
  function type(value: string) {
    setText(value); setOpen(true); setActive(-1);
    if (product && !ownQuery(product, value)) setProduct(null);
  }
  /** Öneri seçimi Kendi ürünüm bağını kurar; tam barkod yazıldıysa barkod korunur, aksi halde ürün adı. Piyasa sorgusu Ara ile. */
  function pick(next: Product) {
    setOpen(false); setActive(-1);
    setText(next.barcode && text.trim() === next.barcode ? text.trim() : productQuery(next));
    link(next);
  }
  function suggestKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (!suggestions.length || !open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = suggestions.length;
      setActive(i => e.key === "ArrowDown" ? (i + 1) % n : (i <= 0 ? n - 1 : i - 1));
    } else if (e.key === "Enter" && active >= 0 && suggestions[active]) { e.preventDefault(); pick(suggestions[active]); }
  }

  const result = state.status === "done" ? state.result : null;
  const groups = result ? {
    comparable: result.offers.filter(o => o.group === "verified" || o.group === "missing-shipping"),
    otherCurrency: result.offers.filter(o => o.group === "other-currency"),
    unknownCurrency: result.offers.filter(o => o.group === "unknown-currency"),
    similar: result.offers.filter(o => o.group === "similar"),
    noPrice: result.offers.filter(o => o.group === "no-price"),
  } : null;
  const stats = result ? marketStats(result) : null;
  // Örnek sonuç yalnızca örnek ürünün örnek kârlılık girdileriyle eşleşir; gerçek kayıtlar okunmaz.
  const sample = result?.provider === "example";
  const sampleProduct = isExample(product);
  const shownRecords = sampleProduct ? sampleRecords : records, shownError = sampleProduct ? "" : recordsError;
  // Örnek ürünün maliyet ve senaryo kartları yalnızca örnek tekliflerle açılır; bağımsız canlı sonuçla karışmaz.
  // #139: kartlar yalnız bu sonucun ait olduğu bağla gösterilir (geciken yanıt veya sonradan değişen seçim karışmaz).
  const cardProduct = product && state.status === "done" && state.product === product && (!sampleProduct || sample) ? product : null;

  return <section className="market" aria-labelledby="market-search-title">
    <form className="panel market-form" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void search(text); }} role="search">
      <h2 id="market-search-title" className="sr-only">Ürün ara</h2>
      <CatalogPicker catalog={catalog} selected={product} onSelect={choose} disabled={state.status === "loading"} example={example}/>
      <label htmlFor="market-query">Ürün adı, marka/model veya barkod</label>
      <div className="market-input">
        <div className="market-combo">
          <input id="market-query" type="search" value={text} onChange={e => type(e.target.value)} maxLength={120}
            placeholder="ör. Apple iPhone 15 128GB veya 8690000000000" autoComplete="off" enterKeyHint="search"
            role="combobox" aria-autocomplete="list" aria-expanded={suggestions.length > 0} aria-controls="market-suggestions"
            aria-activedescendant={active >= 0 && suggestions[active] ? "market-suggestion-" + active : undefined}
            onKeyDown={suggestKey} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}/>
          {suggestions.length > 0 && <ul id="market-suggestions" className="market-suggestions" role="listbox" aria-label="Kendi ürünlerim">
            {suggestions.map((p, i) => { const pack = packLabel(p), exact = !!(p.barcode && p.barcode === text.trim()) || (!!p.sku && p.sku.toLocaleUpperCase("tr") === text.trim().toLocaleUpperCase("tr"));
              return <li key={recordKey(p)} id={"market-suggestion-" + i} role="option" aria-selected={i === active} data-active={i === active || undefined}
                onMouseDown={e => e.preventDefault()} onClick={() => pick(p)}>
                <b>{p.name}{pack ? " · " + pack : ""}</b>
                <small>{[exact ? "Tam eşleşme" : null, p.sku, p.barcode, salesNames[p.channel] + (p.account && p.channel !== "manual" ? " · " + p.account : "")].filter(Boolean).join(" · ")}</small>
              </li>; })}
          </ul>}
        </div>
        <button className="btn primary" type="submit" disabled={state.status === "loading"}>
          {state.status === "loading" ? <RefreshCw className="spin" size={16} aria-hidden="true"/> : <Search size={16} aria-hidden="true"/>} Ara</button>
      </div>
      {product?.barcode && /^\d{8,14}$/.test(product.barcode) && <button type="button" className="text-btn" disabled={state.status === "loading"}
        onClick={() => { setText(product.barcode!); void search(product.barcode!); }}>Barkodla ara ({product.barcode})</button>}
      <p className="market-hint">Arama yalnızca siz başlattığınızda yapılır. Sonuçlar kaydedilmez; mağaza fiyatı veya stok değiştirilmez.{example ? " Örnek ürünün adı (harf ve boşluk farkı önemsiz) veya barkoduyla yapılan aramada yerel örnek teklifler gösterilir; fiyat sağlayıcısına istek gönderilmez ve giriş gerekmez." + (client ? " Başka metinle yapılan arama canlıdır ve giriş ister." : " Başka metinle canlı arama bu demoda kapalıdır.") : ""}</p>
    </form>

    {incoming && state.status === "idle" && (!incoming.product || product === incoming.product) && (incoming.product
      ? <p className="notice info market-incoming" role="status"><Info size={17} aria-hidden="true"/><span>Ürünler ve Stok’tan {isExample(incoming.product) ? "örnek ürün " : ""}“{incoming.name}” seçildi. Aramayı başlatmak için Ara’ya basın{incoming.product.barcode && /^\d{8,14}$/.test(incoming.product.barcode) ? " veya barkodla arayın" : ""}.{isExample(incoming.product) ? " Örnek teklifler gösterilir; fiyat sağlayıcısına istek gönderilmez." : ""}</span></p>
      : <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/><span>“{incoming.name}” Piyasa Analizi kataloğunda bulunamadı; ürünü listeden seçin.</span></p>)}
    {state.status === "loading" && <p className="market-status" role="status"><RefreshCw className="spin" size={15} aria-hidden="true"/>“{state.query}” için teklifler aranıyor…</p>}
    {state.status === "sign-in" && signIn("Bu arama canlı fiyat sağlayıcısına gider; ChatGPT hesabınla giriş yap. Örnek ürünün kendi adıyla veya barkoduyla aramak giriş gerektirmez.")}
    {state.status === "offline" && <p className="notice info market-offline" role="alert"><Info size={17} aria-hidden="true"/><span><b>Canlı arama bu demoda kapalı.</b> Demo yalnızca örnek ürünlerin yerel tekliflerini gösterir. Bir örnek ürün seçip adını veya barkodunu arayın; fiyat sağlayıcısına istek gönderilmez.</span></p>}
    {state.status === "error" && <div className={"notice " + (state.code === "not_configured" ? "info" : "warning")} role="alert">
      {state.code === "not_configured" ? <Info size={17}/> : <CircleAlert size={17}/>}<span>{state.error}</span></div>}

    {result && groups && <>
      <div className="market-summary">
        <div><strong>“{result.query}”</strong> · {result.kind === "barcode" ? "barkod" : "ürün"} araması · {countText(result.offers.length)} teklif</div>
        <div className="market-muted">{sample ? "Kaynak: Örnek teklifler (yerel ve sabit; canlı sağlayıcı ve satıcı bağlantısı yok)"
          : <>Son kontrol {dateTime(result.checkedAt, {day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"})} · Kaynak: Google Shopping (SerpApi)</>}</div>
      </div>
      {sample && <p className="notice info market-sample" role="note"><Info size={17} aria-hidden="true"/><span><b>Örnek teklifler.</b> Mağaza adları, fiyatlar ve kargo tutarları temsilidir; gerçek piyasa verisi değildir ve kaydedilmez. Kartlardaki kâr hesabı örnek kârlılık girdilerini kullanır.</span></p>}
      {!result.offers.length && <div className="panel empty">Bu arama için teklif bulunamadı. Farklı bir ürün adı, model veya barkod deneyin.</div>}
      {result.offers.length > 0 && stats && <MarketStatsPanel stats={stats} sample={sample}/>}
      {sampleProduct && !sample && <p className="notice info" role="note"><Info size={17} aria-hidden="true"/><span>Bu arama seçili örnek ürünün kendi araması değil; örnek maliyet, fiyat önerisi ve yeniden alım kartları gösterilmez.</span></p>}
      {cardProduct && <PriceAdviceCard product={cardProduct} catalog={catalog} records={shownRecords} recordsError={shownError} result={result} sample={sample}/>}
      {cardProduct && stats && <RebuyCard product={cardProduct} physical={physical} catalog={catalog} records={shownRecords} result={result} stats={stats} sample={sample} saveReplacement={saveReplacement}/>}
      {result.offers.length > 0 && (result.modelCheck !== "verified" || result.alternatives.length > 0) && <div className="notice info market-models">
        <Info size={17} aria-hidden="true"/>
        <div>
          <span>{result.modelCheck === "generic" ? "Ürün adı genel olduğu için farklı marka ve modeller aynı ürün sayılmadı. Bir model seçin veya model kodu ya da barkodla arayın."
            : result.modelCheck === "barcode-unverified" ? (result.alternatives.length
              ? "Barkod tekliflerde doğrulanamadı; sonuçlar aynı ürün sayılmadı. Aşağıdaki seçenekler barkodu doğrulamaz, model adıyla yeni arama başlatır."
              : "Barkod tekliflerde doğrulanamadı; sonuçlar aynı ürün sayılmadı. Ürünün tam model adıyla arayın.")
            : "Farklı model, varyant, ölçü veya ürün türündeki (ör. uyumlu yedek parça) teklifler karşılaştırmadan ayrıldı."
              + (result.reference.measures.length ? " Karşılaştırılan ölçü: " + result.reference.measures.join(" · ") + "." : "")
              + " Başka bir seçeneği karşılaştırmak için seçin."}</span>
          {result.alternatives.length > 0 && <div className="market-model-list" role="group" aria-label="Model seçin">
            {result.alternatives.map(a => <button key={a.query} type="button" className="btn subtle" disabled={state.status === "loading"}
              onClick={() => { setText(a.query); void search(a.query); }}>{a.query} <small>{countText(a.count)} teklif</small></button>)}
          </div>}
        </div>
      </div>}
      {groups.comparable.length > 0 && <div className="market-group">
        <h3>Karşılaştırılabilir teklifler <small>{[result.currency, ...result.reference.measures, result.reference.storage?.replaceAll("+", " · "),
          result.reference.pack > 1 ? countText(result.reference.pack) + " adetlik paket" : null].filter(Boolean).join(" · ")} · aynı model, varyant, durum ve paket adedi</small></h3>
        <OfferTable offers={groups.comparable} winnerId={result.winnerId} caption="Karşılaştırılabilir teklifler" sample={sample}/>
      </div>}
      {groups.otherCurrency.length > 0 && <div className="market-group">
        <h3>Diğer para birimleri <small>{result.currency} teklifleriyle sıralanmaz</small></h3>
        <OfferTable offers={groups.otherCurrency} winnerId={null} caption="Diğer para birimlerindeki teklifler" sample={sample}/>
      </div>}
      {groups.unknownCurrency.length > 0 && <div className="market-group">
        <h3>Para birimi belirsiz <small>Sağlayıcı para birimini yazmadı; karşılaştırmaya katılmaz</small></h3>
        <OfferTable offers={groups.unknownCurrency} winnerId={null} caption="Para birimi belirsiz teklifler" sample={sample}/>
      </div>}
      {groups.similar.length > 0 && <div className="market-group">
        <h3>Benzer teklifler <small>Eşleşmesi doğrulanamadı; karşılaştırmaya katılmaz</small></h3>
        <OfferTable offers={groups.similar} winnerId={null} caption="Benzer teklifler" sample={sample}/>
      </div>}
      {groups.noPrice.length > 0 && <div className="market-group">
        <h3>Fiyatı paylaşılmayan teklifler</h3>
        <OfferTable offers={groups.noPrice} winnerId={null} caption="Fiyatı paylaşılmayan teklifler" sample={sample}/>
      </div>}
      {result.offers.length > 0 && !sample && <p className="footnote"><Info size={14}/>Teklifler sağlayıcının döndürdüğü kadarıyla gösterilir; Trendyol, Hepsiburada, n11 ve diğer mağazaların kapsamı sağlayıcıya bağlıdır. Fiyat tahmin edilmez. Bilinmeyen veya koşullu kargo sıfır sayılmaz ve en düşük toplam seçiminde kullanılmaz.</p>}
    </>}
  </section>;
}
