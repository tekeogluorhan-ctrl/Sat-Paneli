// Panel isteklerinin ortak doğrulama şemaları (#48'de API uçlarından ayrıldı). Üretim uçları (`app/api/*`) ve statik
// demonun bellek içi çalışma alanı (`demo/demo-backend.ts`) aynı kuralları kullanır. Sunucu veya ağ kodu içermez.
import { z } from "zod";
import { maxDirectLines, maxDirectStock } from "./direct-sale";
import { importChunk } from "./stock-import";
import { expenseCategoryIds, monthPattern } from "./expenses";
import { maxPayoutDays } from "./payout";
import { channelIds, salesChannelIds, startOfDay } from "./model";
import { maxLowerBp, maxMoney, maxUnits, maxUpperBp } from "./profit";
import { headerFlags, lineFlags, maxPurchaseLines, purchasePlatforms, purchaseSources } from "./purchase";

// ── Mağaza bağlantıları (`/api/channels`) ─────────────────────────────────────────────────────────────────────
export const channelCommand = z.object({action:z.enum(["connect","sync","disconnect"]),channel:z.enum(channelIds),values:z.unknown().optional(),
  revision:z.string().uuid().optional(),account:z.string().min(1).max(255).optional()});

// ── Doğrudan satış ve fiziki envanter (`/api/direct-sales`) ───────────────────────────────────────────────────
const uuid=z.string().uuid();
const directAmount=z.number().int().nonnegative().max(maxMoney);
const directUnits=z.number().int().min(1).max(maxUnits);
const noControls=(s:string)=>!/[\u0000-\u001f\u007f]/.test(s);
const importRowNumber=z.number().int().min(2).max(1_048_576);
const importSku=z.string().trim().min(1).max(150).refine(noControls);
const importQuantity=z.number().int().nonnegative().max(maxDirectStock);
/** Kanonik kuruş metni (#112): baştaki sıfır yok, negatif yok, en çok 18 hane (BigInt ile işlenir). */
export const stockMoney=z.string().regex(/^(0|[1-9]\d{0,17})$/);
const stockNote=z.string().trim().min(3).max(300).refine(noControls);
export const directCommand=z.discriminatedUnion("action",[
  // #112: ilk stoklu kartta toplam KDV hariç alış maliyeti zorunlu (açık 0 geçerli; sunucu `checkNewCard` ile denetler);
  // adetsiz kart maliyetsiz açılabilir.
  z.object({action:z.literal("add-product"),id:uuid,sku:z.string().trim().min(1).max(150),
    name:z.string().trim().min(1).max(180),barcode:z.string().trim().max(100),
    quantity:z.number().int().nonnegative().max(maxDirectStock),price:directAmount,totalCost:stockMoney.nullable()}).strict(),
  z.object({action:z.literal("add-stock"),id:uuid,revision:uuid,requestId:uuid,units:directUnits.max(maxDirectStock),totalCost:stockMoney}).strict(),
  z.object({action:z.literal("revalue-stock"),id:uuid,revision:uuid,value:stockMoney,note:stockNote}).strict(),
  z.object({action:z.literal("return-stock"),allocation:z.string().min(10).max(1200),requestId:uuid,units:directUnits,sellable:z.boolean(),note:stockNote}).strict(),
  z.object({action:z.literal("resolve-stock"),id:uuid,revision:uuid,openingValue:stockMoney.nullable(),note:stockNote}).strict(),
  z.object({action:z.literal("set-replacement"),id:uuid,revision:uuid,replacementCost:directAmount.nullable()}).strict(),
  // Tedarik süresi (#71): 1–180 gün veya temizleme.
  z.object({action:z.literal("set-lead-time"),id:uuid,revision:uuid,leadDays:z.number().int().min(1).max(180).nullable()}).strict(),
  // Satış fiyatım (#98): KDV dahil TRY kuruş; adet, stok senkronu, ilan fiyatı ve eski satışlar değişmez.
  z.object({action:z.literal("set-price"),id:uuid,revision:uuid,price:directAmount}).strict(),
  // Tolerans aralığı (#102): baz puan; alt 0–%100, üst 0–%1.000 (iki ondalık = tam baz puan).
  z.object({action:z.literal("set-tolerance"),id:uuid,revision:uuid.nullable(),lowerBp:z.number().int().min(0).max(maxLowerBp),
    upperBp:z.number().int().min(0).max(maxUpperBp)}).strict(),
  z.object({action:z.literal("reset-tolerance"),id:uuid,revision:uuid}).strict(),
  // Piyasa fiyatına eşitle (#100): onaylanan tutar sunucuda kayıtlı son kontrolle karşılaştırılır.
  z.object({action:z.literal("match-market"),id:uuid,revision:uuid,total:directAmount.min(1),check:z.number().int().nonnegative().safe()}).strict(),
  // Excel'den stok yükleme (#100): satır numarası dosyadaki satırdır; aynı parçada SKU, kart ve satır tekrarlanmaz.
  z.object({action:z.literal("import-stock"),rows:z.array(z.discriminatedUnion("kind",[
    z.object({row:importRowNumber,kind:z.literal("count"),id:uuid,sku:importSku,revision:uuid,balance:z.number().int().safe(),
      quantity:importQuantity,next:uuid}).strict(),
    z.object({row:importRowNumber,kind:z.literal("create"),id:uuid,sku:importSku,name:z.string().trim().min(1).max(180).refine(noControls),
      barcode:z.string().trim().max(100).refine(noControls),quantity:importQuantity}).strict(),
  ])).min(1).max(importChunk).refine(rows=>["sku","id","row"].every(key=>new Set(rows.map(r=>r[key as "sku"])).size===rows.length))}).strict(),
  // Satışı iptal et (#106): neden zorunlu; stok kararı açık boolean (varsayılan yok).
  z.object({action:z.literal("cancel-sale"),id:uuid,reason:z.string().min(1).max(600).refine(noControls),restock:z.boolean()}).strict(),
  z.object({action:z.literal("count-stock"),id:uuid,revision:uuid,balance:z.number().int().safe(),
    quantity:z.number().int().nonnegative().max(maxDirectStock)}).strict(),
  z.object({action:z.literal("sell"),id:uuid,
    source:z.object({channel:z.enum(salesChannelIds),account:z.string().min(1).max(255)}).strict(),
    currency:z.string().regex(/^[A-Z]{3}$/),date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    lines:z.array(z.object({productId:z.string().min(1).max(400),units:directUnits,price:directAmount,
      vatBp:z.number().int().min(0).max(10_000).nullable(),unitCost:directAmount.nullable().optional()}).strict())
      .min(1).max(maxDirectLines).refine(lines=>new Set(lines.map(line=>line.productId)).size===lines.length),
  }).strict(),
]);

