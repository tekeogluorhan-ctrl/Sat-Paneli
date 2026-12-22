import { recordKey, salesNames, type Channel, type Connected, type Product, type SalesChannel, type StockSource } from "./model";
import type { Shipment } from "./management";
import type { ImportRow } from "./stock-import";
import type { CostState } from "./stock-ledger";
import type { StockSummary } from "./stock-view";

export const directAccount = "İşletme stoğu";
export const directStock: StockSource = {channel:"manual",account:directAccount};
export const maxDirectLines = 20;
export const maxDirectStock = 1_000_000_000;

/**
 * Fiziki kartın stok defteri durumu (#112). `value`: kalan stokun kesin toplam değeri (KDV hariç TRY, kanonik kuruş metni;
 * bilinmiyorsa null). `revision`: stok bakiyesi revizyonu (stok yazmaları bununla koşullanır; kart revizyonundan ayrıdır).
 * `legacyOpening`: değer eski birim maliyetten türetilmiş açılış, henüz belgeyle doğrulanmadı.
 */
export type ProductStock = {value:string|null; costState:CostState; revision:string; cutoverAt:number|null; valuedSince:number|null; legacyOpening:boolean};
export type DirectProduct = Product & {
  /** Ortalama alış maliyeti (#112): defterdeki toplam değer ÷ adet, kuruşa yuvarlanmış görünen değer; bilinmiyorsa null. */
  channel:"manual"; account:string; quantity:number; revision:string; unitCost:number|null; stock?:ProductStock;
  countedAt:number|null; shortage:number;
  /** Güncel tedarik fiyatı (#56, yerine koyma maliyeti): KDV hariç TRY kuruş ve giriş zamanı. */
  replacementCost?:number|null; replacementAt?:number|null;
  /** Tedarik süresi (#71): gün (1–180); girilmemişse null. */
  leadDays?:number|null;
  /** Satış fiyatı toleransı (#102): kartın özel alt/üst yüzdesi (baz puan) ve revizyonu; yoksa null (varsayılan −%5 / +%5). */
  tolerance?:{lowerBp:number; upperBp:number; revision:string}|null;
  /**
   * Satış birimi ve paket içeriği (#125): kart ürün yapısında sınıflandırılmışsa `product_skus` kaydından (PAK, 5); değilse null.
   * Envanter okumasıyla aynı sorguda gelir: miktar ve birimi birbirinden ayrı yüklenmez, satır başına istek yoktur.
   */
  pack?:StockPack|null;
  /** Arşivlendiği an (#145); boşsa aktif. Arşivdeki kart geçmişte kalır, yeni alış ve satış seçimine gelmez. */
  archivedAt?:number|null;
  /**
   * #127: salt okunur okumada stok defteri durumu. `opening`: defter bakiyesi henüz açılmadı; adet ve değer açılış formülüyle
   * yazmadan hesaplandı. `pending`: eski sürüm kayıtları deftere aktarılmadı; adet ve değer doğrulanmayı bekliyor (gösterilmez).
   */
  ledger?:"opening"|"pending";
};
/** Kartın satış birimi (ör. PAK) ve birim içeriği (paketsiz birimde 0). Stok miktarı her zaman bu birimdedir. */
export type StockPack = {unit:string; content:number};
const packOfProduct = (product:Product):StockPack|null => ("pack" in product ? (product as DirectProduct).pack : null) ?? null;
/**
 * Miktar etiketi (#125): paketli/sınıflandırılmış kartta birim kodu (PAK), ADT veya sınıflandırılmamış kartta "adet".
 * Paket içeriği miktara katılmaz; ayrı `packContentText` ile gösterilir.
 */
