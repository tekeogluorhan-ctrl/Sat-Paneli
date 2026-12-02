# Ticaret Entegre Paneli mimarisi

## Kapsam

Ticaret Entegre Paneli satıcı için bir operasyon ve analiz panelidir. Trendyol, Shopify, Hepsiburada ve n11 üzerinden sipariş, katalog fiyatı ve stok okunur. Kullanıcı güncellemeyi panelden başlatır. Mağaza bağlantısı olmayan oturumlar örnek katalog ve siparişlerle çalışır. Ürün kârlılığı, kayıtlı senaryo girdilerinden hesaplanır. Yönetim raporu sipariş satırlarına tarihsel maliyet ve satıcı kargo giderini bağlar.

## Veri akışı

```mermaid
flowchart TD
  UI["Panel ve raporlar"] --> C["Kanal API rotası"]
  UI --> P["Ürün kârlılığı ve yönetim raporu API rotaları"]
  C --> S["Kanal adaptörleri"]
  S --> TY["Trendyol"]
  S --> SH["Shopify"]
  S --> HB["Hepsiburada"]
  S --> N["n11"]
  C --> D[("D1")]
  P --> D
```

| Katman | Konum | Sorumluluk |
| --- | --- | --- |
| Panel | `app/dashboard.tsx`, `app/records.tsx`, `app/inventory.tsx`, `app/profit/`, `app/management/` | Satış özeti, sipariş ve stok, ürün kârlılığı, kanal ayrıntıları, CSV ve gerçekleşen sipariş kârlılığı |
| Kârlılık hesabı | `lib/commerce/profit.ts` | Birim ve toplam maliyet, komisyon, marj, SKU ve para birimi bazında toplama |
| Kanal adaptörleri | `lib/commerce/providers.ts` | Trendyol, Shopify, Hepsiburada ve n11 istekleri, yanıt doğrulama, kalemlerin ortak modele dönüştürülmesi |
| Uygulama API’si | `app/api/channels/route.ts`, `app/api/profits/route.ts`, `app/api/management/route.ts`, `app/api/orders/route.ts`, `app/api/market/route.ts` | Oturum, istek doğrulaması, hesap bazında okuma ve yazma; salt okunur sipariş detayı ve piyasa araması |
| Veri ve yayın | `db/schema.ts`, `drizzle/`, `worker/index.ts` | Cloudflare D1 tabloları, SQL geçişleri, Vinext Worker giriş noktası |

## Verinin sahipliği ve güncellenmesi

- `channels` bir kullanıcı, kanal ve mağaza için son başarılı ürün ve sipariş aktarımını, bağlantı durumunu ve şifreli kanal erişim bilgisini tutar. Yenileme hatasında son başarılı aktarım gösterilir. Her mağaza için sipariş ve varyant aktarımı en fazla 400 kayıtla sınırlıdır. Hepsiburada, paket başlıklarından tekil sipariş detaylarını çağrı bütçesi içinde tamamlar. Aktarım sınırı aşıldığında panel kapsam uyarısı gösterir. Son 14 gün dahildir.
- Envanter görünümü, her bağlantının son başarılı ürün aktarımını kendi mağazası altında gösterir. Birleşik görünüm aynı SKU’ları gruplar. Stok ve fiyatlar her mağazanın satırında kalır.
- `product_analyses` kullanıcıya ait senaryoları tutar. Kullanıcı, kanal, mağaza, para birimi ve SKU birleşimi başına bir kayıt vardır. Aynı SKU farklı mağazalarda ayrı fiyat ve maliyetle hesaplanabilir. Önceki analizler mağaza seçilmeden açılabilir. Katalogdan seçim, son alınan satış fiyatını başlatır. Alış, kargo, diğer maliyet, komisyon ve analiz adedi elle girilir.
- Kullanıcı anahtarı ChatGPT Sites’ın doğruladığı oturum kimliğinden alınır. Özel kayıt okumaları ve değişiklikleri bu kimliğe göre filtrelenir. Revizyon bilgisi eşzamanlı düzenlemelerde ezilmeyi engeller. Mağaza erişim anahtarı yalnızca sunucu tarafında çözülür.
- Bağlantılarda Trendyol satıcı ID’si, Shopify mağaza adresi, Hepsiburada Merchant ID veya n11 seller ID kullanılır. Aynı mağaza tekrar eklenemez. Her mağaza ayrı yenilenir.
- Örnek veri, yerel D1 ve canlı D1 farklı kaynaklardır. Depoya kaynak kodu, temsili test verisi ve şema taşınır. Anahtarları çalışma ortamının secret ayarlarında saklayın.