// ── Komisyon kuralları (`/api/commissions`) ──────────────────────────────────────────────────────────────────
const shop=z.object({channel:z.enum(channelIds),account:z.string().min(1).max(255)});
const category=z.object({categoryId:z.string().trim().min(1).max(220),categoryName:z.string().trim().min(1).max(150)});
const commissionAmount=z.number().int().min(0).max(maxMoney);
const date=z.number().int().min(0).max(Date.UTC(9999,11,31)).refine(n=>n===startOfDay(n));
const bp=z.number().int().min(0).max(10000);
export const commissionCommand=z.discriminatedUnion("action",[
  shop.merge(category).extend({action:z.literal("save"),currency:z.string().regex(/^[A-Z]{3}$/),
    from:date,until:date.nullable(),minimum:commissionAmount,maximum:commissionAmount.nullable(),basis:z.enum(["net","gross"]),
    rateBp:bp,includedVatBp:bp,note:z.string().trim().max(240)}).strict(),
  z.object({action:z.literal("close"),id:z.string().uuid(),revision:z.string().uuid(),until:date}).strict(),
  shop.merge(category).extend({action:z.literal("map"),productId:z.string().min(1).max(255)}).strict(),
  z.object({action:z.literal("report")}).strict(),
  z.object({action:z.literal("verify"),key:z.string().min(1).max(1350),amount:commissionAmount,
    snapshot:z.string().min(1).max(420),reference:z.string().trim().min(1).max(180),revision:z.string().uuid().nullable()}).strict(),
]);

// ── Yönetim Raporu kayıtları (`/api/management`) ─────────────────────────────────────────────────────────────
const selector=z.object({channel:z.enum(channelIds),account:z.string().min(1).max(255),
  currency:z.string().regex(/^[A-Z]{3}$/),key:z.string().min(1).max(400)});
