---
version: 1
name: Ticaret Entegre Paneli
description: "Satış, stok ve kârlılık paneli için tasarım dili: sakin açık çalışma alanı, koyu sol menü, tek mor ana eylem, lime vurgu, hizalı rakamlar."
colors:
  # Marka
  primary: "#5841ba"          # tek dolu ana eylem, odak, seçili durum
  primary-hover: "#48339f"
  primary-tint: "#efecfc"     # ikincil düğme zemini, seçili satır, rozet zemini
  primary-line: "#beb0e9"     # seçili/üzerine gelinen kart çizgisi
  focus: "#9578f0"            # klavye odak halkası
  accent: "#d1f895"           # sol menü/alt menü etkin öğesi, marka işareti, koyu grafikte seçili değer
  # Sol menü
  rail: "#23213d"
  rail-raised: "#2e2c49"      # üzerine gelme
  rail-active: "#413d5c"      # etkin öğe zemini
  rail-text: "#d5d2e4"
  rail-muted: "#b4b1c9"
  rail-line: "#424053"
  # Koyu satış grafiği (Günlük satışlar; açık tema tokenlarından ayrı)
  chart-dark-bg: "#2b274b"    # düz zemin, gradyan yok
  chart-dark-line: "#352f57"  # kart çizgisi (süs)
  chart-dark-bar: "#a99cea"   # çubuk (zeminde 5,77:1)
  chart-dark-text: "#d5cde3"  # eksen günleri, birim (9,15:1)
  chart-dark-muted: "#c6bfd9" # y ekseni, üst etiket (7,93:1)
  # Yüzeyler
  canvas: "#f6f6fa"           # sayfa zemini
  surface: "#ffffff"          # kart, tablo, iletişim kutusu
  surface-sunken: "#faf9fc"   # kart içi bölüm, tablo başlığı, boş durum
  line: "#e4e4ed"             # ince çizgi (kart, tablo satırı)
  line-strong: "#d9d7e4"      # ayraç, ikincil düğme çizgisi (süs; bileşeni tek başına tanıtmaz)
  line-input: "#85849a"       # girdi, seçim kutusu, onay kutusu kenarlığı (≥3:1)
  # Metin
  ink: "#242337"              # başlık ve gövde
  ink-2: "#464559"            # ikincil vurgu, tablo hücresi
  muted: "#64657a"            # açıklama, etiket, zaman damgası
  # Durum (metin / zemin / çizgi)
  success: "#2d6a3c"
  success-bg: "#e9f3e4"
  success-line: "#cfe8d8"
  warning: "#79551e"
  warning-bg: "#fcf1da"
  warning-line: "#f0dcae"
  danger: "#b42318"
  danger-bg: "#fdecea"
  danger-line: "#efc4c4"
  info: "#3f5a95"             # kargoda / gönderildi
  info-bg: "#e9effa"
  neutral-bg: "#f1eff5"       # nötr durum etiketi zemini
  # Grafik (kategorik, sırası sabit)
  chart-1: "#5841ba"
  chart-2: "#0e7c86"
  chart-3: "#b86e00"
  chart-4: "#c0396b"
  chart-5: "#2f6bd8"
  chart-6: "#5f7d1e"
  chart-other: "#8a8a9e"      # "Diğer" ve karşılaştırma dönemi
typography:
  family: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif'
  numeric: "font-variant-numeric: tabular-nums"
  scale:
    display: {size: "clamp(2rem, 3.4vw, 2.75rem)", weight: 700, tracking: "-0.04em", line: 1.08}  # sayfa başlığı (h1)
    title:   {size: "1.25rem", weight: 680, tracking: "-0.03em", line: 1.2}   # kart/bölüm başlığı (h2)
    heading: {size: "1rem",    weight: 650, tracking: "-0.015em", line: 1.3} # alt başlık (h3)
    body:    {size: "0.9375rem", weight: 450, line: 1.5}                     # 15px gövde
    ui:      {size: "0.875rem",  weight: 550, line: 1.3}                     # düğme, sekme, tablo
    small:   {size: "0.8125rem", weight: 500, line: 1.35}                    # açıklama, zaman
    label:   {size: "0.75rem",   weight: 650, tracking: "0.06em", line: 1.2} # küçük üst etiket
    metric:  {size: "1.75rem",   weight: 700, tracking: "-0.03em", line: 1.1} # gösterge sayısı
