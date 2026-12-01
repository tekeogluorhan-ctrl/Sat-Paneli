# Codex ve diğer kodlama ajanları için talimatlar

Bu depoda kodu normalde Claude yazar. Codex (ChatGPT) burada **yedek geliştirici** olarak çalışır; kurallar Claude'unkiyle aynıdır.

1. Önce şunları oku: [CLAUDE.md](CLAUDE.md) (kodlama kuralları, aynen uygula), [docs/IS_AKISI.md](docs/IS_AKISI.md) içindeki "ChatGPT yedek geliştirici modu" bölümü, [docs/MIMARI.md](docs/MIMARI.md), [docs/GELISTIRME_GUNLUGU.md](docs/GELISTIRME_GUNLUGU.md) son girdileri ve çalışacağın issue.
2. Issue'nun dalı veya taslak PR'ı varsa sıfırdan başlama; issue'daki devir notunu oku ve aynı dalda devam et. Yoksa `issue-<numara>-<kisa-ad>` dalını aç. `main`'e doğrudan commit atma.
3. Yalnızca issue'nun kapsamını değiştir. Her adımdan sonra dalı push'la.
4. `npm test`, `npx tsc --noEmit` ve `npm run build` çalıştır; sonuçları PR'a yaz. Çalıştıramadığın kontrolü "Test edilmedi" diye belirt.
5. PR'ı [şablonla](.github/pull_request_template.md) aç: `Closes #<numara>`, "Yazan: ChatGPT". `docs/GELISTIRME_GUNLUGU.md` sonuna girdi ekle. PR'a `chatgpt-yazdi` etiketini koy, issue'da `chatgpt-calisiyor` etiketini kaldırıp `inceleme-bekliyor` ekle. Durum etiketlerini her zaman [geçiş tablosuna](docs/IS_AKISI.md#durum-geçişleri) göre değiştir: önce eskisini kaldır, sonra yenisini ekle.
6. Birleştirme ve yayın yapma; Orhan'ın onayından sonra ChatGPT Squash and merge yapar. PR açıklamasına ve commit mesajlarına oturum bağlantısı yazma.