export const managementCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("order-profits")}).strict(),
  selector.extend({action:z.literal("save"),kind:z.enum(["cost","cost-line","freight","freight-line","sales-line"]),
    effective:z.number().int().nonnegative(),amount:z.number().int().nonnegative().max(999_999_999),
    revision:z.string().uuid().optional(),invoice:z.string().regex(/^[A-Za-z0-9-]{1,50}$/).optional(),
    vat:z.number().min(0).max(100).optional()}),
  selector.extend({action:z.literal("invoice"),serial:z.string().regex(/^[A-Za-z0-9-]{1,50}$/),
    vat:z.number().min(0).max(100)}),
]);

// ── Ürün kârlılığı analizleri (`/api/profits`) ───────────────────────────────────────────────────────────────
const numeric=z.number().int().nonnegative().max(maxMoney);
const profitInputs=z.object({
  sku:z.string().trim().min(1).max(150), name:z.string().trim().min(1).max(180),
  channel:z.enum([...channelIds,"manual"]),currency:z.string().regex(/^[A-Z]{3}$/),
  account:z.string().min(1).max(255).optional(),
  sale:numeric,purchase:numeric,shipping:numeric,extra:numeric,commissionBp:z.number().int().min(0).max(10000),
  units:z.number().int().min(1).max(maxUnits),
}).strict();
export const profitCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),id:uuid,revision:uuid.nullable(),entry:profitInputs}).strict(),
  z.object({action:z.literal("remove"),id:uuid,revision:uuid}).strict(),
]);

// ── İşletme giderleri (`/api/expenses`, #54) ────────────────────────────────────────────────────────────────────
const expenseEntry=z.object({
  month:z.string().regex(monthPattern),category:z.enum(expenseCategoryIds),
  channel:z.enum(channelIds).nullable(),account:z.string().min(1).max(255).nullable(),sku:z.string().trim().min(1).max(150).nullable(),
  currency:z.string().regex(/^[A-Z]{3}$/),amount:z.number().int().min(1).max(maxMoney),note:z.string().trim().max(240),
  // Her ay tekrarla (#70); eski istemci alanı göndermezse false.
  recurring:z.boolean().default(false),
}).strict()
  // Kanal ve mağaza birlikte verilir; kanal, mağaza ve SKU yalnız reklamda; SKU'lu reklam bir mağazaya bağlıdır.
  .refine(e=>(e.channel===null)===(e.account===null))
  .refine(e=>e.category==="ads"||(e.channel===null&&e.sku===null))
  .refine(e=>e.sku===null||e.channel!==null);
export const expenseCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),id:uuid,revision:uuid.nullable(),entry:expenseEntry}).strict(),
  z.object({action:z.literal("remove"),id:uuid,revision:uuid}).strict(),
]);

// ── Mağaza ödeme vadesi (`/api/payout-terms`, #58) ─────────────────────────────────────────────────────────────
const payoutStore={channel:z.enum(channelIds),account:z.string().min(1).max(255)};
export const payoutCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),...payoutStore,revision:uuid.nullable(),days:z.number().int().min(0).max(maxPayoutDays)}).strict(),
  z.object({action:z.literal("remove"),...payoutStore,revision:uuid}).strict(),
]);

// ── Sipariş faturası ve kargo (#104, `/api/fulfillment`) ──────────────────────────────────────────────────────
// Hedef: kanal + bağlı mağaza (doğrudan satışta boş) + kararlı sipariş kimliği. Biçim kuralları `fulfillment.ts` içindedir;
// burada yalnız alan türleri ve uzunluklar denetlenir. Sahiplik sunucuda (veya demoda bellekte) ayrıca doğrulanır.
const fulfillmentTarget={channel:z.enum(salesChannelIds),account:z.string().max(255).refine(noControls),
  order:z.string().min(1).max(400).refine(noControls)};