spacing: {1: 4px, 2: 8px, 3: 12px, 4: 16px, 5: 20px, 6: 24px, 8: 32px, 10: 40px, 12: 48px}
rounded: {sm: 6px, md: 10px, lg: 16px, pill: 999px}
stroke: {hairline: 1px, separator: 2px, focus: 3px, focus-offset: 3px}  # çizgi kalınlıkları; boşluk değildir
elevation:
  card: "0 1px 2px #18172d0a"
  popover: "0 8px 24px #18172d1f"
  dialog: "0 16px 48px #18172d33"
---

# Ticaret Entegre Paneli · DESIGN.md

Bu dosya panelin nasıl görüneceğini tanımlar. Yeni ekran yazan veya mevcut ekranı değiştiren herkes (insan ya da ajan) buradaki
değerleri kullanır; CSS'e listede olmayan renk, yazı boyutu veya köşe yuvarlaklığı eklemez. Gerekirse önce bu dosyaya eklenir.

## Genel bakış

Panel bir çalışma aracıdır: kullanıcı her gün satışa, stoğa ve kâra bakıp karar verir. Tasarım bu yüzden **sakin, düzenli ve
hemen okunur** olmalı. Görsel ilgi süsten değil; net hiyerarşiden, hizalı rakamlardan ve tutarlı renkten gelir.

- **Açık çalışma alanı, koyu menü.** İçerik açık `canvas` üzerinde beyaz kartlarda durur; sol menü koyu `rail` ile çerçeveler.
- **Tek ana eylem.** Bir görünümde yalnız bir dolu `primary` düğme olur. Diğer eylemler yumuşak (tint) veya çizgisiz düğmedir.
- **Rakamlar hizalı.** Para, adet, yüzde içeren her hücre ve gösterge eşit genişlikte rakamla yazılır ve sağa hizalanır.
- **Renk anlam taşır.** Yeşil iyi, sarı dikkat, kırmızı sorun demektir; bu renkler süs için kullanılmaz. Grafikler ayrı paletle çizilir.
- **Az çeşit, çok tutarlılık.** 8 yazı boyutu, 4 köşe yuvarlaklığı, 4px tabanlı boşluk ölçeği, 4 çizgi kalınlığı.

## Renkler

### Marka ve eylem
- `primary` yalnız: ana düğme, seçili sekme/segment metni, bağlantı, odak halkası, seçili göstergenin çizgisi.
- `primary-tint` ikincil düğme ve seçili satır zemini. Büyük alanları mora boyamayın.
- `accent` (lime) **yalnız koyu yüzeylerde**: sol menü ve telefon alt menüsünde etkin öğe simgesi ve çizgisi, marka işareti,
  koyu satış grafiğinde seçili çubuk ve nokta, koyu yüzeyde odak halkası. Açık içerik alanında lime metin veya düğme yok.

### Yüzey ve metin
- Sayfa `canvas`, kart ve tablo `surface`, kart içi ikincil bölüm `surface-sunken`.
- Kartlar zeminden ince `line` çizgisi ve `elevation.card` ile ayrılır; kalın gölge kullanılmaz.
- Metin üç tondur: `ink` (başlık, değer), `ink-2` (hücre, ikincil değer), `muted` (açıklama, birim, zaman). Daha açık gri metin yok.

### Durum
Her durum üç değerle kullanılır: metin rengi, zemin (`-bg`), çizgi (`-line`).

| Durum | Ne zaman | Örnek |
|---|---|---|
| success | Tamamlandı, eşitlendi, kâr | "Eşitlendi", pozitif kâr |
| warning | Dikkat, bekliyor, eksik bilgi | "Komisyon tahmini", "Bekliyor" |
| danger | Hata, zarar, başarısız | "Başarısız", negatif kâr |
| info (`info-bg` + `info`) | Yolda, gönderildi | "Kargoda", "Gönderildi" |
| yeni (`primary-tint` + `primary`) | Yeni sipariş | "Yeni" |
| nötr (`neutral-bg` + `muted`) | Bilgi, iptal edildi, henüz çalışmadı | "İptal edildi" |

Renk tek başına anlam taşımaz: durum her zaman yazı veya simgeyle de söylenir (renk körlüğü, siyah-beyaz çıktı).
Negatif tutarlar `danger` rengiyle **ve** eksi işaretiyle yazılır.

### Grafik paleti
Grafik renkleri yalnız açık çizim yüzeyinde (`surface`, `surface-sunken`, `canvas`) kullanılır. Koyu satış grafiği ayrı
tokenlarla çizilir (aşağıda).

- **Kanal renkleri sabittir** (Trendyol ve Hepsiburada artık iki farklı turuncu değil, birbirinden ayrılır): Doğrudan satış `chart-1`, n11 `chart-2`,
  Trendyol `chart-3`, Hepsiburada `chart-4`, Shopify `chart-6`, "Diğer" `chart-other`. Kanal payı çubuğunda
  dilimler `surface` zemininde 2px ayraçla ayrılır ve her kanal altındaki listede ad, tutar ve yüzdeyle yazılır.