## Ürün kârlılığı hesabı

| Ölçü | Hesap |
| --- | --- |
| Birim komisyon | Birim satış fiyatı × kanal komisyon oranı, iki ondalığa yuvarlanır |
| Birim maliyet | Alış fiyatı + birim kargo + diğer birim maliyet + birim komisyon |
| Birim kâr | Birim satış fiyatı − birim maliyet |
| Toplam kâr | Her kanalın birim kârı × o kanalın analiz adedi toplamı |
| Kâr marjı | Toplam kâr ÷ toplam satış tutarı × 100 |

Tutarlar sabit iki ondalık ölçekle tam sayı olarak tutulur. Satış sıfırsa marj boş gösterilir. Bir ürünün kanal ortalamaları analiz adedine göre ağırlıklandırılır. Para birimleri ayrı raporlanır. Vergi esası kullanıcı girdisine bağlıdır. Analiz adedi kullanıcı senaryosunun girdisidir.

Örnek doğrulama. 1.000 TL satış, 600 TL alış, 60 TL kargo, 40 TL diğer maliyet ve %10 komisyon için birim maliyet 800 TL, birim kâr 200 TL ve marj %20 olur. 10 adet analiz edildiğinde toplam kâr 2.000 TL’dir.

## Gerçekleşen sipariş kârlılığı

- Siparişler tablosunda net kâr paket bazında gösterilir. İptal sıfırdır. Tam iadede doğrulanan satıcı kargosu zarar olarak yazılır. Eksik satış, maliyet, kargo veya komisyon bulunan siparişlerde sonuç bekler.
- Yönetim raporu her kanalın son başarılı aktarımındaki sipariş ve paket satırlarını Türkiye saati ve para birimine göre filtreler. Aktarım penceresi 14 gündür. Kısmi veya satır ayrıntıları içermeyen eski aktarımlar ekranda belirtilir.
- `management_entries` mağaza, kanal ve para birimine göre dönemsel ve siparişe özel birim maliyetleri, paket veya satır kargosunu ve doğrulanmış net satış düzeltmelerini saklar. Maliyet ve satıcı giderleri KDV hariç girilir. Paket kargosu iade öncesi indirimli satış tutarına, o tutar yoksa gönderilen adetlere göre kuruş hassasiyetinde paylaştırılır.
- Trendyol fatura sorgusu giden kargo tutarını sipariş numarası ve kargo paketinin kimliğiyle eşleştirir. Kargo gideri kullanıcı tarafından da doğrulanabilir. Shopify’da ürünle eşleştirilemeyen iade düzeltmeleri için net ürün satışı elle doğrulanabilir.
- Hepsiburada ve n11’de iade sonucu doğrulanmamış gönderiler için net adet ve net satış boş kalabilir. Satıcı kargo gideri doğrulanmış tutar olarak girilir.
- Kargo sonrası ürün kârı, net satıştan tarihsel ürün maliyetini ve satıcı kargosunu düşer. Kâr ve marj yalnız hesaplanabilen satırlardan oluşur. Müşteriden alınan kargo ve güncel katalog fiyatı ayrıntıda ayrı alanlardır.

## Sipariş detayı