const packageId=z.string().min(4).max(420).regex(/^(ch|pn):/).refine(noControls);
const shortText=z.string().max(120).refine(noControls).nullable();
export const fulfillmentCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("set-invoice-number"),...fulfillmentTarget,revision:uuid.nullable(),number:shortText}).strict(),
  z.object({action:z.literal("save-package"),...fulfillmentTarget,id:packageId.nullable(),revision:uuid.nullable(),
    delivery:z.enum(["cargo","handover"]),carrier:shortText,tracking:shortText}).strict(),
  z.object({action:z.literal("remove-package"),...fulfillmentTarget,id:packageId,revision:uuid}).strict(),
  z.object({action:z.literal("request-dispatch"),...fulfillmentTarget,kind:z.enum(["invoice","tracking"]),package:packageId.nullable(),
    revision:uuid}).strict(),
]).refine(c=>(c.channel==="manual")===(c.account===""),{message:"Mağaza seçimi geçersiz."});
/** Fatura PDF'i yükleme hedefi (`POST /api/fulfillment/file?…`). */
export const fulfillmentFileQuery=z.object({...fulfillmentTarget,revision:z.union([uuid,z.literal("")]),name:z.string().max(255).optional()})
  .refine(c=>(c.channel==="manual")===(c.account===""));
export const fulfillmentFileTarget=z.object(fulfillmentTarget).refine(c=>(c.channel==="manual")===(c.account===""));

// ── Satın alma (`/api/purchases`, #114) ───────────────────────────────────────────────────────────────────────
const isoDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(d=>!Number.isNaN(Date.parse(d+"T00:00:00Z")));
const docText=(max:number)=>z.string().trim().max(max).refine(noControls);
const purchaseNewProduct=z.object({id:uuid,name:z.string().trim().min(1).max(180).refine(noControls),sku:z.string().trim().min(1).max(150).refine(noControls),
  barcode:z.string().trim().max(100).refine(noControls),variant:z.string().trim().max(120).refine(noControls)}).strict();
const purchaseLine=z.object({id:uuid,docName:docText(300),docCode:docText(100),docUnit:docText(40),
  units:z.number().int().min(1).max(maxDirectStock).nullable(),total:stockMoney.nullable(),
  match:z.union([z.object({product:uuid}).strict(),z.object({new:purchaseNewProduct}).strict(),z.null()]),
  link:uuid.nullable(),review:z.array(z.enum(lineFlags)).max(lineFlags.length)}).strict();
export const purchaseDraft=z.object({id:uuid,revision:uuid.nullable(),source:z.enum(purchaseSources),platform:z.enum(purchasePlatforms).nullable(),
  supplierId:uuid.nullable(),invoiceNo:docText(60),invoiceDate:isoDate.nullable(),purchaseDate:isoDate.nullable(),deliveredDate:isoDate.nullable(),
  currency:z.string().regex(/^[A-Z]{3}$/),stockTotal:stockMoney.nullable(),waybillNo:docText(60).nullable(),waybillDate:isoDate.nullable(),
  review:z.array(z.enum(headerFlags)).max(headerFlags.length),
  lines:z.array(purchaseLine).max(maxPurchaseLines).refine(lines=>new Set(lines.map(l=>l.id)).size===lines.length)}).strict()
  .refine(p=>(p.source==="online")===(p.platform!==null),{message:"İnternet alımında platform seçilir; dışarıdan alımda platform yoktur."});
export const purchaseCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("save-draft"),draft:purchaseDraft}).strict(),
  z.object({action:z.literal("save-supplier"),id:uuid,name:z.string().trim().min(1).max(160).refine(noControls),
    taxNo:z.string().trim().regex(/^\d{10,11}$/).nullable()}).strict(),
  z.object({action:z.literal("delete-draft"),id:uuid,revision:uuid}).strict(),
  // Stoğa dahil et: fatura revizyonu, önizlenen bakiye revizyonları (ürün → revizyon) ve olası ikinci stok etkisinin bilinçli onayı.
  z.object({action:z.literal("post"),id:uuid,revision:uuid,stock:z.record(uuid,uuid),acknowledge:z.boolean()}).strict(),
  // PDF ile taslak farklarını doğrula (#114 inceleme): gösterilen farkların parmak izi; farklar veya PDF değişince geçersiz.
  z.object({action:z.literal("accept-read"),id:uuid,revision:uuid,fingerprint:z.string().regex(/^[0-9a-f]{64}$/)}).strict(),
]);
export const purchaseFileQuery=z.object({id:uuid,kind:z.enum(["invoice","waybill"]),revision:uuid,name:z.string().max(255).optional()}).strict();
