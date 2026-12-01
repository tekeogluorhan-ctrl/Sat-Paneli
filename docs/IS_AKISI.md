# ChatGPT ve Claude iş akışı

Bu depoda üç taraf çalışır. Her işin tek kaydı GitHub Issue'dur. Konuşmalar, kararlar ve inceleme notları issue ile PR üzerinde, yapılan işlerin özeti [geliştirme günlüğünde](GELISTIRME_GUNLUGU.md) tutulur.

| Rol | Kim | Ne yapar |
| --- | --- | --- |
| İstek sahibi | Orhan | ChatGPT'ye ne istediğini söyler, birleştirme ve canlıya alma kararını onaylar. |
| Mimar ve gözden geçiren | ChatGPT | Mimariyi tasarlar, issue'yu yazar, PR'ı inceler, birleştirir ve canlıya alır. |
| Geliştirici | Claude | `claude-hazir` etiketli issue'yu alır, dalda uygular, PR açar, inceleme notlarını düzeltir. |
| Yedek geliştirici | ChatGPT | Claude'un limiti bittiğinde veya Orhan "bunu sen yap" dediğinde kodlamayı devralır. |

## Akış

```mermaid
flowchart LR
  O["Orhan: istek"] --> G1["ChatGPT: mimari + issue"]
  G1 -->|claude-hazir| C1["Claude: dal + kod + test"]
  G1 -->|"Claude limiti bitti"| X1["ChatGPT: yedek kodlama"]
  C1 -->|"limit bitti, devir"| X1
  C1 -->|"PR, inceleme-bekliyor"| G2["ChatGPT: inceleme"]
  X1 -->|"PR, chatgpt-yazdi"| G2
  G2 -->|degisiklik-istendi| C1
  G2 -->|"Orhan onayı"| M["ChatGPT: merge"]
  M --> L["ChatGPT Sites: canlı yayın"]
  L -->|canlida| K["Issue kapanır"]
  K -.->|chatgpt-yazdi| R["Claude: sonradan gözden geçirme"]
```

