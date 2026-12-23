# Geliştirme günlüğü

Claude ile ChatGPT'nin ortak hafızası. Kim yazarsa yazsın, her PR bu dosyanın **sonuna** bir girdi ekler. İkisi de oturuma başlarken son girdileri okur. Anahtar, şifre veya kişisel veri yazılmaz.

Girdi biçimi:

```md
## YYYY-AA-GG · #<issue> <başlık> · PR #<numara> · Yazan: Claude | ChatGPT
- Ne değişti: …
- Mimari kararlar / yeni kurallar: … (yoksa "Yok")
- Şema: yeni migration dosyası veya "Değişiklik yok"
- Dikkat / açık kalan: … (yoksa "Yok")
```

## Günlük başlamadan önceki işler (özet)

Hepsini Claude yazdı, ChatGPT Sites'ta yayımlandı.

- 2026-11-26 · PR #3 Yönetim raporu ve ürün kârlılığı akışının doğrulanması
- 2026-11-26 · PR #5 Mağaza ve kategori komisyonlarının sipariş kârlılığına bağlanması
- 2026-11-26 · PR #6 Sipariş filtrelerinin pivot düğmelerine dönüşmesi
- 2026-11-27 · PR #7 Proje ve panel adı: Ticaret Entegre Paneli
- 2026-11-30 · PR #8 Yönetim Raporu'nun yeni düzeni
- 2026-11-30 · PR #9 Hepsiburada, n11 ve çoklu mağaza bağlantıları
- 2026-11-30 · PR #10 Mağaza bazlı ve birleşik envanter görünümü
- 2026-11-30 · PR #11 Siparişlerde net kâr ve iade kargo zararı
- 2026-12-01 · PR #12 Satış kanalı logoları
- 2026-12-01 · PR #13 Doğrudan satış ve işletme stoğu
- 2026-12-01 · PR #14 Doğrudan satış ekranına ChatGPT ile giriş düğmesi

## 2026-12-01 · ChatGPT–Claude iş akışı · PR #15 · Yazan: Claude
- Ne değişti: `docs/IS_AKISI.md`, `docs/CHATGPT_TALIMATLARI.md`, `AGENTS.md`, issue ve PR şablonları, bu günlük; depoda durum etiketleri oluşturuldu.
- Mimari kararlar / yeni kurallar: İşler issue ile yürür. ChatGPT mimar, inceleyen ve yayıncıdır; Claude geliştiricidir. Claude'un limiti bitince ChatGPT yedek geliştirici olur, yazdığı PR'lar `chatgpt-yazdi` etiketi alır ve Claude döndüğünde gözden geçirilir. `main`'e doğrudan commit atılmaz.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Yok

## 2026-12-01 · Issue yok · PR #15 inceleme düzeltmeleri · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 4 satır yorumu ve genel yorum düzeltildi. Görev özeti issue açılmadan önce Orhan'a sunuluyor, "Tamam" onayından sonra issue açılıp `claude-hazir` ekleniyor. `docs/IS_AKISI.md`'ye "Durum geçişleri" tablosu eklendi. Birleştirme yöntemi Squash and merge oldu. Akış şeması, issue'nun birleştirmede kapandığını ve `canlida`'nın yalnızca başarılı yayın ve canlı doğrulamadan sonra verildiğini gösteriyor. `docs/CHATGPT_TALIMATLARI.md` PR'a özgü son satırdan arındırıldı.
- Mimari kararlar / yeni kurallar: Her durum geçişinde önce eski etiket kaldırılır, sonra yenisi eklenir; issue'da tek durum etiketi bulunur. Cevaplanan `soru-var`, soruyu soran geliştiricinin kuyruğuna döner: Claude için `claude-hazir`, ChatGPT için `chatgpt-calisiyor`. Claude'un iş alma sırası artık `degisiklik-istendi` ve ardından `claude-hazir`. `degisiklik-istendi` düzeltmeye başlanınca `claude-calisiyor` olur. Birleştirmeden sonra kapalı issue, `canlida` gelene kadar `inceleme-bekliyor` taşır. Oturum bağlantısı PR açıklamasına, commit mesajına ve squash mesajına yazılmaz. İkinci turda: ChatGPT'nin devralması (`claude-hazir`/`claude-calisiyor` → `chatgpt-calisiyor`) yalnızca Orhan'ın açık onayıyla başlar, Claude'un limitinin bitmesi tek başına yetmez. Yayın veya canlı doğrulama başarısızsa kapalı issue'da `inceleme-bekliyor` → (yok) geçişi yapılır.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu akış için ayrı bir görev issue'su yok, PR bağlantısız. Önceki commit mesajlarında oturum bağlantısı satırı var; squash mesajı yazılırken bu satırlar çıkarılmalı.

## 2026-12-01 · #16 Canlı stok ve envanter kodunu GitHub ana dalına taşı · PR #17 · Yazan: Claude
- Ne değişti: Canlı Sites sürüm 18'in kaynak farkı `main`'e değiştirilmeden aktarıldı. Kaynak `sites/surum-18` dalının ucu `aa2a2e93d04e3c98e594d62faff542a2133ba8a4`, taban `3273ebac5fc4e7b85d91c5396c308a7951de776d`. Aktarılanlar: ortak fiziki stok (`lib/commerce/physical-stock.ts`), mağaza siparişlerinden stok düşümü (`shop_stock_sales`), mağaza ilanlarına stok eşitlemesi ve eşitleme durumu (`lib/commerce/stock-sync.ts`, `marketplace-stock-api.ts`, `/api/stock-sync`, `/mcp`), envanter tablosundaki fiziki ve mağaza sütunları ile dip toplamlar, doğrudan satış ve bağlantı ekranlarındaki bağımlı değişiklikler. `tests/inventory.test.ts` dosyasına #16'nın dip toplam senaryosu eklendi. Uygulama kodu sürüm 18'le birebir aynı; tek farklar iş akışı belgeleri ve bu test.
- Mimari kararlar / yeni kurallar: Fiziki adet, sayım (`received_units`) eksi doğrudan satışlar eksi mağaza satışları olarak hesaplanır. Mağaza satışı yalnızca sayım tarihinden sonraki siparişlerden ve kanalın güncel revizyonundan yazılır. Her satış (sahip, kanal, mağaza, sipariş no, ürün) anahtarıyla tek kez tutulur, tekrar aktarımda `MAX` uygulanır ve düşüm iki kez yapılmaz. Mağaza sütunları son aktarılan ilan adetlerini gösterir. Eşitleme, sahip başına kira kilidiyle tek kopya çalışır. Zamanlanmış iş `PANEL_STOCK_JOB_TOKEN` ile yalnızca `PANEL_OWNER_ACCOUNT_ID` adına çalışır; MCP araçları yalnızca panel sahibinin oturumunu kabul eder. `.openai/hosting.json` dosyasına `mcp` yeteneği eklendi.
- Şema: Yeni migration'lar `0006_shared_physical_inventory` (`shop_stock_sales` tablosu, `direct_products.counted_at` sütunu) ve `0007_marketplace_stock_sync` (`stock_sync_runs`, `stock_sync_stores`); snapshot ve journal girdileri de eklendi. `0000`–`0005` değişmedi. Zincir SQLite 3.53'te hem boş hem veriyle dolu 0005 şemasına sırayla uygulandı; son şema 0007 snapshot'ıyla aynı çıktı.
- Dikkat / açık kalan: Yeni ortam değişkenleri `PANEL_OWNER_EMAIL`, `PANEL_OWNER_ACCOUNT_ID` ve `PANEL_STOCK_JOB_TOKEN`; değerleri depoda yok. Bu oturumda proje bağımlılıkları kurulamadığı için `npm run build`, `npm run test:api` ve tip paketli `npx tsc --noEmit` çalıştırılamadı. `zod` gerektiren üç test dosyası `main`'de de aynı nedenle yüklenmiyor. Bu kontroller incelemede yapılmalı. Sonraki Piyasa Analizi PR'ları bu tabanı kullanır.

## 2026-12-01 · #18 Sipariş detayları ve kargo takibi · PR #19 · Yazan: Claude
- Ne değişti: Siparişler ekranında satır, mobil kart veya sipariş numarası `Sipariş detayı` penceresini açıyor. Pencerede ürün kalemleri, her paket için ayrı kart (kargo firması, barkod veya kampanya kodu, takip numarası ve bağlantısı, gönderim ve teslim tarihleri, hareket geçmişi), teslimat ve fatura bilgileri ve ticari döküm var. Ticari döküm ürün toplamı, indirim, KDV, müşterinin ödediği kargo, sipariş toplamı, satıcı kargo gideri, komisyon ve net kârdan oluşuyor. Doğrudan satışta `Elden teslim` ve satış satırları gösteriliyor. Yeni dosyalar: `lib/commerce/order-detail.ts`, `app/api/orders/route.ts`, `app/order-detail.css`, `tests/order-detail.test.ts`. Kanal çağrıları `providers.ts` ve `marketplaces.ts` dosyalarına, `readStoreOrder` fonksiyonu `storage.ts` dosyasına, `calculateOrderCharges` fonksiyonu `order-profit.ts` dosyasına eklendi.
- Mimari kararlar / yeni kurallar: Ayrıntı salt okunur ve sipariş seçilince yükleniyor; kayıt veritabanına yazılmıyor. Sipariş, doğrulanmış kullanıcının o kanal ve mağazadaki son aktarımında aranıyor; bulunamazsa kanala istek gitmiyor. Kanala sunucudaki kayıtta bulunan sipariş numarası ve kimliği gönderiliyor. Yanıt özel ve önbelleksiz. Takip bağlantısı yalnızca doğrulanabilen `https` adresiyse gösteriliyor. Kanalın paylaşmadığı tutar boş kalıyor, sıfır sayılmıyor. TC kimlik numarası gösterilmiyor. Satıcı kargosu ve komisyon net kârla aynı rapor satırlarından hesaplanıyor (`order-profits` yanıtında `charges`); `calculateOrderProfits` davranışı değişmedi. Shopify adres ve iletişim bilgisi ayrı sorguda okunuyor, izin yoksa boş kalıyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: PR, birleştirilmemiş PR #17'nin dalına dayanıyor. #17 birleşince `main`'e taşınıp tabanı değiştirilmeli. Hepsiburada indirim alanı (`hbDiscount`) ve n11 indirim/`dueAmount` alanlarının anlamı gerçek kayıtla doğrulanmalı. Trendyol paket yanıtı müşterinin ödediği kargoyu içermediği için bu alan Trendyol'da boş görünüyor. Bu oturumda `npm run build`, `npm run test:api` ve tip paketli `tsc` çalıştırılamadı.

## 2026-12-02 · #18 PR #19 inceleme düzeltmeleri · PR #19 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 7 satır yorumu düzeltildi.
  - n11'de `cargoSenderNumber` takip numarası, `cargoTrackingNumber` barkod/kampanya kodu olarak okunuyor.
  - Hepsiburada indirimi `totalHBDiscount` ve `totalMerchantDiscount` alanlarından (eski `hbDiscount` ve `merchantDiscount` biçimleri de) okunuyor. Kalemde indirim alanı yoksa toplam bilinmiyor sayılıyor. Dizi biçimindeki paket yanıtı test edildi.
  - Bölünmüş siparişte satıcı kargosu, komisyon ve net kâr, sipariş toplamıyla aynı kapsamda bütün paketlerden toplanıyor (`combineOrderParts`). İptal edilen paketin giderleri 0.
  - Trendyol satır toplamı, tam olduğunda `discountDetails.lineItemPrice` dökümünden hesaplanıyor.
  - Shopify iletişim sorgusunda reddedilen alan boş kalıyor, izinli alanlar korunuyor (`query(..., {partial:true})`).
  - Shopify kalemleri imleçle sonuna kadar okunuyor. Trendyol ve n11 bütün sayfaları okunuyor (en fazla 10 sayfa), Hepsiburada'da 20 paketin takibi okunuyor. Sınır aşılırsa ayrıntıda not çıkıyor.
  - Satır ayrıntısı olmayan örnek ve eski kayıtta bilinen ilk ürün gösteriliyor; listenin eksik olduğu belirtiliyor.
- Mimari kararlar / yeni kurallar: `shopifyGraphQL` sorgusu isteğe bağlı `partial` seçeneği alıyor. Yalnızca salt okunur iletişim sorgusu bunu kullanıyor; mevcut çağrıların davranışı değişmedi. `OrderDetailData.linesPartial` eklendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: n11 ve Hepsiburada belge sayfaları bu oturumda açılamadı; eşlemeler incelemenin alıntıladığı resmî belgelere göre yapıldı. Gerçek kanal yanıtıyla doğrulama canlı doğrulamada yapılmalı.

## 2026-12-02 · #18 PR #19 kapsam ve iletişim düzeltmeleri · PR #19 · Yazan: Claude
- Ne değişti: Çok paketli siparişte sipariş toplamı ile satıcı kargosu, komisyon ve net kâr artık aynı paketleri kapsıyor. Kanal ayrıntısının kapsadığı paketler (`scopeIds`) panelin son aktarımıyla `chargeScope` üzerinden karşılaştırılıyor. Küme birebir ve aynı para birimindeyse değerler sipariş geneli için toplanıyor. Aksi halde, kanal isteği başarısız olduğunda ya da beklenirken de, yalnızca seçilen paketin değerleri "Yalnızca bu paket" etiketiyle gösteriliyor; kanal ayrıntısı yoksa toplam satırı "Bu paketin tutarı" oluyor. Shopify'da adres boş gelse de izinli e-posta ve telefon gösteriliyor; sipariş düzeyindeki `phone` da okunuyor. Test dosyalarındaki fazladan boş satırlar temizlendi.
- Mimari kararlar / yeni kurallar: `OrderDetailData.scopeIds` eklendi; Hepsiburada'da panel anahtarının paket numarası `channelPackageKey` ile okunuyor. `OrderDetail` toplanmış değerler yerine paketleri (`parts`) alıyor ve kapsamı kanal yanıtını gördükten sonra seçiyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (67/67) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı; incelemede çalıştırılmalı.

## 2026-12-02 · #18 PR #19 eksik sipariş toplamı · PR #19 · Yazan: Claude
- Ne değişti: Kanal ayrıntısı geldiği halde sipariş toplamı hesaplanamıyorsa (`totals.total = null`) ticari dökümde artık seçili paketin liste tutarı "Sipariş toplamı" olarak gösterilmiyor; "Eksik veri" gösteriliyor. Toplam, kapsam etiketi, satıcı giderleri, net kâr ve dipnot `orderMoneySummary` saf fonksiyonunda birlikte hesaplanıyor; arayüz yalnızca bu sonucu gösteriyor.
- Mimari kararlar / yeni kurallar: Kanal ayrıntısı varsa toplam yalnızca kanaldan gelir. Liste tutarı yalnızca kanal ayrıntısı yokken, paket bazlı kanallarda "Bu paketin tutarı" etiketiyle ve aynı paketin giderleriyle gösterilir.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (69/69) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı; incelemede çalıştırılmalı.

## 2026-12-02 · #20 Piyasa Analizi · Pazaryerlerinde ürün ve fiyat ara · PR #22 · Yazan: Claude
- Ne değişti: Ana menüye **Piyasa Analizi** eklendi (`app/market-analysis.tsx`, `app/market-analysis.css`). Mağaza bağlantısı gerektirmeyen salt okunur `POST /api/market` rotası ve SerpApi Google Shopping adaptörü (`lib/commerce/market-search.ts`) yazıldı. Teklif modeli, kargo ve tutar ayrıştırma, eşleşme ve sıralama `lib/commerce/market.ts` içinde. Testler: `tests/market.test.ts`, `tests/market-search.test.ts` ve `tests/panel-api.mjs` içindeki market senaryoları.
- Mimari kararlar / yeni kurallar: Anahtar `SERPAPI_API_KEY` yalnızca Sites üretim sırrı olarak tutuluyor. Türkiye ve Türkçe parametreleri sunucuda sabit, istek süresi 12 sn. Fiyat yalnızca sağlayıcıdan geliyor, üretilmiyor. Bilinmeyen ve koşullu kargo sıfır sayılmıyor. Kesin eşleşme için model, depolama, paket adedi ve durum gerekiyor. Kazanan yalnızca doğrulanmış TRY toplamından seçiliyor. Google Shopping ve satıcı bağlantısı ayrı tutuluyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Canlıda `SERPAPI_API_KEY` tanımlanmalı. Google Shopping yanıtı çoğu zaman doğrudan satıcı bağlantısı ve yapılandırılmış kargo tutarı içermiyor; mağaza bazında bağlantı ve kargo için Immersive Product API ek kredi harcar ve bu sürüme alınmadı. Bu oturumda `npm test` çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı.

## 2026-12-02 · #20 PR #22 inceleme düzeltmeleri · PR #22 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 4 satır yorumu düzeltildi.
  - Model eşleşmesi: başlıkta sorguda olmayan model kodu veya varyant (Pro, Plus, Max…) olan teklif kesin eşleşmiyor; daha ucuz iPhone 15 Pro, iPhone 15 aramasını kazanamıyor. Model kodu olmayan genel aramada ("Kahve makinesi") kazanan seçilmiyor; bulunan modeller daha dar arama düğmesi olarak sunuluyor. Barkod aramasında barkod teklifte geçmiyorsa en sık ürün kaydı seçilmiyor.
  - Kargo: ücret yalnızca para birimiyle yazılmış tutardan okunuyor; "3 gün içinde teslimat" bilinmiyor, "Üyelere özel ücretsiz kargo" koşullu kalıyor.
  - Para birimi: fiyat metninde para birimi yoksa (`"1.050,00"`) teklif "Para birimi belirsiz" grubunda özgün metniyle gösteriliyor, ₺ varsayılmıyor ve toplamı boş kalıyor.
  - Giriş: Piyasa Analizi giriş bağlantısı `/?view=piyasa` adresine dönüyor.
- Mimari kararlar / yeni kurallar: `MarketResult` içine `modelCheck` ve `alternatives`, `MarketOffer` içine `priceText` ve `barcodes`, `ShippingInfo` içine `currency` eklendi; yeni grup `unknown-currency`. Fiyat, toplam ve kargo metni `offerPriceText`, `offerTotalText`, `shippingText` saf fonksiyonlarında. `signInUrl` ve `viewFromLocation` `lib/site-name.ts` içinde.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Başlıkta üretici parça kodu (ör. MTP43TU/A) olan teklif "Ek model kodu doğrulanamadı" gerekçesiyle ayrılıyor; bu bilinçli olarak temkinli. Bu oturumda `npm test` (87/87) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı; tarayıcıda giriş → arama akışı denenemedi.

## 2026-12-02 · #20 PR #22 ikinci inceleme düzeltmeleri · PR #22 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 3 satır yorumu düzeltildi.
  - Ölçü: sorgudaki ekran boyutu gibi ölçü teklifte doğrulanıyor. "Samsung Q60C 55 inç TV" aramasında daha ucuz 65 inç "Farklı ölçü", boyutsuz teklif "Ölçü doğrulanamadı" oluyor; kazanan 55 inç. Sorguda boyut yoksa çelişen boyutlarda en sık değer karşılaştırılıyor, diğerleri seçenek olarak sunuluyor. 4K, Ultra HD ve "139 Ekran" model kodu veya varyant sayılmıyor.
  - Kargo: tutar kargo kelimesiyle aynı ifadeye bağlanıyor. "Ürün fiyatı 1.050 TL, kargo 90 TL" → 90 TL; yalnızca ürün fiyatı içeren teslimat metni ve aynı ifadede iki tutar bilinmiyor.
  - Barkod: barkod doğrulanamazsa açık model kodu olan başlıklardan model adıyla arama seçeneği üretiliyor ("Philips EP2220/10"); barkod doğrulanmış sayılmıyor.
- Mimari kararlar / yeni kurallar: `MarketReference.measures` eklendi (karşılaştırılan ölçüler, başlıkta gösteriliyor). Ölçüler `measuresOf` ile ortak ölçeğe çevriliyor (cm → mm, kg → g, L → ml); inç ile cm çevrilmiyor. Uzunluk birimleri otomatik çelişki denetimine girmiyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (90/90) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı; tarayıcıda seçenek düğmeleri denenemedi.

## 2026-12-02 · #20 PR #22 ölçü düzeltmeleri · PR #22 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 2 ölçü yorumu düzeltildi.
  - "139 Ekran" ve "139 cm ekran" ekran boyutu olarak okunuyor ve inç sınıfına çevriliyor (139 → 55 inç). "Samsung Q60C 139 Ekran TV" aramasında daha çok ve daha ucuz 65 inç teklif "Farklı ölçü" oluyor; kazanan 55 inç. İki sınıfa düşen cm değerleri (ör. 125) çevrilmiyor; inç teklifiyle eşleşmiş sayılmıyor.
  - Boyutsuz aramada varsayılan, kaynakta bulunan ve ölçüleri doğrulanmış bir teklif grubu: varyant ölçüleri (çelişen ölçüler ve 10 inç ve üzeri ekran) birlikte bir imza oluşturuyor, en kalabalık imza seçiliyor. Ölçüsü yazmayan teklif doğrulanmış gruba girmiyor; 55 inç/120 Hz gibi kaynakta olmayan birleşim üretilmiyor. Karşılaştırılan ölçü ekranda gösteriliyor, diğer gruplar seçenek.
- Mimari kararlar / yeni kurallar: `Measure` karşılaştırma anahtarı (`key`) taşıyor; `screenClass` cm → inç ekran sınıfı. 10 inçten küçük ekran (telefon) tek değerle yazılıyorsa varyant sayılmıyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (92/92) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı.

## 2026-12-02 · #20 PR #22 belirsiz cm ekran eşiği · PR #22 · Yazan: Claude
- Ne değişti: Sınıfı belirsiz cm ekran ölçüsü ("125 Ekran", anahtar `cm125`) büyük ekran eşiğinde ham cm / 2,54 ile değerlendiriliyor. "Samsung Q60C TV" aramasında 125 Ekran teklifleri doğrulanmış grup oluyor; ölçüsü yazmayan daha ucuz teklif "Ölçü doğrulanamadı" ile dışarıda kalıyor ve kazanamıyor. 125 Ekran ile 50 inç ayrı gruplar.
- Mimari kararlar / yeni kurallar: `screenInches` yalnızca eşik içindir; eşleşme anahtarı değişmedi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (92/92) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı.

## 2026-12-02 · #20 PR #22 ekran eşiğinde ham cm · PR #22 · Yazan: Claude
- Ne değişti: 10 inç eşiği, sınıfı belirsiz cm ölçüsünde yuvarlanmış anahtar (cm25) yerine ham değerden hesaplanıyor (`decimal(m.raw) / 2,54`; 25,4 cm = 10 inç). "Lenovo Tab M10 Tablet" aramasında 5.000 TL'lik "25,4 cm Ekran" teklifi doğrulanmış grup oluyor; ölçüsüz 4.500 TL teklif kazanamıyor. Ondalıklı "25,4 cm Ekran" artık model kelimelerinden de çıkarılıyor.
- Mimari kararlar / yeni kurallar: Eşleşme anahtarı değişmedi; cm25 inç sınıfına atanmıyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (92/92) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` proje bağımlılıkları olmadığı için çalıştırılamadı.

## 2026-12-02 · #23 Ana ürün ve yedek parça eşleşmesi · PR #24 · Yazan: Claude
- Ne değişti: Piyasa Analizi'nde ürün türü kararı `compareOffers` ortak eşleşme akışına eklendi (`productType`). Başlıkta "yedek", "yedek parça", "aksesuar", "uyumlu" veya model kodundan sonra "için" geçen kalem parça sayılıyor; "cezve dahil", "hediyeli", "ile birlikte", "+ cezve" kutu içeriği olarak parça kanıtı sayılmıyor. `Arçelik TKM 3341` aramasında 1.197,00 TL'lik yedek cezve "Uyumlu yedek parça veya aksesuar" ile ayrılıyor; 2.999,00 TL + 90,00 TL kargolu cihaz 3.089,00 TL ile kazanıyor, cihaz kargosu bilinmiyorsa kazanan boş. `Arçelik TKM 3341 yedek cezve` aramasında aynı parçalar karşılaştırılıyor; tam ürün, parça ifadesi olmayan kalem ve başka parça gerekçesiyle ayrılıyor.
- Mimari kararlar / yeni kurallar: Model kodunun başlıkta geçmesi tür kanıtı değil. Parça adı parça ifadesinin yanından alınıyor ve ana ürün aramasında aynı sonuçtaki parça tekliflerinden öğreniliyor. Sorguda paket adedi yoksa tek adet karşılaştırılıyor (tek adet teklif yoksa en sık paket adedi).
- Şema: Değişiklik yok
- Dikkat / açık kalan: Parça ifadesi ve parça adı taşımayan parça başlığı ayırt edilemez. Bu oturumda `npm test` (96/96) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu ve proje bağımlılıkları kurulamadığı için çalıştırılamadı. #21 bu PR `main`'e birleştirildikten sonra başlayacak.

## 2026-12-02 · #23 PR #24 inceleme düzeltmeleri · PR #24 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 4 satır yorumu düzeltildi. Ürün türü kararı yalnızca teklifin kendi başlığından veriliyor; diğer tekliflerden parça adı öğrenme kaldırıldı.
  - Satılan kalemin adı parça ifadesinin yanındaki tamlamanın başı: "uyumlu kahve makinesi cezvesi" → cezve. `Arçelik TKM 3341 Kahve Makinesi` aramasında ortak "kahve" kelimesi cezveyi cihazla eşleştirmiyor; kazanan 3.089,00 TL cihaz.
  - Parça aramasında parça adı teklifin kendi adına göre: "Cezve Sapı Yedek Parça" "Farklı yedek parça". "yedek parça" aramasında birden çok tür varsa "Parça türü seçilmedi", kazanan yok, türler seçenek.
  - Parça ifadesiz "Arçelik TKM 3341 Cezve" sabit parça adı listesiyle "Ürün türü doğrulanamadı"; ilgisiz "DeLonghi … Filtresi" geçerli Arçelik cihazını etkilemiyor.
  - "uyumlu"/"için" yalnızca hemen önünde sorgudaki model kodu varsa parça kanıtı; "Logitech M185 Windows Uyumlu Kablosuz Mouse" tam ürün.
  - Tek adet teklif yoksa seçilen paket adedi tablo başlığında gösteriliyor.
- Mimari kararlar / yeni kurallar: `partStem` parça adı kökü (iyelik eki, ğ → k). Sabit parça adı listesi (`partNouns`) yalnızca parça ifadesi olmayan başlıkta belirsizlik için kullanılıyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Listede olmayan bir parça adını parça ifadesi olmadan taşıyan başlık cihaz sayılır. Bu oturumda `npm test` (101/101) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-02 · #23 PR #24 ikinci inceleme düzeltmeleri · PR #24 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 3 satır yorumu düzeltildi.
  - "uyumlu"/"için" önünde sorgudaki model kodu varsa ve aradaki ifade bir ürün adıysa parça kanıtı: "Arçelik TKM 3341 Kahve Makinesi İçin Cezve Seti" ve "Logitech M185 Kablosuz Mouse Uyumlu Mouse Pad" ayrılıyor. Arada yalnızca platform veya kullanım yeri varsa ("Windows Uyumlu Kablosuz Mouse") özellik.
  - Satılan kalemin adı ifadenin son ad sözcüğü; "Uyumlu Kablosuz Mouse Pad" → pad. 90,00 TL'lik mouse pad 599,00 TL'lik fareyi geçmiyor.
  - Sabit parça adı listesi yalnızca aynı model için başka türde bir ürün de eşleştiğinde belirsizlik veriyor; "Duracell CR2032 3V Lityum Pil" ve "HP 305 Siyah Kartuş" kesin eşleşiyor.
- Mimari kararlar / yeni kurallar: Parça adı kökü Türkçe harflerle alınıyor ("kartuşu" → kartuş). Niteleyici listesi (renk, adet, set) ve platform/kullanım yeri listesi eklendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Sonuçta yalnızca parça ifadesiz bir parça teklifi varsa (cihaz teklifi yoksa) tür belirsizliği tespit edilemez. Bu oturumda `npm test` (104/104) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-02 · #23 PR #24 üçüncü inceleme düzeltmeleri · PR #24 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 3 satır yorumu düzeltildi.
  - Parantez içindeki tür bilgisi işleniyor: "Arçelik TKM 3341 (Yedek Cezve)" ayrılıyor; kazanan 3.089,00 TL cihaz.
  - Parça ifadesi olmayan cihaz parçası ("Arçelik TKM 3341 Cezve") tek sonuç olsa da "Ürün türü doğrulanamadı"; kazanan yok. Sarf malzemesi (pil, kartuş, toner, ampul, filtre) yalnızca tür çelişkisinde belirsiz; tek "HP 305 Siyah Kartuş" ve "Duracell CR2032 3V Lityum Pil" kesin eşleşiyor.
  - "Windows ve Mac Uyumlu Kablosuz Mouse" gibi bağlaçlı platform ifadesi özellik.
- Mimari kararlar / yeni kurallar: Parça adı listesi cihaz parçası (`deviceParts`) ve sarf malzemesi (`consumables`) olarak ikiye ayrıldı.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Listede olmayan bir parça adını parça ifadesi olmadan taşıyan başlık cihaz sayılır. Bu oturumda `npm test` (107/107) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-02 · #23 PR #24 dördüncü inceleme düzeltmeleri · PR #24 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 2 satır yorumu düzeltildi.
  - Belirsizlik kararı yalnızca teklifin kendi başlığından: cihaz bileşeni listesi (cezve, filtre, hazne, kapak, conta, sap…) parça ifadesiz başlıkta "Ürün türü doğrulanamadı" veriyor; tür çelişkisine bakan kural kaldırıldı. "Philips FC9332 Filtre" tek başına da cihazla birlikte de ayrılıyor; "Samsung EP-TA800 25W Şarj Adaptörü", "HP 305 Siyah Kartuş" ve "Duracell CR2032 3V Lityum Pil" kesin eşleşiyor.
  - "+ Yedek Cezve" ve "ve Yedek Cezve" kutu içeriği ifadesinin tamamı örtülüyor; "Arçelik TKM 3341 Türk Kahve Makinesi + Yedek Cezve" 3.089,00 TL ile karşılaştırılıyor.
- Mimari kararlar / yeni kurallar: `deviceParts`/`consumables` yerine tek `componentParts` listesi. Bağımsız ürün adları (pil, kartuş, toner, ampul, adaptör, kablo, kılıf) listede yok.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Kendi model koduyla tek başına satılan bir filtre (ör. su arıtma kartuşu) sorguda "filtre" yazılmazsa ayrılır. Bu oturumda `npm test` (109/109) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-02 · #23 PR #24 beşinci inceleme düzeltmeleri · PR #24 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 2 satır yorumu düzeltildi.
  - Yalnızca önünde boşluk olan "+" kutu içeriği; bitişik "+" model adının parçası. "Roborock Q7 Max+ Yedek Filtre" yedek parça olarak ayrılıyor, robot süpürge kazanıyor; "Kahve Makinesi + Yedek Cezve" cihaz olarak 3.089,00 TL ile karşılaştırılıyor.
  - Kablo yeniden cihaz bileşeni listesinde: "Philips FC9332 Güç Kablosu" "Ürün türü doğrulanamadı", süpürge kazanıyor. "Samsung EP-TA800 25W Şarj Adaptörü" kesin eşleşmeye devam ediyor.
  - İnceleme notu: sorgu sözcüğü başlıkta Türkçe ekiyle de eşleşiyor ("3M 60926 filtre" ↔ "Filtresi").
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (111/111) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-02 · #23 PR #24 altıncı inceleme düzeltmesi · PR #24 · Yazan: Claude
- Ne değişti: Kılıf, ekran koruyucu ve kordon cihaz bileşeni listesine (`componentParts`) eklendi. `Samsung Galaxy S24` aramasında 249,00 TL'lik "Samsung Galaxy S24 Silikon Kılıf" "Ürün türü doğrulanamadı" oluyor, telefon kazanıyor. `Samsung Galaxy S24 kılıf` aramasında kılıf karşılaştırılıyor, telefon ayrılıyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Kendi model koduyla satılan kılıf (ör. üretici kılıf kodu) sorguda "kılıf" yazılmazsa ayrılır. Bu oturumda `npm test` (112/112) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-02 · #23 PR #24 yedinci inceleme düzeltmesi · PR #24 · Yazan: Claude
- Ne değişti: Cihaz bileşeni listesi başlıktan çıkarılan adla aynı biçimde (kökle) karşılaştırılıyor; "koruyucu" artık eşleşiyor. `Samsung Galaxy S24` aramasında 199,00 TL'lik "Temperli Cam Ekran Koruyucu" ayrılıyor, telefon kazanıyor. Ölçü desenleri sözcüğün içindeki sayıyı okumuyor: "S24 Ekran" ekran ölçüsü değil; `Samsung Galaxy S24 ekran koruyucu` aramasında koruyucular karşılaştırılıyor. TV ekran ölçüsü senaryoları geçiyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (113/113) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-03 · #21 Kendi ürünlerim için fiyat ve kâr önerisi · PR #25 · Yazan: Claude
- Ne değişti: Piyasa Analizi'nde katalogdan ürün seçimi ve salt okunur "Fiyat ve kâr önerisi" kartı (`app/market-advice.tsx`). Seçilen ürünün adı aramaya taşınıyor (barkod varsa ayrı düğme). Kart mevcut fiyatı, doğrulanmış tekliflerden en düşük/ortanca toplamı, farkları, kontrol zamanını, kaynakları, mevcut ve önerilen birim kârı ve Düşür/Koru/Yükselt/İncele önerisini gerekçesiyle gösteriyor. Hedef birim kâr isteğe bağlı giriliyor, saklanmıyor.
- Mimari kararlar / yeni kurallar: Hesaplar `lib/commerce/profit.ts` içinde (`priceAdvice`, `marketRange`, `requiredSale`, `findRecord`). Maliyetler aynı kanal, mağaza, para birimi ve SKU kârlılık kaydından (`sameListing`). Piyasa aralığı yalnızca kesin eşleşen, toplamı doğrulanmış, aynı para birimindeki tekliflerden. Ölçüt en düşük doğrulanmış teklif; fiyat hedef kârın (yoksa başabaşın) altına inmiyor. Eksik maliyet, okunamayan fiyat, farklı para birimi, belirsiz model, 3'ten az doğrulanmış teklif veya mevcut fiyatta hedefin karşılanmaması → İncele. Mağaza fiyatı yazılmıyor, öneri kaydedilmiyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Piyasa toplamı müşteri kargosunu içeriyor; mağaza fiyatı satıcının kargoyu ödediği varsayımıyla karşılaştırılıyor. Bu oturumda `npm test` (120/120) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-03 · #21 PR #25 inceleme düzeltmeleri · PR #25 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 5 satır yorumu düzeltildi.
  - Öneri seçili ürünün kendi aramasına ve varyantına bağlı (`listingLink`): başka sorgu, model seçeneği veya ürün adında olmayan kapasite/ölçü/paket seçimi İncele.
  - Aynı mağaza ve para biriminde aynı SKU'lu başka katalog kaydı varsa (`sharedSku`) İncele.
  - Aynı ilanın tekrarlanan satırları tek teklif sayılıyor; sayı, ortanca ve kaynaklar tekilleştirilmiş kümeden.
  - Mevcut fiyat hedef kâr tabanını karşılamıyorsa İncele; taban piyasanın üstündeyse gerekçe farkı yazıyor. Yükselt yalnızca en düşük teklife kadar.
  - Geçersiz dolu hedef alanı başabaş sayılmıyor; sayısal öneri gösterilmiyor.
  - Kart, mağaza fiyatının kargo dahil varsayımıyla karşılaştırıldığını açıkça yazıyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Ürün adında kapasite veya ölçü yoksa ve teklifler bir varyant seçerse öneri İncele kalır; barkodla arama önerilir. Bu oturumda `npm test` (125/125) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-03 · #21 PR #25 ikinci inceleme düzeltmeleri · PR #25 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 3 satır yorumu düzeltildi.
  - Seçili ürüne bağlanamayan aramada kartın piyasa en düşük/ortanca, fark ve kaynak alanları boş; arama tablosu görünmeye devam ediyor.
  - Ortak SKU'da maliyet kaydı mevcut veya önerilen kâra ve kayıttaki satış fiyatı gerekçesine katılmıyor; katalog fiyatı görünüyor.
  - Teklif tekilleştirme kimliği: doğrudan ilan bağlantısı varsa mağaza + bağlantı; yoksa mağaza + Google ürün kimliği. Aynı bağlantı farklı Google kimlikleriyle gelse de tek teklif.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bu oturumda `npm test` (128/128) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-03 · #26 Alış maliyetiyle fiziki envanter değeri · PR #28 · Yazan: Claude
- Ne değişti: Ürünler ve Stok'ta Tüm envanter ve Fiziki envanter görünümlerinde ve ürün detayında fiziki adet, birim alış maliyeti ve fiziki değer; filtrelenmiş bütün sayfaları kapsayan dip toplam ve kısmi değer kapsamı. Fiziki ürün kartında birim alış maliyeti gösterimi ve "Maliyeti düzenle" (`set-cost`).
- Mimari kararlar / yeni kurallar: Kaynak `DirectProduct.unitCost` (KDV hariç, TRY). Son maliyet güncel fiziki adedin tamamına uygulanıyor; çarpım ve toplam `BigInt` kuruş (`physicalValue`, `physicalTotals`, `minorText`). Fiziki kayıt kimliğiyle bir kez sayılıyor. "Maliyet girilmedi", "Sayım bekliyor", "Fiziki kayıt yok" durumlarında tutar boş. `set-cost` oturum sahibi + kimlik + revizyonla yazıyor, 409/400 ile reddediyor, stok senkronunu tetiklemiyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Ekran tarayıcıda denenmedi. Bu oturumda `npm test` (133/133) çalıştı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı. #27 bu PR `main`'e birleştirildikten sonra başlayacak.

## 2026-12-03 · #26 PR #28 inceleme düzeltmeleri · PR #28 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 2 satır yorumu düzeltildi.
  - ES2017 hedefindeki 17 TS2737 hatası giderildi: `lib/commerce/inventory.ts` ve `tests/inventory.test.ts` içindeki BigInt sabitleri `BigInt(...)` oldu, güvenli tam sayı sınırını aşan test değerleri metinle veriliyor. Float'ta yuvarlanacak 999.999.999 × 9.999.999,99 TL = 9.999.999.980.000.000,01 TL testi eklendi.
  - Mağaza görünümünden açılan ürün detayında fiziki stoğa bağlı ilan artık "Fiziki kayıt yok" göstermiyor; uyarı yalnızca açıkça bağlanamamış ilanda (`physicalUnlinked`).
- Mimari kararlar / yeni kurallar: BigInt değerleri `BigInt(...)` ile üretilir (hedef ES2017 korunur). "Fiziki kayıt yok" kesin bağsızlık (`physicalLinked === false`) ister.
- Şema: Değişiklik yok
- Dikkat / açık kalan: `npm test` 134/134. ES2017 hedefli kısmi tür denetiminde TS2737 sıfır, kalan bulgular `main` ile aynı. `npx tsc --noEmit`, `npm run build`, `npm run lint`, `npm run test:api` ağ kapalı olduğu için çalıştırılamadı; ekran tarayıcıda denenmedi.

## 2026-12-03 · #27 Piyasa Analizi: en düşük fiyat, ortalama ve yeniden alım senaryosu · PR #29 · Yazan: Claude
- Ne değişti:
  - Piyasa Analizi'nde her aramaya "Piyasa özeti" eklendi: ilan fiyatı ve kargo dahil toplam için ayrı en düşük, ortalama ve teklif sayısı, ayrıca yeniden alım referansı (satıcı, ilan fiyatı, kargo, toplam, kaynak, son kontrol).
  - Kendi ürünüm akışına "Yeniden alım senaryosu" kartı eklendi: mevcut birim kâr, kayıtlı fiziki alış maliyeti, geçici senaryo maliyetiyle birim kâr ve başabaş.
  - Ürünler ve Stok detayına "Piyasada ara" eklendi.
- Mimari kararlar / yeni kurallar:
  - Ortalama aritmetik ve tek yuvarlamalıdır. Aynı ilan, `marketRange` ile ortak `offerKey` kuralına göre bir kez sayılır.
  - Fiziki maliyet yalnızca kesin bağlı tek fiziki kayıttan okunur (`linkedPhysical`).
  - Senaryo salt okunur ve 1 satış birimi içindir.
- Şema: Değişiklik yok
- Dikkat / açık kalan:
  - Bu oturumda `npm test` 144/144 geçti. Kısmi tür denetimi `main` ile aynı sonucu verdi.
  - `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı.
  - Ekran tarayıcıda denenmedi. Canlı doğrulama için gerçek SKU ve kârlılık kaydı gerekiyor.

