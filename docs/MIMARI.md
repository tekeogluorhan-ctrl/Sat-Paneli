# Kanal Atlası mimarisi

## Kapsam

Kanal Atlası satıcı için bir operasyon ve analiz panelidir. İlk sürümde Trendyol ve Shopify üzerinden sipariş, katalog fiyatı ve stok okunur. Kullanıcı güncellemeyi panelden başlatır. Mağaza bağlantısı olmayan oturumlar örnek katalog ve siparişlerle çalışır. Ürün kârlılığı, kayıtlı senaryo girdilerinden hesaplanır. Gerçekleşen sipariş kârlılığı için ayrı veri modeli gerekir.

## Veri akışı

```mermaid
flowchart TD
  UI["Panel ve raporlar"] --> C["Kanal API rotası"]
  UI --> P["Kârlılık API rotası"]
  C --> S["Kanal adaptörleri"]
  S --> TY["Trendyol"]
  S --> SH["Shopify"]
  C --> D[("D1")]
  P --> D
```

| Katman | Konum | Sorumluluk |
| --- | --- | --- |
| Panel | `app/dashboard.tsx`, `app/records.tsx`, `app/profit/` | Satış özeti, sipariş ve stok, ürün kârlılığı, kanal ayrıntıları ve CSV |
| Kârlılık hesabı | `lib/commerce/profit.ts` | Birim ve toplam maliyet, komisyon, marj, SKU ve para birimi bazında toplama |
| Kanal adaptörleri | `lib/commerce/providers.ts` | Trendyol ve Shopify istekleri, yanıt doğrulama, kalemlerin ortak modele dönüştürülmesi |
| Uygulama API’si | `app/api/channels/route.ts`, `app/api/profits/route.ts` | Oturum, istek doğrulaması, hesap bazında okuma ve yazma |
| Veri ve yayın | `db/schema.ts`, `drizzle/`, `worker/index.ts` | Cloudflare D1 tabloları, SQL geçişleri, Vinext Worker giriş noktası |

## Verinin sahipliği ve güncellenmesi

- `channels` bir kullanıcı ve kanal için son başarılı ürün ve sipariş aktarımını, bağlantı durumunu ve şifreli kanal erişim bilgisini tutar. Yenileme hatasında son başarılı aktarım gösterilir. Her kanal için sipariş ve varyant aktarımı 400 kayıtla sınırlıdır. Son 14 gün dahildir.
- `product_analyses` kullanıcıya ait senaryoları tutar. Kullanıcı, kanal, para birimi ve SKU birleşimi başına bir kayıt vardır. Aynı SKU farklı kanallarda ayrı fiyat ve maliyetle hesaplanabilir. Katalogdan seçim, son alınan satış fiyatını başlatır. Alış, kargo, diğer maliyet, komisyon ve analiz adedi elle girilir.
- Kullanıcı anahtarı ChatGPT Sites’ın doğruladığı oturum kimliğinden alınır. Özel kayıt okumaları ve değişiklikleri bu kimliğe göre filtrelenir. Revizyon bilgisi eşzamanlı düzenlemelerde ezilmeyi engeller. Mağaza erişim anahtarı yalnızca sunucu tarafında çözülür.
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

## Gerçekleşen ürün kârlılığı için önerilen sonraki adım

1. Sipariş paketlerini ve bütün ürün satırlarını sabit kanal kimlikleriyle sakla. İptal, iade, bölünmüş paket ve eksik SKU olaylarını ayrı işle.
2. Alış maliyetine geçerlilik tarihi ekle. Gerçek komisyon, kargo ve iade giderini kanalın sağladığı satırlarla eşleştir. Maliyet bilgisi bulunamayan satırı raporda işaretle.
3. Kullanıcı tarih aralığı seçtiğinde sipariş satırı, SKU ve kanal seviyesinde gerçekleşen kârı göster. Mevcut senaryo raporunun hesabını ve kayıt geçmişini koru.