1. **İstek.** Orhan isteği ChatGPT'ye anlatır.
2. **Mimari ve issue.** ChatGPT [görev şablonuyla](../.github/ISSUE_TEMPLATE/gorev.md) bir issue açar: amaç, kapsam, kapsam dışı, mimari kararlar, etkilenen dosyalar, veri ve şema değişikliği, kabul ölçütleri, test senaryoları, canlı doğrulama. Issue hazır olduğunda `claude-hazir` etiketini ekler. Etiketsiz issue taslak sayılır, Claude ona dokunmaz.
3. **Uygulama.** Claude issue'yu alır, `claude-hazir` yerine `claude-calisiyor` koyar ve issue'ya başladığını yazar. `issue-<numara>-<kisa-ad>` dalında çalışır, [CLAUDE.md](../CLAUDE.md) kurallarına uyar. İlk anlamlı commit'ten sonra **taslak (draft) PR** açar ve her adımdan sonra dalı push'lar. Taslak PR'daki "Durum" listesi neyin bittiğini, neyin kaldığını gösterir; limit ortada biterse iş kaybolmaz.
4. **PR.** Claude [PR şablonunu](../.github/pull_request_template.md) doldurur: `Closes #<numara>`, kabul ölçütlerinin tek tek durumu, `npm test`, `npx tsc --noEmit`, `npm run build` sonuçları ve [geliştirme günlüğüne](GELISTIRME_GUNLUGU.md) bir girdi. PR'ı incelemeye hazır yapar, issue etiketini `inceleme-bekliyor` olarak değiştirir. Claude birleştirmez ve yayımlamaz.
5. **İnceleme.** ChatGPT PR'ı issue'daki kabul ölçütlerine göre inceler. Düzeltme gerekiyorsa PR'a yorum yazar ve issue'ya `degisiklik-istendi` ekler. Claude aynı dalda düzeltir, yorumları yanıtlar ve etiketi tekrar `inceleme-bekliyor` yapar.
6. **Canlıya alma.** Orhan onay verdikten sonra ChatGPT PR'ı `main`'e birleştirir (`Closes #` satırı issue'yu kapatır), birleşen commit'i ChatGPT Sites paneline yayımlar, issue'daki "Canlı doğrulama" adımlarını yapar ve issue'ya `canlida` ekler. GitHub'a push tek başına canlı sürümü değiştirmez.

## Claude işi nasıl alır

Claude kendiliğinden çalışmaz; bir oturum açılınca işe başlar. Orhan, Claude Code'da (web veya telefon) bu depoyu seçip şunu yazar:

> Sıradaki görevi al.

Claude bu cümleyle şu sırayı izler:

0. **Durum senkronu (her oturumda).** [Geliştirme günlüğünün](GELISTIRME_GUNLUGU.md) son girdilerini ve `main`'deki son commit'leri okur. `chatgpt-yazdi` etiketli birleşmiş PR'ları gözden geçirir (aşağıda "Claude geri döndüğünde"). Böylece ChatGPT'nin yaptığı her şeyden haberdar olur.
1. `degisiklik-istendi` etiketli açık issue varsa PR yorumlarını düzeltir.
2. `soru-var` etiketli issue'larda cevap gelmişse işe devam eder.
3. Yoksa `claude-hazir` etiketli en küçük numaralı issue'yu alır. Issue'nun dalı veya taslak PR'ı zaten varsa (devir yapılmışsa) sıfırdan başlamaz, devir notunu okuyup oradan devam eder.
4. Hiçbiri yoksa "Hazır görev yok" der ve değişiklik yapmaz.

`chatgpt-calisiyor` etiketli issue'lara dokunmaz. Belirli bir iş için "#18 numaralı görevi al" da yazılabilir. İstenirse Claude'da bu kontrolü belli saatlerde yapan zamanlanmış bir görev kurulabilir.

## ChatGPT yedek geliştirici modu

Claude'un kullanım limiti bittiğinde geliştirme durmaz. Bu modu yalnızca Orhan başlatır: "Claude'un limiti bitti, devam et" veya "bunu sen kodla" der. ChatGPT kendi kararıyla kodlamaya geçmez.

**Devralma**

- Issue `claude-hazir` ise: ChatGPT etiketi `chatgpt-calisiyor` yapar ve `issue-<numara>-<kisa-ad>` dalını açar.
- Issue `claude-calisiyor` ise (Claude yarıda kaldıysa): ChatGPT Claude'un dalını ve taslak PR'ındaki "Durum" listesini okur, issue'ya devir notu yazar ("ChatGPT devraldı; biten: …, kalan: …"), etiketi `chatgpt-calisiyor` yapar ve **aynı dalda** devam eder.

**Kodlama**

- Kodu Codex ile veya GitHub'a yazabilen başka bir yolla yazar. Codex depodaki [AGENTS.md](../AGENTS.md) dosyasını okur; kurallar Claude'unkiyle aynıdır.
- `npm test`, `npx tsc --noEmit` ve `npm run build` çalıştırır. Çalıştıramadıysa PR'da "Test edilmedi" diye açıkça yazar.
- PR şablonunda "Yazan" alanına `ChatGPT` yazar, [geliştirme günlüğüne](GELISTIRME_GUNLUGU.md) girdi ekler ve PR'a `chatgpt-yazdi` etiketini koyar.

**İnceleme ve yayın**

- Kodu yazan ChatGPT olduğu için kendi incelemesini PR şablonundaki listeyle yapar ve Orhan'a riskleri açıkça söyler. Testler çalıştırılmadıysa bunu Orhan'ın onayından önce belirtir.
- Orhan onaylarsa normal akıştaki gibi birleştirir ve yayımlar. `chatgpt-yazdi` etiketi PR'da kalır.

**Claude'a geri devir**

Claude'un limiti döndüğünde iş yarımsa Orhan ChatGPT'ye "Claude'a devret" der. ChatGPT o ana kadarki işi dala push'lar, issue'ya devir notu yazar ve etiketi `claude-hazir` yapar. Claude aynı daldan devam eder.

## Claude geri döndüğünde

Claude her oturumun başında (adım 0) ChatGPT'nin yaptıklarını öğrenir:

1. [Geliştirme günlüğünde](GELISTIRME_GUNLUGU.md) kendi son girdisinden sonraki girdileri okur.
2. `chatgpt-yazdi` etiketli birleşmiş PR'ların değişikliklerini `CLAUDE.md` kurallarına ve issue'nun kabul ölçütlerine göre gözden geçirir, testleri `main` üzerinde çalıştırır.
3. Sorun yoksa PR'a "Claude gözden geçirdi, sorun yok" yorumu yazar ve `chatgpt-yazdi` etiketini kaldırır.
4. Sorun varsa PR'a bulguyu yazar ve `bug` etiketli, `claude-hazir` etiketi **olmayan** bir issue açar. ChatGPT bu issue'yu inceleyip mimari kararı ekler ve `claude-hazir` yapar. Sonra `chatgpt-yazdi` etiketini kaldırır.
5. Bu gözden geçirmenin özetini Orhan'a tek paragrafla bildirir, sonra sıradaki göreve geçer.

## Etiketler

**Durum etiketleri.** Bir issue'da aynı anda bunlardan yalnızca biri bulunur.

| Etiket | Kim koyar | Anlamı |
| --- | --- | --- |
| `claude-hazir` | ChatGPT | Issue tamam, Claude alabilir. |
| `claude-calisiyor` | Claude | Claude bu issue üzerinde çalışıyor. |
| `chatgpt-calisiyor` | ChatGPT | Yedek geliştirici modunda ChatGPT kodluyor; Claude dokunmaz. |
| `inceleme-bekliyor` | Kodu yazan | PR açık, inceleme ve Orhan onayı bekleniyor. |
| `degisiklik-istendi` | ChatGPT | PR'da düzeltme gerekiyor, Claude devralır. |
| `soru-var` | İkisi de | Belirsizlik var; soru issue'da yazılı, cevap gelene kadar iş durur. |
| `canlida` | ChatGPT | Değişiklik yayında, issue kapanabilir. |

**İşaret etiketi.** Durum etiketiyle birlikte durabilir.

| Etiket | Kim koyar | Kim kaldırır | Anlamı |
| --- | --- | --- | --- |
| `chatgpt-yazdi` | ChatGPT | Claude | Kodu ChatGPT yazdı; Claude henüz gözden geçirmedi. |

## Geliştirme günlüğü

[GELISTIRME_GUNLUGU.md](GELISTIRME_GUNLUGU.md), kim yazarsa yazsın her PR'da bir girdi alır: tarih, issue, PR, yazan, ne değişti, yeni mimari kararlar ve dikkat edilecekler. Girdiler dosyanın sonuna eklenir. Bu dosya Claude ile ChatGPT'nin ortak hafızasıdır; ikisi de oturuma başlarken son girdileri okur.

## Belirsizlik

Claude veya ChatGPT kabul ölçütünde çelişki, eksik bilgi veya kapsam dışına taşan bir ihtiyaç görürse tahminle ilerlemez. Sorusunu issue'ya yazar ve `soru-var` ekler. Cevap gelince `soru-var` kaldırılır, önceki durum etiketi geri konur.

## ChatGPT GitHub'a yazamazsa

ChatGPT'nin GitHub bağlantısı bazı oturumlarda yalnızca okuma yapabilir. O durumda akış bozulmaz:

- **Issue:** ChatGPT başlığı ve şablona göre doldurulmuş gövdeyi kopyalanabilir bir blok olarak verir. Orhan GitHub'da "New issue → Görev (ChatGPT → Claude)" ile açar, gövdeyi yapıştırır ve `claude-hazir` etiketini ekler.
- **İnceleme:** ChatGPT inceleme notlarını dosya ve satır belirterek verir. Orhan notları PR'a yorum olarak ekler ve issue etiketini `degisiklik-istendi` yapar.
- **Yedek kodlama:** ChatGPT, Orhan'ın Codex'e yapıştıracağı görev metnini verir (depo, issue numarası, dal adı, `AGENTS.md`'ye uy, PR aç, `chatgpt-yazdi` etiketi).
- **Birleştirme:** Orhan GitHub'da "Squash and merge" düğmesine basar; yayını ChatGPT Sites panelinden ChatGPT yapar.

## Canlıda sorun çıkarsa

ChatGPT canlı doğrulamada hata görürse yayını önceki commit'e geri alır, `bug` etiketli yeni bir görev issue'su açar ve eski issue'yu bağlantı olarak yazar. Kapanmış issue yeniden açılmaz.

## Kurallar

- `main` dalına doğrudan commit atılmaz; her değişiklik bir PR'dan geçer.
- Bir PR tek bir issue'yu kapatır. Büyük işler ChatGPT tarafından küçük issue'lara bölünür.
- Aynı issue'da aynı anda yalnızca bir geliştirici çalışır; devir her zaman issue'ya yazılan devir notuyla yapılır.
- Claude birleştirmez ve yayımlamaz. ChatGPT, Orhan onaylamadan birleştirmez ve yayımlamaz.

## Güvenlik

Mağaza anahtarları, `CHANNEL_VAULT_KEY` ve oturum bilgileri issue'ya, PR'a, yoruma, günlüğe veya loga yazılmaz. Canlı mağaza ya da yayın erişimi isteyen doğrulamalar PR'da ayrıca belirtilir ve ChatGPT tarafından yayından önce yapılır.
