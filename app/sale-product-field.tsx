"use client";

// #146: Doğrudan satış satırının aramalı ürün alanı. Ürün adı, SKU veya barkod yazılınca aktif ve satılabilir fiziki kartlar
// alanın altında çıkar. Seçim yalnız kendi satırını doldurur; ağ isteği, satış kaydı veya stok hareketi oluşturmaz.
import { useId, useState, type KeyboardEvent } from "react";
import { ChevronDown, X } from "lucide-react";
import { packContentText, stockUnit, type DirectProduct } from "@/lib/commerce/direct-sale";
import { countText } from "@/lib/commerce/model";
import { exactCard, saleSearchLimit, searchCards } from "@/lib/commerce/sale-search";

export function SaleProductField({product, choices, blocked, onPick, onClear}: {
  product: DirectProduct | undefined;
  /** Bu satırda seçilebilir kartlar. */
  choices: DirectProduct[];
  /** Seçilemeyen kartın nedeni (stok yok, başka satırda seçili); tam eşleşmede boş liste yerine söylenir. */
  blocked: (query: string) => string | null;
  onPick: (id: string) => void; onClear: () => void;
}) {
  const id = useId();
  // Seçim yokken yazılan metin; seçim varken alanda seçilen ürün görünür.
  const [draft, setDraft] = useState(""), [open, setOpen] = useState(false), [active, setActive] = useState(-1);
  const all = open ? searchCards(choices, product ? "" : draft) : [], items = all.slice(0, saleSearchLimit);
  const exact = !product && items[0] && exactCard(items[0], draft) ? 0 : -1;
  // Tam SKU/barkod eşleşmesi kendiliğinden işaretlidir: barkod okuyucunun Enter'ı doğrudan seçer.
  const current = active >= 0 ? Math.min(active, items.length - 1) : exact;
  const note = open && !product && exact < 0 && draft.trim() ? blocked(draft) : null;
  const move = (to: number) => {
    setActive(to);
    document.getElementById(id + "-" + to)?.scrollIntoView({block: "nearest"});
  };
  const pick = (p: DirectProduct) => { setDraft(""); setOpen(false); setActive(-1); onPick(p.id); };
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) setOpen(true); else if (items.length) move(Math.min(items.length - 1, current + 1)); }
    else if (e.key === "ArrowUp" && open) { e.preventDefault(); if (items.length) move(Math.max(0, current - 1)); }
    else if (e.key === "Enter") {
      // Ürün alanındaki Enter satış formunu hiçbir durumda (liste kapalıyken de) göndermez; yalnız açık listedeki işaretli ürünü seçer.
      e.preventDefault();
      if (open && current >= 0 && items[current]) pick(items[current]);
    } else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); setActive(-1); }
  }
  return <div className="combo sale-product">
    <label className="field-label" htmlFor={id + "-q"}>Ürün</label>
    <div className="combo-box">
      <input id={id + "-q"} role="combobox" aria-expanded={open} aria-controls={id + "-list"} aria-autocomplete="list" autoComplete="off" required
        aria-activedescendant={open && current >= 0 ? id + "-" + current : undefined} placeholder="Ürün adı, SKU veya barkod"
        value={product ? product.name + " · " + product.sku : draft}
        onChange={e => { const text = e.target.value; setDraft(text); setActive(-1); setOpen(true); if (product) onClear(); }}
        onFocus={e => { setOpen(true); if (product) e.target.select(); }} onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setActive(-1); }} onKeyDown={key}/>
      {product || draft ? <button className="combo-icon" type="button" aria-label="Ürün seçimini temizle" onMouseDown={e => e.preventDefault()}
        onClick={() => { setDraft(""); setActive(-1); if (product) onClear(); }}><X size={14} aria-hidden="true"/></button>
        : <ChevronDown className="combo-icon" size={14} aria-hidden="true"/>}
    </div>
    {open && <div className="search-results combo-results">
      {note && <p className="search-state" role="status">{note}</p>}
      {!items.length && !note && <p className="search-state" role="status">Eşleşen satılabilir ürün yok</p>}
      {!!items.length && <ul id={id + "-list"} role="listbox" aria-label="Ürün seçenekleri">{items.map((p, i) =>
        <li key={p.id} id={id + "-" + i} role="option" aria-selected={i === current} data-active={i === current}
          onMouseDown={e => e.preventDefault()} onClick={() => pick(p)}>
          <strong>{p.name}{i === exact && <> <span className="status-tag">Tam eşleşme</span></>}</strong>
          <small>{[p.sku, p.barcode, countText(p.quantity) + " " + stockUnit(p), packContentText(p)].filter(Boolean).join(" · ")}</small>
        </li>)}</ul>}
      {all.length > items.length && <p className="search-state">{countText(all.length)} üründen ilk {saleSearchLimit} gösteriliyor. Daraltmak için yazın.</p>}
    </div>}
  </div>;
}