## 2026-12-03 · #27 PR #29 inceleme düzeltmeleri · PR #29 · Yazan: Claude
- Ne değişti: ChatGPT incelemesindeki 2 lint yorumu düzeltildi.
  - `react-hooks/set-state-in-effect`: Kârlılık kayıtları modül düzeyindeki `fetchProfitRecords` ile okunuyor. Effect gövdesi state yazan bir fonksiyonu eşzamanlı çağırmıyor; kayıtlar yalnızca promise geri çağrısında yazılıyor. İstek temizliği ayrı bir effect'te yapılıyor. "Piyasada ara" geçişi doğru kaydı seçiyor ve kârlılık kaydını yüklüyor; piyasa araması Ara'ya basılana kadar başlamıyor.
  - `react/no-unescaped-entities`: JSX metnindeki "Stok'tan" ve "Ara'ya" ifadelerinde tipografik kesme işareti (’) kullanıldı.
- Şema: Değişiklik yok
- Dikkat / açık kalan: `npm test` 144/144 geçti; kısmi tür denetimi `main` ile aynı. `npx tsc --noEmit`, `npm run build`, `npm run lint` ve `npm run test:api` ağ kapalı olduğu için çalıştırılamadı; tam lint doğrulaması incelemede yapılmalı.

## 2026-12-03 · #30 Piyasa Analizi canlı 0 eşleşme teşhisi · PR #31 · Yazan: Claude
- Ne değişti: Salt okunur teşhis aracı eklendi (`lib/commerce/market-diagnose.ts`, `scripts/market-diagnose.ts`, `tests/market-diagnose.test.ts`). Eşleşme kuralları, sağlayıcı ve üretim ayarları değişmedi.
- Bulgu (#27'deki 120 satırlık canlı panel tablosuna göre; ham JSON görülemedi):
  - Arçelik TKM 3341 ve Mipo M17 sorgularında hedef model sağlayıcının `shopping_results` başlıklarında yok.
  - Apple iPhone 15 128GB sorgusunda tek "Apple iPhone 15" başlığı kapasite taşımıyor.
  - Panelin elemeleri doğru. Sonuçlar sorguyla büyük ölçüde ilgisiz; aynı başlıklar farklı sorgularda tekrar ediyor.
- Mimari kararlar / yeni kurallar: Teşhis yalnızca yerel araçla yapılır; çıktı beyaz listeyle sınırlıdır.
- Şema: Değişiklik yok
- Dikkat / açık kalan:
  - Ham yanıttaki diğer ürün dizileri, arama bilgisi, sağlayıcının kullandığı konum ve kargo metni ancak operatörün `--live` çalıştırmasıyla doğrulanır.
  - Bu oturumda `npm test` 150/150 geçti. `tsc`, `build`, `lint` ve `test:api` ağ kapalı olduğu için çalıştırılamadı.

## 2026-12-03 · #30 PR #31 inceleme düzeltmeleri · PR #31 · Yazan: Claude
- Ne değişti: ChatGPT'nin 5 satır yorumu düzeltildi; her biri için regresyon testi eklendi.
  1. Aşama panelin `match`/`group` kararına dayanıyor: kargo eksik tam eşleşme "ilan fiyatı karşılaştırılabilir"; fiyat ve para birimi sorunları ayrı aşama; kural aşaması yalnızca gerçek retle.
  2. Ana dizi yokken hedef alternatif dizideyse "yalnızca panelin okumadığı dizide".
  3. Fiyatsız `shopping_results` okunuyor; "Fiyatsız" grubu görünüyor.
  4. Ham satır panel teklifine kaynak sırasıyla bağlanıyor (aynı `position`).
  5. Maskeleme yalnızca çıktıda: anahtar, URL/alan adı ve mağaza adı (Türkçe harf duyarsız) sorgu dahil her alanda. CLI HTTP hata satırı sorgu metni yerine sırasını yazıyor. Canlı yol `diagnoseLive` ile ağsız (sahte fetch), `--input` alt süreçle test ediliyor.
- Panelin eşleşme kuralları, sağlayıcı, üretim ayarları ve uç nokta değişmedi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: `npm test` 158/158 geçti. `tsc`, `build`, `lint` ve `test:api` ağ kapalı olduğu için çalıştırılamadı. Canlı `--live` çalıştırması ChatGPT/operatörde.

## 2026-12-03 · CLAUDE.md: işin sonunda ChatGPT için devam metni · Yazan: Claude
- Ne değişti: `CLAUDE.md`'ye kural eklendi. Claude her işin sonunda (PR incelemeye hazır, yorumlar yanıtlandı veya `soru-var`/devir) Orhan'a, ChatGPT'ye yapıştırılacak kopyalanabilir bir metin verir. Metinde depo, issue/PR, dal ve commit SHA'sı, yapılanlar, yanıtlanan yorumlar, kontroller, güncel etiket, ChatGPT'nin adımları ve açık operatör adımları yer alır.
- Mimari kararlar / yeni kurallar: Orhan'ın isteği; issue'suz küçük süreç değişikliği. Metne sır veya oturum bağlantısı yazılmaz.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Kod değişmedi.

## 2026-12-03 · #33 Örnek ürünlerde fiziki değer ve kârlılık, gerçek kayıtla demo geçişi · PR #34 · Yazan: Claude
- Ne değişti:
  - Örnek hesapta Tüm envanter, Fiziki envanter ve ürün detayında örnek fiziki adet, birim alış maliyeti, fiziki değer ve dip toplam; "Örnek veriler" notu.
  - Örnek ürün detayındaki "Piyasada ara" örnek ürünü seçili açıyor; Ara yerel, sabit ve "Örnek teklifler" diye işaretli verilerle Piyasa özeti, Fiyat ve kâr önerisi ve Yeniden alım senaryosunu gösteriyor.
  - İlk başarılı mağaza bağlantısı veya ilk fiziki ürün kaydı örnekleri aynı ekranda kaldırıyor; açık seçim, sonuç ve senaryo sıfırlanıyor.
- Mimari kararlar / yeni kurallar: `demoMode`, `exampleWorkspace`, `exampleMarket`, `carriedRequest` (`lib/commerce/demo.ts`). Örnek kayıtlar yalnızca bellekte; `MarketResult.provider` için `"example"` eklendi. Ayrıntı: `MIMARI.md` → "Örnek hesap ve gerçek kayda geçiş".
- Şema: Değişiklik yok
- Dikkat / açık kalan:
  - Kontroller: `npm test`, `tsc`, `build`, `test:api` geçti. `lint` sonucu `main` ile aynı (6 hata + 8 uyarı, dokunulmayan dosyalarda).
  - Yerel tarayıcı denetiminde iki geçiş ve başarısız kayıt/bağlantı doğrulandı. Mağaza bağlantısı geçişinde sunucu yanıtı taklit edildi; gerçek mağaza bağlantısı ve yenileme sonrası kalıcılığı canlıda doğrulanmalı.
  - Piyasa Analizi sekmesi örnek hesapta da ChatGPT oturumu istiyor (mevcut oturum kontrolü korundu).

## 2026-12-03 · #33 PR #34 inceleme düzeltmeleri ve oturum kararı · PR #34 · Yazan: Claude
- Ne değişti:
  - Fiziki örnek kartın "Piyasada ara" düğmesi aynı fiziki kaydı seçiyor: Piyasa Analizi'nin örnek kataloğu mağaza ilanları ile fiziki kartları birlikte içeriyor (`exampleCatalog`).
  - Örnek ürün araması harf, boşluk ve noktalama farkını yok sayıyor; ad veya barkod eşleşince yerel örnek teklifler (`exampleFor`). Bağımsız canlı aramada örnek maliyet ve senaryo kartları gösterilmiyor.
  - Seçilebilen 36 örnek ürünün hepsi için kanal, mağaza, SKU ve para birimiyle eşleşen bellek içi kârlılık girdisi (`exampleProfitRecords`).
  - Orhan'ın oturum kararı: örnek teklifler, fiyat ve kâr kartı ve yeniden alım senaryosu oturumsuz açılıyor. Bağımsız canlı arama ve gerçek hesap oturum istemeye devam ediyor.
- Mimari kararlar / yeni kurallar: Ayrıntı `MIMARI.md` → "Örnek hesap ve gerçek kayda geçiş". Yeni uç nokta, ayar veya şema yok.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Örnek katalogda Trendyol MT-116 ve EV-118 ilanları zararlı örnek; bu ikisinde öneri gerekçeli "İncele". Gerçek mağaza bağlantısıyla geçiş canlıda doğrulanmalı.

## 2026-12-03 · #35 Girişsiz, salt okunur statik demo ve yayın kapısı · PR #36 · Yazan: Claude
- Ne değişti:
  - `demo/` altında ayrı Vite derlemesi (`npm run build:demo` → `dist-demo/`): Ürünler ve Stok, Piyasa Analizi ve Ürün Kârlılığı ekranları PR #34'ün örnek verileriyle, girişsiz ve salt okunur. "Demo · örnek veriler · kayıt yapılmaz" rozeti görünür.
  - Örnek arama (ad, yazım farkı, barkod) ve yeniden alım hesabı tarayıcıda çalışıyor. Bağımsız canlı arama "kapalı" mesajı gösteriyor ve istek göndermiyor (`MarketClient` yalnızca panelden veriliyor).
  - Meta CSP `connect-src 'none'`, `form-action 'none'`; noindex; kanal logoları demoda baş harf.
  - `npm run pack:demo`: belirlenimci ZIP (`.openai/hosting.json` yalnızca demo `project_id` + `static.directory: "dist"`, `demo-manifest.json`, `dist/`).
  - `npm run guard:publish -- demo|production`: arşiv SHA-256, proje kimliği, hedef ve kaynak commit denetimi; üretim paketinde demo manifesti ve demo hedefi reddi.
- Mimari kararlar / yeni kurallar: Ayrıntı `MIMARI.md` → "Statik demo (#35)", yayın adımları `IS_AKISI.md` → "Statik demo yayını ve yayın kapısı (#35)". Demo Worker, `PANEL_DEMO_ONLY`, yeni bağımlılık veya çalışma zamanı değişkeni yok.
- Şema: Değişiklik yok
- Dikkat / açık kalan:
  - `demo/site.json` içindeki `projectId` boş: demo Site'ı Orhan'ın onayıyla oluşturulup kimliği ayrı PR ile yazılana kadar demo yayın kapısı yayını reddediyor; yerel geliştirme ve testler çalışıyor.
  - Gerçek Sites statik yüklemesi ve canlı demo doğrulaması yapılmadı.

## 2026-12-03 · #35 PR #36 inceleme düzeltmeleri: Sites TAR arşivi ve boş arşiv reddi · PR #36 · Yazan: Claude
- Ne değişti:
  - `pack:demo` artık Sites'ın kabul ettiği belirlenimci, sıkıştırmasız TAR (ustar) üretiyor. Yayın kapısı doğrudan yüklenecek bu dosyayı denetliyor: SHA-256, izinli dosya ve klasörler, manifestler, hedef ve kaynak commit. ZIP kodu kaldırıldı.
  - Okunan her arşivde, boş olsa da, zorunlu dosyalar koşulsuz aranıyor. Boş arşiv "Arşiv boş" ve eksik dosya hatalarıyla reddediliyor; regresyon testi eklendi.
  - E2E arşivi `scripts/pack-demo.mjs` ile üretiyor, aynı dosyayı kapıdan geçiriyor, sistem `tar` ile açıp sunuyor; sonda SHA-256'nın değişmediğini doğruluyor.
- Mimari kararlar / yeni kurallar: Bağlantı, pax/GNU uzantısı, bozuk sağlama toplamı, kesik arşiv ve sonda veri reddedilir. Ayrıntı `MIMARI.md` → "Statik demo (#35)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek Sites yüklemesi yapılmadı; Sites'ın sıkıştırmasız TAR'ı kabul ettiği canlı yükleme adımında doğrulanmalı. `test:demo-e2e` temiz çalışma ağacı istiyor.

## 2026-12-04 · #38 Fiziki stokun potansiyel satış tutarı ve mağaza bazında tahmini kâr · PR #39 · Yazan: Claude
- Ne değişti:
  - Ürün detayında "Stok satış senaryosu": her mağaza ve Doğrudan satış ayrı kart. Kartlarda fiziki adet, birim fiyat, potansiyel satış, toplam alış, komisyon oranı ve tutarı, kargo, diğer gider, birim ve toplam tahmini kâr var.
  - Fiziki envanter görünümünde filtreye uyan tüm sayfaları kapsayan mağaza özeti; hesaplanan ve eksik kapsam ayrı; koşullu "En yüksek tahmini kâr" işareti.
  - Eksik KDV esası, gider ve komisyon matrahı için bellekte geçici girişler.
  - Statik demoda aynı arayüz örnek kayıtlarla: EV-405 Trendyol ₺4.233,00, Shopify ₺5.679,70.
- Mimari kararlar / yeni kurallar: Hesap `lib/commerce/profit.ts` (`stockScenario`, `storeScenarioSummaries`); veri mevcut `GET /api/profits` ve `GET /api/commissions`. Ayrıntı `MIMARI.md` → "Stok satış senaryosu (#38)".
- Şema: Değişiklik yok
- Dikkat / açık kalan:
  - Issue #38, Orhan'ın Claude Code'da doğrudan verdiği görevden Claude tarafından açıldı.
  - Mağaza kataloglarında fiyatın KDV esası bilinmediği için gerçek hesapta senaryo, kullanıcı KDV hariç fiyatı veya KDV oranını girene kadar kâr hesaplamaz. Mağaza başına toplu KDV girişi bu sürümde yok.

## 2026-12-04 · #38 PR #39 inceleme düzeltmeleri: bilinen satış, sıra bağımsız ilan seçimi, KDV çelişkisi, eski kayıt giderleri · PR #39 · Yazan: Claude
- Ne değişti:
  - Mağaza özeti bilinen satışı (fiziki adet × ilan fiyatı) kâr kapsamından bağımsız, para birimi ve KDV esası başına gösteriyor; kâr toplamları "kâr kapsamı" etiketli. Veri yoksa "—" ve eksik kapsam gerekçeleri.
  - `storeListingsFor`: mağaza ilanı seçimi katalog sırasından bağımsız; TRY ilan öncelikli, diğer para birimleri ayrı ve TRY maliyetiyle karışmıyor. Aynı mağaza ve para biriminde iki aday belirsiz varyant. Detay (`scenarioOptions`) ve özet aynı seçimi kullanıyor.
  - KDV hariç fiyat ve KDV oranı birbirini dışlıyor (arayüzde diğer alan kapanıyor); çelişen giriş kâr üretmiyor.
  - Gerçek kârlılık kayıtlarının gideri, KDV esası ve belirsiz sıfırları nedeniyle senaryoda doğrudan kullanılmıyor: tutar kaynak olarak gösteriliyor, geçici "KDV hariçtir" onayı veya KDV hariç giriş isteniyor. Örnek kayıtlar `expenseBasis: "net"` ile doğrulanmış; demo değerleri değişmedi.
  - Regresyon testleri: açık ve belirsiz eski sıfır, çelişkili ve değişen KDV girişi, gider/KDV eksikken bilinen satış, ters sıra, TRY+USD ve iki TRY ilan.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Stok satış senaryosu (#38)" güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek hesapta senaryo, kayıt giderleri için kullanıcı onayı veya KDV hariç giriş istiyor; kayıtlara gider esası eklemek ayrı bir iş olabilir.

## 2026-12-04 · #38 PR #39 ikinci inceleme düzeltmeleri: KDV hariç > brüt, para birimi alternatifleri · PR #39 · Yazan: Claude
- Ne değişti:
  - KDV hariç fiyat, KDV oranı boş olsa da ilan fiyatıyla karşılaştırılıyor: KDV dahil (veya esası belirsiz) ilanda girilen net tutar ilan fiyatını aşarsa gerekçe gösteriliyor, kâr boş. Uyumlu net ve KDV oranı akışları aynı.
  - Mağaza özeti aynı mağaza ve SKU'nun her para birimindeki ilanını ayrı satış satırında gösteriyor (ör. 4.000 TRY ve 120 USD; yalnız EUR+USD'de iki satır, kâr boş). Kâr yalnızca TRY ilandan; fiziki kayıt kâr kapsamına ve eksik kapsama bir kez giriyor; aynı para birimindeki ikinci aday belirsiz varyant olarak dışarıda.
  - Regresyon testleri: tek alana 450 TL, iki katalog sırası, yalnız EUR+USD, belirsiz varyant.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Stok satış senaryosu (#38)" güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gider onayı ve EV-405 örnek tutarları değişmedi.

## 2026-12-04 · #40 Statik demo: bulunmayan yollar 404, iki hedefe ortak yayın akışı · PR #41 · Yazan: Claude
- Ne değişti:
  - Demo Sites manifesti `static: {directory: "dist", not_found_handling: "none"}`: bulunmayan yollar ana sayfaya düşmeden 404 dönmeli (canlıda `/api/market`, `/api/profits` ve eksik varlık ana sayfayla 200 dönüyordu).
  - Yayın kapısı son TAR'da ayarın eksik, yanlış veya bilinmeyen ek yapılandırmalı olduğu paketleri reddediyor; çıktısında ayar ve Sites manifesti SHA-256'sı var. `pack:demo` arşivdekiyle bayt bayt aynı `<ad>.hosting.json` da yazıyor.
  - Demo E2E: yerel sunucu bulunmayan yolları arşivdeki ayara göre yanıtlıyor; `/` 200, `/api/market`, `/api/profits`, `/mcp`, eksik varlık ve alt yol 404. EV-405 doğrudan satış ₺5.644,00 denetimi eklendi (Trendyol ₺4.233,00, Shopify ₺5.679,70 sürüyor).
  - `IS_AKISI.md`: ortak özelliklerin iki hedefe aynı kaynak commit'ten yayın akışı, kayıt tablosu ve canlı demo HTTP denetimi.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Statik demo (#35)" (bulunmayan yollar), `IS_AKISI.md` → "Ortak özellikleri iki hedefe aynı kaynak commit'ten yayımlama (#40)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: Sites'ın `not_found_handling: "none"` ayarını canlıda uyguladığı, ChatGPT'nin onaylı demo yayını sonrası doğrulanacak; beklenen sonuç alınmazsa issue `soru-var`. Üretim yeniden yayımlanmadı.

## 2026-12-04 · #40 PR #41 inceleme düzeltmeleri: ayrı Sites kaynak SHA'sı ve canlı 404 geri dönüş etiketleri · PR #41 · Yazan: Claude
- Ne değişti:
  - `npm run prepare:demo-source -- --source-dir <ağaç>`: incelenen demo derlemesini ve üretilen Sites manifestini demo Sites kaynak ağacına bayt bayt yazar; ağaçta başka dosya varsa yazmaz.
  - `pack:demo --source-dir <ağaç> --reviewed <GitHub SHA>`: son TAR'ı Sites ağacının commit'lenmiş dosyalarından, kaynak commit = Sites SHA ile üretir; iki ağacın temizliğini ve Sites ağacının derleme/manifestle aynılığını denetler. Üretim kimliği GitHub deposundan okunur.
  - Kapı `--source-dir`: Sites HEAD = `--commit`, temiz ağaç, arşiv ↔ kaynak bayt eşitliği; `--reviewed` ≠ `--commit` iken `--source-dir` zorunlu.
  - `IS_AKISI.md`: A (aynı SHA) / B (ayrı Sites SHA) paketleme adımları; demo geri dönüşünde kapalı issue `inceleme-bekliyor` → (yok), `soru-var` yalnızca takip issue'sunda; yalnız demo geri alınır, üretim kapsam dışı.
  - Testler: kaynak ağacı ve arşiv ↔ kaynak birim testleri; demo E2E'de geçici git deposuyla ayrı Sites kaynağı akışı.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Statik demo (#35)" (ayrı Sites kaynak SHA'sı), `IS_AKISI.md` → "Statik demo yayını ve yayın kapısı" 2–4 ve 7. adımlar.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek demo Sites kaynak dalıyla hazırlık ve canlı 404 doğrulaması ChatGPT'nin onaylı yayınında yapılacak.

## 2026-12-04 · #40 PR #41 inceleme düzeltmesi: B yolu Sites HEAD commit ağacına bağlandı · PR #41 · Yazan: Claude
- Ne değişti:
  - `pack:demo --source-dir` ve kapı `--source-dir` dosyaları çalışma klasöründen değil, Sites HEAD (`--commit`) commit'inin Git ağacındaki blob'lardan okuyor (`readCommitTree`). Yalnızca mod 100644 normal dosyalar kabul ediliyor; commit'te olmayan dosya, desteklenmeyen Git türü veya farklı bayt reddediliyor.
  - `prepare:demo-source`, Git'in yok saydığı yayın dosyalarını yazdıktan sonra durduruyor.
  - Regresyon: HEAD yalnız Sites manifestini içerip `dist/` çalışma klasöründe (yok sayılmış) iken TAR üretilmiyor; çalışma klasöründen üretilmiş TAR kapıda reddediliyor; commit'teki sembolik bağ reddediliyor. Geçerli B yolu ve 404 denetimleri geçiyor.
- Mimari kararlar / yeni kurallar: `MIMARI.md` ve `IS_AKISI.md` B yolu adımları güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: B yolu gerçek demo Sites kaynak dalıyla ChatGPT'nin yayınında denenecek.

## 2026-12-04 · #42 Fiziki envanter dip toplamına stok elden çıkarma senaryosu · PR #43 · Yazan: Claude
- Ne değişti:
  - Ürünler ve stok → Tüm envanter / Fiziki envanter: dip toplamın (filtre toplamının) altında "Stok elden çıkarma senaryosu": fiziki stok değeri, "Maliyetten zarar oranı (%)", tahmini tahsilat ve tahmini zarar; kısmi kapsam ve gider uyarısı.
  - `lib/commerce/inventory.ts`: `parseDiscountRate` (baz puan) ve `liquidation` (BigInt, toplam üzerinden tek yuvarlama, yarım kuruş yukarı).
  - Birim testleri (EV-405 %20/%0/%100, ₺1,01 %50, büyük toplam, giriş doğrulaması, tüm sayfalar, ilan çoğaltmama, kısmi/boş/sıfır) ve demo E2E (masaüstü ve 360 px; filtre/görünüm değişiminde oran korunur, yenilemede boşalır).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Stok elden çıkarma senaryosu (#42)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: Üretimde yetkili hesapla canlı doğrulama ChatGPT'de.

## 2026-12-04 · #44 Yönetim Raporu → Satış Satırları · PR #45 · Yazan: Claude
- Ne değişti:
  - `lib/commerce/sales-lines.ts`: ürün satırı modeli (`salesLineReport`, `filterSalesLines`, `salesLineTotals`, `salesLinesDemo`). Kargo paylaştırması, maliyet ve net satış `reportRows`'tan bir kez, filtreden önce; komisyon doğrulanmış kesinti / kural ("Tahmini"); iptal, tam/kısmi iade ve bekleyen durumları sipariş kârı politikasıyla.
  - `app/management/sales-lines.tsx` + `sales-lines.css`: ortak tablo (15 sütun, filtreler, arama, 20'lik sayfa, bütün filtreye ait dip toplam, 360 px açılır satır). Yönetim Raporu'nda "Kârlılık / Satış satırları" görünümü; statik demoda "Yönetim Raporu".
  - Sipariş detayı penceresi `app/order-detail-view.tsx` dosyasına taşındı; canlı ayrıntı istemcisi (`/api/orders`) yalnızca panelde verilir, demo paketine girmez.
  - `Order.invoiceNumber` (isteğe bağlı) eklendi; takip no yalnız Trendyol/n11 paket alanından ve belirsiz değilse.
  - Testler: `tests/sales-lines.test.ts` (₺800/₺400 → ₺48/₺24, kâr ₺216 ürün filtresinde değişmez; kuruş kalanı; geçmiş maliyet; iptal/iade/kısmi iade/bekleyen; elden satış; bilinmeyen ve sıfır; oran/kesinti; paket, mağaza, kanal, para birimi ayrımı; fatura/takip; sayfalamadan bağımsız toplam; Türkiye saati). Demo E2E masaüstü ve 360 px satış satırı denetimleri.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Satış satırları (#44)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: Bugün hiçbir kanal adaptörü doğrulanmış satış faturası numarası vermiyor; sütun "—". Gerçek mağaza verisiyle canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #44 PR #45 inceleme düzeltmesi: takip no, para birimi ve bekleyen/iade satırları · PR #45 · Yazan: Claude
- Ne değişti:
  - 4798949874: `Order.trackingNumber` (isteğe bağlı) eklendi; Trendyol `cargoTrackingNumber`, n11 `cargoSenderNumber` alanından doluyor. Satış satırları takip noyu yalnız bu alandan okuyor; `parcel` (n11 kampanya kodu) kullanılmıyor, eski kayıtta “—”.
  - 4798949883: siparişten farklı para birimli satırın satış, birim satış, maliyet, komisyon, kargo ve kârı null; dip toplama girmiyor. Aynı paketteki satırlarda karışık tutarla paylaştırılan paket kargosu kullanılmıyor (yalnız satır kargosu).
  - 4798949892: onay bekleyen kalemin adet ve satışı tabloda “—”, gerçekleşen toplamlara girmiyor; tam iade satırında net adet, net satış ve maliyet 0, kâr yalnız doğrulanmış kargo payı kadar zarar.
  - Regresyon testleri: n11 adaptörü (iki alan birlikte ve yalnız kampanya kodu) → satış satırı; TRY + USD aynı paket satır ve toplam; Shopify bekleyen ve pozitif adetli iade satırı ve toplam.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Satış satırları (#44)" güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek mağaza verisiyle canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #44 PR #45 inceleme düzeltmesi: karışık para birimli pakette satır kargosu doğrulaması · PR #45 · Yazan: Claude
- Ne değişti:
  - 4799114523: Farklı para birimli satır içeren pakette satır kargosu artık ham kayıttan değil, `reportRows`'un gider doğrulamasından geçmiş değerden alınıyor. Satır giderleri paket kargosunu aşarsa (ör. paket ₺10, satır ₺15) kargo ve kâr “—”, dip toplama girmiyor. Ortak pay yine kullanılmıyor.
  - Regresyon testi: teslim ve tam iade kaydında çelişkili tutar hücrede ve dip toplamda yok, sipariş kârı da null; paketle uyumlu doğrudan kargo (₺40 paket, ₺15 satır) teslimde kâra, tam iadede −₺15 zarara giriyor.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Satış satırları (#44)" güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek mağaza verisiyle canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #46 Genel Bakış kokpiti: net kâr, yapılacaklar ve eksik giderler · PR #47 · Yazan: Claude
- Ne değişti:
  - `lib/commerce/sales-lines.ts`: `missingExpenses`, satır kapsamları (`salesLineFocuses`, `focusSalesLines`), `uniqueOrders`, `cockpitSummary`, `panelReportInput`, `exampleCommission`; demoya hazırlanan sipariş ÖRN-2051. `lib/commerce/inventory.ts`: `stockDiffCount`.
  - `readCommissionReport(…, {pin:false})` ve `GET /api/management?view=cockpit`: salt okunur, oturum sahibiyle sınırlı kokpit okuması.
  - `app/cockpit.tsx` + `cockpit.css` (ortak bileşen), `app/management/report-data.ts` (ortak rapor verisi), Genel Bakış'ta kokpit; Yönetim Raporu ortak veriyi kullanıyor, Satış Satırları'na “Satır kapsamı” filtresi, kokpitten taşınan başlangıç filtresi ve “Gideri tamamla” eklendi. Statik demoda “Genel bakış” görünümü.
  - Testler: `tests/cockpit.test.ts` (₺294 · 2/3 · 1 tahmini → ₺120 maliyetle ₺424 · 3/3; çok eksikli satır; sıfır/bilinmeyen; iptal, bekleyen, para birimi, karışık paket, tam iade; zarar ve tahmin; tekil hazırlanacak sipariş ve mağaza kapsamı; TRY/USD ve Türkiye saati; 20+ satır; hata/yükleme görünümü; stok farkı eşleşmesi). `tests/panel-api.mjs`: kokpit okuması 401, sahip ayrımı ve D1'e yazmama. Demo E2E: 1280 ve 360 px kokpit akışları.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Genel Bakış kokpiti (#46)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: Örnek demoda stok farkı 0 (örnek katalogda fark yok). Gerçek kayıtlarla salt okunur canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #46 PR #47 inceleme düzeltmeleri: aktarım revizyonu, para birimi, çelişkili kargo, okuma hatası · PR #47 · Yazan: Claude
- Ne değişti:
  - 4800304381: komisyon sonucu farklı satış sürümüne aitse (snapshot) uygulanmıyor, satır kârı boş (`issue:"revision"`). Kokpit ve komisyon raporu yanıtları mağaza `revisions` taşıyor; uyuşmazlıkta panel tutar göstermeden mağaza ve raporu salt okunur yeniden okuyor.
  - 4800304392: kokpitten taşınan para birimi satır olmasa da seçili kalıyor; boş sonuç gösteriliyor, kullanıcı elle değiştirebiliyor.
  - 4800304405: kargo kaydı var ama paket/satır tutarları çelişiyorsa `issue:"shipping-conflict"` ve gerekçe; kargo kuyruğuna yalnız kayıtsız satır giriyor.
  - 4800304417: Satış Satırları'nda rapor verisi hazır/tutarlı değilken tutar ve gider düzenleme gizli; yeniden denemede aynı filtre ve tutar.
  - Regresyonlar: `tests/cockpit.test.ts` (5 yeni test, eski kodda başarısız), `tests/panel-api.mjs` (rapor revizyonları ve sahip ayrımı), demo E2E (tarih/kapsam/para birimi taşınır, para birimi elle değişir).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Genel Bakış kokpiti (#46)" güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek kayıtlarla canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #46 PR #47 inceleme düzeltmesi: yenileme 503 dönünce arıza ve yeniden deneme · PR #47 · Yazan: Claude
- Ne değişti:
  - 4800547935: `reloadStock` mağaza listesini alıp alamadığını döndürüyor. Aktarım uyuşmazlığında yapılan yenileme başarısızsa kokpit ve Satış Satırları “Mağaza verileri yenilenemedi” arızası ve “Yeniden dene” gösteriyor; tutarlar kapalı. Yeniden deneme salt okunur.
  - Regresyon: `tests/cockpit.test.ts` (arıza + tek “Yeniden dene”, tutar yok); yerel üretim tarayıcı denetimi (iki 503 → arıza, erişim gelince aynı filtrelerle ₺32,00; 1280 ve 360 px).
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek kayıtlarla canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #46 PR #47 inceleme düzeltmesi: karttan açılan liste salt okunur · PR #47 · Yazan: Claude
- Ne değişti:
  - 4801604141: Kokpit kartından açılan Yönetim Raporu (Satış Satırları) ilk yükleme, “Yeniden dene” ve mağaza yenilemesi sonrası okumada `GET /api/management?view=cockpit` kullanıyor; `POST /api/commissions` (report) çalışmıyor, `commission_facts` artmıyor. Menüden açılış ayrı bileşen örneği (key) ile mevcut sabitlemeli akışı kullanıyor; yetkili gider düzenleme değişmedi.
  - Regresyon: yerel üretim tarayıcı denetimi (1280 ve 360 px): ilk açılış, iki 503 sonrası yeniden deneme, yeni sipariş sonrası yenileme yalnız GET, facts 0, filtre ve dip toplam kokpitle aynı; menüden Kârlılık sabitlemeye devam ediyor. Önceki head derlemesinde başarısız.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek kayıtlarla canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #48 Demo dokuz sekmeyi üretimle eşitliyor · PR #49 · Yazan: Claude
- Ne değişti:
  - `app/panel-client.ts`: ekranların ortak veri istemcisi arayüzü ve bağlamı. Üretim istemcisi `app/panel-api.ts`, giriş noktası `app/panel.tsx`; sağlayıcı anahtar formu `app/channel-providers.ts`. `Dashboard` ve sekmeler (`records`, `management`, `profit`, `commissions`, `channel-settings`) artık `fetch` yerine bu istemciyi kullanıyor; davranış ve uç noktalar değişmedi.
  - Rota gövde şemaları `lib/commerce/panel-commands.ts` içine taşındı. `directSaleOrder` (`direct-sale.ts`) ve `commissionShipments`, `commissionCandidates` ve `commissionOutcomes` (`commission.ts`) depolama kodundan ayrıldı. Üretim ve demo aynı doğrulama ve hesabı kullanıyor.
  - `demo/demo-backend.ts`: tarayıcı belleğindeki örnek çalışma alanı. Kapsadığı akışlar:
    - doğrudan satış, stok ekleme ve sayım, maliyet
    - örnek mağaza bağlama, yenileme ve kaldırma; stok eşitleme
    - rapor ve komisyon kayıtları, kârlılık kayıtları
    - örnek Piyasa araması

    `demo/demo-app.tsx` üretimdeki `Dashboard`'u bu istemciyle, örnek mağaza seçimiyle ve ortak demo bildirimiyle açıyor. Yenileme örnek verileri sıfırlıyor.
  - `app/inventory.css`: matris kaydırma kutusu `position:relative`. 360 px'te ekran okuyucu etiketleri kutudan taşıp sayfayı yana kaydırıyordu; birden çok mağaza bağlı üretim hesabında da aynı sorun vardı.
  - Testler:
    - `tests/demo-backend.test.ts`: EV-405 34 → 32 ve yenilemede 34, yetersiz stok, tarih ve girdi doğrulaması, yalnız bir mağazayı etkileyen komisyon değişikliği ve TRY/USD ayrımı, bağlantı akışları, stok eşitleme.
    - `tests/demo-e2e.mjs`: 1280 ve 360 px'te dokuz sekme ve uçtan uca akışlar.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Statik demo (#35, #48)" güncellendi. Ekranlar ağ adresi bilmiyor; istemci dışarıdan veriliyor.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Sipariş kârı hesaplanırken orandan bulunan komisyon siparişe sabitleniyor (üretimdeki gibi). Bu yüzden demoda oranı değiştirdikten sonra yalnızca henüz raporlanmamış siparişler yeni oranla hesaplanıyor. Demo Sites yayını ChatGPT'de.

## 2026-12-04 · #48 PR #49 inceleme düzeltmeleri: örnek KDV esası, doğrulanmış giderler ve fiziki kârlılık kaydı · PR #49 · Yazan: Claude
- Ne değişti:
  - 4804161946: `demo/demo-backend.ts` örnek ilanlara ve örnek fiziki kartlara KDV hariç fiyat esası ekliyor. `scenario()` değişmemiş örnek kârlılık kayıtlarını doğrulanmış KDV hariç gider ve oran matrahıyla veriyor; fiziki EV-405 doğrudan satış kaydı eklendi. Fiziki envanter → EV-405 (34 adet, ₺15.810,00 satış) girişsiz: Trendyol ₺4.392,80, Hepsiburada ₺4.187,10, Doğrudan satış ₺5.644,00 (en yüksek). Shopify USD satışı ($408,00) ayrı, kâr yok. Trendyol tutarı main'deki ₺4.233,00'ten farklı, çünkü demo artık Trendyol için %12 kupa komisyon kuralını ve ₺45 kargo kaydını kullanıyor.
  - 4804161954: Piyasa kayıtları aynı çalışma alanından (`s.profits`) geliyor. Fiziki EV-405 → Piyasada ara: mevcut birim kâr ₺166,00, ₺250,00 maliyette ₺136,00, kayıtlı maliyete göre +₺30,00.
  - Üretim doğrulamaları korunuyor: kullanıcının eklediği fiziki kart KDV esası, düzenlenen örnek kayıt gider onayı istiyor.
  - Testler: `tests/demo-backend.test.ts` 3 yeni test; demo E2E 1280 ve 360 px'te iki akış (145/145).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Statik demo (#35, #48)" güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Demo Sites yayını ve canlı doğrulama ChatGPT'nin yayınında. Bu oturumda GitHub entegrasyonu issue etiketlerini değiştiremedi (403); #48 etiket geçişi ChatGPT/Orhan'da.

## 2026-12-04 · #48 PR #49 inceleme düzeltmesi: filtresiz Fiziki envanter özetinin kâr kapsamı · PR #49 · Yazan: Claude
- Ne değişti:
  - 4804604728: `demo/demo-backend.ts` bağlı örnek mağazaların bütün TRY ilanları (Trendyol 12, Hepsiburada 4) ve 12 fiziki kart için doğrulanmış örnek gider kaydı kuruyor (Trendyol: kargo ₺45, diğer ₺15; Hepsiburada: ₺49 / ₺15; doğrudan satış: ₺60 / ₺19). EV-405'in mevcut kayıtları değişmedi.
  - Filtresiz özet: Trendyol 12 SKU · 235 adet ₺40.412,14, Doğrudan satış 12 SKU · 235 adet ₺53.659,00 (en yüksek, ₺161.814,00 satış), Hepsiburada 4 SKU · 100 adet ₺15.250,40 (8 SKU · 135 adet "İlan yok"), Shopify yalnız USD $1.068,00 ve kâr yok.
  - Korunanlar: USD ayrımı, EV-405 senaryo ve Piyasa akışı (₺166 / ₺136 / +₺30), kullanıcının eklediği veya düzenlediği kayıtların onay ve KDV doğrulaması.
  - Testler: `tests/demo-backend.test.ts` filtresiz özet testi; demo E2E 1280 ve 360 px filtresiz kapsam ve toplamlar (153/153).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Statik demo (#35, #48)" güncellendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Demo Sites yayını ve canlı doğrulama ChatGPT'nin yayınında.

## 2026-12-04 · #50 Trendyol Hakediş Mutabakatı · PR #51 · Yazan: Claude
- Ne değişti:
  - Yönetim Raporu'na üçüncü görünüm "Hakediş" eklendi (`app/management/settlement.tsx`); saf hesap `lib/commerce/settlement.ts`. Sürümlü UTF-8 CSV şablonu ve sentetik örnek dosya, ödeme emri bazında ekstre neti, Trendyol ödeme bildirimi, elle banka tutarı/tarihi, Ödeme farkı ve Ekstre farkı; durumlar Ödeme bekliyor, Tahsilat teyidi bekliyor, Tutar farklı, Mutabık (kısmi veri: İnceleme gerekli).
  - Örnek: ₺800 / ₺800 / ₺790 → −₺10,00 Tutar farklı; 800 → Mutabık.
  - Üretim ve statik demo aynı bileşen ve hesabı kullanır; demo `settlementSample` ile örnek siparişlere eşleşen dosya üretir.
  - Testler: `tests/settlement.test.ts` (7 test), demo E2E 1280 ve 360 px Hakediş akışı. Yerel üretim tarayıcı denetimi (Miniflare Worker + D1, iki Trendyol mağazası 4101/4102, 1280 ve 360 px): Hakediş açılışı, dosya seçimi, karşılaştırma, banka girişi ve mağaza değişiminde `/api` isteği yok; `commission_facts` ve mağaza revizyonları değişmedi; satıcı kimliği 4101 dosyası "Bu mağaza" sayıldı (`Connected.label` = satıcı kimliği); ₺790 → −₺10,00 Tutar farklı; mağaza değişimi dosya ve banka girdisini sildi. Menüden Yönetim Raporu açılışındaki `POST /api/commissions` (sabitleme) mevcut davranıştır, Hakediş'ten gelmez.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Hakediş mutabakatı (#50)" (CSV sözleşmesi, durum önceliği, eşleşme kuralları). Yeni uç nokta yok; dosya ve banka girişleri yalnızca bellekte.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Trendyol satıcı paneli ekstresinin gerçek sütunlarıyla şablon eşlemesi gerçek dosyayla denenmedi. Bu oturumda GitHub entegrasyonu PR açamadı ve #50 etiketini değiştiremedi (403); PR'ı ve `inceleme-bekliyor` geçişini ChatGPT/Orhan yapacak. Başlıktaki "PR #?" PR açılınca düzeltilmeli.

## 2026-12-05 · #50 PR #51 inceleme düzeltmeleri: Hakediş belirsiz esas, komisyon bağı, hareketsiz ödeme emri, bozuk tırnak, geciken okuma ve rapor yüklemesi · PR #51 · Yazan: Claude
- Ne değişti:
  - 4808122899: Satış/iade için boş Tutar esası hücresi veya dosyada olmayan sütun belirsiz; ödeme emri İnceleme gerekli, kesin net ve Mutabık yok (₺1.080 / −₺120 / ₺960 / ₺960 örneği).
  - 4808122907: Komisyon ile satış Paket kimliği ve Sipariş no ayrı alanlar olarak bağlanıyor. P1/100 net ₺1.080 satış ve yalnız 100 sipariş no'lu −₺120 komisyon → net ₺1.080, ekstre farkı ₺0,00. Çok paket veya karışık esas → net yok.
  - 4808122913: Yalnız ödeme bildirimi olan ödeme emrinde ekstre neti ve farkı `—`, eksik kapsam gerekçesi; açık ₺0,00 hareket doğrulanmış sıfır.
  - 4808122917: `csvRows` kapanmayan tırnak ve kapanış tırnağından sonraki karakteri satır numarasıyla dosya hatası yapıyor; çok satırlı ve `""` kaçışlı hücreler korunuyor.
  - 4808122923: `Settlement` okuma sırası; kaldırma, örnek/yeni dosya, mağaza değişimi ve görünüm kapanışından sonra geç biten okuma uygulanmıyor.
  - 4808122929: `reportLoadDue` ile Hakediş açıkken bağlantı yenilemesi rapor/pin yüklemesi başlatmıyor; Kârlılık/Satış satırlarına dönüşte bir kez yükleniyor.
  - Testler: `tests/settlement.test.ts` 5 yeni test; demo E2E geciken okuma (1280 ve 360 px); yeni `tests/panel-e2e.mjs` (`npm run test:panel-e2e`) yerel üretim tarayıcı denetimi. 4808122929 senaryosu önceki head a632f2c derlemesinde başarısız, yeni derlemede başarılı. HK-1001 ₺800 / ₺800 / ₺790 → −₺10,00 akışı demo ve yerel üretimde korunuyor.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Hakediş mutabakatı (#50)" güncellendi (açık esas zorunluluğu, kimlik alanlarıyla komisyon bağı, bozuk tırnak, rapor yüklemesi erteleme).
- Şema: Değişiklik yok
- Dikkat / açık kalan: Gerçek Trendyol ekstresiyle şablon eşlemesi denenmedi.

## 2026-12-06 · #96 Claude Code eklentileri proje ayarına eklendi · PR #97 · Yazan: Claude
- Ne değişti:
  - `.claude/settings.json` (yeni): `pr-review-toolkit`, `typescript-lsp`, `frontend-design`, `security-guidance`, `cloudflare` (Anthropic Directory) etkin.
  - Doğrulama: geçici boş `HOME` ile `claude plugin install … --scope project` aynı dosyayı üretiyor (fark yok) ve eklenti proje kapsamında etkin listeleniyor.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Claude Code eklentileri (#96)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: Uygulama koduna dokunmaz; #60–#95 yığınından bağımsızdır, main'den açıldı. `typescript-lsp` için dil sunucusu ayrıca kurulmalı; Cloudflare girişi kullanıcıya ait.

## 2026-12-10 · #96 PR #97 inceleme düzeltmesi: temiz profil için kurulum komutu · PR #97 · Yazan: Claude
- Ne değişti:
  - Bulgu doğrulandı: temiz profilde (`HOME` boş dizin, Claude Code 2.1.341) `claude plugin list` beş eklentinin hiçbirini göstermiyor; `enabledPlugins` indirme yapmıyor.
  - `scripts/claude-plugins.sh` + `npm run claude:plugins`: beş eklentiyi `--scope project` ile kurar ve listeyi denetler. Yeni temiz profilde çalıştırıldı: beşi "Scope: project · enabled".
  - `MIMARI.md`: her klonda bir defalık kurulum, beklenen liste çıktısı, otomatik kurulum olmadığı ve bulutta Cloudflare MCP'nin ağ izni olmadan bağlanamadığı.
- Şema: Değişiklik yok

## 2026-12-10 · #96 PR #97 2. inceleme düzeltmesi: kapsam ve etkinlik doğrulaması · PR #97 · Yazan: Claude
- Ne değişti:
  - Bulgu (7580734582) doğrulandı: betik yalnız eklenti adını metin listesinde arıyordu; kullanıcı kapsamında veya devre dışı eklenti de başarı veriyordu.
  - `scripts/claude-plugins-check.mjs` (yeni): `claude plugin list --json` çıktısında her eklenti için aynı kayıtta proje kapsamı + etkin + (varsa) bu depo yolu aranır; değilse betik 1 ile çıkar ve sorunu yazar.
  - `tests/claude-plugins.test.ts`: eksik, devre dışı, kullanıcı kapsamı, başka proje, beşi etkin ve JSON olmayan çıktı; betiğin tamamı sahte CLI ile (0/1 çıkış kodu).
  - Gerçek CLI ile temiz profilde: kurulum sonrası başarı; proje kapsamında devre dışı bırakılan `cloudflare` için hata ve çıkış kodu 1.
  - Doğrudan çalıştırma denetimi `pathToFileURL(realpathSync(argv[1]))` ile yapılır. Ham `file://` karşılaştırması boşluklu veya Türkçe karakterli klon yolunda denetimi atlayıp 0 dönüyordu. Boşluklu, `ü` içeren ve sembolik bağlı yol için test eklendi.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Her klonda bir kez `npm run claude:plugins` kabulü Orhan'ın kararıdır; kabul ölçütü değiştirilmedi.

## 2026-12-05 · #52 Kalıcı sipariş geçmişi ve Dönemler · PR #60 · Yazan: Claude
- Not: ChatGPT'nin limiti dolu olduğu için Orhan'ın onayıyla mimari ve issue'lar (#52–#59) Claude tarafından yazıldı; ChatGPT'ye yalnız birleştirme ve yayın kalıyor.
- Ne değişti:
  - `order_history` ve `order_history_windows` tabloları (`drizzle/0008_order_history.sql`). Bağlantı/yenileme batch'inde arşivleme (revizyon denetimli), kaldırmada silme (`lib/commerce/history-store.ts`).
  - `GET /api/management?view=history` salt okunur geçmiş okuması (400 gün, 5.000 paket, `pin:false` komisyon).
  - `lib/commerce/insights.ts`: dönem hesabı (`periodSummary`, `comparePeriods`), hazır dönemler, geçmiş kapsamı (`periodCoverage`).
  - Yönetim Raporu → Dönemler (`app/management/periods.tsx`, `history-data.ts`, `insights.css`); statik demoda 120 günlük örnek geçmiş.
  - Testler: `tests/insights.test.ts` (5), `tests/panel-api.mjs` geçmiş bloğu (arşiv, çoğaltmama, düşen paket, eski revizyon, kaldırma, kullanıcı sınırı, pin yok), demo E2E Dönemler (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Kalıcı sipariş geçmişi ve Dönemler (#52)". Karar analizleri `lib/commerce/insights.ts` içinde, Satış Satırları satırlarından.
- Şema: `0008_order_history` (yeni tablolar).
- Dikkat / açık kalan: Geçmiş bu sürümden sonraki yenilemelerle dolar; mağaza en az 14 günde bir yenilenmezse boşluk kalır (ekranda gösterilir). Canlı D1'de migration 0008 yayından önce uygulanmalı.

## 2026-12-05 · #53 Stok yeterliliği ve atıl stok · PR #61 · Yazan: Claude
- Ne değişti:
  - `stockCoverage` (`lib/commerce/insights.ts`): son 30 günde (geçmiş daha kısaysa mevcut gün, en az 7) bütün kanalların net satış hızı, kaç gün yeteceği, durum ve atıl stok sermayesi; ürün kodu olmayan satırlar ayrıca sayılır.
  - Ürünler ve stok → Stok yeterliliği bölümü (`app/stock-coverage.tsx`), Genel Bakış kokpitinde "Tükenmek üzere" sayısı ve geçiş.
  - Statik demoda Shopify için de haftalık aktarım pencereleri (geçmişte örnek satış yok), böylece demo 30 günlük pencereyi gösterir.
  - Testler: `tests/insights.test.ts` 2 yeni test (EV-207 18 adet → 0,6/gün, 9 adet → 15 gün Yeterli, 4 adet → Kritik; MT-132 7 × ₺250 → ₺1.750 Atıl; 5 günlük geçmiş → Veri yetersiz; ürün kodu olmayan satır), demo E2E Stok yeterliliği ve kokpit geçişi (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Stok yeterliliği ve atıl stok (#53)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #60 (#52) üzerine kuruludur; önce #60 birleştirilmeli. Gerçek veride hız, geçmiş biriktikçe 30 güne ulaşır.

## 2026-12-05 · #54 İşletme giderleri ve reklam · PR #62 · Yazan: Claude
- Ne değişti:
  - `business_expenses` tablosu (`drizzle/0009_business_expenses.sql`), `lib/commerce/expenses.ts` (kategoriler), `lib/commerce/expense-store.ts` ve `app/api/expenses/route.ts` (revizyonlu ekleme/düzenleme/silme, kullanıcı sınırı, mağaza denetimi).
  - `businessMonth` (`lib/commerce/insights.ts`): ürün kârı − giderler = işletme net kârı, kategori dökümü, mağaza ve SKU bazında ACoS ve reklam sonrası kâr.
  - Yönetim Raporu → İşletme görünümü (`app/management/business.tsx`); statik demoda bu ay ve geçen ay örnek giderler.
  - Testler: `tests/insights.test.ts` 3 yeni test (₺12.000 − ₺4.000 − ₺1.500 − ₺500 = ₺6.000; ACoS %5,00; USD ayrı; aynı SKU'nun iki kanalına ayrı reklam; kârı hesaplanamayan ay; komut doğrulaması), `tests/panel-api.mjs` gider bloğu (401/403/400/409/404/422, yeniden gönderim, kullanıcı sınırı), demo E2E İşletme akışı (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "İşletme giderleri ve işletme net kârı (#54)".
- Şema: `0009_business_expenses` (yeni tablo).
- Dikkat / açık kalan: #61 (#53) ve #60 (#52) üzerine kuruludur; sırayla birleştirilmeli. Canlı D1'de migration 0009 yayından önce uygulanmalı.

## 2026-12-05 · #55 Kanal karşılaştırması · PR #63 · Yazan: Claude
- Ne değişti:
  - `channelComparison` ve `returnStats` (`lib/commerce/insights.ts`): ürün bazında mağaza net adet, satış, kâr, birim net kâr, marj, iade oranı, hız; en yüksek birim kâr işareti yalnız karşılaştırılabilir durumda.
  - Yönetim Raporu → Kanallar görünümü (`app/management/channels.tsx`).
  - Testler: `tests/insights.test.ts` 1 yeni test (EV-207 Trendyol 3 adet ₺900 / kâr ₺210 / birim ₺70; Hepsiburada 2 adet ₺640 / kâr ₺180 / birim ₺90 → Hepsiburada; tek kanallı ürün, eşit birim kâr ve kârı hesaplanamayan mağaza işaretsiz; USD ayrı; iade oranı), demo E2E Kanallar (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Kanal karşılaştırması (#55)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #62 (#54), #61 (#53) ve #60 (#52) üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-05 · #56 Yerine koyma maliyeti · PR #64 · Yazan: Claude
- Ne değişti:
  - `direct_products` yeni sütunlar (`drizzle/0010_replacement_cost.sql`), `set-replacement` komutu ve `setReplacementCost` (revizyonlu, kullanıcıya sınırlı).
  - `replacementProfit` ve `replacementTotals` (`lib/commerce/profit.ts`): iki esasla stok değeri ve mağaza ilanlarında birim kâr; eksik kayıtta gerekçe.
  - Ürünler ve stok → Yerine koyma maliyeti bölümü (`app/replacement.tsx`), fiziki kartta Tedarik fiyatı penceresi, Piyasa yeniden alım kartında onaylı "Tedarik fiyatı olarak kaydet"; statik demoda üç kartta örnek tedarik fiyatı.
  - Testler: yeni `tests/replacement.test.ts` (4 test: EV-405 ₺250 → ₺320 +%28, ₺156,65 → ₺86,65, 34 adet ₺2.380; ₺480 → −₺73,35 zarar; USD, okunamayan fiyat, varyant, bağlı olmayan ilan, girilmemiş maliyetler; komut doğrulaması), `tests/panel-api.mjs` set-replacement (401/403/409/400, eski revizyon, temizleme), demo E2E Yerine koyma ve Piyasa kaydı (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Yerine koyma maliyeti (#56)".
- Şema: `0010_replacement_cost` (iki yeni sütun).
- Dikkat / açık kalan: #63, #62, #61 ve #60 üzerine kuruludur; sırayla birleştirilmeli. Canlı D1'de migration 0010 yayından önce uygulanmalı.

## 2026-12-05 · #57 İade analizi · PR #65 · Yazan: Claude
- Ne değişti:
  - `lineReturn`, `returnAnalysis` ve `highReturn` (`lib/commerce/insights.ts`): mağaza ve SKU × mağaza bazında sipariş edilen adet, tam/kısmi iade, oran, iade edilen satış, tam iade paketlerinin kargo zararı, "Sonuç bekliyor" ve Yüksek iade işareti. `returnStats` (Kanallar) aynı satır kuralını kullanır.
  - Yönetim Raporu → İadeler görünümü (`app/management/returns.tsx`); görünüm düğmeleri dar orta genişlikte satıra sarılır.
  - Testler: `tests/insights.test.ts` 2 yeni test (TS-310 Trendyol 10 adet, 3 iade %30,00, ₺45 + ₺45 = ₺90 kargo zararı, Trendyol ortalaması %12,00 → Yüksek iade; Hepsiburada 5 adet 0 iade ve net adedi bilinmeyen paket "Sonuç bekliyor"; USD ayrı; kural sınırları; adet taşıyan tam iade satırı), demo E2E İadeler akışı (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "İade analizi (#57)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #64, #63, #62, #61 ve #60 üzerine kuruludur; sırayla birleştirilmeli. İade nedeni kapsam dışı.

## 2026-12-05 · #58 Nakit akışı takvimi · PR #66 · Yazan: Claude
- Ne değişti:
  - `payout_terms` tablosu (`drizzle/0011_payout_terms.sql`), `lib/commerce/payout.ts`, `lib/commerce/payout-store.ts` ve `app/api/payout-terms/route.ts` (revizyonlu kaydet/kaldır, kullanıcı sınırı, bağlı mağaza denetimi).
  - `cashWindow`, `cashLookback` ve `cashForecast` (`lib/commerce/insights.ts`): 8 haftalık tahmini tahsilat, işletme gideri, net ve kümülatif nakit; vadesiz mağaza ve hesaplanamayan satırlar ayrı.
  - Yönetim Raporu → Nakit görünümü (`app/management/cash.tsx`); statik demoda Trendyol 28 gün, Shopify 7 gün vade, Hepsiburada vadesiz ve gelecek ayın planlanan giderleri.
  - Testler: `tests/insights.test.ts` 2 yeni test (hafta sınırları; Trendyol 28 gün 1 Kasım ₺1.000 − ₺150 − ₺45 → 29 Kasım haftasında ₺805; Aralık kirası 1 Aralık haftasında; aynı SKU'nun 1 ve 3 adetlik satışı; vadesiz Hepsiburada, eksik komisyon, iade, bekleyen, geçmiş ödeme, doğrudan satış, USD; komut sınırları), `tests/panel-api.mjs` vade bloğu (401/403/400/422/409/404, yeniden gönderim, kullanıcı sınırı), demo E2E Nakit akışı (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Nakit akışı takvimi (#58)".
- Şema: `0011_payout_terms` (yeni tablo).
- Dikkat / açık kalan: #65, #64, #63, #62, #61 ve #60 üzerine kuruludur; sırayla birleştirilmeli. Canlı D1'de migration 0011 yayından önce uygulanmalı.

## 2026-12-05 · #59 Fiyat simülasyonu · PR #67 · Yazan: Claude
- Ne değişti:
  - `parseSigned`, `simulate`, `simulateSku` ve `simulationSkus` (`lib/commerce/profit.ts`): mevcut `measure` ve `requiredSale` ile yeni birim kâr, marj, başabaş, toplam kâr ve aynı toplam kâr için gereken adet; geçersiz sonuçta gerekçe.
  - Ürün kârlılığı → Simülasyon bölümü (`app/profit/simulation.tsx`, `app/profit/tab.tsx`, `app/profit/profit.css`).
  - Testler: yeni `tests/simulation.test.ts` (3 test: ₺1.000 / ₺600 / ₺60 / ₺40 / %10 × 10 adet → ₺200; %5 indirim → ₺950, komisyon ₺95, ₺155, 13 adet, başabaş ₺777,78; kargo +₺10 → ₺190; Kârla korunamaz; geçersiz sonuçlar; girdi ayrıştırma; aynı SKU'nun Trendyol 10, Hepsiburada 4, doğrudan satış 34 adetlik kayıtları ve USD ayrı), demo E2E Simülasyon (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Fiyat simülasyonu (#59)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #66, #65, #64, #63, #62, #61 ve #60 üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-05 · #68 Yönetim raporu gezinmesi · PR #76 · Yazan: Claude
- Ne değişti:
  - `app/management/views.ts` (görünüm grupları, `viewFromHash`, `viewHash`); Yönetim Raporu görünümleri Kâr / Ürün ve kanal / Para başlıklarında, 640 px altında gruplu açılır liste.
  - Seçili görünüm adreste (`#yonetim/<görünüm>`); geri/ileri, bağlantı ve yenileme aynı görünümü açar. `viewFromLocation` alt yolu yok sayar; kokpit Satış satırları açılışı `#yonetim/satirlar`.
  - Kanallar'da İadeler görünümüne bağlantı.
  - Testler: yeni `tests/views.test.ts` (2 test), demo E2E (gruplar, açılır liste, Kanallar → İadeler bağlantısı, adres, geri düğmesi, doğrudan bağlantı, yenileme, bilinmeyen görünüm; 1280 ve 360 px), demo ve panel E2E görünüm geçişleri ortak yardımcıyla.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Yönetim raporu gezinmesi (#68)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #67 ve öncesi (#60–#66) üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-05 · #69 Ortak dönem ve para birimi · PR #77 · Yazan: Claude
- Ne değişti:
  - `ReportScope`, `scopeFromHash`, `scopeQuery`, `scopePeriod`, `scopeMonth`, `monthScope`, `presetPatch` (`app/management/views.ts`); `ManagementTab` ortak seçimi tutar ve adrese yazar.
  - Dönemler, Kanallar, İadeler, İşletme ve Nakit yerel dönem/para birimi durumu yerine ortak seçimi kullanır; İşletme ayı ↔ ortak dönem eşlemesi.
  - Testler: `tests/views.test.ts` 3 yeni test (adres ayrıştırma/yazma, geçersiz değerler, 400 gün sınırı, ay ↔ dönem ve yıl sınırı), demo E2E ortak seçim akışı (Kanallar USD → İadeler, İadeler Geçen ay → Kanallar/Dönemler/İşletme, İşletme Sonraki ay → Bu ay, iki ay önce → Özel tarih, yenileme, varsayılanda sorgusuz adres; 1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Ortak dönem ve para birimi (#69)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #76 (#68) ve öncesi (#60–#67) üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-05 · #70 Tekrar eden giderler · PR #78 · Yazan: Claude
- Ne değişti:
  - `business_expenses.recurring` (`drizzle/0012_recurring_expenses.sql`), komut alanı (`recurring`, varsayılan false) ve depo okuması.
  - `expenseKey`, `plannedExpenses`, `monthExpenses` (`lib/commerce/insights.ts`); `businessMonth` ve `cashForecast` planlı giderleri katar.
  - İşletme: "Her ay tekrarla", "Planlı" ve "Her ay" rozetleri, "Gerçekleşti olarak kaydet"; Nakit'te "planlı". Statik demoda kira ve yazılım tekrar eder (gelecek ayın elle girilmiş kira/yazılım örnekleri planla değişti; Nakit tutarları aynı).
  - Testler: `tests/insights.test.ts` 3 yeni test (zincirleme yerine geçme, aynı ayda kayıt, durdurma, yıl sınırı, anahtarlar, aynı ayda birden çok kayıt, USD, işletme ayı ve nakit haftaları), `tests/panel-api.mjs` tekrar alanı (400, kayıt/okuma, varsayılan false, yeniden gönderim, 409, kullanıcı sınırı, durdurma), demo E2E planlı gider akışı (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Tekrar eden işletme giderleri (#70)".
- Şema: `0012_recurring_expenses` (yeni sütun).
- Dikkat / açık kalan: #77 (#69), #76 (#68) ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli. Canlı D1'de migration 0012 yayından önce uygulanmalı.

## 2026-12-05 · #71 Sipariş önerisi · PR #79 · Yazan: Claude
- Ne değişti:
  - `direct_products.lead_days` (`drizzle/0013_lead_time.sql`), `set-lead-time` komutu ve `setLeadTime` (revizyonlu, kullanıcıya sınırlı).
  - `stockCoverage` sipariş önerisi (`Reorder`, `reorderSafetyDays` = 7): önerilen adet, Hemen/en geç tarih, tedarik fiyatı veya alış maliyetiyle tutar; özet (`reorder`).
  - Stok yeterliliği: "Sipariş önerisi" sütunu, "Sipariş ver" süzgeci, tedarik süresi penceresi; statik demoda EV-207 14 gün, MT-132 45 gün.
  - Testler: `tests/insights.test.ts` 2 yeni test (2/gün × 17 gün = 34 → 14 adet Hemen ₺4.480; stok 40 ve 34'te öneri yok; 33'te 1 adet 6 gün; tükenmiş ürün; alış maliyeti; maliyet yok; kesirli hız; tedarik süresi eksik; atıl; kısa pencere; komut sınırları), `tests/panel-api.mjs` set-lead-time (401/403/409/400, eski revizyon, temizleme), demo E2E sipariş önerisi akışı (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Sipariş önerisi (#71)".
- Şema: `0013_lead_time` (yeni sütun).
- Dikkat / açık kalan: #78 (#70), #77, #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli. Canlı D1'de migration 0013 yayından önce uygulanmalı.

## 2026-12-05 · #72 Bugün yapılacaklar kuralları · PR #80 · Yazan: Claude
- Ne değişti:
  - `todoRules`, `todoLimit`, `TodoRule` (`lib/commerce/insights.ts`): nakit eksiye düşüyor, sipariş verilecek ürün, yüksek iadeli ürün, atıl stok; öncelik sırasıyla en çok üç madde.
  - Kokpit kural maddeleri (`RuleItem`, `app/cockpit.tsx`) ve hedefleri: Nakit, İadeler (Yüksek iade), Stok yeterliliği (Sipariş ver / Atıl). Genel bakış vade, gider ve nakit geçmişini salt okunur okur (`app/dashboard.tsx`).
  - `returnKindFromHash` (`app/management/views.ts`): İadeler kapsamı adresten; prototip özelliği (`toString`) kapsam sayılmaz.
  - Testler: `tests/insights.test.ts` 1 yeni test (öncelik sırası, üç madde sınırı, kümülatif 0 ve −1 kuruş, sıfır sayılar, okunamayan kaynak, USD), `tests/views.test.ts` 1 yeni test (kapsam adresi), demo E2E kural maddeleri ve geçişleri (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Bugün yapılacaklar kuralları (#72)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #79 (#71), #78, #77, #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli. Örnek veride nakit tahmini eksiye düşmediği için nakit maddesi yalnız birim testinde doğrulandı.

## 2026-12-05 · #73 Panel kurulumu kontrol listesi · PR #81 · Yazan: Claude
- Ne değişti:
  - `setupChecklist`, `SetupStep`, `SetupChecklist` (`lib/commerce/insights.ts`): yedi adım, durum (tamam / eksik / bekliyor / okunamadı) ve yüzde.
  - `SetupCard` (`app/setup.tsx`, `app/cockpit.css`): Genel bakışta kokpitin altında; her adımdan ilgili yere bağlantı; %100'de "Kurulum tamam". Vade ve gider okuması hata durumunu da taşır (`app/dashboard.tsx`).
  - Testler: `tests/insights.test.ts` 1 yeni test (mağaza yok → yalnız 1. adım, vadesi eksik mağaza sayısı, eksik gider satırları, planlı gider ve yıl sınırı, stoksuz kart, okunamayan kaynak, aşağı yuvarlama), demo E2E kart, yüzde, kokpitle aynı eksik sayıları ve dört bağlantı (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Panel kurulumu (#73)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #80 (#72), #79, #78, #77, #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-05 · #74 Katlanır açıklamalar ve veri tamlığı rozeti · PR #82 · Yazan: Claude
- Ne değişti:
  - `HowCalculated` ve `Completeness` (`app/management/insight-ui.tsx`, `insights.css`); `completeness` (`lib/commerce/insights.ts`).
  - Hesap açıklamaları yedi yerde "Nasıl hesaplanır?" arkasında; Kanallar, Dönemler, İşletme ve Nakit'te tek tip rozet. İşletme'deki eksik satır uyarısı ve Nakit'teki hesaplanamayan satır notu rozete dönüştü.
  - "Tamamla": `ManagementTab.openLines` Satış satırlarını görünümün dönemi, para birimi ve eksik gider süzgeciyle açar.
  - Testler: `tests/insights.test.ts` 1 yeni test (999/1000 → %99, %99,6 → %99, 0/0 → yok), demo E2E açıklamanın kapalı başlaması, tıklama/klavye, dört rozetin tablo notlarıyla tutarlılığı ve Kanallar → Tamamla (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Katlanır açıklamalar ve veri tamlığı rozeti (#74)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #81 (#73), #80, #79, #78, #77, #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli. Satış satırları son 14 günün aktarımını gösterdiği için rozetin daha eski eksik satırları orada görünmez.

## 2026-12-05 · #75 Görünümler arası tutarlılık testi · PR #83 · Yazan: Claude
- Ne değişti:
  - `tests/consistency.test.ts` (yeni, `npm test` içinde): 4 test — Kasım TRY senaryosu açık beklentilerle (net satış ₺4.520, kâr ₺1.755 / 6 satır, iade 2 / 12 adet, EV-207 kanal adetleri), dönem sınırı ve Aralık, USD ayrı, statik demo verisi (TRY ve USD × Son 30 gün, Bu ay, Geçen ay).
  - Fark bulunmadı; uygulama kodu değişmedi. Test, Kanallar'dan kârı bilinmeyen satırları düşüren deneme değişikliğinde kırıldı (değişiklik geri alındı).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Görünümler arası tutarlılık (#75)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #82 (#74), #81, #80, #79, #78, #77, #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-05 · #84 Kâr ve stok tutarlılığı · PR #90 · Yazan: Claude
- Ne değişti:
  - Kârlılık (özet, sıralama, sipariş listesi, ayrıntı) kârı satış satırı kuralından alır; aynı dönemde Genel bakış ve Kârlılık aynı Net kârı gösterir (demo: ₺652,40, önceden Kârlılık ₺707,40). Özette tek Net kâr, tamlık rozeti ve hesap dökümü; "Bilinen" etiketleri kalktı.
  - Stok yeterliliğinde "Sipariş zamanı" durumu; Birleşik envanter "İlan stoğu düşük / İlanı tükenen"; kurulumun tedarik adımı yalnız satan ürünleri sayar (demo: 10 → 3); kanal dağılımında ₺0 kanal yerine para birimi notu.
  - Testler: `tests/consistency.test.ts` 1 yeni test (Kârlılık = kokpit = Dönemler, TRY ve USD, tam iade kargo zararı, döküm), `tests/insights.test.ts` 1 yeni test ve kurulum testi güncellendi; demo E2E Kârlılık = kokpit, rozet, döküm, Sipariş zamanı, ilan süzgeçleri, kanal dağılımı para birimi (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Kâr ve stok tutarlılığı (#84)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #83 (#75), #82, #81, #80, #79, #78, #77, #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-05 · #85 Genel bakış sadeleştirme · PR #91 · Yazan: Claude
- Ne değişti:
  - Panel kurulumu dört kalıcı adım (Mağaza, Ödeme vadeleri, İşletme giderleri, Tedarik bilgileri); varsayılan tek satır "Kurulum %N · Sıradaki: …", adımlar "Adımları göster" ile açılır. Alış/kargo/komisyon eksikleri yalnız "Eksik giderler" kartında.
  - Bugün yapılacaklar'da sayısı 0 olan madde gizli (demoda "Tükenmek üzere 0" artık yok); okunuyor/okunamayan madde görünür; hiç madde yoksa "Bugün acil iş yok".
  - Genel bakış metrikleri yalnız Sipariş tutarı ve Sipariş sayısı.
  - Testler: `tests/insights.test.ts` kurulum testi dört adıma ve `next`'e göre yeniden yazıldı; `tests/cockpit.test.ts` 1 yeni render testi; demo E2E kapalı satır, Sıradaki → Nakit, adımların açılması, metrikler, 0 madde yok (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Genel bakış sadeleştirme (#85)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #90 (#84), #83, #82, #81, #80, #79, #78, #77, #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-06 · #86 Stok ve tedarik · PR #92 · Yazan: Claude
- Ne değişti:
  - Ürünler ve stok üç sekmeye ayrıldı (Envanter · Stok planı · Tedarik maliyeti), sekme adreste; Tedarik maliyeti sekmesinin başında "N ilan tedarik fiyatıyla zarar ediyor · Gör".
  - Stok planı: çipler Sipariş ver · Azalıyor · Atıl · Tümü (0 olan gizli), varsayılan Sipariş ver; sıra acil iş önce; atılda tedarik düğmesi yok.
  - Tedarik fiyatı ve süresi tek "Tedarik bilgisi" penceresinde; fiziki kartta seyrek işler "Diğer" menüsünde. Doğrudan satış'tan fiziki envanter listesi kalktı.
  - Testler: `tests/insights.test.ts` 2 yeni test (sıra, süzgeç sayıları ve varsayılan, aynı SKU'nun iki kanaldaki satışı; tedarik bilgisi doğrulaması), `tests/views.test.ts` 1 yeni test (sekme adresi); demo E2E sekmeler, birlikte fiyat + süre kaydı, Doğrudan satış bağlantısı, Tedarik maliyeti özeti (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Stok ve tedarik (#86)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #91 (#85), #90 (#84), #83 … #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli. Fiyat ve süre aynı anda değişince iki ayrı kayıt yapılır; ikincisi başarısızsa ilki kalır (pencere bunu yazar).

## 2026-12-06 · #87 Dönemler, Kanallar, İadeler sadeleştirme · PR #93 · Yazan: Claude
- Ne değişti:
  - Dönemler "Bu dönem / Önceki dönem"; özet 4 ölçü (Net satış, Net kâr, Marj, Net adet), sipariş ve maliyet kalemleri "Maliyet dökümü" açılırında; iki rozet yerine tek rozet.
  - Kanallar ve İadeler'de hücre altı kapsam notları kalktı; "Tam geçmiş" yalnız eksikse görünür. Telefonda Kanallar kanal kartı 5, ürün kartı 2, İadeler kartı 3 alan.
  - Testler: demo E2E ölçü ve döküm, başlıklar, tek rozet, hücre notu yok, telefon/masaüstü görünen alanlar (1280 ve 360 px). Hesap kodu değişmediği için yeni birim testi yok.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Dönemler, Kanallar ve İadeler sadeleştirme (#87)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #92 (#86), #91, #90, #83 … #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-06 · #88 Nakit, İşletme, Satış satırları sadeleştirme · PR #94 · Yazan: Claude
- Ne değişti:
  - Nakit: haftalık tahmin vadelerden önce; eksik vade tek satır uyarı + "Vade gir"; vade tablosu kapalı açılırda; tek mağazalı haftada kırılım yok; boş haftalar gruplu (demo: 4 Oca – 24 Oca).
  - İşletme: kâr satırı notu kalktı, "Reklam / satış", gider satırı Tür · Hedef · Tutar, satıra dokunmak düzenler, Sil pencerede onaylı.
  - Satış satırları: tek kapsam uyarısı ve "Mağaza verilerini yenile", açıklama "Nasıl hesaplanır?" içinde, telefon kartında kapalıyken "… eksik · Tamamla".
  - Testler: `tests/insights.test.ts` 1 yeni test (boş hafta gruplama: baş, orta, son, tek boş, hiç boş yok); demo E2E Nakit sırası/kırılım/gruplar, vade girme ve açılırdan düzenleme, İşletme gider satırı ve onaylı silme, Satış satırları kartından Tamamla (1280 ve 360 px).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Nakit, İşletme ve Satış satırları sadeleştirme (#88)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #93 (#87), #92, #91, #90, #83 … #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli.

## 2026-12-06 · #89 Adlar ve telefon gezinmesi · PR #95 · Yazan: Claude
- Ne değişti:
  - Adlar: "Ürün kârlılığı" → Fiyat ve maliyet planı (toplam: Planlanan kâr); Yönetim raporu "Kârlılık" → Gerçekleşen kâr. Adresler (`#karlilik`, `#yonetim/karlilik`) aynı.
  - Simülasyon: yer tutucular kalktı; hazır düğmeler %5 indirim · Kargo +₺10,00 · Komisyon +1 puan · Sıfırla.
  - Telefon (640 px altı): sabit alt çubuk Özet · Siparişler · Ürünler · Rapor · Diğer; yan menü sekmeleri ve sayfa açıklaması gizli; Gerçekleşen kâr sipariş listesi kapalı kartlar (sipariş no · tutar · net kâr), dokununca açılır.
  - Testler: `tests/views.test.ts` görünüm adları güncellendi; demo E2E alt çubuk, Diğer menüsü, Escape, Rapor/Bağlantılar gezinmesi, kapalı sipariş kartı, simülasyon hazır düğmeleri (1280 ve 360 px); panel E2E 360 px alt çubuk gezinmesi ve 1280 px'te alt çubuk yokluğu.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Adlar ve telefon gezinmesi (#89)".
- Şema: Değişiklik yok
- Dikkat / açık kalan: #94 (#88), #93, #92, #91, #90, #83 … #76 ve #60–#67 üzerine kuruludur; sırayla birleştirilmeli. Gerçek telefonda (iOS güvenli alan, ekran klavyesi açıkken alt çubuk) elle denenmedi.
## 2026-12-10 · #52 PR #60 inceleme düzeltmesi: geçmiş sınırı ve son aktarım kapsamı · PR #60 · Yazan: Claude
- Ne değişti:
  - `mergeHistory` (`lib/commerce/history-store.ts`): arşiv ve son aktarım önce tekilleştirilip sıralanır, 5.000 sınırı ve `partial` sonra uygulanır (5.000 arşiv + 1 yeni → 5.000 paket, yeni paket korunur, partial).
  - Her bağlı mağazanın son aktarımı yanıtta bir kapsam penceresi olarak döner; migration sonrası ilk yenilemeden önce son 14 gün "Geçmiş yok" sayılmaz. Kısmi aktarım kapsamı "sınırlı" işaretler.
  - Testler: `tests/history.test.ts` (yeni, 4 test); `tests/panel-api.mjs` pencere sayısı 2 kayıtlı + 2 son aktarım.
- Şema: Değişiklik yok
- Dikkat / açık kalan: Yanıt sözleşmesine yeni alan eklenmedi; `windows` dizisi son aktarım pencerelerini de içerir. Üst dallar (#61, #62, #66, #82) bu kapsamı kullanır.

## 2026-12-10 · #53 PR #61 inceleme düzeltmesi: doğrulanamayan satış yokluğu Atıl sayılmaz · PR #61 · Yazan: Claude
- Ne değişti:
  - `stockCoverage` geçmiş okumasının `partial` bilgisini alır ve `limited` (yalnız kısmi aktarımla kapsanan gün), `partial` (5.000 paket sınırı) döndürür. Gün boşluğu, kısmi aktarım veya kesik okumada satışsız ürün "Veri yetersiz" olur; Atıl sayısına ve bağlı sermayeye girmez. Stok ekranı nedeni yazar.
  - Kokpit aynı `stockCoverage` sonucunu kullandığı için sayıları da aynı kurala uyar.
  - Testler: `tests/insights.test.ts` 1 yeni test (tam kapsam, kesik okuma, kısmi aktarım, gün boşluğu; aynı SKU iki kanalda).
## 2026-12-10 · #52 PR #60 ikinci inceleme: sipariş kapsamı bayrağı · PR #60 · Yazan: Claude
- Ne değişti:
  - `ordersPartial` (`lib/commerce/history-store.ts`): aktarımın sipariş kapsamı genel `partial` veya `stockOrdersPartial` ise kısmidir (ör. n11'de tarihi olmayan paket atlandı). Arşive yazılan pencere ve yanıta eklenen son aktarım penceresi bu tek kuralı kullanır; bayrağı olmayan eski anlık görüntülerde yalnız `partial`.
  - Testler: `tests/history.test.ts` — `partial:false, stockOrdersPartial:true` için arşiv penceresi SQL'i (partial=1), son aktarım penceresi ve kapsam sınırlı; eski anlık görüntü uyumu. 5.000 sınırı ve tekilleştirme testleri korunur.
- Şema: Değişiklik yok

## 2026-12-10 · #54 PR #62 inceleme düzeltmesi: geçmişi olmayan ay satışsız ay sayılmaz · PR #62 · Yazan: Claude
- Ne değişti:
  - `businessMonth` ayın mağaza-gün kapsamını (`periodCoverage`) ve okuma sınırını alır. Hiç kapsamı olmayan ayda net kâr bilinmiyor (giderler listelenir); kısmi kapsam ve 5.000 paket sınırı İşletme ekranında yazılır.
  - Testler: `tests/insights.test.ts` 1 yeni test (geçmişi olmayan ay, tam kapsamlı satışsız ay, yarı kapsamlı ay + okuma sınırı).
- Şema: Değişiklik yok

## 2026-12-10 · #58 PR #66 inceleme düzeltmesi: nakit tahmininde eksik sipariş geçmişi · PR #66 · Yazan: Claude
- Ne değişti:
  - `cashForecast` aktarım pencerelerini alır; vadesi girilmiş her mağaza için haftaya ödemesi düşecek sipariş günlerini (bugüne kadar) geçmişle karşılaştırır. Eksik veya kısmi kapsamlı hafta `missing` taşır, toplam `incomplete`.
  - Nakit ekranı: üstte "N haftanın tahsilatı eksik olabilir" uyarısı; hafta satırında "Eksik olabilir" rozeti ve mağaza bazında okunamayan sipariş günü. Kapsamsız hafta kesin sıfır gibi sunulmaz.
  - Testler: `tests/insights.test.ts` 1 yeni test (60 gün vade + 14 günlük aktarım, 7 gün vade tam kapsam, 90 günlük geçmiş, pencere yok, kısmi aktarım).
- Şema: Değişiklik yok

## 2026-12-10 · #69 PR #77 inceleme düzeltmesi: seçili para birimi korunur · PR #77 · Yazan: Claude
- Ne değişti:
  - `scopeCurrencies` (`app/management/views.ts`): seçili birim veride olmasa da korunur ve seçeneklere eklenir; Dönemler, Kanallar, İadeler, İşletme ve Nakit bunu kullanır. O birimde satır yoksa boş sonuç ve "Seçili dönemde USD satırı yok" notu; TRY'ye veya ilk birime düşülmez.
  - Testler: `tests/views.test.ts` 1 yeni test; demo E2E İadeler Geçen ay + `?para=USD` (1280 ve 360 px).
- Şema: Değişiklik yok

## 2026-12-10 · #70 PR #78 inceleme düzeltmesi: planlı gider tek kez gerçekleşir · PR #78 · Yazan: Claude
- Ne değişti:
  - "Gerçekleşti olarak kaydet" her tıklamada rastgele UUID yerine `realizedExpenseId(kaynak, ay)` ile kaynak ve aydan türetilen sabit UUID kullanır; kullanıcı ayrımı sunucuda `(owner, id)` anahtarıyla korunur.
  - `saveExpense`: revizyonsuz eklemede kayıt çakışırsa yeniden okunur; alanlar aynıysa ikinci istek de başarılıdır (eşzamanlı veya yeniden gönderim), farklıysa 409.
  - Testler: `tests/insights.test.ts` kimlik testi (aynı kaynak+ay aynı, başka ay/kaynak farklı, komut şeması kabul eder); `tests/panel-api.mjs` iki eşzamanlı gerçekleşme + yeniden gönderim tek gider bırakır, başka kullanıcıya yazılmaz.
- Şema: Değişiklik yok

## 2026-12-10 · #71 PR #79 inceleme düzeltmesi: belirsiz hızlı ürüne öneri yok, tutar kuruşta · PR #79 · Yazan: Claude
- Ne değişti:
  - `stockCoverage`: penceresinde net adedi belirsiz satır olan SKU'ya (bilinen adet pozitif olsa da) kesin sipariş önerisi üretilmez; özet `unknownRate` ile sayılır ve Stok yeterliliğinde "net adedi belirsiz satış var, öneri hesaplanmadı" yazılır.
  - Öneri tutarı ve toplamı `bigint` kuruş; ekranda atıl stokla aynı `minorText` biçimi. Güvenli tamsayı sınırını aşan tutar kaybolmaz.
  - Testler: `tests/insights.test.ts` karma (iki kanal bilinen + belirsiz satır) ve büyük tutar regresyonu; mevcut #71 testi bigint'e uyarlandı.
- Şema: Değişiklik yok

## 2026-12-10 · #72 PR #80 inceleme düzeltmesi: atıl stok uyarısı kesin kuruş · PR #80 · Yazan: Claude
- Ne değişti:
  - `todoRules`: atıl stok ve sipariş önerisi maddeleri Stok yeterliliğindeki `bigint` kuruşu olduğu gibi taşır (`Number` dönüşümü kaldırıldı).
  - Kokpit notları stok ekranıyla aynı `minorText` biçimleyicisini kullanır; iki görünüm büyük tutarda da aynı metni yazar.
  - Testler: `tests/insights.test.ts` 999.999.999 adet × 999.999.999 kuruş regresyonu (999.999.998.000.000.001 kuruş, iki görünümde aynı metin); #72 testi bigint'e uyarlandı.
- Şema: Değişiklik yok

## 2026-12-10 · #74 PR #82 inceleme düzeltmesi: "Tamamla" yalnız ulaşabildiği satırlara · PR #82 · Yazan: Claude
- Ne değişti:
  - `lineReach` (`lib/commerce/insights.ts`): görünüm kapsamındaki eksik gider satırlarını Satış satırlarında açılabilen (son mağaza aktarımı + doğrudan satış) ve arşivde kalan eski satırlar olarak ayırır. Yönetim raporu Satış satırlarındaki eksik satır anahtarlarını görünümlere verir.
  - Veri tamlığı rozeti: ulaşılabilir satır yoksa "Tamamla" gösterilmez; karma dönemde "Tamamla (N satır)"; eski satırlar için "N satır son mağaza aktarımından (14 gün) eski; Satış satırlarında listelenmediği için buradan tamamlanamaz". Görünüm kapsamı (dönem, para birimi) korunur. Dönemler, Kanallar, İşletme ve Nakit.
  - Testler: yeni `tests/completeness.test.ts` (eksikleri yalnız arşivde olan dönem, karma dönem, yalnız son aktarım, başka para birimi; rozet HTML'i).
- Şema: Değişiklik yok

## 2026-12-10 · #84 PR #90 inceleme düzeltmesi: Sipariş ver = Sipariş zamanı, aciliyet korunur · PR #90 · Yazan: Claude
- Ne değişti:
  - `stockCoverage`: sipariş önerisi olan her ürünün durumu "Sipariş zamanı" (`order`); "Sipariş ver" süzgeciyle aynı kural (`reorder !== null`). Yeni `level` alanı aciliyeti (Tükendi / Kritik / Az / Yeterli) korur; Tükendi, Kritik ve Az sayıları ve süzgeçleri aciliyete göre bu ürünleri de içerir; sıra aciliyete göredir.
  - Stok yeterliliği: Durum sütununda "Sipariş zamanı" yanında aciliyet rozeti (ör. "Kritik").
  - Testler: `tests/insights.test.ts` yorumdaki Kritik örnek (60 adet / 30 gün, iki kanal, stok 10, tedarik 10 → öneri 24), Tükendi öneri, önerisiz tükenen, önerisi olan Yeterli; Sipariş ver = Sipariş zamanı; Az öneri `level` ile.
- Şema: Değişiklik yok

## 2026-12-10 · #86 PR #92 inceleme düzeltmesi: tedarik penceresi açılış revizyonuyla yazar · PR #92 · Yazan: Claude
- Ne değişti:
  - Tedarik bilgisi penceresi açılış revizyonunu ve değerlerini taşır (`SupplyBase`). `writeSupply` ilk yazmada açılış revizyonunu, ikinci yazmada ilk yanıtın yeni revizyonunu kullanır; panelin en yeni kart revizyonu kullanılmaz. Araya başka oturumun değişikliği girerse sunucu 409 verir, değişiklik ezilmez.
  - İkinci adım başarısızsa pencere ilk adımın sonucunu (yeni revizyon, kaydedilen fiyat) tutar; yeniden denemede yalnız kalan adım gönderilir.
  - `saveSupply` (pano) tek komut kaydedip yeni revizyonu döndürür.
  - Testler: `tests/insights.test.ts` dış güncelleme (açılış revizyonu → 409, dış değer korunur), ikinci adım kesilip yeniden denenmesi, iki adım arasında dış güncelleme.
- Şema: Değişiklik yok
- Ek (aynı inceleme): "eski satır" artık Satış satırları tablosunda hiç bulunmayan satırdır (tablonun bütün anahtarları); geçmiş ve tablo farklı gider/komisyon kaydıyla yüklense de son 14 gündeki satır "eski" yazılmaz.

## 2026-12-10 · #74 PR #82 ikinci inceleme: Nakit rozeti ve Tamamla aynı satırlar · PR #82 · Yazan: Claude
- Ne değişti:
  - `cashForecast` tahsilatı hesaplanamayan, ödeme günü pencereye düşen satırların kimliklerini taşır (`unknown.keys`). Nakit rozeti ve "Tamamla" bu kümeyi kullanır; ödemesi geçmiş veya yalnız alış maliyeti eksik satır sırf geriye bakış aralığında olduğu için sayılmaz.
  - `keyReach`: kümeden Satış satırlarında eksik gider süzgecine giren (düzeltilebilir) satırlar ve tabloda olmayan (arşiv) satırlar. "Tamamla" Satış satırlarını yalnız bu kimliklerle açar (`SalesLinesInitial.keys`); listede "… N satır gösteriliyor · Süzgeci kaldır" notu.
  - Testler: `tests/insights.test.ts` 5 ve 30 gün vadeli iki mağaza regresyonu; #58 testi `keys` alanına uyarlandı; `tests/completeness.test.ts` Satış satırlarının yalnız verilen kimlikleri gösterdiği render testi. Yalnız arşivdeki satırların açıklaması korunur.
- Şema: Değişiklik yok

## 2026-12-10 · #86 PR #92 ikinci inceleme: ilk yazmanın gerçek revizyonu · PR #92 · Yazan: Claude
- Ne değişti:
  - `setReplacementCost` ve `setLeadTime` kendi `UPDATE … RETURNING` revizyonunu döner; `/api/direct-sales` bu değeri yanıtta ayrı `revision` alanıyla verir (panel ve diğer komutların yanıtı değişmez). Statik demo arka ucu aynı alanı döner.
  - İstemci (`writtenRevision`) revizyonu yanıttaki panelden değil bu alandan alır; alan yoksa hata verir.
  - Testler: `tests/insights.test.ts` ilk yazma r1, panel okumasından önce dış süre 15 gün (r2): ikinci yazma r1 ile 409, 15 gün korunur; tekrar denemede fiyat yeniden yazılmaz. `tests/panel-api.mjs` iki yazmada dönen revizyon kaydın revizyonudur.
- Şema: Değişiklik yok

## 2026-12-10 · #87 PR #93 inceleme: Dönemler rozeti birleşimin benzersiz satırları · PR #93 · Yazan: Claude
- Ne değişti:
  - `unionCompleteness`: iki dönemin birleşimindeki benzersiz satırlardan rozetin bilinen/toplam sayısı ve eksik gider kimlikleri; ayrık dönemlerde aradaki günler alınmaz, örtüşen dönemde satır bir kez sayılır. İki sütunlu karşılaştırma ve tek rozet korunur.
  - "Tamamla" Satış satırlarını bu kimliklerle açar (`keys`); `sumReach` kaldırıldı. `keyReach` (#82) ile düzeltilebilir ve arşivdeki eski satırlar ayrılır.
  - Testler: `tests/completeness.test.ts` ayrık (1–4 Kasım / 1–4 Aralık) ve örtüşen (10–30 Kasım / 20 Kasım–4 Aralık) özel tarih senaryoları.
- Şema: Değişiklik yok

## 2026-12-10 · 2. inceleme turu: yığın taşıma ve squash ön denemesi · PR #60–#95 · Yazan: Claude
- Ne değişti:
  - #60, #82, #92, #93 düzeltmeleri kendi dallarında yapıldı (girdileri yukarıda). Yığın sırasıyla `git merge` ile #95'e kadar taşındı; zorla push ve rebase yok.
  - #94'e taşırken korunanlar: İşletme geçmiş uyarısı (`uncovered`), Nakit'te eksik haftaların boş haftalarla gruplanmaması (`groupCashWeeks`), Nakit "Tamamla" satır kimlikleri.
- Squash ön denemesi (yalnız yerel; GitHub'da birleştirme, taban değişikliği yok):
  - Bütün PR'ların tabanı `main`. #60 squash edildikten sonra #61 olduğu gibi squash edilirse 5 dosyada çakışıyor: `app/management/history-data.ts`, `app/management/insights.css`, `demo/demo-backend.ts`, `lib/commerce/insights.ts`, `tests/insights.test.ts`. Sonrakiler de aynı biçimde (#62'de 11 … #95'te 11 dosya) çakışıyor.
  - Neden: squash commit'i dalın atası değildir; 3 yollu birleşmede taban eski `main` olur. Sonraki dalın aynı satırları yeniden değiştirmesi çakışma sayılır.
  - Çözüm denendi ve 22 PR'ın tamamında temiz çıktı:
    - Önceki PR'ın gerçek squash SHA'sı `S` oluşunca sıradaki dalda `git merge -s ours S` yapılır.
    - Bu güvenlidir, çünkü dal önceki PR'ın başını zaten içerir (atalık 22/22 doğrulandı).
    - Normal push ile push'lanır, ardından squash edilir.
    - Her adımda `main` ağacı PR başının ağacıyla birebir aynı çıktı.
  - **Güvenlik koşulu:** `-s ours S` yalnız `S`'nin ağacı önceki PR başının ağacına eşitse doğrudur. Yani `S`'den önce `main`'e başka değişiklik girmemiş olmalı. Aksi hâlde o değişiklikler sessizce düşer ve sonradan yapılan `git merge origin/main` onları geri getirmez, çünkü `S` artık atadır.
  - Her adımdan önce şunu çalıştırın: `git diff --quiet S <önceki PR head SHA> && echo uygun`. Çıktı yoksa `-s ours` kullanılmaz; normal `git merge origin/main` yapılır ve çakışmalar dalın kendi değişiklikleri korunarak elle çözülür.
  - `S`'den **sonra** `main`'e giren commit'ler için `-s ours S` ardından normal `git merge origin/main` doğrudur.
  - **Birleştirme sırası:** önce yığın (#60 → … → #95), en son #97.
    - #97 `main`'e tek başına temiz.
    - Yığından sonra yalnız `package.json` `"test"` satırında çakışır: yığının listesi korunur, sonuna `tests/claude-plugins.test.ts` eklenir.
    - #97 yığından önce birleştirilmemeli. Yoksa her adımda yukarıdaki koşul bozulur. Bu sıra yerelde denenmedi.
- Şema: Değişiklik yok

## 2026-12-10 · #96 PR #97 main ile güncelleme ve güncel kabul ölçütü · PR #97 · Yazan: Claude
- Ne değişti:
  - Uygulama yığını main'e squash edildikten sonra (`12ada84`) dal `git merge origin/main` ile güncellendi; zorla push yok.
  - `package.json`: main'in test listesi korundu, sonuna `tests/claude-plugins.test.ts` eklendi; `claude:plugins` komutu korundu.
  - `MIMARI.md` ve bu günlük: iki taraftaki bütün girdiler korundu (satır kaybı yok, denetlendi).
  - Kabul ölçütü Orhan kararıyla güncellendi: temiz klonda bir kez `npm run claude:plugins` → beş eklenti proje kapsamında etkin. `MIMARI.md`'ye işlendi.
- Şema: Değişiklik yok

## 2026-12-10 · #98 Ürünler ve stok → Satış fiyatları · PR #99 · Yazan: Claude
- Ne değişti:
  - Yeni alt sekme `#urunler/satis-fiyatlari`. Fiziki kart başına bir satır: fiziki adet, düzenlenebilir KDV dahil satış fiyatı, en düşük doğrulanmış kargo dahil piyasa fiyatı. Arama ve sayfalama; telefonda etiketli kart.
  - `set-price` komutu: revizyonlu, `UPDATE … RETURNING` revizyonu döner. Stok senkronu, adet, ilan fiyatı ve eski satışlar değişmez. Yeni fiziki satışta varsayılan fiyat olur.
  - `market_checks` özeti ve `/api/market` genişletmesi:
    - `GET` toplu okuma (sağlayıcısız);
    - `POST {productId}` satır yenilemesi;
    - Kendi ürünüm araması kartın kendi sorgusuysa aynı kayda yazılır.
  - Özet sunucuda hesaplanır. Geciken eski yanıt yeniyi ezmez; sağlayıcı hatası önceki sonucu silmez.
  - Statik demo aynı akışı bellekte, örnek tekliflerle gösterir.
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Satış fiyatları (#98)".
- Şema: `drizzle/0014_market_checks.sql` (yeni tablo).
- Dikkat / açık kalan:
  - Canlı D1'e migration 0014 uygulanmalı (operatör).
  - Gerçek SerpApi ile canlı doğrulama yapılmadı.
  - Tedarik maliyeti sekmesindeki not kart fiyatını "KDV hariç" diye anıyor; bu issue kart fiyatını KDV dahil kabul ediyor. Kapsam dışı, ayrıca değerlendirilmeli.

## 2026-12-10 · #98 inceleme düzeltmesi (5 bulgu) · PR #99 · Yazan: Claude
- Ne değişti:
  - Piyasa özeti (4873690762): en düşük toplam yalnız fiziki kartla aynı paket adedi, kapasite, durum ve ölçüdeki tekliflerden seçilir (`sameCardVariant`). Tekli kartta yalnız aynı barkodlu altılı set gelirse "Doğrulanmış teklif yok"; daha ucuz set + tekli teklifte tekli teklifin fiyatı, satıcısı ve bağlantısı. `listingLink` ve Piyasa Analizi değişmedi.
  - Kişisel veri (4873690780): ham sorgu özetten ve tablodan çıkarıldı. Satıcı adı `safeSeller`, bağlantı `safeOfferLink` ile arındırılır (yalnız HTTPS kökü + ürün yolu; ürünü tanımlamayan bağlantı saklanmaz).
  - Geciken toplu piyasa okuması (4873690788) satır bazında birleşir. Bu açılışta yenilenen satırın sonucu korunur; `checkedAt` sağlayıcı zamanı olabildiğinden sıralamada kullanılmaz.
  - 409 çakışma uyarısı (4873690793) satır kimliğiyle üst bileşende tutulur; güncel fiyat yüklenince de görünür.
  - Geciken stok okuması (4873690805): doğrudan satış verisi damgayla uygulanır; kayıttan önce başlamış okuma kaydedilen fiyatı geri almaz.
- Şema: `drizzle/0014_market_checks.sql` `query` sütunu olmadan drizzle-kit ile yeniden üretildi. 0014 birleşmemiş ve canlıya uygulanmamıştı. 0013 ve öncesi, snapshot'ları ve önceki günlük girdileri değişmedi.
- Dikkat / açık kalan:
  - Eski 0014'ü uygulamış yerel D1 kopyaları yeniden oluşturulmalı. Canlı D1'de `d1_migrations` içinde 0014 olmadığı doğrulanmalı.
  - Çok adetli kartta tekli teklifler sayılmaz: sonuç "Doğrulanmış teklif yok" olabilir.
  - KDV esası (Tedarik maliyeti) Orhan'ın kapsam kararını bekliyor.

## 2026-12-10 · #98 inceleme düzeltmesi, 2. tur (3 bulgu) · PR #99 · Yazan: Claude
- Ne değişti:
  - Kart ölçüsü (4874391211): kartta yazan ölçü teklifte tek ve eşdeğer değerle (500 ml = 0,5 L) yazılmalı. Ölçüsüz, farklı veya çelişkili teklif sayılmaz.
  - Varyant referansı (4874391227): `compareOffers` isteğe bağlı kart referansı alır. Özet, teklifleri kartın paket, kapasite, durum ve ölçüsüyle yeniden karşılaştırır. Çoğunluk 55 inç olsa da 43 inç kart ₺749'u, altılı kart doğrulanmış altılı teklifi bulur. Genel Piyasa Analizi değişmedi; satır yenilemesi ve Kendi ürünüm aynı kuralı kullanır.
  - Kişisel veri (4874391234): `safeSeller` fiziki adres ve iletişim bölümlerini atar, görünen adı korur. `safeOfferLink` iletişim, profil veya hesap bölümü ya da telefon içeren yolu saklamaz.
- Şema: Değişiklik yok (0014 bu turda değişmedi).
- Dikkat / açık kalan:
  - Ad ile adres aynı bölümde (ayraçsız) yazılmışsa bölüm bütünüyle atılır; satıcı "Satıcı adı yok" görünebilir.
  - Kartın adında ölçü yazmıyorsa ölçü denetlenmez (barkod/model doğrulaması geçerli).

## 2026-12-10 · #98 inceleme düzeltmesi, 3. tur (2 bulgu) · PR #99 · Yazan: Claude
- Ne değişti:
  - Çelişen ölçü (4874559289): kartın adında yazmayan varyant ölçüsü tekliflerde çelişiyorsa sayısal özet üretilmez. "Televizyon T500" + 55 inç ₺800/₺830 + 43 inç ₺599 → "Doğrulanmış teklif yok". "Televizyon T500 43 inç" → ₺599, satıcı ve bağlantı. Genel Piyasa Analizi değişmedi (55 inç, ₺800).
  - Türkçe harf (4874559305): adres, iletişim ve yol sözcükleri `plainText` ile karşılaştırılır. "ATATÜRK MAHALLESİ, İSMET İNÖNÜ CADDESİ, DAİRE 4" atılır, "Örnek Mağaza" kalır. URL kodlu `/İLETİŞİM` yolu saklanmaz.
- Şema: Değişiklik yok.
- Dikkat / açık kalan: Ölçüsüz kartta teklifler tek ölçüde birleşiyorsa (ör. hepsi 55 inç) o ölçü kabul edilir.

## 2026-12-10 · #98 ölçü karşılaştırması düzeltmesi · PR #99 · Yazan: ChatGPT
- Kartın bilinen paket adedi, kapasitesi, ürün durumu ve ölçüleri doğrulanmadan teklif, kartta eksik olan varyant ölçüsünü belirlemek için kullanılmaz. Ölçüsü yazılmamış tekli termos kartında farklı boydaki altılı set, ₺749'luk tekli teklifi elemez.
- Ekran boyutu varyant ölçüsü olduğunda, boyutu yazılmamış teklif en düşük özet fiyatına alınmaz. Uygun teklifler farklı ekran boyutlarına işaret ediyorsa ölçüsüz kartta doğrulanmış fiyat oluşmaz. Genel Piyasa Analizi aynı referans kuralını kullanır.
- Şema değişikliği yok.

## 2026-12-11 · #100 Excel'den fiziki stok yükleme ve Satış fiyatları toplu piyasa işlemleri · PR #101 · Yazan: Claude
- Ne değişti:
  - Envanter → Fiziki envanter: **Excel'den stok yükle**. Tarayıcıda üretilen .xlsx şablonu (mevcut kartlar ve adetleri), bağımlılıksız .xlsx okuyucu (`lib/commerce/xlsx.ts`), satır numaralı önizleme (yeni kart, adet değişecek, değişmeyen, hatalı) ve onayla 20 satırlık parçalarla `import-stock`. Adet mutlak sayım; mevcut kartın fiyatı, maliyeti ve dosyada olmayan kart değişmez. Yazılan satır varsa SKU stok eşitlemesi tetiklenir, sonuç penceresi mağaza bazında eşitleme durumunu gösterir.
  - Satış fiyatları: **Tümünü yenile** (bütün fiziki kartlar sırayla, ilerleme, başarısız/kota/durdur, fiyata yazmaz), **Piyasa fiyatına eşitle** (`match-market`; sunucu tutarı kayıtlı `found` kontrolle tek UPDATE'te denetler, değişen teklif veya revizyonda 409 ve yeniden onay) ve kapalı **Teklif detayları** (aynı kontrolün doğrulanmış teklifleri, kargo dahil toplam artan; bağlantı yalnız açıkken).
  - `market_checks.offers` sütunu; `marketCheckOf` detayları özetle aynı kümeden yazar, `storedOffers` okurken yeniden denetler. Özet hücresindeki "Teklif" bağlantısı detaylara taşındı.
  - Statik demo aynı ekranlar ve kurallarla bellekte; yükleme sonrası örnek ilanlar eşitlenir. Demo yayın kapısına .xlsx şablonunun Office Open XML ad alanları eklendi (istek yapılmaz).
- Mimari kararlar / yeni kurallar: `MIMARI.md` → "Excel'den stok yükleme ve Satış fiyatları toplu işlemleri (#100)". Yeniden denemede sayım tekrarı, planın istemcide ürettiği `next` revizyonuyla önlenir (yeni tablo yok).
- Şema: `drizzle/0015_market_offers.sql` (`ALTER TABLE market_checks ADD offers text`). drizzle-kit bu oturumda kurulamadığı için SQL ve `0015_snapshot.json` 0014'ten elle üretildi; `npm run db:generate` ile fark çıkmadığı doğrulanmalı.
- Dikkat / açık kalan:
  - Canlı D1'e migration 0015 uygulanmalı (operatör). Uygulanmadan yeni kod `offers` sütununa yazamaz.
  - Bu oturumda npm kayıt defterine erişim yoktu: `npx tsc --noEmit`, `npm run build`, `npm run test:api` ve vite derlemeli `npm run test:demo-e2e` çalıştırılamadı. Birim testleri paylaşılan paketlerle (`drizzle-orm` hariç) çalıştı; demo e2e esbuild derlemesiyle yerelde 563/563 geçti (ayrıntı PR'da).
  - Gerçek SerpApi ve gerçek mağaza eşitlemesiyle canlı doğrulama yapılmadı.

## 2026-12-11 · #100 inceleme düzeltmesi (3 bulgu) · PR #101 · Yazan: Claude
- Ne değişti:
  - Barkod çakışması (4886598593): Excel'den yeni kart tek `INSERT … SELECT … WHERE barkod boş OR NOT EXISTS (aynı sahipte aynı barkod)` ile açılır. Önizlemeden sonra barkod başka SKU'ya bağlandıysa kart açılmaz, satır "Barkod … (SKU X) kullanılmaya başlandı" çakışmasıyla döner. Aynı planın tekrarı başarılı satırı `repeated` döndürür. Başka kullanıcının barkodu engel değildir. Demo aynı kuralla çalışır.
  - Kontrol kimliği (4886598605): `MarketCheck.checkRevision` = `market_checks.started_at` (her yazmada kesin artar). `match-market` artık `check` alanı ister; UPDATE kart revizyonu, kontrol kimliği ve toplamı birlikte denetler. Aynı toplamlı yeni teklif (A ₺735 ücretsiz → B ₺715 + ₺20) eski onaya 409 verir; pencere "Piyasa kontrolü yenilendi" uyarısıyla yeniden onay ister.
  - 409 sonrası özet (4886598620): `refreshed` kümesi yerine istek damgalı `CheckBook` (`mergeRead`, `mergeRow`). Her okuma ve satır yenilemesi başlarken damga alır; kartın özeti yalnız onu getiren istekten sonra başlamış yanıtla değişir. Açılışta geciken GET yeni satır sonucunu ezmez; çakışmadan sonra başlayan GET, kart tekli veya toplu yenilenmiş olsa da güncel özeti getirir. Doğrulanmış teklif kalmadıysa eşitleme kapanır.
- Şema: Değişiklik yok (kontrol kimliği mevcut `started_at`).
- Dikkat / açık kalan: npm kayıt defterine erişim yine yoktu. `npx tsc --noEmit`, `npm run build`, `npm run test:api`, vite derlemeli `npm run test:demo-e2e` ve `npm run db:generate` çalıştırılamadı. Yeni SQL migration'lı SQLite'ta elle doğrulandı. Demo e2e esbuild derlemesiyle 563/563.

## 2026-12-11 · #100 inceleme düzeltmesi, 2. tur (2 bulgu) · PR #101 · Yazan: Claude
- Ne değişti:
  - Özet sırası (4886739197): `CheckBook` önce sunucu kaydının kimliğine (`checkRevision`) bakar. Daha yeni kayıt, onu getiren istek ne zaman başlamış olursa olsun uygulanır; eski kayıt yeniyi ezmez. İstek başlangıç damgası yalnız kimliği olmayan özette kullanılır. B'nin toplu POST'u sürerken başka karttaki 409 sonrası GET'in okuduğu eski ₺730, POST'un ₺750'lik yeni kaydını artık ezmez.
  - Eşitleme penceresi (4886739201): `matchGate`. Kartın tekli veya toplu piyasa sorgusu sürerken Onayla kapalıdır ("Kontrol sürüyor…"). `submit` ve `confirmMatch` sorgu sürerken kayıt göndermez. Sonuç gelince yeni teklif gösterilir; değişen kontrol için yeniden onay istenir.
- Şema: Değişiklik yok.
- Doğrulama: Birim testleri, gerçek `SalePrices` bileşeniyle yerel Chromium düzeneği (iki akış; önceki head'de başarısız, yeni head'de geçti) ve esbuild derlemeli demo e2e 563/563.
- Dikkat / açık kalan: npm kayıt defterine erişim yine yoktu. `npx tsc --noEmit`, `npm run build`, `npm run test:api`, vite derlemeli `npm run test:demo-e2e` ve `npm run db:generate` çalıştırılamadı.

## 2026-12-11 · #102 Satış fiyatlarında piyasa farkı ve ürün bazlı tolerans · PR #103 · Yazan: Claude
- Ne değişti:
  - Satış fiyatları satırında piyasa toplamının altında fark (₺ ve %, yönlü), etkin aralık ve aralık dışında yüksek kontrastlı "Fiyatı gözden geçir".
  - Kart bazlı "Toleransı düzenle" (alt/üst ayrı; varsayılan −%5 / +%5; sınırlar dahil; Varsayılana dön yalnız o kart).
  - "Sadece tolerans dışındakiler (N)" filtresi aramaya uyan tüm sayfalar üzerinden.
  - Hesap `priceGap`, `priceReview`, `parsePercentBp` (`lib/commerce/profit.ts`); kalıcılık `price_tolerances`; komutlar `set-tolerance` / `reset-tolerance`; demo bellekte aynı kurallar.
- Mimari kararlar: `MIMARI.md` → "Satış fiyatlarında piyasa farkı ve ürün bazlı tolerans (#102)".
- Şema: `drizzle/0016_price_tolerances.sql` (yeni tablo). drizzle-kit kurulamadığı için SQL ve `0016_snapshot.json` elle üretildi; `npm run db:generate` ile fark çıkmadığı doğrulanmalı.
- Dikkat / açık kalan:
  - Canlı D1'e 0016 uygulanmalı (operatör).
  - npm kayıt defterine erişim yoktu: `npx tsc --noEmit`, `npm run build`, `npm run test:api`, vite derlemeli `npm run test:demo-e2e` ve `npm run db:generate` çalıştırılamadı. Birim testleri ve esbuild derlemeli demo e2e (587/587) geçti; yeni SQL migration'lı SQLite'ta elle doğrulandı.

## 2026-12-11 · #102 inceleme düzeltmesi (4887172241) · PR #103 · Yazan: Claude
- Ne değişti:
  - Tolerans penceresinin taslağı açılış anındaki özel ayara ve tolerans revizyonuna bağlı. Kart revizyonu ayrı kalır.
  - Kaydet ve Varsayılana dön komutu `toleranceAction` ile bu revizyondan üretilir. Ayar o zamandan beri değiştiyse (oluşturuldu, güncellendi, silindi) eylem engellenir; kartın yeni revizyonuna kendiliğinden geçmez.
  - Arka plan okuması başka oturumun ayarını getirirse pencere güncel ayarı gösterir, iki eylemi kapatır. "Güncel ayarı yükle" ile taslak açıkça güncel ayara taşınır, ardından kaydedilebilir.
- Şema: Değişiklik yok.
- Doğrulama:
  - Birim testleri: Kaydet/Varsayılana dön yarışı ve "özel ayar yokken başka oturum oluşturur" senaryosu.
  - Gerçek `SalePrices` bileşeniyle yerel Chromium düzeneği: önceki head'de başarısız, yeni head'de geçti.
  - Esbuild derlemeli demo e2e: 587/587.
- Dikkat / açık kalan: npm kayıt defterine erişim yine yoktu. `npx tsc --noEmit`, `npm run build`, `npm run test:api`, vite derlemeli `npm run test:demo-e2e` ve `npm run db:generate` çalıştırılamadı.

## 2026-12-12 · #104 Siparişlerde manuel fatura ve kargo, özel PDF saklama ve ortak gönderim kuyruğu · PR #105 · Yazan: Claude
- Ne değişti:
  - Sipariş detayı → **Fatura**: numara ve PDF ayrı kaydedilir, PDF açılır ve değiştirilir. Kanalın fatura adresi "Kanalın fatura bilgileri" olarak ayrı kalır.
  - **Paketler ve kargo → Panel kargo kaydı**: kanal paketi başına gönderim türü (Kargolu / Elden teslim), firma ve takip numarası. Kanal paketi yoksa panel içi paket eklenir. Doğrudan satışta "Kargolu gönderim ekle".
  - Sipariş listesinde eksik işaretleri: fatura siparişe, takip pakete bağlı. Elden teslim ve kanalın doğrulanmış takip numarası eksik sayılmaz.
  - **Ortak gönderim kuyruğu**: "Mağazaya gönderim talebi oluştur" kullanıcı, mağaza, tür, sipariş, paket ve kayıt revizyonuna bağlı tek iş açar. Yinelenen talep aynı işi döner. Yeni revizyon eski işi `superseded` yapar. Yürütücü, zamanlayıcı ve mağaza yazması yok; ekran "Kanal gönderimi henüz etkin değil" yazar.
  - Statik demo aynı ekran ve kurallarla bellekte (`fulfillment-memory.ts`); örnek PDF `blob:` olarak tarayıcıda kalır.
- Mimari kararlar: `MIMARI.md` → "Siparişlerde fatura, kargo ve ortak gönderim kuyruğu (#104)". Kararlı sipariş kimliği `orderRef`, kanal paketi `ch:`, panel paketi `pn:`. PDF değiştirme sırası `replaceFile` (önceki belge, yeni belge kayda bağlanana kadar korunur; yarım nesne `invoice_file_cleanup` listesinde kalır).
- Şema: `drizzle/0017_order_fulfillment.sql` (`order_invoices`, `order_packages`, `dispatch_jobs` + benzersiz dizin, `invoice_file_cleanup`). drizzle-kit kurulamadığı için SQL ve `0017_snapshot.json` elle üretildi; `npm run db:generate` ile fark çıkmadığı doğrulanmalı.
- Yayın: `.openai/hosting.json` `"r2": "BUCKET"` (özel kova). Demo paket kapısına `env.BUCKET` yasak ifadesi eklendi.
- Dikkat / açık kalan:
  - Canlı D1'e 0017 uygulanmalı ve üretim projesine özel R2 kovası `BUCKET` bağlanmalı (operatör). Kova genel erişime açılmamalı.
  - `invoice_file_cleanup` için zamanlanmış temizlik bu aşamada yok; yalnız hiçbir faturanın göstermediği anahtar silinmeli.
  - Mağaza bağlantısı kaldırılınca fatura/kargo kayıtları ve PDF'ler silinmez; aynı mağaza yeniden bağlanırsa görünür. Mağaza bağlı değilken PDF açılmaz.
  - npm kayıt defterine erişim yoktu: `npx tsc --noEmit`, `npm run build`, `npm run test:api` ve `npm run db:generate` çalıştırılamadı. Birim testleri 380/381 (`history.test.ts` yalnız `drizzle-orm` eksikliğiyle), demo e2e esbuild derlemesi ve yerel ikon taklidiyle 615/615.

## 2026-12-12 · #104 inceleme düzeltmesi (4 bulgu) · PR #105 · Yazan: Claude
- Ne değişti:
  - PDF yükleme istemcisi (4897655016): yanıt `Reply<FulfillmentReply>` olarak döner. Bozuk veya nesne olmayan JSON boş gövde sayılır; başarı HTTP durumundan okunur.
  - Tam PDF denetimi (4897655024): istemci ön kontrolü `pdfHeaderProblem` (boyut + ilk 1024 bayt) ve kayıt öncesi tam dosya denetimi `pdfFileProblem` (sürüm, `startxref` + `%%EOF`, konumdaki `xref`/`trailer` veya çapraz başvuru nesnesi) ayrıldı. Sunucu ve demo kaydı tam denetimi kullanır. Kesik PDF 400 alır; revizyon, kayıt ve önceki belge değişmez, depoya nesne yazılmaz.
  - Shopify gönderileri (4897655026): aktarım ilk 5 gönderiyi `Order.shipments` olarak saklar (fulfillment kimliği, takip numarası, firma). Detay canlı ayrıntıdaki gönderileri de düzenleyiciye verir. Her gönderi ayrı düzenlenir; Shopify'ın takip numarası eksik sayılmaz. Sunucu kimliği aktarımda, yoksa canlı Shopify ayrıntısında doğrular; başka siparişin veya bilinmeyen gönderi 404.
  - Sonradan gelen kanal paketi (4897655030): paketsiz siparişin panel kaydı, kanal paketi gelince "Bağlanmamış panel kaydı" olarak görünür, düzenlenir ve kaldırılır. Hiçbir kanal paketine bağlanmaz ve kanal paketinin durumunu tamamlamaz.
- Düzeltme commit'i: `169cdf8bfb046ccd5a26f8baa8162241ddedb2b1`.
- Şema: değişiklik yok (`Order.shipments` mağaza anlık görüntüsünün JSON alanıdır).
- Doğrulama:
  - Birim testleri 383/384 (`history.test.ts` yalnız `drizzle-orm` eksikliğiyle). `fulfillment.test.ts` 11/11; pdf.js ile açılabildiği doğrulanan gerçek PDF üretici kullanılır.
  - Demo e2e esbuild derlemesiyle 617/617 (kesik PDF adımı × 1280/360 px).
  - `panel-api.mjs`'e Worker+D1+R2 regresyonları eklendi: gerçek PDF → kesik PDF 4xx, aynı revizyon ve belge; iki Shopify gönderisi, canlı doğrulanan üçüncü gönderi, başka siparişin ve bilinmeyen kimlik 404; paketsiz n11 → panel takibi → kanal paketi.
- Dikkat / açık kalan:
  - npm kayıt defterine erişim yine yoktu: `npx tsc --noEmit`, `npm run build`, `npm run test:api` ve `npm run db:generate` bu oturumda çalıştırılamadı.
  - Shopify sipariş listesi sorgusuna gönderi alanı eklendi. Canlı mağazada ilk yenilemede sorgu maliyeti ve izin kontrol edilmeli.

## 2026-12-12 · #104 inceleme düzeltmesi, 2. tur (3 bulgu) · PR #105 · Yazan: Claude
- Ne değişti:
  - Canlı Shopify takibi (4897700342): aynı fulfillment kimliği aktarımda ve canlı ayrıntıda varsa canlı takip numarası ve firma esas alınır. Sonradan eklenen veya değişen takip gösterilir ve eksik sayılmaz. Elle girilmiş panel kaydı değişmez.
  - Altıncı gönderi (4897700344): Shopify aktarımı 6 gönderi ister, ilk 5'ini saklar ve fazlasını `shipmentsMore` ile işaretler. Bilinen gönderilerde eksik yoksa liste "Takip kısmen doğrulandı" gösterir; tamam izlenimi vermez. Detay canlı veriyle bütün gönderileri gösterir.
  - PDF fixture (4897700339): Worker testindeki PDF işareti ASCII'dir (Latin-1 dışı karakter PDF dizesine yazılmaz). Geri okunan baytların yüklenenle aynı olduğu doğrulanır. Doğrudan satış PDF'i, yetkisiz erişim ve paket silme adımları korundu.
- Düzeltme commit'i: `18a4643c6655b4210d9b38df051c1610cc76dd2d`.
- Şema: değişiklik yok.
- Doğrulama: birim 385/386 (`history.test.ts` yalnız `drizzle-orm` eksikliğiyle), `fulfillment.test.ts` 13/13, esbuild derlemeli demo e2e 617/617.
- Dikkat: npm kayıt defterine erişim yine yoktu. `npx tsc --noEmit`, `npm run build`, `npm run test:api` ve `npm run db:generate` bu oturumda çalıştırılamadı.

## 2026-12-12 · #106 Doğrudan satış iptali, stok geri dönüşü ve rapor düzeltmesi · PR #107 · Yazan: Claude
- Ne değişti:
  - Sipariş detayına doğrudan satışlar için **Satışı iptal et** eklendi. İptal nedeni zorunlu; iki stok seçeneğinden biri açıkça seçilir. İptal edilen satış listede **İptal edildi** olarak kalır, detayda neden, zaman, stok kararı, orijinal kalemler ve tutar görünür.
  - D1 `direct_sale_cancellations` (migration 0018): satış başına tek, atomik iptal kaydı. Aynı içerikli tekrar `repeated`, farklı içerik 409.
  - Fiziki stok: stoğa dönüşlü iptal satışın tüketimini `physicalStock` hesabından çıkarır. Bütün kalemlerin orijinal fiziki bağı aynı yazmada doğrulanır; bağ çözülemezse hiçbir kalem eklenmez (422). Stok eşitlemesi yalnız stoğa dönüşte tetiklenir.
  - Rapor: iptal edilen satış aktif ciro, KDV, maliyet, net kâr, satış adedi ve talep ölçümlerine girmez (sıfırlanmış satırlar, `reportRows` dışlaması).
  - #104 kayıtları: iptal sonrası fatura/kargo yazımı, değişikliği ve silme koşullu SQL ile reddedilir. PDF ve önceki kayıtlar sahibine açık kalır; R2 yükleme/iptal yarışında yeni nesne kayda bağlanmaz.
  - Demo aynı akışı bellekte çalıştırır.
- Mimari kararlar: `MIMARI.md` → "Doğrudan satış iptali (#106)".
- Şema: `drizzle/0018_direct_sale_cancellations.sql`. drizzle-kit kurulamadığı için SQL ve snapshot elle üretildi; `npm run db:generate` ile fark çıkmadığı doğrulanmalı.
- Doğrulama:
  - Birim 392/393 (`history.test.ts` yalnız `drizzle-orm` eksikliğiyle), yeni `sale-cancel.test.ts` 7/7.
  - Esbuild derlemeli demo e2e 633/633 (#106 adımları × 1280/360 px).
  - İptal ve stok SQL'i ile fatura/kargo kilidi SQLite'ta elle denendi (10 → 8 → 10 / 8, bağsız eski kayıt, tekrar).
- Dikkat / açık kalan:
  - npm kayıt defterine erişim yoktu: `npx tsc --noEmit`, `npm run build`, `npm run test:api` ve `npm run db:generate` çalıştırılamadı. Worker/D1/R2 senaryoları yazıldı ama koşturulmadı.
  - Canlı D1'e 0018 uygulanmalı.

## 2026-12-12 · #106 inceleme düzeltmesi (2 bulgu) · PR #107 · Yazan: Claude
- Ne değişti:
  - Tutarlı panel (4898082474): `readDirectPanel` stok, mağaza stoğu, satışlar ve iptalleri tek SQL deyiminden okur; iki ayrı sorgu kaldırıldı. Eşzamanlı iptalde yanıt yalnız (aktif, 8) veya (iptal, 10) olabilir.
  - Eşitleme durumu (4898082476): iptal edilen satışın detayında yerel iptalden ayrı "Mağaza stok eşitlemesi" bölümü eklendi.
    - Yalnız ilgili SKU'lu mağazalar ve bu iptalden sonraki çalışmalar sayılır.
    - Bekleyen veya başarısız eşitlemede yeniden deneme ve Bağlantılar bağlantısı var.
    - İptal formu bu oturumda açıksa yerinde kısa bir onay bırakır; çift tıklamanın ikinci tıklaması başka bir denetime düşmez.
- Düzeltme commit'i: `343f43c9b3be39232d44ac2388ddebbf4d72f621`.
- Şema: değişiklik yok.
- Doğrulama:
  - Birim 394/395 (`history.test.ts` yalnız `drizzle-orm` eksikliğiyle). `sale-cancel.test.ts` 9/9; eşitleme görünümü ve demoda yeniden denemenin adedi artırmadığı dahil.
  - Esbuild derlemeli demo e2e 635/635.
  - Tek SQL panel sorgusu SQLite'ta 0000–0018 migration'larıyla elle denendi.
  - `panel-api.mjs`'e eşzamanlı okuma/iptal tutarlılığı ve mağaza yazma hatası → iptal kalıcı → yeniden deneme adedi bir kez yazar regresyonları eklendi.
- Dikkat: npm kayıt defterine erişim yine yoktu. `npx tsc --noEmit`, `npm run build`, `npm run test:api` ve `npm run db:generate` bu oturumda çalıştırılamadı.

## 2026-12-12 · #106 ikinci inceleme turu (PR #107, inceleme 6312477016)

- `readDirectPanel` artık satış geçmişini tek JSON alanına toplamıyor: ürün, mağaza stoğu ve satış+iptal satırları tek D1 `batch`ında (aynı görünüm) satır bazlı okunuyor. SQLite'ta 2 MB değer sınırıyla eski toplama hata verdi, yeni sorgular 1.100 satışla geçti. `panel-api.mjs`: 2 MB'ı aşan 1.200 satışlık geçmiş + eşzamanlı iptal tutarlılığı.
- "Eşitlendi" doğrulanmış güncel adede bağlandı: geç gelen `matched` ile mağaza 8, fiziki 10 ise durum "bekliyor" ve yeniden deneme açık (birim regresyonu).
- `pending` + durmuş çalışmada "Mağaza durumunu kontrol et"; Worker testi yeniden deneme ve kontrol turlarında mağaza başına tek gönderimi doğruluyor.
- Kontroller: birim 396/397 (`history.test.ts` yalnız `drizzle-orm` eksikliğiyle), `sale-cancel.test.ts` 11/11, esbuild derlemeli demo e2e 635/635. npm kayıt defteri kapalı olduğundan `tsc`, `build`, `test:api`, `db:generate` burada çalışmadı.

## 2026-12-12 · #106 üçüncü inceleme turu (PR #107, inceleme 6312522361)

- `readDirectPanel`: parametreli `db.all(sql…)` Drizzle batch'inden çıkarıldı; üç sorgu native D1 `prepare/bind/batch` ile tek işlemde (aynı görünüm) çalışıyor, satışlar satır bazında. `db/index.ts`'e `getD1()` eklendi.
- `sale-cancel.test.ts`: `cancelSyncView` sonucu tek değişkende, `kind` ile daraltılıyor (TS2339).
- "Eşitlendi" yalnız her ilgili ilanın hem fiziki hem mağaza adedi doğrulanmış ve eşitse. Eksik/null stok, bağlı olmayan ilan, boş mağaza adedi ve başarısız stok okuması "bekliyor" + yeniden deneme; birim testi eklendi.
- Kontroller: birim 397/398 (`history.test.ts` yalnız `drizzle-orm` eksikliği), `sale-cancel.test.ts` 12/12, demo e2e (esbuild) 635/635. `tsc` yalnız kısmi (değişen dosyalarda yeni hata yok). `build`, `test:api`, `db:generate` npm kapalı olduğu için çalışmadı.

## 2026-12-12 · #106 dördüncü inceleme turu (PR #107, inceleme 6312572586)

- `sale-cancel.test.ts`: dört `cancelSyncView` çağrısı stok argümanıyla (TS2554).
- İptal ekranı "Eşitlendi" için fiziki stok ve mağaza verisinin birlikte okunup uygulanmasını istiyor (`reloadVerifiedStock`); diğer `reloadStock` tüketicileri değişmedi. Akış `lib/commerce/cancel-sync-flow.ts`'e (`reloadPanelStock`, `CancelSyncTracker`) taşındı; yeni sonuç önce "doğrulanıyor", gecikmiş stok yanıtında beklemede.
- Testler gerçek yenileme akışıyla: direct-sales 503 + channels 200 (önbellek 10/10, güncel fiziki 12) → bekliyor + yeniden deneme, sonra Eşitlendi; geciken stok yanıtı → "checking", yanıt gelince Eşitlendi.
- Kontroller: birim 399/400 (`history.test.ts` yalnız `drizzle-orm` eksikliği), `sale-cancel.test.ts` 14/14, demo e2e (esbuild) 635/635; kısmi `tsc` önceki commit'teki dört TS2554'ü yakalıyor, bu turda yok. `build`, `test:api`, `db:generate` npm kapalı olduğu için çalışmadı.

## 2026-12-12 · #106 beşinci inceleme turu (PR #107, inceleme 6312614997)

- `CancelSyncTracker`: aynı `finishedAt` ile gelen yoklama, sürmekte olan stok doğrulamasını geçersiz saymıyor; yeni istek açmadan onun sonucunu bekliyor. Yeni eşitleme sonucu yeni doğrulama başlatıyor (eski yanıt yok sayılıyor); doğrulama yokken başarısız okuma aynı sonuç için yeniden deneniyor. Yeniden deneme de aynı kuralı kullanıyor.
- Regresyonlar (`sale-cancel.test.ts`): ilk stok isteği sürerken aynı `finishedAt` ile ikinci yoklama → tek istek, ilk başarılı yanıtta Eşitlendi (eski kodda düşüyor); aynı sonuçla başarısız okumanın yeniden denenmesi; gerçekten yeni sonuçta eski başarılı/başarısız yanıtın yeni doğrulamayı ezmemesi.
- Kontroller: `npm test` 407/407, `npx tsc --noEmit`, `npm run build`, `npm run test:api`, `npm run test:demo-e2e`, `npm run db:generate` (şema değişikliği yok) geçti.

## 2026-12-12 · Panel tasarım dili (DESIGN.md)

- Depo köküne `DESIGN.md` eklendi: mevcut kimlik (mor, lime, koyu menü, Inter) korunarak adlandırılmış renkler, durum renkleri, ayrı 6 renkli grafik paleti, 8 basamaklı yazı ölçeği, 4px boşluk ölçeği, 4 köşe yuvarlaklığı, bileşen ve erişilebilirlik kuralları. Metin renkleri WCAG AA; tarif edilen çiftlerin en düşükleri `muted`/`primary-tint` 4,91:1, `rail-muted`/`rail-active` 4,92:1, `muted`/`neutral-bg` 5,00:1, `muted`/`canvas` 5,29:1 (ilk sürümdeki "en düşük 5,29:1" yalnız `muted`/`canvas` için geçerliydi). Grafik renkleri açık zeminlerde ≥3:1.
- Kurallar VoltAgent/awesome-design-md (MIT) analizlerinden: mercury, stripe, intercom, linear.app; mixpanel'den yalnız genel fikir. Marka rengi, yazı tipi veya metin kopyalanmadı.
- `CLAUDE.md`: arayüz değişikliklerinde DESIGN.md değerlerini kullanma kuralı. CSS ve bileşenler değişmedi; değerlerin taşınması ayrı işlerde.
- Kontrol: `npm test` 407/407.

## 2026-12-12 · #108 ilk inceleme turu (PR #109, inceleme 6313222039)

- Girdi sınırı: yeni `line-input` (`#85849a`) tokenı; `surface` 3,64:1, `surface-sunken` 3,47:1, `canvas` 3,38:1, `primary-tint` 3,14:1. `line-strong` (beyazda 1,42:1) yalnız süs çizgisi olarak kaldı.
- Odak halkası zemine göre: açık zeminlerde `focus` (3,13–3,37:1), `primary-tint`/`neutral-bg`/durum zeminlerinde `primary` (6,28–6,50:1), sol menüde `accent` (8,59–12,95:1).
- Grafik: bitişik dilimler arasında 2px `surface` ayraç (her seri rengiyle ≥3,38:1) veya görünür ad + değer etiketi; seri renklerinde saydamlık yasak (`chart-other` %60 → 1,94:1, %35 → 1,45:1). Karşılaştırma dönemi tam opak kesikli çizgi veya konturlu boş çubuk.
- Boşluk: tablo hücresi dikey dolgusu 12px, durum etiketi 4×8px; bileşen istisnası yok. Çizgi kalınlıkları için `stroke` listesi (1/2/3/3px) eklendi.
- Ölçümler WCAG 2.x göreli parlaklık formülüyle yapıldı. CSS, bileşen ve migration dosyaları değişmedi.

## 2026-12-12 · #110 Panel CSS uygulaması (PR #111)

- `DESIGN.md`: koyu Günlük satışlar grafiği ayrı tokenlarla (`chart-dark-*`, düz zemin, seçili gün `accent` + görünür tarih/tutar), sabit kanal renkleri ve 2px `surface` ayraç, `info` durumu, masaüstü sol menü / mobil alt menü yerleşimi, iki sütunlu göstergeler, mobil yoğunluk ve dönem seçici kuralları.
- `app/globals.css` sırasıyla: `:root`'a bütün DESIGN.md tokenları (eski `--purple`, `--lav`, `--bg`, `--lime`, `--radius` takma ad); ortak kontrollerde `line-input` sınırı (arama, seçim, alan, sipariş filtresi, dönem seçici), bağlama göre `--focus-ring` (koyu yüzeyde `accent`, nötr/tint zeminde `primary`), düğme/kart/durum etiketi tokenları (iptal nötr); Satış özetinde düz koyu grafik, kanal payı grafik paleti ve okunmayan gri metinlerin `muted`'a alınması (Son aktarım 4,37:1 → 5,29:1).
- Yatay taşma 1280/1440/360/390 px'de Satış özeti, Siparişler, Ürünler'de 0. Sayfa yüksekliği farkı en çok Siparişler 360 px'de +29 px (durum etiketi 4×8 dolgu). 32 yeni renk çifti ölçüldü, hepsi eşiği geçiyor.
- Bilinen farklar: Hepsiburada kanal payı turuncu yerine `chart-4` (Trendyol'dan ayrılıyor); grafik gradyanı kaldırıldı. Ürünler/Doğrudan satış ekranlarının kendi girdi sınırları ve yazı boyutları sonraki işte.
- Kontroller: `npm test` 407/407, `npx tsc --noEmit`, `npm run build`, `npm run test:demo-e2e` 635/635 geçti.

## 2026-12-12 · #110 inceleme turu (PR #111, inceleme 6313708584)

- Telefonda (≤640px) Son 7 gün / Son 14 gün, para birimi seçimi ve Bağlantıları yönet gerçek dokunma alanı 32–35px → 44px; dönem seçici kabı 1px iç boşluk, seçenekler arası 2px. Masaüstü değişmedi. DESIGN.md dönem seçici kuralı güncellendi.
- 360 ve 390 px'de ölçüldü (Playwright `isMobile`+`hasTouch`): dört hedef ≥44px yükseklik, merkez ve kenar ortalarında isabet, çakışma yok, yatay taşma 0; dokunmayla dönem ve para birimi filtreleri çalışıyor; klavye odağı görünür.
- Kontroller (fd3fc9e): `npm test` 407/407, `npx tsc --noEmit`, `npm run build`, `npm run test:demo-e2e` 635/635.

## 2026-12-12 · #112 Fiziki stokta hareketli ağırlıklı ortalama maliyet (PR #113)

- Hesap (`stock-ledger.ts`): toplam adet + toplam KDV hariç tutarla giriş; yeni ortalama = (kalan değer + gelen tutar) ÷ (kalan adet + gelen adet); çıkış maliyeti en yakın kuruşa (eşitlikte yukarı), son adet kalan değerin tamamı; BigInt, kanonik kuruş metni. Kabul örneği: 10/6.000 → 4 satış (2.400) → 5/4.000 (11/7.600, 690,91) → 2 satış 1.381,82, kalan 9 / 6.218,18; pazaryeri siparişinde net kâr 318,18.
- Veri (migration 0019): `stock_balances`, değişmez `stock_movements`, `stock_write_guard`. Açılış eski fiziki hesapla mutabık (maliyetli stok "Eski kayıttan açılış", maliyetsiz "Maliyet bekliyor"), tekrar çalıştırılabilir; geçiş sonrası açılmamış kart `ensureBalances` ile.
- Tek yazıcı (`stock-store.ts` + `StockPlan`): alım, kart açılışı, sayım, Excel, doğrudan satış, iptal, pazaryeri aktarımı, depoya dönüş, değer mutabakatı, kronolojik düzeltme. Bakiye + hareket + tahsis + yerel kayıt tek D1 batch'inde; koruma satırı revizyon tutmazsa bütün batch'i geri alır; `op_key` ile tekrar güvenli.
- Kurallar: doğrudan satış maliyeti sunucuda (form maliyeti yok sayılır); pazaryerinde yalnız yeni doğrulanmış adet farkı ayrı tahsis; paket değişimi/yeniden aktarım tekrar düşmez; geç tarihli çıkış incelemeye düşer ve kronolojik düzeltmeyle çözülür (kesinleşmiş tahsis değişmez); stok açığı/maliyetsiz açılış/belirsiz artı sayım "Maliyet bekliyor"; iptal/iade orijinal tahsis maliyetiyle döner; dönmeyen ürün stok kaybı.
- Rapor: Siparişler (sunucu ve doğrudan satış), Kârlılık, Satış satırları, Dönemler aynı kesin tahsisi kullanır; geçiş sonrası tahsissiz fiziki SKU eski/manuel maliyete düşmez; TRY dışı siparişte maliyet bekler. Fiziki değer ve atıl stok sermayesi kesin toplamdan.
- Arayüz: Stok ekle önizlemesi (409'da güncel önizlemeyle yeniden onay), kart alanları, stok hareketleri, değer mutabakatı, kronolojik düzeltme, sipariş detayında satılan malın maliyeti/kaynağı ve depoya dönüş; doğrudan satış formundan birim maliyet alanı kaldırıldı.
- Kontroller (517c5b4): `npm test` 424/424, `npx tsc --noEmit`, `npm run build`, `npm run test:api` (yerel D1 migration + #112 senaryoları), `npm run test:panel-e2e` 62/62, `npm run test:demo-e2e` 655/655, `npx drizzle-kit generate` (ek şema farkı yok).

## 2026-12-12 · #112 inceleme turu (PR #113, inceleme 6314405020)

- Kısmi iade (4899727141): rapor tahsisi ilk fiziki çıkış kapsamıyla böler, satıra net adedin orijinal payı düşer. 2 adet / 1.200 TL ve net 1 adet → 600 TL. Eksik paket koruması, kuruş mutabakatı ve stok kaybının tek sayılması korundu. Regresyon: Siparişler, Kârlılık, Satış satırları.
- Depoya dönüş eşzamanlılığı (4899727145): özet ve bakiye revizyonu tek D1 görünümünden okunuyor. Yazma içinde "dönen + kaybedilen ≤ çıkış" değişmezi denetleniyor. Yalnız testte açılan kancayla A okuyup bekletildi, B aynı son adedi kabul etti: tek hareket oluştu.
  - Deney: eski iki aşamalı okumada denetim kapalıyken test ikinci hareketi yakaladı; denetim tek başına da korudu.
- Geçiş aralığı (4899727151): 0019 yayımlanmadığı için yeniden üretildi; kesim işaretleri eklendi. Eski sürümün alım/sayım, satış, iptal ve pazaryeri tüketimi `reconcileLegacy` ile deftere aktarılıyor.
  - 10 → migration → eski +5 → yeniden çalıştırma → yeni kod: eski hesap = defter = 15.
  - Geri dönüşte eski satış, iptal, sayım ve pazaryeri yazımları yeniden yayında bir kez aktarıldı.
- Kontroller (0062755): `npm test` 425/425, `npx tsc --noEmit`, `npm run build`, `npm run test:api`, `npm run test:panel-e2e` 62/62, `npm run test:demo-e2e` 655/655, `drizzle-kit generate` (fark yok).

## 2026-12-12 · #112 ikinci inceleme turu (PR #113, inceleme 6314526203)

- Eski sürüm alım/sayım farkının işlem kimliği artık kartın kalıcı defter sırasından türüyor (`legacy-received:<kart>:<seq>`). 10 → 15 → 10 → 15'te her değişim ayrı hareket alıyor; eski hesap ve defter 15; art arda aktarım ek hareket yazmıyor.
- Aktarım üç denemede tamamlanamazsa 503 dönüyor; panel okuması, stok yazması ve mağaza stok eşitlemesi eski defteri kullanmıyor (4899834667).
  - Deney: eski anahtarla test üçüncü adımda kırıldı.
- Eski sürümün alış tutarı bilinmeyen artışı adet olarak aktarılıyor, değer bilinmiyor ve havuz değer mutabakatı bekliyor (4899834672).
  - 10 / 6.000 + belgesiz 5 → 15 adet, maliyet bekler. Aradaki satış beklemede kalıyor.
  - Belgeli mutabakat (14 adet = 9.800 TL) sonrası 2 adetlik satış 1.400 TL.
- Kontroller: aşağıdaki PR kontrol tablosunda.

## 2026-12-12 · #112 üçüncü inceleme turu (PR #113, inceleme 6314682779)

- Eşzamanlı aktarım (4899978386): eski fark, işaretler ve beklenen bakiye revizyonları tek D1 görünümünden okunuyor. Yazma; revizyonu, `received_units`/`received_mark` çiftini, pazaryeri `ledger_units` tabanını ve satış/iptal işaret parmak izini doğruluyor.
  - A okuyup bekletildi, B aynı +5'i işledi, A devam etti: defter `açılış 10 → +5 (15)`; ara 20 ve sayım farkı yok.
  - Satış, iptal ve pazaryeri tüketimi aynı yarışta birer kez yazıldı.
  - Deney: eski kodla test incelemedeki sırayı üretti (`+5 → +5 (20) → sayım −5`).
- Parametre sınırı (4899978391): `stock-store.ts` 100 bağlı parametre sınırını yerelde de uyguluyor.
  - Aktarım tür başına 25 kayıtlık dilimlerle ilerliyor; okumalar alt sorgu kullanıyor; koruma koşulları bölünüyor.
  - 105 eski satış, 30 iptal, 30 pazaryeri satırı ve 17 kart farkı kayıpsız ve tekrar güvenli aktarıldı. 17 satırlı satış da geçti.
  - Engellenen ikinci dilimde işaret yalnız işlenen 25 satışa kadar ilerledi.
- Kontroller: PR kontrol tablosunda.

## 2026-12-12 · #112 dördüncü inceleme turu (PR #113, inceleme 6315048280)

- Belgesiz eski artış ve eski satış aynı aralıkta (4900313010): pozitif eski adet farkı artık eski çıkışlardan önce aktarılıyor; hareket tarihi kartın son maliyet hareketi.
  - 10 / 6.000 → eski +5 → eski 2 adet satış → ilk okuma: 13 adet, satış "Maliyet bekliyor" (önceden kesin 1.200 TL yazılıyordu).
  - Pazaryeri: önceden kesinleşmiş yeni satış (600 TL) değişmedi; eski pazaryeri çıkışı bekliyor.
  - 30 kart farkı ve 60 eski satış (birden çok 25'lik dilim): hepsi bekliyor, kesin veya inceleme tahsisi yok.
  - Deney: ad85887 koduyla test 2 adet / kesin 1.200 TL üretti.
- Kontroller: PR kontrol tablosunda.

## 2026-12-13 · #114 Satın alma: PDF'den fatura taslağı, ürün arama yardımı ve stok onayı (PR #115)

- Ana menüde Satın alma: Yeni satın alma, Faturalar, Ürün bazında geçmiş; ürün kartında Alış geçmişi, stok hareketinden faturaya geçiş.
- Veri: migration 0020 (satıcı, fatura, satır, tedarikçi eşleşmesi, belge temizliği, `direct_products.variant`). İnternet/pazaryeri ve dışarıdan alım; platform ile faturayı kesen satıcı ayrı; haricî belge ve satır kimlikleri ileride otomatik aktarım için.
- Ürün arama yardımı: sunucuda ilk 20 + devamı, tam SKU/barkod üstte, Türkçe harf katlama, varyant, klavye ve dokunma.
- Kontrol ve tek onay: işlem öncesi/sonrası adet, değer, ortalama; yeni kart, hareketler, bakiyeler ve fatura tek D1 işleminde. Mükerrer fatura, çift tıklama ve eşzamanlı onay ikinci giriş yazmaz; satır hatasında bütün işlem geri alınır; elle girişe bağlama.
- Kabul örneği: 10/6.000 + 5/1.500 → 15/7.500/500; yeni ürün 8/960/120; sonraki 2 adet satış 1.000 TL.
- PDF okuma: Claude API (`claude-opus-5-5`) belge bloğu ve JSON şeması; işaretli alanlar, stok dışı kalemler, koli/adet farkı, belirsiz eşleşme. Anahtar yoksa manuel yol. Gerçek modelle okuma canlı anahtar gerektirir (test edilmedi; testte sahte yanıt).
- Kontroller: PR kontrol tablosunda.

## 2026-12-13 · #114 inceleme turu (PR #115, inceleme 6318669411)

- Onay kullanıcının gördüğü bakiye revizyonlarına bağlandı (4903021531): plan bu revizyonlarla kuruluyor, revizyonlar yazma batch'inde de zorunlu. Araya giriş/satış/sayım girerse 409 ve güncel önizleme; fatura taslak, yeni kart ve hareket yok. Yerel D1'de bekletmeyle zorlanan sıra ve satış/sayım senaryoları; güncel önizlemeyle yeniden onay tek giriş yazıyor. Deney: eski kodla aynı sırada onay 200 dönüp yazıyordu.
- PDF okununca boş taslak otomatik doluyor, taslak kaydedilip önizleme hazırlanıyor; eksiksiz faturada tek "Onayla ve stoğa dahil et" (4903021532). Elle girilmiş farklı değer korunuyor ve işaretleniyor ("Okunanı kullan"). Eşleşen satırda gerçek kart adı/SKU/varyant, faturadaki ad ayrıca. Panel e2e (üretim Worker + R2 + sahte model, 1280/360) PDF yüklemeden tek onaya kadar akışı doğruluyor.
- Kontroller: PR kontrol tablosunda.

## 2026-12-13 · #114 ikinci inceleme turu (PR #115, inceleme 6318716685)

- PDF ile taslak satırları çelişirse onay kapalı (4903060975). Karşılaştırma sunucuda yapılıyor: ürün, adet, net matrah, satır sayısı ve başlık alanları.
  - Farklar satırda; kullanıcı "PDF'deki değeri uygula" veya "Taslaktaki değerlerimi doğruladım" diyor.
  - Doğrulama `read_ack` alanında PDF sürümü ve farkların parmak iziyle saklanıyor; taslak veya PDF değişince geçersiz.
  - Sayfa yenileme ve doğrudan API onayı bu kontrolü atlamıyor.
  - Migration 0020 yeniden üretildi (dalda, hiçbir yerde uygulanmamış).
- Yerel D1: PDF 5 / taslak 6 adet (aynı 1.500 TL) → onay 422; yanlış parmak izi, eski revizyon ve başka kullanıcı 409; taslak değişince doğrulama geçersiz; doğrulanan değer ve PDF değeri yolu; ürün ve satır sayısı farkı.
- Panel e2e: elle 6 adet + PDF 5 adet → fark satırda, onay kapalı, sayfa yenilemede kilit korunuyor; PDF değeri uygulanınca tek onayla 5 adet giriyor. Bu sırada kayıtlı taslağı yeniden kaydetmenin 400 verdiği hata (görünüm alanı `movementId` istekte) bulunup düzeltildi.

## 2026-12-13 · #114 inceleme turu (PR #115, inceleme 6319092043)

- Onay ve fark doğrulaması PDF okuma durumuna bağlandı (4903398494): kontrolün gördüğü `file_sha`, `read_sha`, `read_at`, `read_ack` yazma batch'inde koşul. A onayı kontrolden sonra bekletildi, B PDF'yi 5 adet olarak okudu, A devam etti: 409, güncel fark (taslak 6, PDF 5), fatura taslak, hareket yok. Fark çözülünce tek onay, tek hareket; okunamayan PDF'de manuel onay çalışıyor. Deney: eski kodla aynı sırada onay 200 dönüp yazıyordu.
- Kontroller: PR kontrol tablosunda.

## 2026-12-13 · #114 yayın bulgusu: işlenmiş fatura görünümü

- Demo yayınında DEMO-115-001 (EV-405, 34 adet / 7.480 TL + 5 adet / 1.500 TL) işlendikten sonra detay girişi yeniden önizleyip 39 → 44 / 10.480 TL gösteriyordu; bakiye ve geçmiş doğruydu. Aynı yol üretimde de vardı.
- İşlenmiş faturanın stok etkisi artık faturanın hareketlerinden okunuyor: 34 → 39 adet, 8.980 TL, 230,26 TL ortalama. Sonraki satışlar bu görünümü değiştirmiyor; işlenmiş faturada yeni ürün SKU çakışması uyarısı da çıkmıyor. Fatura listeden açılınca aynı görünüm yükleniyor.
- Testler: demo birim testi (tek hareket, tek geçmiş satırı, tekrar onayda bakiye aynı), yerel D1 (10 → 15, sonraki satıştan sonra da), panel ve demo e2e (onay yanıtı ve listeden yeniden açılış).

## 2026-12-13 · #117 inceleme turu (PR #116, inceleme 6319490832)

- Bağlı elle girişler işlenmiş görünümün önce/sonra hesabına karışıyordu (karma faturada 10 → 17, yalnız bağlı faturada 13 → 15). Artık yalnız faturanın kendi hareketleri kullanılıyor; önce = aynı karttaki bir önceki hareketin sonucu (kesin), bulunamazsa gösterilmiyor; yalnız bağlı satırlarda "Yeni stok etkisi yok". Sunucu ve demo aynı.
- Regresyonlar (yerel D1 ve demo): stok 15 + bağlı 3 + yeni 2 → 15 → 17; iki bağlı eski giriş → sıfır yeni etki; tekrar onay ve sonraki satış tarihî sonucu değiştirmiyor; EV-405 34 → 39, 8.980 TL, 230,26 TL korunuyor. Deney: c10c18a koduyla karma fatura 12 → 17 gösterdi.


## 2026-12-14 · #118 Nalburiye A: Ürün Yapısı Bakımı ve mevcut SKU'ların sınıflandırılması (PR #121)

- Ürünler ve stok → Ürün Yapısı Bakımı: kategori ağacı, alan (sayısal ölçü, seçenek, evet/hayır, metin; sıra, zorunluluk, görünme koşulu), seçenek, birim, model ve SKU kombinasyonu. Her değişiklik önce önizlenir; kullanılmamış kayıt silinir, kullanılan pasife alınır ve eski kartta görünür.
- Standart ad sunucuda: "Metal Gövdeli Maket Bıçağı 18 mm (5'li Paket)". Aynı model + varyant + birim + içerik D1'de tek karta iner (eşzamanlı ikinci istek mevcut kartı alır); 10'lu paket ayrı SKU.
- Nalburiye şablonu (10/55/163) onayla yüklenir, tekrar yükleme çoğaltmaz, stok açmaz. Excel sınıflandırma önizlemesi ve onayı yalnız sınıflandırma yazar; kart, bakiye, değer, maliyet ve fatura geçmişi aynı kalır.
- Migration `0021_product_structure` (yalnız yeni tablolar). Kontroller PR'da.

## 2026-12-14 · #118 inceleme turu (PR #121, inceleme 6338500377)

- Uygula önizlemeye bağlandı (4919322581): önizleme etkilerin kararlı kimliğini döndürür, Uygula bu kimlikle gelir; sunucu güncel yapıda yeniden planlar ve etkiler değiştiyse yazmadan 409 + yeni önizleme verir. Ekran uyarıyla yeni etkileri gösterir.
- Tanım güncelliği aynı D1 batch'inde (4919322593): her yazma sahip sürümünü (`product_structure_state`, migration 0022) ilerletir, batch planın okunduğu sürümü bekler. Plan ile yazma arasında seçenek silinirse SKU açma ve Excel sınıflandırması geri alınır (409). Pasif tanıma Excel ile de yeni bağlama yok.
- Şablon üst yolu (4919322604): mevcut kod farklı ana/mal grubu altındaysa önizleme çakışmayı listeler, yükleme yapılmaz; yanlış dala kategori eklenmez.
- Regresyonlar yerel D1'de (üç senaryo) ve panel e2e'de (önizleme değişti → 409 → yeni önizleme → onay). Deney: sürüm koşulu kaldırılınca bekletilen SKU yazması seçenek silindikten sonra 200 dönüyordu.

## 2026-12-14 · #118 inceleme turu (PR #121, inceleme 6338719884)

- Excel paket içeriği birimi (4919504694): `parseUnit` içerik birimini artık okuyor; ADT/Adet veya birimsiz içerik kabul, "PAK = 10 KG" gibi desteklenmeyen birim satırda gerekçeyle reddediliyor. Bu satırlar ilk sınıflandırmada Hazır, mevcut sınıflandırmada Değişmez görünmüyor ve yazılmıyor; geçerli "PAK = 10 ADT" ve "ADT" davranışı aynı.
- Regresyonlar: birim testi ve yerel D1 (mevcut kartta KG → Uygulanmaz, sınıflandırma aynı; ilk sınıflandırmada KG reddedilir, ADT yazılır). Önceki üç düzeltmenin testleri korunuyor. Deney: eski `parseUnit` ile yeni birim testi kırılıyor.

## 2026-12-14 · #119 Nalburiye B: ortak ürün seçici ve SKU bazlı alış (PR #122)

- Satın alma satırı ve Fiziki envanter → Stok ekle ortak seçiciyi kullanıyor: Ürün ara (tam SKU/barkod önce) ve yedi adımlı kategori seçimi (her varyant ekseni dahil). Yalnız üst seçime bağlı aktif kayıtlar; üst zincir sunucuda doğrulanır; üst seçim değişince alt seçimler temizlenir, bekleyen eski yanıt yok sayılır. Klavye (ok + Enter, Escape, isteğe bağlı F4) ve dokunma.
- Seçilen sınıflandırılmış kartta kategori, model, varyant, birim ve içerik dolar. Paketli kartta alınan miktar birimde, paket içeriği ayrı; birim alış TL/PAK. Stok yazımı mevcut defter yollarından (önizleme revizyonu, çift onay, bağlı giriş).
- Kabul: 10 PAK / 1.200 TL + 20 PAK / 3.000 TL → 30 PAK, 4.200 TL, 140 TL/PAK; alış 150 TL/PAK (yerel D1: Stok ekle ve Satın alma; ekran: 1280 klavye, 360 dokunma).
- Şema değişikliği yok.

## 2026-12-15 · #119 inceleme turu (PR #122, yorum 7733634992)

- Seçim nesli: üst seçim değişince veya yeni arama seçimi beklerken önceki kartla devam kapalı; geciken ürün → seçim yanıtı yeni seçimi ezmiyor (eski kart → üst seçimi temizle, gecikmiş A → hızlı B, bekleyen arama → kategori seçimi ekranda doğrulandı).
- Varyant önerisi yalnız önceki eksenlere göre; isteğe bağlı/koşullu boş eksen "Boş (uygulanmaz)" ile seçilebilir ve kart tekil kalıyor.
- Arama sonucunda satış birimi ve paket içeriği ("30 PAK · 5 ADT/PAK"); kart satırından açılan Stok ekle de PAK cinsinden ve paket içeriğiyle (önceden null geçtiği için adet soruyordu).
- Yazınca klavye vurgusu sıfırlanıyor (eski vurgu yeni listede yanlış kaydı seçebiliyordu; ekran testi bunu buldu).
- #119 kabul kontrolleri yeniden çalıştırıldı: 30 PAK / 4.200 TL / 140 TL/PAK, alış 150 TL/PAK, tekrar güvenliği ve bağlı fatura.

## 2026-12-15 · #119 ikinci inceleme turu (PR #122, yorum 7734588265)

- Arama seçimi bekleyen kategori çözümünü geçersiz kılıyor (geciken A resolve → B beklenirken seçim yok, Devam kapalı, sonunda B).
- Satın almada Değiştir eski önizlemeyi/onayı kapatıyor; açık "Vazgeç" mevcut ürünü koruyor; eski A önizlemesiyle onay sunucuda 409 (yerel D1) ve ekranda yok.
- Paket birimi: okunuyor / hata (503, Tekrar dene) / sınıflandırılmamış ayrımı; birim bilinmeden miktar ve onay kapalı (Stok ekle ve satın alma satırı).
- Sorgu değişince eski sonuçlar ve sayfalama hemen kalkıyor; geciktirilmiş B yanıtıyla klavye ve dokunmada eski kart seçilemiyor.
- Test aracında `unroute(() => true)` yönlendirmeleri kaldırmıyordu; `unrouteAll` kullanıldı. #119 maliyet ve tek hareket kabul kontrolleri yeniden çalıştırıldı.

## 2026-12-15 · #119 üçüncü inceleme turu (PR #122, yorum 7736125695)

- Vazgeç bekleyen ürün seçimini geçersiz kılıyor: seçici kaldırılınca seçim nesli ilerliyor; satın alma satırı yalnız açık değiştirme oturumundan gelen seçimi kabul ediyor. B'nin yanıtı geciktirilip Vazgeç'e basıldığında satır ve yeniden kontrol A için kalıyor.
- Değiştirilmekte olan satır silinince seçim oturumu (ve yeni ürün formu) kapanıyor; iki satırlı taslakta kalan satır için Kontrol et yeniden açılıyor.
- Deney: eski kodla iki ekran regresyonu da kırılıyor (geciken B satırı değiştiriyor; Kontrol et kilitli kalıyor). #119 maliyet ve tek hareket kontrolleri yeniden çalıştırıldı.

## 2026-12-15 · #123 Ürün Yapısı'ndan sonra fiziki envanteri yenile (PR #124)

- Ürün Yapısı'nda kart veya SKU sayısını değiştiren başarılı uygulama (ve gerçekten uygulanan Excel sınıflandırması) aynı oturumdaki fiziki envanteri yalnız okuyarak yeniliyor. Yeni 5'li PAK kart sayfa yenilenmeden Envanter satırında ve Stok ekle aramasında görünüyor ve seçilebiliyor.
- Durum gösteriliyor: "Fiziki envanter güncelleniyor…" / "güncellendi" / hata ("Envanteri yeniden oku"). Yeniden okuma yalnız listeyi okuyor; ürün yapısına yazma, ikinci kart veya stok hareketi yok. Seçici, envanterde henüz olmayan kartta Devam'ı kapalı tutup aynı düğmeyi gösteriyor.
- Önizleme iptali ve başarısız uygulama envanteri okumuyor.
- Demo: Ürün Yapısı'nın açtığı karta stok bakiyesi açılmıyordu (üretimde `ensureBalances` açıyor), bu yüzden aynı oturumdaki Stok ekle 400 veriyordu; düzeltildi.
- Ekran testleri: panel 1280/360 (gecikme 1,5 sn, 503 + yeniden oku, önizleme iptali, başarısız uygulama), demo 1280/360. 10 PAK / 1.200 TL + 20 PAK / 3.000 TL → 30 PAK, 4.200 TL, 140 TL/PAK; son alış 150 TL/PAK. Eski kodla panel regresyonu "Fiziki envanter güncellendi" bekleyişinde kırılıyor.
- Şema değişikliği yok.

## 2026-12-15 · #125 Fiziki envanterde yeni ürün kartı ve mevcut ürüne stok girişini ayır (PR #126)

- Başlıkta iki ayrı işlem var. **Yeni ürün kartı aç** iki seçenek sunar:
  - **Basit ürün**: mevcut hızlı kart formu. Başlangıç miktarı isteğe bağlı; pozitif miktarda toplam alış maliyeti kuralı aynı.
  - **Kategorili / paketli ürün**: Ürün Yapısı Bakımı'na gider. Kayıttan sonra "Fiziki envantere dön" bağlantısı çıkar ve #123 yenilemesi aynen çalışır.
  - Vazgeç kayıt açmaz.
- **Mevcut ürüne stok gir** ortak seçiciyi açar. Pencerede yalnız kayıtlı kartlar arasında arandığı yazılıdır; "Kategoriden bul" altında da belirtilir.
- Kartın satış birimi ve paket içeriği (`product_skus`), envanter okumasında aynı sorguda ve hesap sahibine göre sınırlı gelir. Satır başına istek yoktur.
- Birimle etiketlenen yerler:
  - Fiziki envanter kartı: "Fiziki miktar 30 PAK" ve ayrıca "Paket içeriği 5 ADT/PAK".
  - Ortalama alış maliyeti TL/PAK olarak yazılır.
  - Sayım, değer mutabakatı ve hareket metinleri.
  - Stok girişi önizleme başlığı: "Miktar (PAK)".
  - Birleşik envanter hücreleri, detay ve dip toplam. Dip toplamda birimler ayrı yazılır ("12 adet · 30 PAK").
  - 150 ADT içerik miktara yazılmaz; sınıflandırılmamış kart "adet" kalır.
- Panel ekran testinin #125 bölümü öteki bölümlerden sonra çalışır: açtığı kartlar #98 satış fiyatı listesinin ilk sayfasını kaydırıyordu.
- Şema değişikliği yok.

## 2026-12-15 · #125 inceleme turu (PR #126, yorum 7745266691)

- Birim artık satırın SKU metninden değil, kaydın fiziki karta gerçek bağlantısından çözülüyor (`entryUnit`, `linkedPhysical`).
  - Fiziki kart ve stok eşitlemesinde ona bağlanmış ilan (`physicalLinked === true`) kartın biriminde gösterilir.
  - Eşleşmemiş veya bağlantısı bilinmeyen ilan "adet" kalır; ham 150 bildirimi PAK olarak etiketlenmez.
  - Birim, görünümden bağımsız tüm fiziki kartlardan çözülür. Tüm envanterden tek mağazaya geçince bağlı ilan yine PAK görünür.
  - Hücre, detay ve dip toplam aynı kuralı kullanır.
- Basit ürün açılışında başlangıç miktarı gerçekten isteğe bağlı: boş alan 0 sayılıyor. Fiziki sayımda alan zorunlu (tarayıcıda ve gönderimde); pozitif açılışta maliyet kuralı değişmedi.
- Regresyonlar:
  - Birim testi: bağlı ve eşleşmemiş ilan, Tüm envanter → tek mağaza geçişi.
  - Panel ekran testi: 4125 mağazasında bağlı ve eşleşmeyen ilan; hücre, dip toplam, tek mağaza ve detay; boş başlangıç miktarıyla kart; boş sayım engeli.
  - Demo: boş başlangıç miktarı.

## 2026-12-18 · #127 Kullanıcılar ve Yetkiler (PR #128)

- Migration 0023 eklemeli: `workspace_members` ve `workspace_member_events`.
  - `workspace_members`: sahip + normalize e-posta tekil, bağlı Sites kimliği tekil, durum, sekme yetkileri, revizyon.
  - `workspace_member_events`: kim, ne zaman, işlem, önce/sonra.
  - Mevcut hesap kapsamlı satırlar ve anahtarlar değişmedi.
- Her istekte erişim çözümü (`app/access.ts`):
  - Sahip kendi kimliğiyle çalışır. Etkin üye sahibin çalışma alanına bağlanır. Kapatılmış üye 403 alır.
  - Bekleyen davet, aynı e-postayla doğrulanmış ilk girişte tekil bağlanır; koşullu güncelleme ve eşzamanlı girişte tek olay.
  - Kendi kaydı olan hesap davetle bağlanmaz: hesap kapsamlı bütün kök tablolar denetlenir; güvenlik incelemesi sonrası genişletildi ve test, şemadaki tabloları kapsadığını doğrular.
- Merkezi izin tablosu (`needs`) bütün API ve dosya uçlarında komut düzeyinde uygulanıyor:
  - Satış, iptal/dönüş, stok, fiyat, satın alma, PDF yükleme/okuma, fatura/kargo, ürün yapısı uygulama, rapor kayıtları, komisyon, gider, vade ve kârlılık komutları ilgili yazma yetkisini ister.
  - Önizleme ve rapor okumaları görüntüleme sayılır. Bağlama/ayırma, üye yönetimi, MCP ve zamanlanmış işler sahibindir.
  - Mağaza ve envanter okumaları yalnız açık sekmelerin alanlarını döndürür.
- İlk sayfa yanıtı, masaüstü ve telefon menüsü ile doğrudan `#bölüm` bağlantısı aynı kuralla süzülüyor.
  - Salt okunur bölümde bilgi notu görünür. Yetkisi olmayan veya erişimi kapalı üyeye veri gönderilmez.
- Kullanıcılar ve Yetkiler ekranı (yalnız sahip): e-postayla üye ekleme, sekme başına Erişim yok / Görüntüle / Yaz, erişimi kapatma/yeniden açma, değişiklik kaydı.
  - Panel e-posta göndermez; Sites paylaşımı ayrı verilir.
- Testler:
  - `tests/members-api.mjs`: yerel D1/API izin matrisi.
  - Panel ekran testi #127 (1280/360): sahip arayüzden davet ve yetki, üye menüsü ve doğrudan bağlantı, salt okunur notu, stok girişinin sahibin alanına yazılması, kapatma sonrası açık oturumun reddi.

## 2026-12-18 · #127 inceleme turu (PR #128, yorum 7852694611)

- **[P1] Komisyon:** Komisyonlar görüntüleme raporu ve Siparişler'in sipariş kârı artık yazmasız hesaplanıyor (`pin:false`). Yeni kuralı `commission_facts`'e sabitleme yalnız Komisyonlar yazma yetkisiyle yapılıyor; sahipte mevcut davranış korunuyor.
- **[P1] Sipariş geçmişi:** Yalnız Ürünler/Siparişler yetkili üye geçmişi talep girdisi olarak alıyor (`demandOrders`): sipariş kimliği, tarih, durum, satır SKU ve adedi. Yönetim girdileri, komisyon sonuçları, tutar, fatura, takip ve kategori gövdeye girmiyor. Tam geçmiş Yönetim veya Genel bakış yetkisi ister. Stok planı aynı satış adedini hesaplıyor (birim testi).
- **[P1] Kart maliyetleri:** Maliyet gösteren sekmesi (Genel bakış, Ürünler, Satın alma, Fiyat ve maliyet planı, Yönetim) olmayan üyeye kartlar açıkça seçilmiş maliyetsiz alanlarla gidiyor (`publicCard`). Alış maliyeti, stok değeri, tedarik fiyatı/süresi ve tolerans çıkarılıyor. Bu, API gövdesinde ve ilk sayfa verisinde doğrulandı.
- **[P2] İlk girişten önce kapatılan davet:** Bu davet "erişimi kapalı" çözülüyor; kişisel alan açılmıyor, D1'e kayıt yazılamıyor. Yeniden açılınca davet bekleyen duruma dönüyor ve sonraki ilk girişte bağlanıyor. Kendi kaydı olan bağımsız sahip, başkasının kapalı davetinden etkilenmiyor.
- Eski kodla yeni API regresyonu ilk adımda (salt okunur rapor `commission_facts`'e yazdı) düşüyor.

## 2026-12-18 · #127 ikinci inceleme turu (PR #128, yorum 7853058366)

- **[P1] Kârlılık kayıtları:** `/api/profits` Piyasa Analizi için açık kalıyor. Ham kayıtlar (alış, kargo, ek gider, komisyon) yalnız Fiyat ve maliyet planı veya Ürünler yetkisiyle dönüyor.
  - Yalnız Piyasa yetkili üyeye `{records: [], restricted: true}` gidiyor; kayıtlar D1'den okunmuyor.
  - Öneri kartı nedeni yazıyor; birim kâr ve önerilen fiyat hesaplanmıyor, piyasa karşılaştırması aynı kalıyor.
  - Yetkili kullanıcının fiyat önerisi değişmedi (birim testi).
- **[P1] Stok defteri bakımı:** Eksik bakiye açılışı ve eski kayıt aktarımı (`ensureBalances`) istek kapsamlı bir bayrakla (`ledger-scope`, AsyncLocalStorage) yalnız sahibin, Ürünler'de yazma yetkili üyenin ve yazma komutlarının isteğinde çalışıyor.
  - Salt okunur üyenin ilk sayfa, envanter, hareket/önizleme ve satın alma kontrolü okumaları D1'e bakiye veya hareket yazmıyor; kart eski hesapla (`physicalStock`) gösteriliyor.
  - Yerel D1'de eski kart + eski satış, iade ve mağaza düşümüyle doğrulandı: okur sonrası satırlar aynı; yetkili bakım 7 adet / 4.200 TL açılış yazıyor; tekrar okuma ikinci açılış yazmıyor.
- Eski kod deneyi: düzeltmeler geri alınınca kârlılık regresyonu, yalnız bakım düzeltmesi geri alınınca defter regresyonu düşüyor.
- Saat notu (2026-12-18, 21:00–22:10 UTC): `tests/panel-api.mjs` (önce "bugün" geçmişi, sonra satır 1091 sayım maliyet durumu) ve demo ekran testinin iki komisyon denetimi saate bağlı olarak düştü. Aynı anda `main` (`2acd0c2`) ve önceki head (`ece2798`) de aynı noktalarda düştüğü için #127 kaynaklı değil. Ayrı bir issue'da ele alınmalı.

## 2026-12-19 · #127 üçüncü inceleme turu (PR #128, yorum 7860387049)

- Salt okunur okumada stok defteri durumu yazmadan çözülüyor (`ledgerPreview`).
  - **Defteri açılmamış kart:** Açılış SQL'iyle aynı formülle güncel adet, değer ve maliyet durumu gösteriliyor (`ledger: "opening"`). Satın alma önizlemesi bu değerle hesaplanıyor (7 → 9); kart artık sessizce çıkarılmıyor.
  - **Defteri açılmış ama eski sürüm kaydı aktarılmamış kart:** `reconcileOnce` ile aynı koşullar (alım/sayım farkı, satış, iptal, pazaryeri). Adet ve değer gösterilmiyor; ekranda "Doğrulanmayı bekliyor" ve nedeni yazıyor (`ledger: "pending"`). Satın alma kontrolü bu kartın etkisini hesaplamıyor, nedenini sorun olarak yazıyor. Kronolojik düzeltme önizlemesi iki durumda da 409 ve açıklama döndürüyor.
- Stok defteri bakımı, stok defterine zaten yazabilen yetkilerin (Ürünler, Doğrudan satış, Satın alma, Siparişler yazma) ve sahibin okumasında eskisi gibi çalışıyor.
- İki ayrı yerel D1 regresyonu:
  - **R1 (aktarılmamış eski satış):** salt okunur liste, ilk sayfa ve önizleme yazmıyor; yetkili bakım 7 − 2 = 5 ve tek satış hareketi yazıyor; üye sonra 5 görüyor.
  - **R2 (açılmamış defter):** envanter 7 adet / 4.200 TL, önizleme 7 → 9 yazmadan hesaplanıyor; sahibin bakımı aynı önizlemeyi ve 7 / 4.200 TL açılışı veriyor.
- Eski kod deneyi: R1 eski kodda düşüyor (7 işaretsiz gösteriliyor). Yalnız satın alma düzeltmesi geri alınınca R2 düşüyor (boş önizleme).

## 2026-12-19 · #127 dördüncü inceleme turu (PR #128, yorum 7860681269)

- **[P1] Doğrulanmayı bekleyen stok:** Bekleyen kartın eski defter adedi artık API yanıtına ve ilk sayfaya girmiyor (`quantity: 0`, `shortage: 0`, `ledger: "pending"`).
  - **Bağlı mağaza ilanı:** `storeStock` girdisi `{quantity: null, linked: true, pending: true}` oluyor. `applySharedStock` ilana `physicalPending` ekliyor. Mağazanın kendi bildirdiği adet `reportedQuantity` olarak ayrı kalıyor ve ekranda "Mağaza bildirimi" diye yazıyor.
  - **Stok planı:** Kart "Doğrulanmayı bekliyor" durumunda. Kalan gün, Tükendi/Kritik/Az sayımı, atıl sermaye ve sipariş önerisi üretilmiyor; Stok sütununda sayı yok.
  - **Diğer tüketiciler:** Envanter toplamı (bilinmiyor), stok farkı, Tedarik fiyatı stok değeri de bekleyen adedi kullanmıyor (ortak `stockPending`).
- **R1 genişletildi (yerel D1):** Aynı SKU'ya bağlı ilan (mağaza 9 adet) ve 60 günlük tedarik süresi eklendi. Stok planı ve ilan API yanıtından panelin kendi modülleriyle hesaplanıyor.
  - **Bakım öncesi:** GET ve ilk sayfada kart bekliyor ve eski 7 adet yok; ilan fiziki adetsiz, bekliyor, mağaza adedi 9. Stok planı durumu bekliyor, kalan gün ve öneri yok; D1 değişmiyor.
  - **Bakım sonrası:** Kart ve ilan 5, mağaza adedi 9 ayrı. Stok planı 30 gün kalan, öneri ⌈5 × 67 ÷ 30⌉ − 5 = 7. İlk sayfa da 5 gösteriyor; üyenin okumaları yazmıyor.
- **Eski kod deneyi:** Düzeltme geri alınınca R1 ilk yeni denetimde düşüyor (yanıtta 7). Yalnız Stok planı düzeltmesi geri alınınca Stok planı denetimi düşüyor.

## 2026-12-19 · #127 beşinci inceleme turu (PR #128, yorum 7860849337)

- **[P1] Tek görünüm:** Salt okunur okumada adet/bakiye sorguları ve defter önizlemesi artık aynı D1 batch'inde (tek işlem) çalışıyor. Önizleme batch'e eklenebilen iki ifade oldu (`ledgerPreviewStatements` + `parseLedgerPreview`). Böylece araya giren bakım "eski adet + temiz durum" birleşimi üretemiyor.
  - **Panel okuması (`readDirectPanel`):** kart, bağlı ilan, satışlar ve bekleme durumu tek batch'te.
  - **Satın alma kontrolü:** bakiye ve önizleme tek batch'te (`readBalancesPreview`).
  - **Kronolojik düzeltme önizlemesi:** bakiye, hareketler ve önizleme tek batch'te (`readProductLedger`).
- **[P2] Ortak ürün seçici araması:** Adet ve defter durumu aynı batch'ten okunuyor.
  - Açılmamış kart açılış formülünün adedini taşıyor (`ledger: "opening"`).
  - Eski kayıtları aktarılmamış kartta adet yok (`units: 0`, `ledger: "pending"`); ekranda "Stok doğrulanmayı bekliyor" yazıyor ve paket birimi korunuyor.
  - Arama `ledgerRead` kapsamında: salt okunur üyenin araması yazmıyor; bakım izinli kullanıcıda önce defter güncelleniyor.
  - SKU/barkod sıralaması, tam eşleşme ve paket birimi değişmedi.
- **Yerel D1 regresyonları (`members-api`, `ledger_read` test kancası):**
  - **C1 (envanter):** Salt okunur panel okuması kancada beklerken yetkili bakım 5 → 4 yazıyor. Yanıtta kart ve bağlı ilan bekliyor; eski 5 işaretsiz dönmüyor. Yalnız yetkili bakım tek hareket yazıyor; sonraki okuma ve arama 4.
  - **C2 (satın alma):** Salt okunur kontrol kancada beklerken sahibin bakımı 7 → 6 yazıyor. Önizleme etkiyi hesaplamıyor ve nedeni yazıyor; 7 → 9 işaretsiz dönmüyor. Sonraki kontrol 6 → 8, arama 6.
  - **P2 (arama):** Bekleyen kartta eski 5 yok. Açılmamış kart 7 (opening), bakım sonrası 5/4/6. Üyenin aramaları D1'e yazmıyor.
- **Eski kod deneyi:**
  - Ayrık okuma ve kancayla C1 düşüyor (işaretsiz 5).
  - Kontroldeki ayrık okumayla C2 düşüyor.
  - Eski aramayla P2 düşüyor (5 adet).

## 2026-12-19 · #120 Standart ürün adının Shopify ilanlarına aktarılması (PR #129)

- **Akış:** Ürün Yapısı Bakımı → SKU satırı → **Shopify başlığı**. Önizleme hedef mağazayı, Shopify ürün kimliğini, fiziki SKU eşleşmesini ve eski/yeni başlığı gösteriyor. Açık onaydan sonra:
  - Tek varyantlı mevcut üründe yalnız başlık güncelleniyor.
  - Mağazada SKU yoksa ürün standart adla taslak (DRAFT) açılıyor.
  - Stok, fiyat ve yayın durumu değişmiyor.
- **Güvenlik:**
  - Onay anında önizleme canlı veriden yeniden üretiliyor; değiştiyse yazılmıyor (409 + yeni önizleme).
  - Çok varyant (422), izin eksikliği (write_products) ve sağlayıcı hatası açıkça gösteriliyor; başarı yalnız Shopify'dan geri okunan başlık doğruysa.
  - Tekrar ve belirsiz yanıt: `listing_title_ops` (0024, yalnız yeni tablo). Aynı istek kimliği önceki sonucu döndürüyor. Belirsiz taslak, kararlı adresle (handle) doğrulanıyor ve yeniden gönderilmiyor. Eşzamanlı iki onay tek taslak açıyor.
- **Demo:** örnek Shopify mağazasında aynı kural; ağ isteği yok.
- **Testler:**
  - Birim: `tests/listing-title.test.ts`.
  - API: `tests/listing-api.mjs` (yerel D1 + sahte Shopify): doğru mağaza/ürün ve birebir SKU, başka hesap, salt okunur üye, onay öncesi yazmama, yalnız başlık, tekrar, eski önizleme (başlık ve eşleşme), çok varyant, izin, sağlayıcı hatası, belirsiz yanıt sonrası tek ürün, dizin gecikmesi, kesin ret, eşzamanlı onay.
  - Panel ekran testi (1280 güncelleme, 360 taslak) ve demo ekran testi.
- **Eski kod deneyi:** Koşullu kayıt eklemesi kaldırılınca eşzamanlı onay testi düşüyor (ikinci taslak açılıyor).
- **Mobil:** SKU tablosu satırları tek sütun; uzun SKU kodu bölünüyor.

## 2026-12-19 · #120 inceleme turu (PR #129, yorum 7864670778)

- **[P1] Önizleme yalnız okur:** Shopify'a ve `listing_title_ops`'a yazmıyor; bekleyen taslağın durumunu bildiriyor. SKU yazımı ve işlem durumunun ilerlemesi yalnız açık onaylı devamda (`resume` veya aynı işlem numarasıyla `apply`).
- **[P1] Son kontrol ve sıralama:**
  - Hedef Shopify ürünü başına kilit (`0025`, kısmi tekil indeks).
  - Kilitten sonra, mutasyondan hemen önce canlı yeniden önizleme (ürün, varyant, SKU, tek varyant, eski başlık); değiştiyse 409.
  - Shopify koşullu güncelleme sunmadığı için panel dışı yarışın sınırı MIMARI'de yazılı.
- **[P1] Belirsiz taslak:** Süre dolması veya boş okuma başarısızlık sayılmıyor. Yeni işlem numarası bekleyeni aşamıyor. Kapatma yalnız kullanıcının açık "oluşmadı" onayıyla (`release`); taslak o anda görünüyorsa kapatılmıyor. Pencerede "Taslağı tamamla / Yeniden doğrula" ve onay kutulu "Oluşmadı, işlemi kapat" var.
- **[P2] Sayfalı SKU araması:** 50'lik sayfalar, en çok 10 sayfa. Sonraki sayfadaki tam eşleşme ve ikinci tam eşleşme bulunuyor. Tarama tamamlanamazsa taslak önerilmiyor.
- **Regresyonlar (`tests/listing-api.mjs` B1–B4):**
  - B1: önizleme öncesi/sonrası D1 satırı ve Shopify mutasyon sayısı aynı.
  - B2: önizleme sonrası ve kilit sonrası değişen SKU, dışarıdan güncellenen başlık, ikinci varyant ve eşzamanlı onay.
  - B3: geçici görünmezlik + süre dolmuş kayıt + yeni işlem numarası; ilk taslak yeniden bulunup tamamlanıyor; gerçekten oluşmamış istekte açık kapatma.
  - B4: ikinci sayfadaki eşleşme, sonraki sayfadaki ikinci eşleşme, okunamayan sayfa, tarama sınırı.
- **Eski kod deneyi:** `LISTING_ONLY=B1..B4` ile her blok `b9814ce` kodunda ayrı ayrı düşüyor (B1 yazma denetimi, B2 değişen SKU'da 200, B3 ikinci taslak, B4 ikinci sayfa).

## 2026-12-19 · #120 ikinci inceleme turu (PR #129, yorum 7864932475)

- **[P1] Gönderimi süren taslak:** Taslak işlemine sahiplik eklendi (`claim`, `0026`). Gönderim, tamamlama ve kapatma koşullu geçişle sahipliği alıyor; her durum yazımı sahiplik koşullu. Süren işlem kapatılamıyor, devam edilemiyor; yeni onay ikinci create göndermiyor. Kayıtlı ürün kimliği olan işlem ancak 1 dakika arayla ikinci boş okumada kapatılabiliyor.
- **[P1] Tamamlamada yeniden doğrulama:** Ürün/varyant kimliği, DRAFT durumu, varyant SKU'su (boş veya aynı) ve kartın güncel SKU'su kontrol ediliyor. Tutmazsa SKU yazılmıyor, işlem açık kalıyor, yeni taslak açılmıyor.
- **[P1] Gönderim öncesi son tarama:** Yerel sıradan sonra, `productCreate`'ten hemen önce tam SKU araması yapılıyor. Eşleşme oluştuysa 409 + güncel önizleme, tarama tamamlanamadıysa hata; ikisinde create yok.
- **[P2] Mağaza değişimi:** Bekleyen işlem, onay kutusu, bildirim, hata ve işlem numarası sıfırlanıyor; mağaza listesi sıralı.
- **Regresyonlar:**
  - `tests/listing-api.mjs` C1 (create Shopify'da bekletilirken kapatma/devam/yeni onay), C2 (ACTIVE, farklı SKU, değişen varyant, değişen kart SKU'su), C3 (`listing_apply` ve `listing_locked` sırasında eşleşme, son taramanın düşmesi). B1–B4 korunuyor.
  - Panel ekran testi: A'da bekleyen taslak → B'ye geçiş → sıfırlama ve B'de yeni önizleme.
- **Eski kod deneyi:** `LISTING_ONLY=C1..C3` ile her blok `24fdc7a` kodunda düşüyor. Mağaza sıfırlaması geri alınınca A→B ekran denetimi düşüyor.

## 2026-12-19 · #120 üçüncü inceleme turu (PR #129, yorum 7865312292)

- **[P1] Devredilen istek yazamaz:** Taslak oluşturma ve SKU yazımından hemen önce sahiplik (`claim` + `sending`) koşullu yenileniyor; başlık güncellemesinden önce kilit kaydı. Tutmazsa Shopify mutasyonu başlamıyor (409). Yenilenen kayıt devir süresi dolmadan devralınamıyor (Shopify isteği 18 sn).
- **[P1] Son kontrolde kart:** Yazım sırası alındıktan sonra kartın SKU'su, sınıflandırması ve standart adı D1'den yeniden okunuyor. Değiştiyse 409 + güncel önizleme. Tamamlamada kart SKU'su SKU mutasyonundan hemen önce okunuyor.
- **[P2] Kapatmada geçici hata:** Shopify okuması hata verirse kayıt önceki açık durumuna dönüyor, `missing_since` korunuyor; hemen yeniden doğrulanabiliyor.
- **Regresyonlar (`tests/listing-api.mjs`):**
  - D1: `listing_send` ve `listing_title_send` beklerken devir; eski istekten sıfır Shopify yazımı.
  - D2: kilit sonrası kart SKU'su ve standart ad değişikliği (oluşturma ve güncelleme).
  - D3: kapatmada 502 sonrası açık durum ve korunmuş `missing_since`, ardından hemen tamamlama ve kapatma.
  
  B1–B4 ve C1–C3 korunuyor. Migration yok.
- **Eski kod deneyi:** `LISTING_ONLY=D1..D3` ile her blok `23a7611` kodunda düşüyor.

## 2026-12-19 · #120 dördüncü inceleme turu (PR #129, yorum 7865498041)

- **[P1] Tarama sürerken kart değişimi:** Son Shopify SKU taraması bittikten ve sahiplik/kilit yenilendikten sonra, `productCreate` / `productUpdate`'ten hemen önce panel kartı D1'den yeniden okunuyor. SKU, sınıflandırma veya standart ad önizlemeden farklıysa Shopify'a yazılmıyor; 409 + "yeniden önizleyin". Eski SKU'nun tarama sonucu yeni SKU için kullanılmıyor.
- **Regresyonlar (`tests/listing-api.mjs`):**
  - E1: kilitten sonraki son `PanelListingBySku` bekletilirken kart SKU'su değişti → create 0, Shopify'da SKU'suz veya yeni ürün yok; yeni önizleme yeni SKU ile.
  - E2: aynı bekleme sırasında model adı (standart ad) değişti → başlık mutasyonu 0, başlık aynı.
  
  B1–B4, C1–C3 ve D1–D3 korunuyor. Migration yok.
- **Eski kod deneyi:** `LISTING_ONLY=E1` ve `E2` `5c4da29` kodunda ayrı ayrı düşüyor.

## 2026-12-19 · #132 Genel Bakış'ta mağaza ve bekleyen işlem görünümü (PR #133)

- **Mağaza seçimi:** Bugün yapılacaklar'a Tüm mağazalar / bağlı mağaza seçimi eklendi (kanal + mağaza adı). Hazırlanacak sipariş, fatura eksiği, takip eksiği (paket düzeyinde) ve stok farkı seçili mağazaya göre sayılıyor; sayaç ve açılan liste aynı kalemlerden geliyor (`lib/commerce/today.ts`).
- **Gezinme:**
  - Sipariş işi Siparişler'i doğru mağaza ve "Hazırlanacak" durumuyla açıyor, tek kayıtta doğrudan ayrıntıyı.
  - Fatura işi ayrıntının Fatura alanını, takip işi Paketler ve kargodaki doğru paketi (kaydırılır, vurgulanır) açıyor.
  - Stok farkı, Ürünler ve stok'u mağaza süzgeci ve Stok farkı ile açıyor.
- **Mağaza durumu:** son başarılı aktarım, son hata, stok eşitleme sonucu; yetkili kullanıcıya Yenile.
- **Aşamalar:** Panelde kaydedildi / Gönderim talebi kaydedildi / Mağazada doğrulandı.
- **Durumlar:** yetki, okunamayan kayıt ve geciken yanıt durumları ayrı.
- **Testler:**
  - Birim: `tests/today.test.ts` (aynı 10001 iki mağazada, iki paketli sipariş, aşamalar, mağaza durumu, stok farkı kapsamı).
  - Panel ekran testi (1280/360): mağaza seçimi ve sayaçlar, tek kaydın açılması, 2. paketin açılması, Fatura alanı, panel kaydı ↔ mağaza teyidi, hatalı mağaza, geciken Yenile yanıtı, yetkisi sınırlı üye, okunamayan fatura kaydı.
  - Demo ekran testi (1280/360): aynı akış, ağ isteği yok.
- **Not:** Panel ekran testinin ilk çalıştırmasında #127'nin 360 px üyelik denetimi bir kez düştü; sonraki iki çalıştırmada geçti (bu dalın değiştirmediği akış).

## 2026-12-19 · #132 inceleme turu (PR #133, inceleme 6424792834)

- **4988734617:** `workSource` son okumanın hatasını eski veriden önce değerlendiriyor. Başarılı ilk okumadan sonra sekme değişimi ve dönüşte gelen 503'te eski fatura/takip işleri sayılmıyor; hata ve Yeniden dene görünüyor, başarılı yeniden denemede liste toparlanıyor.
- **4988734620:** Stok eşitleme durumu Genel Bakış açıkken yeniden okunuyor (salt okunur GET). Gönderiliyor/mağaza işliyor iken 3 sn, diğerlerinde Bağlantılar'daki gibi 20 sn; okuma hatası son bilinen durumu korur ve "Okunamadı" yazar.
- **Ekran regresyonları (panel, 1280):**
  - ilk başarılı okuma → Siparişler → Genel Bakış'ta 503 → hata ve Yeniden dene, eski iş yok → başarılı yeniden deneme 4 iş;
  - Genel Bakış'tan ayrılmadan Gönderiliyor → Hata.
- **Eski kod deneyi:** `app/dashboard.tsx` `dce35e1` hâline döndürülünce iki denetim ayrı ayrı düşüyor (eski iş sayıldı ve yeniden deneme yok; tek okuma).

## 2026-12-19 · #134 Bugün yapılacaklar mağaza seçicisi (mobil düzen)

- **Çift çerçeve:** `.today-store .select` sarmalayıcısının kenarlığı, dolgusu ve zemini kaldırıldı; çerçeve yalnız `<select>`'te (ortak `.select select` kuralı). Ok ve kanal işareti, seçicinin kendi sağ/sol dolgusunda hizalanıyor; odak halkası (`:focus-visible`, 3 px) yalnız seçicide ve `outline-offset: 2px` ile kartta kesilmiyor.
- **Uzun mağaza adı:** `.today-health-name` `min-width: 0` ve `overflow-wrap: anywhere` ile sarılıyor; Yenile ayrı ızgara sütununda kalıyor, ada binmiyor.
- **Yenile:** gerçek dokunma alanı en az 44 × 44 px (`min-height`/`min-width`); kart yüksekliği negatif kenar boşluğuyla korunuyor. Ölçüm 74 × 44.
- **Ortak düzeltme:** yalnız `app/cockpit.css`; demo aynı dosyayı yüklediği için canlı ve demo aynı görünüyor.
- **Testler:**
  - Panel ekran testi (360/390/1280): tek çerçeve, ok/işaret hizası, Tab ile odak halkası, klavyeyle mağaza seçimi, uzun ad ↔ Yenile, Yenile ≥ 44 × 44, yatay taşma 0, alt menü son öğeyi örtmüyor. Örnek veriye uzun adlı bir Shopify mağazası eklendi.
  - Demo ekran testi (1280, 360, 390): aynı ölçüler, ağ isteği yok.
  - #132'nin "panel kaydı ile mağaza teyidi" denetimi, Genel Bakış'a dönüşte fatura kaydının yeniden okunmasını bekleyecek şekilde sağlamlaştırıldı (ilk çalıştırmada yarış nedeniyle bir kez düştü).

## 2026-12-19 · #134 inceleme turu (PR #135, yorum 4988940131)

- **4988940131:** Mağaza seçicisindeki yerel `outline-offset: 2px` kaldırıldı; seçici `app/globals.css`'teki ortak 3 px boşluğu (DESIGN.md `stroke.focus-offset`) ve 3 px halkayı kullanıyor.
- **Ekran denetimleri (panel 360/390/1280, demo 1280/360/390):** Tab odağında halka `solid 3px`, boşluk `3px`, sarmalayıcıda halka yok. Halkanın dış kutusu kart içinde, görünüm alanında ve taşmayı kesen her üst öğenin içinde (kırpılmıyor).
- **Eski kod deneyi:** `outline-offset: 2px` geri konunca boşluk denetimi düşer (`offset` "2px").

## 2026-12-19 · #137 Cari İşlemler, fatura vadesi ve satıcı ödeme kaydı (PR #142)

- **Şema (0027, ileri yönlü):** `suppliers`'a telefon, e-posta, not, varsayılan vade günü ve kart revizyonu; `purchase_invoices`'a `payable_total` (KDV dahil ödenecek toplam, kuruş metni), `due_basis`/`due_days`/`due_date`; yeni `supplier_payments`, `payment_allocations`, `purchase_term_changes`. Eski SQL ve metaveri değişmedi.
- **Kurallar (`lib/commerce/payables.ts`, sunucu ve demo ortak):** vade = fatura tarihi + takvim günü; son düzenlenen alan kaynak, sunucu kayıtta yeniden türetir (çelişki yok); 0 gün aynı gün, boş "Vade girilmedi". Durum bakiyeden: Ödenmedi / Kısmi ödendi / Kapandı; ödenecek toplamı olmayan işlenmiş fatura "Fatura toplamı eksik" (borca ve vadesi geçene katılmaz). Vadesi geçen yalnız açık tutar. Para birimleri ayrı toplam. Borç yalnız işlenmiş faturadan; `stockTotal` borç değildir.
- **Ödeme (`/api/payables`):** tarih (bugün veya önce), tutar, para birimi, Kart/Nakit/Havale-EFT, açıklama, dekont. Aynı satıcı ve para birimindeki faturalara tam/kısmi dağıtım; dağıtım toplamı ödemeyi, her dağıtım faturanın açık tutarını aşamaz (okunan görüntüde ve yazma anında SQL koşuluyla, tek batch). Kalan avans. Aynı kimlik + aynı içerik tek ödeme (`repeated`), farklı içerik 409. Hatalı kayıt tek ters kayıtla düzeltilir; silinmez.
- **İşlenmiş fatura:** `set-terms` (Satın alma yazma yetkisi) ödenecek toplam/vadeyi revizyon koşuluyla değiştirir; kim, ne zaman, önce/sonra ve neden `purchase_term_changes`'e yazılır. Toplam bağlı ödemelerin altına inmez. Stok hareketi/bakiye yazımı yok.
- **Yetki:** yeni bölüm `cari` (görüntüle/yaz); okuma ve yazma çalışma alanına sınırlı. Yeni tablolar kök tablodan türediği için `ownedTables` değişmedi (members testi türetilmiş listeye eklendi).
- **Ekran:** Ana menüde Cari İşlemler: satıcı listesi (para birimi başına açık/vadesi geçen/avans), "Cari kart ve ödemeler" alt sekmesi (kart, toplamlar, faturalar, Ödeme kaydet, ödeme geçmişi ve ters kayıt). Satın alma taslağında Ödenecek toplam + Vade günü/Vade tarihi; satıcı seçilince kartın varsayılan vadesi önerilir; işlenmiş faturada "Ödeme koşulları" ve düzeltme geçmişi. Demo aynı ekranı bellek içi kayıtlarla kullanır.
- **Testler:** `tests/payables.test.ts` (kurallar + demo akışı), `tests/payables-api.mjs` (dönüşüm, vade, kısmi/tam, iki fatura + avans, başka satıcı/para birimi, mükerrer/eşzamanlı, ters kayıt, düzeltme izi, stok yazımı yok, yetkiler), panel ekran testi (360/390/1280; yazma yetkili sahip ve salt okunur üye), demo ekran testi (1280/360).

## 2026-12-20 · #137 inceleme turu (PR #142, inceleme 6427718422)

- **4990985198 [P1]:** `setInvoiceTerms` her durumda aynı batch'te etkin dağıtımı denetler: toplam silinirken `etkin dağıtım = 0`, değişirken `etkin dağıtım ≤ yeni toplam`. Önceki sürüm toplam silinirken koşulu atlıyordu; arada işlenen ödemeyle "toplam yok + etkin ödeme" kalabiliyordu. Ödeme yazımında zaten `payable_total IS NOT NULL` ve açık tutar koşulu var.
- **Regresyon (`tests/payables-api.mjs`, `PANEL_TEST_HOOKS` + `qa_pause`):** iki sıra deterministik: (a) toplam silme ön okumadan sonra bekletilir, ödeme yazılır → silme 409, toplam ve dağıtım kalır; (b) ödeme bekletilir, toplam silinir → ödeme 409, dağıtım yok. Ters kayıtla etkin dağıtım 0 olunca toplam silinir. Eski kod deneyi: (a) eski koşulla düşüyor.
- **4990985201 [P2]:** `supplierDue` (saf): vade boşsa veya önceki satıcının varsayılanıysa yeni satıcının varsayılanı uygulanır; varsayılansız satıcıda otomatik vade kalkar; elle girilen ve kayıtlı vade korunur. Açılır liste, PDF'den tanınan satıcı (`autoFill`, satıcı listesi henüz okunmadıysa okunur), çakışmadaki satıcıyı alma ve yeni satıcı ekleme aynı kuralı kullanır; oturumdaki otomatik kaynak kayıttan sonra korunur.
- **Testler:** birim (`supplierDue`), panel ekran testi 360/390/1280 (PDF → 30 gün / 18.01.2027 ve taslakta kayıtlı; satıcı değişince 45; varsayılansızda boş; elle seçimde 30; elle girilen 10 gün korunur).

## 2026-12-20 · #137 ikinci inceleme turu (PR #142, inceleme 6428499885)

- **4991516986 [P2]:** Fatura tarihi değişiminin bütün yolları `withInvoiceDate` ile aynı yeniden hesaplamayı (`editDue`) kullanır: elle tarih girişi, PDF çakışmasında "Okunanı kullan", PDF farkını uygulama ve boş taslağın PDF'den doldurulması. Gün kaynağında vade tarihi, tarih kaynağında gün sayısı güncellenir.
- **Test (panel ekran testi 360/390/1280):** girilen 19.12.2026, PDF'den okunan 20.12.2026. Gün kaynağı (30) → "Okunanı kullan" sonrası 30 gün / 19.01.2027; tarih kaynağı (18.01.2027) → 29 gün / 18.01.2027.

## 2026-12-19 · #136 Doğrudan satışta fiziki envanter stok kaynağı (PR #141)

- **Kural:** Yeni elden satışın stok kaynağı yalnız fiziki envanterdir. Form kaynağı sabit "Fiziki envanter" gösterir, ürün fiziki katalogdan (kart kimliği) seçilir; miktar kartın satış birimindedir (ADT → "Adet", PAK → "Miktar (PAK)", paket içeriği ayrı).
- **API ve demo:** `recordDirectSale` ve demo `sell` mağaza kaynaklı yeni satışı 422 ile reddeder (kayıt, stok düşümü ve mağaza yazımı yok). Kayıt ve çıkış mevcut `StockPlan` / `commitStock` yolunda tek işlemde. Aynı kimlikli tekrar, kaynak denetiminden önce mevcut idempotency kuralıyla döner: önceden kaydedilmiş mağaza kaynaklı satışlar okunur, tekrarı ikinci düşüm yapmaz, iptal edilir.
- **Eşitleme:** Satıştan sonra mevcut SKU eşitlemesi tetiklenir (üretimde `triggerStockSync`, demoda hemen `syncStores`). Yanıt `syncFrom` (sunucunun isteği aldığı an) taşır; yalnız bu andan sonraki mağaza sonucu bu satışın sonucu sayılır.
- **Durum ekranı:** İptal ekranının eşitleme görünümü `stockEventSyncView` olarak genelleştirildi (`cancelSyncView` aynı davranışla onu çağırır). Yeni satış onayının altında `SaleSyncStatus` her bağlı mağazayı ayrı gösterir (henüz çalışmadı / işleniyor / eşitlendi / başarısız); "Eşitlendi" yalnız mağazanın bildirdiği adet güncel fiziki adede eşitse verilir. Bağsız ilan listelenmez.
- **Testler:**
  - Birim (demo): fiziki 10 → 2 satış → 8, iki ilan 8; tekrar ve farklı içerikli tekrar; yetersiz stok; mağaza kaynaklı yeni satış reddi; bir mağaza hatası/eski sonuç/doğrulanmamış adet görünümü.
  - API: iki mağaza + bağsız ilan, tek mağaza yazım hatası ve iyileşme, tekrar, yetersiz stok, eski mağaza kaynaklı kayıt (okuma, tekrar, iptal).
  - Panel ekran testi (360/390/1280) ve demo ekran testi (1280/360): sabit kaynak, satış, mağaza bazında durum, PAK satışı (30 → 28 PAK).
- **Not:** #106 testlerindeki mağaza kaynaklı demo satışları fiziki kaynaklı satışa çevrildi (iptal ve eşitleme denetimleri aynı).

## 2026-12-20 · #136 inceleme turu (PR #141, inceleme 6427718353)

- **4990985142 [P2]:** Makbuzdaki mağaza teyidi artık yeni dar uçtan gelir: `GET /api/direct-sales?saleSync=<satış>` (yetki `direct.saleSync` = Doğrudan satış görüntüleme). Yanıt (`saleSyncData`) yalnız bu satışın SKU'larına doğrulanmış fiziki bağı olan ilanları (kimlik, SKU, mağazanın bildirdiği adet), bu ilanların fiziki hedefini ve yalnız bu mağazaların eşitleme sonucunu taşır; mağaza siparişi, diğer ürünler ve kimlik bilgisi yok. `channels.read`, `stockSync.read/run` değişmedi. Yeniden deneme düğmesi yalnız mevcut eşitleme yetkisi (Ürünler ve stok yazma) olanda; diğerine "eşitleme arka planda sürer" notu. Demo aynı özeti bellekten verir.
- **Testler:** API: yalnız Doğrudan satış Yaz yetkili üye satar (10 → 8), teyitte iki bağlı ilan (bildirilen 10, hedef 8; eşitleme sonrası 8 = 8, `matched`), bağsız ilan yok, `channels`/`stock-sync` GET ve POST 403, başka çalışma alanı 404, tekrar istekte ikinci düşüm ve mağaza yazımı yok. Birim (demo): özet yalnız satışın mağazaları. Panel ekran testi 360/390/1280: sahip (A eşitlendi, B hata, yeniden deneme var) ve üye (önce "henüz çalışmadı" → iki mağaza "Eşitlendi", yeniden deneme yok, eşitleme ucu çağrılmadı).

## 2026-12-20 · #139 Piyasa Analizi'nde yazdıkça kendi ürün önerisi (PR #143)

- **Kaynak:** Öneriler Piyasa Analizi'nin zaten okuduğu katalogdan (canlıda sahibin ilanları ve fiziki kartları, demoda örnek/bellek katalog) `lib/commerce/market-suggest.ts` ile üretilir; yazarken ağ isteği ve piyasa sorgusu yoktur. Ürün Seçici araması Ürünler/Satın alma yetkisi istediği için Piyasa'ya özel üyenin kapsamına uymaz; bu yüzden kullanılmadı.
- **Sıralama:** tam SKU/barkod (Tam eşleşme) → SKU/barkod başı → ad, SKU, barkod, varyant ve paket metninde bütün kelimeler; Türkçe harfler katlanır; aynı sırada fiziki kart önce. Paketli kartta "5'li paket" etiketi (`countSuffix`).
- **Bağ:** Öneri seçimi (dokunma, fare veya ok tuşları + Enter) mevcut Kendi ürünüm bağını kurar; tam barkod yazıldıysa barkod korunur. Metin ürünün adı, SKU'su veya barkodu değilse bağ kalkar. Piyasa çağrısı yalnız Ara ile; eşleşmesiz sorgu bağsız serbest aramadır. Sonuç, arandığı andaki bağı (`state.product`) taşır; geciken yanıt sonradan seçilen ürünün kartlarına bağlanmaz.
- **Testler:** `tests/market-suggest.test.ts`; panel ekran testi 360/390 (dokunma) ve 1280 (klavye): “maket” → 5'li paket, tam barkod → 10'lu, bağın kalkması, eşleşmesiz Ara, geciken yanıt. Demo ekran testine #123'te açılan kartla denetim eklendi.
- **Dikkat:** Demo ekran testinin Stok planı adımı İstanbul tarihi 20.12.2026 olduğunda örnek veride "Atıl" çipi oluşmadığı için düşüyor; #136 dalında da aynı (bu işten bağımsız, tarihe bağlı).
- **#139 ek:** 640 px altında öneri listesi akış içinde açılır (Ara düğmesinin üstüne binmez); demo ekran testinin 360 px Piyasa adımı bununla geçti.

## 2026-12-20 · #139 inceleme turu (PR #143, inceleme 6427718483)

- **4990985251 [P2]:** "Kendi ürünüm" açılır listesinden seçim artık öneriden seçimle aynı: ürün bağını kurar, arama alanını ürün adıyla doldurur, piyasa araması başlatmaz; sorgu Ara ile gider. Açık "Barkodla ara" eylemi korundu (bağlı kartla tek istek). Seçim notu "aramak için Ara’ya basın" diyor.
- **Testler:** panel ekran testi 360/390/1280: açılır listeden seçimde `/api/market` POST 0, Ara ile 1 (bağlı kart kimliğiyle), Barkodla ara ile 1 (barkod + kart); öneriden seçimde 0 / Ara ile 1 (mevcut denetim). Demo ekran testinde Kendi ürünüm seçiminin arama başlatmadığı denetlenir, arama Ara ile.

## 2026-12-20 · #140 Siparişler'e yıl ve özel tarih aralığı (PR #144)

- **Dönem:** Siparişler'in kendi dönemi var: Son 7/14 gün (panelin mağaza kayıtları), **Yıl seç** (1 Ocak–31 Aralık) ve **Özel tarih aralığı** (iki uç dahil, en çok 400 gün). Türkiye saatiyle `[başlangıç, bitiş+1 gün)`. Satış özetinin dönemi bağımsız; yalnız Genel Bakış'tan kayıt/iş açarken özetin son günleri taşınır ki istenen kayıt listede olsun.
- **Kaynak:** Yıl ve özel aralık mevcut kalıcı geçmiş ucundan (`/api/management?view=history`, yetki aynı) + panelin doğrudan satışları; yanıt mağaza aktarım revizyonlarıyla eşleşmezse kullanılmaz (`useOrderHistory`). Liste, kanal/mağaza/durum sayaçları ve CSV aynı `orderRows` kümesinden türer; kanal, mağaza, durum, metin ve para birimi filtreleri birlikte çalışır.
- **Kapsam uyarısı:** `periodCoverage` ile hiç arşivlenmemiş dönem, kısmen arşivlenmiş dönem (mağaza başına eksik gün), aktarım sınırı ve 5.000 paketlik okuma sınırı ayrı yazılır; tam kapsam kısa bilgi satırıyla, boş dönem mevcut boş liste durumuyla. Ters/eksik/uzun aralık uyarılır, kayıt gösterilmez.
- **Testler:** `tests/order-period.test.ts` (2026 yılı, 1–31 Mart, iki sınır, 29 Şubat, ters aralık, iki mağazada aynı numara, kapsam, demo geçmiş ucu); panel ekran testi 360/390/1280 (Mart + Trendyol, liste = sayaç = CSV, ters aralık, yıl, hiç arşivlenmemiş dönem, Dönemi temizle ≥ 44 px).

## 2026-12-20 · #140 inceleme turu (PR #144, inceleme 6427718544)

- **4990985297 [P2]:** Genel Bakış'taki Sipariş tutarı, Sipariş sayısı ve kanal payı bağlantıları artık gösterilen dönemi (Son 7/14 gün) taşır (`goOrders(…, fromOverview)`); menüden Siparişler'e girişte Siparişler'in kendi dönemi (yıl/özel aralık) korunur.
- **4990985300 [P2]:** Siparişler'in para birimi seçenekleri dönem kaynağından da türer (`orderCurrencies`); yalnız arşivde kalan para birimi seçilebilir. Liste, sayaç ve CSV aynı `orderSource` + `orderCode` kümesini kullanır. Satış özetinin para birimi seçenekleri değişmedi.
- **Testler (panel ekran testi 360/390/1280):** güncel veride yalnız TRY, Mart arşivinde USD: seçenekler TRY/USD, USD'de liste = sayaç = CSV = 1 kayıt; Mart filtresi menüden Genel Bakış'a gidip dönünce korunur; Genel Bakış Son 14 gün iken Sipariş sayısı (2) ve kanal payı aynı iki kaydı açar.

## 2026-12-20 · #140 ikinci inceleme turu (PR #144, inceleme 6428499830)

- **4991516950 [P2]:** Siparişler arşivi (Yıl / Özel aralık) geçmiş ucunu `scope=orders` ile ister. Bu kapsam `needs.orders.read` (Siparişler görüntüleme) ister ve sipariş alanlarını mağaza aktarımıyla aynı (tutar, satır satışı dahil) döndürür. Rapor girdileri ve komisyonlar boş kalır, komisyon hesaplanmaz. Kapsamsız istek (stok planı) değişmedi: Yönetim/Genel Bakış yetkisi olmayan üye talep girdisini (`demandOrders`, tutar `null`) alır. Kokpit ve Yönetim girdileri bu üyeye kapalı (403).
- **Testler:** `members-api`: yalnız `{siparisler:"view"}` üye arşivde tutar 500, girdi/komisyon yok, gövdede Yönetim/komisyon verisi yok; kapsamsız istekte tutar `null`; Siparişler yetkisi olmayan üyede `scope=orders` 403; kokpit/Yönetim 403. Panel ekran testi 360/390/1280: aynı üye Son 7 günde ₺100,00 görür; Mart ve 2026 arşiv listesinde aynı tutar, CSV Tutar sütunu 100.
- **Eski kod deneyi:** istemci `scope` göndermeyince ekran testi düşer (listede "—", CSV'de boş tutar).

## 2026-12-22 · #145 Ürün kartı silme ve arşivleme

- **Silme:** Ürünler ve stok → kart → Diğer → Sil. Yalnız hiç kullanılmamış kart (stok 0; hareket, alış, satış, mağaza siparişi ve ilan bağlantısı yok) onayla kalıcı silinir. Koşullar silmeyle aynı D1 batch'inde denetlenir; silinemeyen kartın nedenleri pencerede yazılır ve arşivleme önerilir.
- **Arşiv:** `direct_products.archived_at` (migration `0028_kart_arsivi`, boş = aktif). Arşivdeki kart yeni alış, satış ve stok girişinde kullanılamaz; eski fatura, satış, hareket ve raporda kalır. Envanterde "Arşiv (n)" görünümünden geri alınır. Stok bakiyesi ve mağaza ilanı değişmez.
- **Karar:** Arşivlemek için stok sıfır olması istenmez; bağlı ilanın eşitlemesi sürer (pencere söyler). Aynı SKU veya kombinasyonla yeni kart açılırken arşivdeki kart söylenir.
- **Testler:** `tests/product-archive.test.ts` (kural + demo), `tests/product-archive-api.mjs` (0028 öncesi kart, her bağlantı türünde ret, araya giren stok girişi, arşiv, yetki ve çalışma alanı), yeni `tests/cards-e2e.mjs` (360/390/1280; `test:panel-e2e` içinde), demo ekran testi.
- **Demo ekran testi:** `main`'de de düşen Stok planı adımı düzeltildi: satış sonrası demo eşitlemesi mağaza aktarımını yeniler, panel yeni aktarımı 30 sn'lik yenilemede okur; test artık 45 sn bekler (ürün davranışı değişmedi; bu arada "Satış geçmişi okunuyor…" görünür).

## 2026-12-22 · #146 Doğrudan Satış'ta aramalı ürün seçimi

- **Alan:** Ayrı arama kutusu ve açılır liste kalktı; her satırda tek aramalı alan var. Ad, SKU veya barkodla aranır, tam SKU/barkod üsttedir. Barkod okuyucunun Enter'ı tam eşleşmeyi seçer, satışı göndermez.
- **Satır bağımsızlığı:** Arama metni ve seçim satırın kendisindedir; diğer satırların ürünü, adedi ve fiyatı değişmez. Başka satırda seçili, stoksuz veya arşivdeki kart yazılırsa nedeni söylenir.
- **Değişmeyen:** Satış kaydı, fiziki stok düşümü ve bağlı mağaza eşitlemesi. Şema değişikliği yok.
- **Testler:** `tests/sale-search.test.ts`, `tests/cards-e2e.mjs` (360/390 dokunma, 1280 klavye; iki satır, barkod + Enter, isteksiz seçim, tek stok düşümü); panel ve demo ekran testlerinin satış adımları yeni alanı kullanır.

## 2026-12-22 · #145 inceleme turu (PR #149, inceleme 6459105697)

- **5016484061 [P2]:** Arşivdeki karta yeni alış taslağı bağı kaydedilmez (canlı ve demo). Etkinlik taslağın yazıldığı D1 batch'inde denetlenir; seçimle kayıt arasında başka oturum kartı arşivlerse taslak yazılmaz. Arşivden önceki taslak okunur, öteki alanları kaydedilir ve kartı değiştirilir; aynı satırda kayıtlı eski bağ yeni bağ sayılmaz.
- **Testler:** `product-archive-api` (yeni taslak reddi, araya giren arşiv, eski taslağın okunması/kaydı/kart değişimi, başka satıra taşıma reddi) ve `product-archive.test.ts` (aynı kurallar demoda).

## 2026-12-22 · #146 inceleme turu (PR #150, inceleme 6459105035)

- **5016483569 [P1]:** Doğrudan Satış'ın ürün alanındaki Enter satış formunu hiçbir durumda göndermez; ürün seçili ve liste kapalıyken de. Açık listede işaretli öneri varsa yalnız onu seçer. Satış "Kaydet ve stoktan düş" ile kaydedilir.
- **Testler:** `cards-e2e` 360/390/1280 (dolu, geçerli form: seçimden sonra, Escape'ten sonra ve işaretsiz açık listede Enter → satış POST'u 0, satış kaydı ve stok hareketi yok) ve demo ekran testi.

## 2026-12-22 · #147 Cari İşlemler: yeni cari, iade ve ekstre

- **İşlemler:** Yeni cari, Ödeme gir ve İade gir sayfanın başında. Yeni cari Satın alma'daki satıcı kaydıdır; cari seçilmeden Ödeme gir veya İade gir önce cariyi sorar.
- **İade:** Mal iadesi (borçtan düşer, yöntemsiz) ve para iadesi (yöntemli) ayrı harekettir. Para iadesi tedarikçideki alacağa dayanmak zorundadır; aynı tutar iki kez düşmez. Düzeltme ters kayıtla. İade stok adedini değiştirmez.
- **Ekstre:** Tarih, İşlem, Belge/Açıklama, Ödeme yöntemi, Borç, Alacak, Bakiye. Tarih filtresi önceki bakiyeyi devreder, para birimleri ayrıdır.
- **Şema:** `0029_tedarikci_iadeleri.sql` yalnız yeni tablo ekler. Eski ödeme ve faturalar değişmez.
- **Testler:** `tests/cari-statement.test.ts`, `tests/cari-api.mjs` (0029 uyumluluğu, tekrar, yarış, yetki), `tests/cari-e2e.mjs` (360/390/1280); panel ve demo ekran testleri yeni düğmelerle.

## 2026-12-22 · #148 Satın alma'da faturayla birlikte ödeme

- **Giriş:** Fatura formunda isteğe bağlı ödenen tutar, yöntem ve tarih. Boşsa yalnız fatura işlenir. Taslak ödeme oluşturmaz.
- **Kesinleşme:** Fatura Alacak, bağlı ödeme Borç olarak iki ayrı ekstre hareketi. Aynı batch'te yazılır; başarısız onayda ödeme kalmaz, tekrarlanan istek ikinci ödeme yazmaz.
- **Yetki:** Ödeme için mevcut Cari İşlemler yazma yetkisi gerekir.
- **Şema:** `0030_faturayla_odeme.sql` boş olabilen `payment_draft` sütunu ekler; eski taslaklar ödemesiz okunur.
- **Testler:** `tests/purchase-payment-api.mjs`, `tests/cari-e2e.mjs` (#148, 360/390/1280), demo ekran testinde yeni adım, `tests/cari-statement.test.ts`.

## 2026-12-22 · #138 Cari seçimine göre alış ve ödeme geçmişi

- **Ekran:** Cari İşlemler'de ikinci alt sekme. Seçili carinin faturaları; her faturada ürün/SKU, miktar, vade, ödenecek, ödenen, kalan ve bağlı ödemeler (tarih, yöntem, ayrılan tutar). Faturaya dağıtılmamış avans ayrı.
- **Veri:** Ekstreyle aynı cari hesaptan türer; ikinci ekstre veya ayrı hesap yok. Şema değişikliği yok.
- **Filtre ve CSV:** Tarih, ürün/SKU, fatura no, ödeme yöntemi, durum; sunucuda uygulanır. CSV filtrelenmiş bütün sonucu indirir, fatura tutarı tek satırdadır.
- **Yetki:** Fatura ayrıntısı ve PDF yalnız Satın alma yetkisi olana açılır.
- **Testler:** `tests/supplier-history.test.ts`, `tests/cari-gecmis-api.mjs`, `tests/cari-e2e.mjs` (#138, 360/390/1280), demo ekran testinde yeni adım.
- **İnceleme düzeltmesi (5017316339):** Liste, sayfalama ve CSV tek cari + filtre sorgusuna bağlandı. Yeni filtre yüklenirken veya hata verince eski satırlar ve eylemler kalkar; CSV beklerken cari veya filtre değişirse dosya inmez. Geciktirilmiş liste, sayfa ve CSV yanıtları ekran testinde.

## 2026-12-23 · #154 Demo Atlas Tedarik başlangıç örneği

- Statik demo her açılışta ve yenilemede Demo Atlas Tedarik carisini, örnek PDF'li `DEMO-ATLAS-02` alış faturasını, nakit ve kart ödemelerini ve mal iadesini kurar. Kalan 120 TL'dir. Tarihler demo açılışına göre hesaplanır, vade 15 gündür.
- Fatura mevcut EV-118 açılış bakiyesinin bir bölümünü açıklar. Cari geçmişi, ekstre ve CSV aynı bellek kayıtlarından türetilir. Üretim verisi ve şema değişmez.

## 2026-12-23 · #156 Cari Ekstre tablosu

- Ekstrede cari, dönem ve para birimi başlığı, Belge / Referans ve Açıklama sütunları, devir ve dönem toplamı bulunur. Borç, Alacak ve yürüyen bakiye mevcut hesapla gösterilir.
- Satın alma görüntüleme yetkisi olan kullanıcı fatura referansından işlenmiş faturayı ve varsa PDF'yi açabilir. Küçük ekranda açıklamalar açılır, tutarlar etiketli kalır. Şema değişikliği yok.

## 2026-12-23 · #158 Ekstrede Fatura No ve PDF

- Fatura numaraları ayrı sütunda yer alır. Bağlı ödemeler ve iadeler fatura bağını korur. Belge / Referans alanı dekont ve belge referansını taşır.
- Satın alma görüntüleme yetkisi ve belge varsa numara mevcut PDF'yi yeni sekmede açar. Yetkisiz veya belgesiz satırda numara metin olarak kalır. Bakiye ve veri şeması değişmez.