export const stockUnit = (product:Product):string => { const pack=packOfProduct(product); return pack&&pack.unit!=="ADT"?pack.unit:"adet"; };
/** "5 ADT/PAK": paket içeriği varsa; yoksa null. */
export const packContentText = (product:Product):string|null => {
  const pack=packOfProduct(product); return pack&&pack.content>0?pack.content.toLocaleString("tr-TR")+" ADT/"+pack.unit:null;
};
/** `unitCost` eski kayıtlarda formdan gelen maliyettir; #112'den sonra satış maliyeti sunucuda stoktan ayrılır (istemci alanı yok sayılır). */
export type DirectSaleLineInput = {
  productId:string; units:number; price:number; vatBp:number|null; unitCost?:number|null;
};
export type DirectSaleLine = DirectSaleLineInput & Pick<Product,"name"|"sku"|"barcode"> & {physicalProductId?:string};
export type DirectSaleInput = {
  id:string; source:StockSource; currency:string; date:string; lines:DirectSaleLineInput[];
};
/** `totalCost`: ilk stok girişinin toplam KDV hariç alış maliyeti (kanonik kuruş metni); adet 0 ise null olabilir. */
export type DirectProductInput = {
  id:string; sku:string; name:string; barcode:string; quantity:number; price:number; totalCost:string|null;
};
export type DirectCommand =
  | (DirectSaleInput & {action:"sell"})
  | (DirectProductInput & {action:"add-product"})
  /** Stok ekle (#112): gelen toplam adet ve toplam KDV hariç alış maliyeti; `revision` stok bakiyesi revizyonu. */
  | {action:"add-stock"; id:string; revision:string; requestId:string; units:number; totalCost:string}
  | {action:"count-stock"; id:string; revision:string; balance:number; quantity:number}
  /** Değer mutabakatı (#112): elde kalan adedin toplam değeri, belge/açıklamayla. */
  | {action:"revalue-stock"; id:string; revision:string; value:string; note:string}
  /** Depoya dönüş (#112): tahsisin `units` adedi satılabilir stoğa döner veya stok kaybına yazılır. */
  | {action:"return-stock"; allocation:string; requestId:string; units:number; sellable:boolean; note:string}
  /** Kronolojik maliyet düzeltmesi (#112): geç gelen/bekleyen tahsisler; `openingValue` maliyetsiz açılışın belgeli değeri. */
  | {action:"resolve-stock"; id:string; revision:string; openingValue:string|null; note:string}
  /** Hiç kullanılmamış kartı kalıcı siler (#145); koşullar sunucuda silme anında doğrulanır. */
  | {action:"delete-product"; id:string; revision:string}
  /** Kartı arşivler veya arşivden çıkarır (#145); stok, geçmiş ve mağaza ilanı değişmez. */
  | {action:"archive-product"; id:string; revision:string; archived:boolean}
  | {action:"set-replacement"; id:string; revision:string; replacementCost:number|null}
  | {action:"set-lead-time"; id:string; revision:string; leadDays:number|null}
  /** Satış fiyatım (#98): KDV dahil TRY kuruş; yeni fiziki doğrudan satışta varsayılan birim fiyat. */
  | {action:"set-price"; id:string; revision:string; price:number}
  /**
   * Piyasa fiyatına eşitle (#100): kartın kayıtlı son piyasa kontrolündeki en düşük doğrulanmış kargo dahil TRY toplamı
   * (`total`, kuruş) onaylanınca KDV dahil satış fiyatı olur. `check`: onaylanan kontrolün kimliği (`checkRevision`); sunucu
   * kart revizyonunu, kontrol kimliğini ve tutarı aynı koşullu yazmada karşılaştırır.
   */
  | {action:"match-market"; id:string; revision:string; total:number; check:number}
  /**
   * Tolerans aralığı (#102): kartın özel alt/üst yüzdesi (baz puan). `revision`: mevcut özel ayarın revizyonu, özel ayar yoksa
   * null. Satış fiyatı, stok ve stok senkronu değişmez.
   */
  | {action:"set-tolerance"; id:string; revision:string|null; lowerBp:number; upperBp:number}
  /** Varsayılana dön (#102): yalnız bu kartın özel ayarını siler. */
  | {action:"reset-tolerance"; id:string; revision:string}
  /** Excel'den stok yükleme (#100): onaylanan planın en çok `importChunk` satırlık parçası. */
  | {action:"import-stock"; rows:ImportRow[]}
  /**
   * Satışı iptal et (#106): zorunlu neden ve kullanıcının açıkça seçtiği stok kararı (`restock`: true → bütün kalemler
   * stoğa geri eklenir; false → stok değişmez). Satış başına tek iptal; aynı içerikli tekrar güncel sonucu döner.
   */
  | {action:"cancel-sale"; id:string; reason:string; restock:boolean};

