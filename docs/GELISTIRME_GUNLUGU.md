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
