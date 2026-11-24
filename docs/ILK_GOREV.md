# Claude Code için ilk iş

Ürün kârlılığı sekmesinin kayıt ve rapor akışını doğrula. Önce [mimariyi](MIMARI.md) ve [kurulum adımlarını](../README.md) oku. Çalışmayı `test/urun-karliligi-akisi` dalında yap. Hata bulursan onar ve aynı hatayı yakalayan küçük bir regresyon testi ekle.

## Kabul ölçütleri

- Örnek rapor mağaza hesabı olmadan açılıyor. Kendi analizini ekleyen kullanıcı tüm sayfayı yenilediğinde kaydını görebiliyor.
- Elle girilen ve katalogdan başlatılan kayıtlar çalışıyor. Satış, alış, kargo, diğer maliyet ve komisyon düzenlendiğinde rapor güncelleniyor.
- 1.000 TL satış, 600 TL alış, 60 TL kargo, 40 TL ek gider ve %10 komisyon için 800 TL birim maliyet, 200 TL birim kâr ve %20 marj görünüyor.
- Aynı SKU için Trendyol ve Shopify adetleri ağırlıklı raporlanıyor. EUR ve TRY tutarları birbirine eklenmiyor.
- Zarar ve kanal filtreleri CSV’ye de uygulanıyor. Dosya Türkçe karakterleri ve ondalık virgülü koruyor.
- Aynı kayıt iki oturumda düzenlenirse eski revizyon güncel değeri ezmiyor.
- Mevcut sipariş, stok ve bağlantı ekranları açılıyor. Testler geliştirici oturumu ve temsili verilerle çalışıyor.

PR açıklamasına uygulanan kontrolleri ve sonucu yaz. Canlı mağaza veya yayın erişimi gerektiren doğrulamaları ayrı belirt.