- Siparişler ekranında satır, mobil kart veya sipariş numarası `Sipariş detayı` penceresini açar. Pencere önce liste özetini gösterir; kanal ayrıntısı seçilen sipariş için ayrıca ve salt okunur yüklenir. Seçim değişince veya pencere kapanınca önceki istek iptal edilir.
- `GET /api/orders?channel=&account=&id=` doğrulanmış kullanıcının o kanal ve mağazadaki son aktarımında siparişi arar; bulunamazsa kanala istek gitmez. Kanala sunucudaki kayıtta yer alan sipariş numarası veya kimliği gönderilir. Yanıt adres ve iletişim bilgisi içerebileceği için özel ve önbelleksizdir; kayıt veritabanına yazılmaz.
- Kanal yanıtları `lib/commerce/order-detail.ts` içinde ortak modele çevrilir: kalemler, paketler (kargo firması, barkod veya kampanya kodu, takip numarası ve bağlantısı, gönderim/teslim tarihleri, hareket geçmişi), teslimat ve fatura bilgileri, ürün toplamı, indirim, KDV, müşterinin ödediği kargo ve sipariş toplamı. Trendyol Order v2 `orderNumber`, Shopify `order(id)` ve gönderileri, Hepsiburada sipariş detayı ile en fazla beş paket, n11 `shipmentPackages?orderNumber=` kullanılır. Shopify adres ve iletişim alanları ayrı sorguda okunur; izin yoksa ayrıntı yine açılır.
- Takip bağlantısı yalnızca doğrulanabilen `https` adresiyse gösterilir. Kanalın paylaşmadığı tutar boş kalır, sıfır sayılmaz. Kargo oluşmamış paket, kanalın paylaşmadığı alan ve istek hatası ayrı gösterilir. TC kimlik numarası gösterilmez.
- Satıcı kargo gideri ve komisyon, net kârla aynı rapor satırlarından `calculateOrderCharges` ile ayrı alanlar olarak hesaplanır ve `order-profits` yanıtında `charges` olarak döner. Eksik tutar net kârdaki eksik veri durumunu korur.
- Kanalın sipariş toplamı bir paket kümesini kapsar (`scopeIds`). `chargeScope` bu kümeyi panelin son aktarımındaki aynı siparişin paketleriyle karşılaştırır. Küme birebir ve aynı para birimiyle bulunursa satıcı giderleri ve net kâr sipariş geneli için toplanır (`combineOrderParts`). Paket eksik veya fazlaysa, para birimi farklıysa, ya da kanal isteği bekleniyor veya başarısızsa yalnızca seçilen paketin değerleri "Yalnızca bu paket" etiketiyle gösterilir. Kanal ayrıntısı yoksa toplam satırı da "Bu paketin tutarı" olur. Kanal ayrıntısı geldiği halde sipariş toplamı hesaplanamıyorsa toplam "Eksik veri" olarak gösterilir; liste tutarına düşülmez. Kural `orderMoneySummary` içindedir. Shopify ve doğrudan satış sipariş düzeyindedir.
- Shopify'da adres ve iletişim izinleri ayrıdır: adres gelmese de izinli e-posta ve telefon gösterilir. Doğrudan satışta ürün dökümü ve `Elden teslim` kanal çağrısı yapılmadan gösterilir.

## Piyasa Analizi