/** `pending` (#127): bağlı fiziki kart doğrulanmayı bekliyor; fiziki adet (`quantity`) bilinmiyor, null. */
export type StoreStock = {quantity:number|null; linked:boolean; pending?:boolean};
export type DirectPanel = {products:DirectProduct[]; orders:Shipment[]; deductions:Record<string,number>; storeStock:Record<string,StoreStock>;
  /** Stok defteri (#112): satış tahsisleri, dönüş/kayıp, stok kaybı toplamı ve kesim anları. */
  stock?:StockSummary};
/** Arşivde olmayan kartlar (#145): yeni alış/satış seçimi, fiyat ve stok planı listeleri bunlarla kurulur. */
export const activeProducts = <T extends {archivedAt?:number|null}>(products:T[]):T[] => products.filter(p=>p.archivedAt==null);
export const emptyDirectPanel:DirectPanel = {products:[],orders:[],deductions:{},storeStock:{}};
export const stockSourceName = (source:StockSource) =>
  source.channel==="manual"?"Fiziki envanter":salesNames[source.channel]+" · "+source.account;

export function applySharedStock(connections:Connected[], stock:DirectPanel["storeStock"]):Connected[] {
  return connections.map(connection=>({
    ...connection,
    products:connection.products.map(product=>{
      const item=stock[recordKey(product)];
      return {...product,reportedQuantity:product.quantity,quantity:item?.quantity??null,physicalLinked:item?.linked??false,
        ...(item?.pending?{physicalPending:true}:{})};
    }),
  }));
}

export function netDirectSale(gross:number, vatBp:number|null):number|null {
  if(vatBp===null)return null;
  const divisor=BigInt(10_000+vatBp);
  return Number((BigInt(gross)*BigInt(10_000)+divisor/BigInt(2))/divisor);
}

/** Doğrudan satış iptali (#106): neden, sunucu zamanı ve stok kararı. */
export type DirectSaleCancellation = {reason:string; at:number; restock:boolean};
/** Kayıtlı doğrudan satışın sipariş görünümü (#48'de direct-store.ts'ten ayrıldı; panel ve statik demo ortak). */
export type DirectSaleRecord = {id:string; sourceChannel:SalesChannel; sourceAccount:string; currency:string; at:number; lines:DirectSaleLine[];
  cancellation?:DirectSaleCancellation|null};
export const directSaleNumber = (id:string) => "DS-"+id.replaceAll("-","").slice(0,12).toUpperCase();
/** İptal nedeni: boşluklar sadeleşir; 3–300 karakter, denetim karakteri yok. */
export function checkCancelReason(raw:string):{value:string;error?:undefined}|{value?:undefined;error:string} {
  const value=raw.normalize("NFC").replace(/\s+/g," ").trim();
  if(value.length<3)return {error:"İptal nedenini yazın (en az 3 karakter)."};
  if(value.length>300)return {error:"İptal nedeni en çok 300 karakter olabilir."};
  return {value};
}
/**
 * Sipariş görünümü. İptal edilen satış (#106) `cancelled` durumundadır ve pazaryeri iptal kuralıyla aynı biçimde aktif adet,
 * satış, talep ve stok alanlarını sıfırlar; orijinal tarih, tutar (`amount`) ve kalemler `cancellation` içinde tarihçe olarak
 * kalır. Böylece aktif ciro, KDV, maliyet, net kâr ve talep ölçümlerine sızmaz.
 */
