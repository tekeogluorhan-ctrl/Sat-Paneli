# Ticaret Entegre Paneli geliştirme talimatları

- [Mimariyi](docs/MIMARI.md) ve çalışacağın GitHub Issue’nun kabul ölçütlerini oku. Yalnızca o işin kapsamındaki davranışı değiştir.
- React ve TypeScript panelini mevcut bileşenlerle geliştir. Mağaza çağrılarını Worker tarafındaki adaptörlerde, hesaplamaları `lib/commerce/profit.ts` içinde tut.
- Bağlantıları ve analiz kayıtlarını her sunucu sorgusunda doğrulanmış kullanıcı kimliğine göre sınırla. Sağlayıcı anahtarlarını tarayıcıya, Git geçmişine, test verilerine, issue’ya veya loga ekleme.
- Bütün hesaplarda sabit iki ondalık ölçeği ve kârlılık raporunun para birimi ayrımını koru. Ölçütleri değiştirirken aynı SKU’nun farklı kanal ve adetlerini test et.
- Şema değiştiğinde Drizzle ile yeni, ileri dönük migration üret. Önceden uygulanmış SQL dosyaları ve migration metaverisini değiştirme.
- Bir çalışma dalında ilerle. `npm test`, `npx tsc --noEmit` ve `npm run build` sonuçlarını PR’a yaz. Test edemediğin akışları belirt. PR aç, yayını inceleme sonrasında yapacak kişiye bırak.