- Ana menüdeki **Piyasa Analizi**, mağaza bağlantısı gerektirmeden ürün adı, marka/model veya 8–14 haneli barkodla arama yapar. Arama yalnızca kullanıcı başlattığında yapılır; sonuçlar kaydedilmez, mağaza fiyatı veya stok değişmez.
- `POST /api/market {query}` doğrulanmış oturum ister, başka kökenden gelen isteği reddeder (arama sağlayıcı kotası harcar) ve sorguyu 2–120 karakterle sınırlar. Yanıt özel ve önbelleksizdir.
- Sağlayıcı SerpApi Google Shopping'dir (`lib/commerce/market-search.ts`). `gl=tr`, `hl=tr`, `google_domain=google.com.tr` sunucuda sabittir; istek 12 saniyede kesilir. Anahtar `SERPAPI_API_KEY` yalnızca Sites üretim ortamında sunucu sırrı olarak tanımlanır; GitHub'a, istemciye, yanıta, hata mesajına veya loga yazılmaz. Anahtar yok (503), geçersiz anahtar (502), kota veya saatlik sınır (429), süre aşımı (504) ve servis kesintisi (503) ayrı mesajlarla açıklanır. Boş sonuç hata değildir.
- Teklif modeli ve karşılaştırma `lib/commerce/market.ts` içindedir. Tutarlar kuruş ölçeğindedir. Fiyat yalnızca sağlayıcının `extracted_price` değerinden gelir; fiyat üretilmez. Para birimi fiyat metninde açıkça yazmıyorsa (ör. `"1.050,00"`) varsayılmaz: teklif "Para birimi belirsiz" grubunda özgün metniyle gösterilir, toplamı boş kalır ve karşılaştırılmaz. Kargo, sağlayıcının kargo metninden açıkça yorumlanır: ücretsiz, ücretli veya koşullu. Ücret yalnızca kargo kelimesiyle aynı ifadede para birimiyle yazılmış tek tutar ve teklifle aynı para birimindeyse kabul edilir ("Ürün fiyatı 1.050 TL, kargo 90 TL" → 90 TL). Süre ("3 gün içinde teslimat"), işaretsiz sayı, aynı ifadede birden çok tutar veya ürün fiyatı ("Teslimat dahil 1.050 TL") ve birbirini tutmayan ücretler bilinmiyor sayılır. Eşikli ücretsiz kargo ürün fiyatı aynı para birimindeki eşiği karşılamıyorsa, üyelik, kupon veya kampanya şartı varsa ("Üyelere özel ücretsiz kargo") koşullu kalır. Bilinmeyen ve koşullu kargo sıfır sayılmaz; toplam boş kalır.
- Kesin eşleşme için aynı model ve varyant, depolama kapasitesi, paket adedi ve ürün durumu gerekir. Metin aramasında sorgunun bütün model kelimeleri başlıkta geçmeli; başlıkta sorguda olmayan model kodu (sayı) veya varyant kelimesi (Pro, Max, Plus, Ultra, Mini, Lite, Air, SE, FE…) varsa teklif ayrılır (iPhone 15 ≠ iPhone 15 Pro). Kapasite, paket, ölçü (W, inç, kg…) ve çözünürlük (4K, Ultra HD) model kodu sayılmaz; başlıktaki ölçüyle aynı sayı (QE55Q60C ile "55 inç") da model kodu sayılmaz. Sorgudaki ölçü (ör. "55 inç") teklifte aynı değerle geçmelidir; farklıysa "Farklı ölçü", yoksa ya da eşdeğerlik doğrulanamıyorsa "Ölçü doğrulanamadı". "139 Ekran" ve "139 cm ekran" ekran boyutudur: cm, inç sınıfına [⌊2,54·inç⌋ − 2, ⌈2,54·inç⌉] aralığıyla çevrilir (139 → 55 inç, 163 → 65 inç); iki sınıfa düşen değerler (107, 122, 125, 216) çevrilmez ve yalnızca aynı cm yazan teklifle eşleşir. Sorguda olmayan ölçülerde varyant ölçüleri, teklifler arasında çelişen ölçüler ile 10 inç ve üzeri ekrandır (TV, monitör, dizüstü, tablet aynı adla farklı boyutta satılır). Sınıfı belirsiz cm ölçüsü ("125 Ekran", "25,4 cm Ekran") eşik için yuvarlanmamış ham cm / 2,54 ile değerlendirilir (25,4 cm = 10 inç); eşleşme anahtarı (cm125, cm25) korunur ve inç sınıfına atanmaz. Bu ölçülerin hepsini tek değerle yazan teklifler aynı imzada toplanır; kaynakta bulunan en kalabalık imza (eşitlikte sağlayıcı sırasında ilk) karşılaştırılır, diğer imzalar seçenek olarak sunulur. Böylece hiçbir teklifte olmayan bir birleşim (55 inç/120 Hz) seçilmez; ölçüsü yazmayan teklif doğrulanmış gruba girmez. Uzunluk birimleri varyant sayılmaz. Sorguda hiç model kodu yoksa (ör. "Kahve makinesi") farklı marka ve modeller aynı ürün sayılmaz ve kazanan seçilmez (`modelCheck: "generic"`). Ayrılan modeller kullanıcıya daha dar arama olarak sunulur (`alternatives`, ör. "Kahve makinesi EP2220/10"). Ürün türü de denetlenir ve karar teklifin kendi başlığından verilir. "yedek", "yedek parça", "aksesuar" kalemi parça yapar. "uyumlu" ve "için" ancak önünde sorgudaki model kodu varsa ve model ile işaret arasındaki ifade bir ürün adıysa parça kanıtıdır ("TKM 3341 uyumlu cezve", "TKM 3341 Kahve Makinesi İçin Cezve Seti", "M185 Kablosuz Mouse Uyumlu Mouse Pad"); arada yalnızca platform veya kullanım yeri varsa ("M185 Windows Uyumlu Kablosuz Mouse") özelliktir. "cezve dahil", "hediyeli", "ile birlikte", "+ cezve" kutu içeriğidir. Satılan kalemin adı ilgili ifadenin son ad sözcüğüdür; renk, adet, "set" gibi niteleyiciler atlanır ve ad köküyle karşılaştırılır ("Uyumlu Kablosuz Mouse Pad" → pad, "Cezve Sapı Yedek Parça" → sap, "Kartuşu" → kartuş). Baştaki sıfat veya ortak sözcük ("kablosuz", "kahve") türü kanıtlamaz. Ana ürün aramasında adı sorguda olmayan veya adı bulunamayan parça "Uyumlu yedek parça veya aksesuar" gerekçesiyle ayrılır ve parça araması seçenek olarak sunulur. Parça ifadesi olmayan teklifin satılan kalemi bir cihaz bileşeniyse (cezve, filtre, hazne, kapak, conta, sap…; "Arçelik TKM 3341 Cezve", "Philips FC9332 Filtre") başlıktaki model kodu büyük olasılıkla uyumlu cihazındır ve "Ürün türü doğrulanamadı" olur. Karar yalnızca teklifin kendi başlığına bakar; aynı aramada cihaz teklifinin olup olmaması sonucu değiştirmez. Kablo ve cihaza takılan aksesuarlar (kılıf, ekran koruyucu, kordon) listededir ("Philips FC9332 Güç Kablosu", "Samsung Galaxy S24 Silikon Kılıf" başlığındaki kod cihazındır). Kendi model koduyla satılan bağımsız ürünler (pil, kartuş, toner, ampul, adaptör: "HP 305 Siyah Kartuş", "Samsung EP-TA800 25W Şarj Adaptörü") listede değildir ve karşılaştırılır. Aranan ad sorguda geçiyorsa ("Philips FC9332 filtre") etkilenmez; cihaz teklifi hiçbir durumda elenmez. "+ Yedek Cezve" ve "ve Yedek Cezve" gibi çok kelimeli kutu içeriği ifadesi virgül, parantez veya satır sonuna kadar kutu içeriği sayılır; yalnızca önünde boşluk olan "+" kutu içeriğidir, bitişik "+" model adının parçasıdır ("Roborock Q7 Max+ Yedek Filtre"). Sorgu sözcüğü başlıkta Türkçe ekiyle de geçebilir ("filtre" ↔ "Filtresi"). Parantez içindeki tür bilgisi ("(Yedek Cezve)") işlenir; ana ürün adı ararken parantez dışı sözcükler önceliklidir. Platformlar bağlaçla yazılabilir ("Windows ve Mac Uyumlu"). Sorguda parça ifadesi varsa parça araması yapılır: tam ürün "Tam ürün; aranan yedek parça değil", parça ifadesi olmayan kalem "Ürün türü doğrulanamadı", başka parça "Farklı yedek parça" olur; parça adı yazılmamışsa ("yedek parça") birden çok parça türü varsa "Parça türü seçilmedi" ile kazanan seçilmez ve türler seçenek olur. Sorguda paket adedi yoksa tek adet karşılaştırılır (tek adet teklif yoksa en sık paket adedi; seçilen paket adedi tablo başlığında gösterilir). Barkod aramasında barkod teklifin başlığında veya eklerinde geçmelidir; aynı Google ürün kaydındaki teklifler bu teklife bağlanır. Barkod hiçbir teklifte yoksa en sık ürün kaydı seçilmez (`modelCheck: "barcode-unverified"`); açık model kodu olan başlıklardan, barkod doğrulanmış sayılmadan, model adıyla arama seçeneği sunulur (ör. "Philips EP2220/10"). Referans kapasite önce sorgudan, sorguda yoksa doğrulanmış tekliflerin en sık görülen değerinden alınır. Diğerleri gerekçesiyle "benzer teklif" olur. Sıralama: doğrulanmış TRY toplamı (kargo dahil), kargo bilgisi eksik TRY teklifleri, diğer para birimleri (TRY ile sıralanmaz), para birimi belirsiz teklifler, benzer teklifler, fiyatı paylaşılmayanlar. En düşük doğrulanmış toplam yalnızca ilk gruptan seçilir.
- Google Shopping ürün bağlantısı (`product_link`) ve doğrudan satıcı bağlantısı (yanıtta varsa `link`) ayrı etiketlenir; yalnızca `https` bağlantılar gösterilir. Google Shopping yanıtı çoğu zaman doğrudan satıcı bağlantısı içermez.
- Oturum açılmamışsa bölüm ChatGPT girişi ister; giriş bağlantısı `/?view=piyasa` adresine döner (`signInUrl`), panel bölümü `?view=` veya `#` değerinden açar (`viewFromLocation`).
- **Canlı doğrulama:** Sites üretim ortamında `SERPAPI_API_KEY` sırrı tanımlanır. Mağaza bağlantısı olmayan doğrulanmış oturumda bir ürün adı ve bir model veya barkod araması yapılır. Karşılaştırılabilir iki teklif kaynak sayfasında varyant, fiyat ve kargo açısından kontrol edilir; dönen mağaza kapsamı (Trendyol, Hepsiburada, n11 ve diğerleri) not edilir.