export function directSaleOrder(sale:DirectSaleRecord):Shipment {
  const source={channel:sale.sourceChannel,account:sale.sourceAccount};
  const cancelled=sale.cancellation??null;
  const lines=sale.lines.map(line=>{
    const gross=line.price*line.units;
    return cancelled ? {
      id:line.productId,variant:line.productId,name:line.name,sku:line.sku,barcode:line.barcode,
      ordered:0,units:0,stockUnits:0,shippedValue:0,unitCost:line.unitCost,sales:0,currency:sale.currency,
    } : {
      id:line.productId,variant:line.productId,name:line.name,sku:line.sku,barcode:line.barcode,
      ordered:line.units,units:line.units,shippedValue:gross,unitCost:line.unitCost,
      sales:netDirectSale(gross,line.vatBp),currency:sale.currency,
    };
  });
  const gross=sale.lines.reduce((sum,line)=>sum+line.price*line.units,0);
  return {
    id:sale.id,number:directSaleNumber(sale.id),channel:"manual",
    account:stockSourceName(source),stockSource:source,at:sale.at,status:cancelled?"cancelled":"delivered",
    currency:sale.currency,amount:gross/100,
    raw:cancelled?"İptal edildi":"Elden teslim",title:lines[0].name,sku:lines[0].sku,lines,customerShipping:0,
    ...(cancelled?{cancellation:{...cancelled,gross,lines:sale.lines.map(line=>({id:line.productId,name:line.name,sku:line.sku,
      units:line.units,gross:line.price*line.units}))}}:{}),
  };
}

/**
 * Satış sonrası eşitleme özeti (#141 inceleme 4990985142): yalnız bu satışın SKU'larına doğrulanmış fiziki bağı olan ilanlar,
 * o mağazaların eşitleme sonucu ve ilanların fiziki adedi. Mağaza siparişleri, diğer ürünler ve kimlik bilgisi taşımaz; böylece
 * yalnız Doğrudan satış yetkili üye de kendi satışının mağaza teyidini görür (genel mağaza okuma/yazma yetkisi gerekmez).
 */
export type SaleSyncData = {
  connections: {channel:Channel; label:string; products:{id:string; sku:string; quantity:number|null}[]}[];
  storeStock: DirectPanel["storeStock"];
  status: {running:boolean; finishedAt:number|null; stores:{channel:Channel; account:string; state:"matched"|"sending"|"pending"|"waiting"|"error"; detail:string; updatedAt:number}[]};
};
export function saleSyncData(skus:string[], connections:Pick<Connected,"channel"|"label"|"products">[], storeStock:DirectPanel["storeStock"],
  status:SaleSyncData["status"]):SaleSyncData {
  const wanted=new Set(skus.filter(Boolean));
  const out:SaleSyncData["connections"]=[], stock:DirectPanel["storeStock"]={};
  for(const c of connections){
    const products=c.products.filter(p=>wanted.has(p.sku)&&storeStock[recordKey({channel:c.channel,account:c.label,id:p.id})]?.linked)
      .map(p=>({id:p.id,sku:p.sku,quantity:p.quantity}));
    if(!products.length)continue;
    out.push({channel:c.channel,label:c.label,products});
    for(const p of products){const k=recordKey({channel:c.channel,account:c.label,id:p.id});stock[k]=storeStock[k];}
  }
  const keys=new Set(out.map(c=>c.channel+"\u0000"+c.label));
  return {connections:out,storeStock:stock,status:{...status,stores:status.stores.filter(s=>keys.has(s.channel+"\u0000"+s.account))}};
}