- Kanal dışı seriler `chart-1` … `chart-6` sırasıyla atanır; aynı seri her grafikte aynı rengi alır.
- Altıdan fazla seri varsa en büyük beşi gösterilir, kalanlar `chart-other` ile "Diğer" olur.
- Karşılaştırma dönemi (geçen ay vb.) `chart-other` ile tam opaklıkta çizilir: çizgi grafikte 2px kesikli çizgi, çubuk
  grafikte `surface` dolgulu, 2px `chart-other` konturlu boş çubuk. Seri renkleri **saydamlık veya soluklaştırma ile
  kullanılmaz**: `chart-other` %60 opaklıkta beyazda 1,94:1, %35'te 1,45:1 kalır ve 3:1'i geçmez.
- **Bitişik seriler.** Seri renkleri zeminde 3:1'i geçer ama birbirine karşı geçmez (ör. `chart-4`/`chart-5` 1,04:1).
  Bu yüzden yığılmış çubuk, yığılmış alan ve pasta/halka grafikte bitişik her dilim arasında grafiğin zemin renginde
  (`surface`) `stroke.separator` (2px) ayraç bırakılır; ayraç her seri renginden en az 3:1 ayrılır. Ayraç
  kullanılamıyorsa her dilim görünür ad ve değer etiketiyle (veya grafiğin yanındaki aynı bilgiyi veren tabloyla)
  ayırt edilir. Renk tek başına seriyi tanıtmaz: lejant her zaman görünür ve sırası grafikle aynıdır.
- Çizgi grafikte seriler yalnız renkle değil, çizgi sonundaki etiketle veya lejantla da ayrılır; üzerine gelme durumunda
  diğer serileri soluklaştırmak yerine seçili seri kalınlaştırılır (2px → 3px).
- Grafik renkleri arayüz zemininde, düğmede veya durum etiketinde kullanılmaz; durum renkleri de seri rengi olmaz.

### Koyu satış grafiği (Günlük satışlar)
- Satış özetindeki **Günlük satışlar** kartı koyu kalır: `chart-dark-bg` düz zemin, `chart-dark-line` çizgi, `rounded.lg`.
- Çubuklar `chart-dark-bar`; seçili gün `accent` ile çizilir. Seçili çubuk diğer çubuklardan yalnız renkle ayrılmaz: seçili
  günün tarihi ve tutarı kartın üstünde (`accent` nokta + değer + tarih) her zaman yazılır ve düğme `aria-pressed` taşır.
- Başlık beyaz, üst etiket ve y ekseni `chart-dark-muted`, gün adları ve birim `chart-dark-text`. Izgara çizgileri süstür.
- Koyu kart içinde odak halkası `accent` (zeminde 11,76:1).

## Yazı

- Tek aile: Inter (sistem yedekleriyle). İkinci bir yazı ailesi eklenmez.
- Ölçek front-matter'daki 8 basamaktır. `display` her sayfada bir kez (sayfa başlığı); kart başlıkları `title`.
- Kalın yazı ölçülü kullanılır: değer ve başlık 650–700; gövde 450; 750 üstü yok.
- `label` (küçük üst etiket) bölüm başlığının üstünde, kısa ve büyük harfle; cümle büyük harfle yazılmaz.
- **Rakamlar:** para, adet, yüzde, tarih ve saat içeren her öğe `tabular-nums` kullanır. Tablolarda sayı sütunları sağa hizalanır,
  birim (₺, adet, %) değerle aynı satırda ve `muted` renkte. Para her zaman iki ondalıkla ve para birimiyle gösterilir.

## Yerleşim

- Boşluklar yalnız `spacing` ölçeğinden: kart içi dolgu 16–20px, kartlar arası 16px, bölümler arası 24–32px.
  Bileşen istisnası yoktur; çizgi, ayraç ve odak halkası kalınlıkları `stroke` listesinden gelir.
- İçerik en fazla 1560px genişlik; masaüstünde sol menü 218px.
- Sayfa düzeni: başlık + kısa açıklama → dönem/filtre satırı → göstergeler → ayrıntı (tablo/grafik).
- Masaüstünde koyu sol menü (218px; 1150px altında 184px, 1500px üstünde 242px). 640px altında sol menü sekmeleri gizlenir,
  koyu telefon alt menüsü (`rail` zemin, 5 öğe) ekranın altına sabitlenir. Bu yerleşim korunur.