## Mağaza ve kategori komisyonu

- `commission_rules` mağaza, kategori, para birimi, geçerlilik ve birim fiyat kademesine göre değişmez oranları saklar. Bir dönem sona erdirilebilir. Dönem ve fiyat çakışması SQLite yazma işleminin içinde kontrol edilir. Alt sınırlar dahil, üst fiyat sınırı ve bitiş günü hariçtir.
- Kategori sipariş satırından veya tekil katalog eşleşmesinden gelir. `commission_categories` kullanıcı tarafından doğrulanmış ürün eşlemesini tutar. Siparişin işlenme tarihi varsa o tarih, aksi durumda sipariş tarihi kullanılır.
- `commission_facts` sipariş satırına ilk uygulanan oranı ve varsa KDV hariç doğrulanmış kesintiyi kaydeder. Orandan hesaplanan tutar ve hakedişten doğrulanan tutar raporda etiketlenir. Değişen satışlarda önceki doğrulama tekrar teyit ister. İade sonrası komisyon bilinmiyorsa komisyon sonrası kâr boş kalır.
- Yönetim Raporu’nda kargo sonrası kâr ve komisyon sonrası kâr ayrı ölçülerdir. Ürün Kârlılığı senaryosu bakım oranını öneri olarak kullanabilir.
