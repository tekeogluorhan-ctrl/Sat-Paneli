# Ticaret Entegre Paneli geliştirme talimatları

- [Mimariyi](docs/MIMARI.md) ve çalışacağın GitHub Issue’nun kabul ölçütlerini oku. Yalnızca o işin kapsamındaki davranışı değiştir.
- React ve TypeScript panelini mevcut bileşenlerle geliştir. Mağaza çağrılarını Worker tarafındaki adaptörlerde, hesaplamaları `lib/commerce/profit.ts` içinde tut.
- Bağlantıları ve analiz kayıtlarını her sunucu sorgusunda doğrulanmış kullanıcı kimliğine göre sınırla. Sağlayıcı anahtarlarını tarayıcıya, Git geçmişine, test verilerine, issue’ya veya loga ekleme.
- Bütün hesaplarda sabit iki ondalık ölçeği ve kârlılık raporunun para birimi ayrımını koru. Ölçütleri değiştirirken aynı SKU’nun farklı kanal ve adetlerini test et.
- Şema değiştiğinde Drizzle ile yeni, ileri dönük migration üret. Önceden uygulanmış SQL dosyaları ve migration metaverisini değiştirme.
- Her oturumun başında durum senkronu yap: [geliştirme günlüğünün](docs/GELISTIRME_GUNLUGU.md) son girdilerini ve `main`'in son commit'lerini oku. `chatgpt-yazdi` etiketli birleşmiş PR'ları [iş akışındaki](docs/IS_AKISI.md) "Claude geri döndüğünde" adımlarıyla gözden geçir ve sonucu Orhan'a bildir.
- "Sıradaki görevi al" denince senkrondan sonra şu sırayla bak: önce `degisiklik-istendi`, sonra cevabı gelmiş `soru-var`, sonra `claude-hazir`. Hazır görev yoksa söyle ve değişiklik yapma. `chatgpt-calisiyor` etiketli issue'lara dokunma. `main`'e doğrudan commit atma.
- İşleri [iş akışına](docs/IS_AKISI.md) göre al: açık ve `claude-hazir` etiketli en küçük numaralı issue'yu seç, etiketi `claude-calisiyor` yap, `issue-<numara>-<kisa-ad>` dalında çalış. Issue'nun dalı veya taslak PR'ı zaten varsa devir notunu oku ve aynı daldan devam et. Belirsizlikte tahmin etme; soruyu issue'ya yaz ve `soru-var` ekle. `degisiklik-istendi` etiketli issue'larda önce PR yorumlarını düzelt.
- Limit her an bitebilir: ilk anlamlı commit'ten sonra taslak PR aç, "Durum" listesinde biten ve kalan adımları güncel tut, her adımdan sonra dalı push'la.
- `npm test`, `npx tsc --noEmit` ve `npm run build` sonuçlarını PR’a yaz. Test edemediğin akışları belirt. PR'ı [şablonla](.github/pull_request_template.md) doldur, `Closes #<numara>` yaz, [geliştirme günlüğünün](docs/GELISTIRME_GUNLUGU.md) sonuna girdi ekle, PR'ı incelemeye hazır yap ve issue etiketini `inceleme-bekliyor` yap. Birleştirme ve yayını inceleme sonrasında ChatGPT'ye bırak.