- Satış özeti göstergeleri (Sipariş tutarı, Sipariş sayısı) her genişlikte **iki sütundur**; 360px ve 390px dahil.
- Mobilde (≤640px) bilgi yoğunluğu korunur: kart içi dolgu 12px, kartlar ve göstergeler arası 8–12px, sayfa kenarı 12px.
  Dolgular mobilde kaydırmayı artırmayacak şekilde masaüstünden küçüktür.
- Yoğun tablolarda satırları ince `line` çizgileri ayırır; zebra deseni yok. Başlık satırı `surface-sunken` ve `label` boyutunda.

## Şekiller ve derinlik

- `rounded.sm` (6px): durum etiketi, segment içi düğme, küçük rozet.
- `rounded.md` (10px): düğme, girdi, seçim kutusu, ikon düğme, dönem seçicinin dış kabı (içindeki seçenekler `rounded.sm`).
- `rounded.lg` (16px): kart, panel, iletişim kutusu.
- `rounded.pill`: yalnız mod göstergesi (Demo/Canlı) ve sayaç rozeti.
- Gölge yalnız üç değer: `card` (kart), `popover` (açılır menü), `dialog` (iletişim kutusu).

## Bileşenler

### Düğmeler
- **Ana** (`primary` zemin, beyaz metin): görünümde tek. Örn. "Satış ekle", "Kaydet".
- **İkincil** (`surface` zemin, `line-strong` çizgi, `ink-2` metin; üzerine gelince `primary-tint`). Düğmeyi metni tanıtır; çizgi süstür.
- **Tehlikeli** (`danger` zemin, beyaz metin): yalnız geri alınamaz işlemin onay adımında.
- Yükseklik en az 40px (dokunmatikte 44px). Simge + metin arası 8px. Devre dışı düğme %48 opaklık.

### Göstergeler (metric kartı)
- Üstte `ui` boyutunda etiket + 32px simge kutusu, altında `metric` boyutunda değer, en altta `small` boyutunda karşılaştırma
  ("geçen aya göre +%12" — yön simgesi + durum rengi).
- Tıklanabilir gösterge üzerine gelince `primary-line` çizgi alır; yukarı kayma en fazla 2px.

### Tablolar
- Hücre dolgusu 12px yatay, 12px dikey (`spacing.3`); satır yüksekliği en az 44px.
- Sayı sütunları sağa, metin sütunları sola hizalı; toplam satırı üst çizgiyle ayrılır ve kalın.
- Boş tabloda başlık kalır, altında boş durum gösterilir.

### Durum etiketi
- `small` boyut, `rounded.sm`, 4px dikey × 8px yatay dolgu (`spacing.1` × `spacing.2`), durumun `-bg` zemini ve metin rengi. Gerekirse önde 12px simge.

### Bildirim (notice)
- Sayfa veya kart içinde tam genişlik; durum zemini + simge + tek cümle + varsa tek eylem bağlantısı.

### Boş durum
- `surface-sunken` zemin, ortalanmış kısa başlık, bir cümle açıklama, en fazla bir eylem düğmesi. Görsel süs yok.

### Formlar
- Dönem seçici: dış kap `neutral-bg` zemin + 1px `line-input`; seçili seçenek `surface` zemin, 1px `line-input` çizgi,
  `primary` metin ve 650 kalınlık (seçim yalnız renkle verilmez). Masaüstünde seçenekler en az 32px, kap ≥40px; telefonda (≤640px) her seçenek, para birimi
  seçimi ve sayfa ana eylemi gerçek dokunma alanı olarak ≥44×44px ve birbiriyle çakışmaz.
- Etiket girdinin üstünde (`ui` boyutu); yardım ve hata metni altında (`small`). Hata metni `danger` rengi + simge.
- Girdi, arama kutusu, seçim kutusu, filtre düğmesi, dönem seçicinin dış kabı ve onay kutusu `rounded.md` (onay kutusu
  `rounded.sm`), 1px `line-input` çizgi. Bu çizgi düzenlenebilir
  alanı tanıtan gerekli göstergedir: `surface` 3,64:1, `surface-sunken` 3,47:1, `canvas` 3,38:1, `primary-tint` 3,14:1.
  Girdi `line-strong` veya `line` ile çizilmez (beyazda 1,42:1). Hatalı girdide çizgi `danger`. Odakta odak halkası (aşağıda).

## Erişilebilirlik ve okunabilirlik

- Metin kontrastı en az 4.5:1, gerekli grafik, simge ve bileşen sınırı en az 3:1. Bu dosyada tarif edilen metin çiftlerinin
  en düşükleri: `muted`/`primary-tint` 4,91:1, `rail-muted`/`rail-active` 4,92:1, `muted`/`neutral-bg` 5,00:1,
  `muted`/`canvas` 5,29:1. Yeni bir metin/zemin eşleşmesi eklenirse önce kontrastı ölçülür.
- Klavye odağı her zaman görünür: `stroke.focus` (3px) halka, `stroke.focus-offset` (3px) boşluk. Halka, öğenin
  arkasındaki zeminle en az 3:1 ayrılmalıdır; rengi zemine göre seçilir:
  - `canvas`, `surface`, `surface-sunken` üzerinde `focus` (3,13–3,37:1).
  - `primary-tint`, `neutral-bg` ve durum zeminleri (`-bg`) üzerinde `primary` (6,28–6,50:1); `focus` burada 2,90–3,01:1 kalır.
  - Dönem seçici (`segmented`, `neutral-bg` zemin) içinde `primary`.
  - Sol menüde ve telefon alt menüsünde (`rail`, `rail-raised`, `rail-active`) ve koyu satış grafiğinde `accent` (8,59–12,95:1).
  - Uygulama: halka rengi `--focus-ring` değişkeniyle bağlama göre verilir; varsayılan `focus`.
  - Dolu `primary` düğmede halka 3px boşlukla dışarıda, sayfa zemininde durur; zemin kuralı aynen uygulanır.
- Dokunma hedefi en az 44×44px; 360px genişlikte yatay kaydırma olmaz (tablolar hariç, kendi içinde kayar).
- Hareket kısa ve işlevsel (≤150ms); `prefers-reduced-motion` açıksa kayma ve geçişler kapanır.
- Sayılar Türkçe biçimde: `1.234,56 ₺`, tarih `12.12.2026`.

## Yapılır / Yapılmaz

### Yapılır
- Her yeni renk, boyut veya köşe değerini bu dosyadaki adla (CSS değişkeni olarak) kullan.
- Bir ekranda en önemli bilgiyi en büyük ve en koyu yaz; geri kalanını `muted` ile geri çek.
- Sayısal tabloları sağa hizala ve `tabular-nums` kullan.
- Durumu renk + yazı (+ simge) ile göster.

### Yapılmaz
- Aynı görünümde iki dolu ana düğme.
- İçerik alanında lime veya büyük mor zeminler.
- Gradyan, cam efekti, kalın gölge, süs amaçlı görsel.
- Listede olmayan hex renk, yazı boyutu veya köşe yuvarlaklığı.
- Grafik renklerini durum veya düğme için kullanmak.
- Başka bir markanın yazı tipini, logosunu veya imza rengini kopyalamak.

## Geçiş notu

Bugünkü CSS'te 245 farklı renk kodu, 45 yazı boyutu ve 14 köşe yuvarlaklığı var. İlk uygulama (#110) `:root`
değişkenlerini, ortak kontrolleri (düğme, girdi, arama, seçim, filtre, dönem seçici, durum etiketi, kart, odak) ve Satış
özetini taşıdı; yazı boyutları ve diğer ekranların özel CSS'i sonraki işlerdedir. Değerler ayrı işlerde, ekran ekran bu ölçeğe taşınır (`:root` değişkenleri → ortak bileşenler → ekranlar).
Her taşıma görsel olarak eşdeğer olmalı ve demo e2e ile 1280/360px'de denetlenmelidir. Bilinen bilinçli farklar:
tablo hücresi dikey dolgusu 10px → 12px (tek satırlık satır 44px alt sınırda kaldığı için yükseklik değişmez), durum
etiketi yatay dolgusu 9px → 8px, girdi kenarlığı `line-strong` → `line-input` (erişilebilirlik düzeltmesi).

## Kaynaklar

Bu tasarım dili panelin mevcut kimliğini (mor, lime, koyu menü, Inter) korur. Aşağıdaki herkese açık analizlerden yalnız
genel ilkeler alınmıştır; hiçbir markanın rengi, yazı tipi veya metni kopyalanmamıştır.

- VoltAgent/awesome-design-md (MIT): `mercury` (tek dolu ana eylem, yumuşak ikincil eylemler, tonla derinlik), `stripe`
  (para ve sayılarda eşit genişlikte rakam), `intercom` (arayüzden ayrı ürün içi grafik paleti), `linear.app` (ölçülü
  hiyerarşi, ince çizgili kartlar).
- `mixpanel` analizinden yalnız genel fikir: ince çizgilerle bölünmüş düzenli ızgara ve tablo yerleşimi (metin alınmadı).
