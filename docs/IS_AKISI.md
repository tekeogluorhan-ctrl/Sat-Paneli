# ChatGPT ve Claude iş akışı

Bu depoda üç taraf çalışır. Her işin tek kaydı GitHub Issue'dur. Konuşmalar, kararlar ve inceleme notları issue ile PR üzerinde, yapılan işlerin özeti [geliştirme günlüğünde](GELISTIRME_GUNLUGU.md) tutulur.

| Rol | Kim | Ne yapar |
| --- | --- | --- |
| İstek sahibi | Orhan | ChatGPT'ye ne istediğini söyler; görev özetini, birleştirmeyi ve canlıya almayı onaylar. |
| Mimar ve gözden geçiren | ChatGPT | Mimariyi tasarlar, onaydan sonra issue'yu açar, PR'ı inceler, birleştirir ve canlıya alır. |
| Geliştirici | Claude | `claude-hazir` etiketli issue'yu alır, dalda uygular, PR açar, inceleme notlarını düzeltir. |
| Yedek geliştirici | ChatGPT | Claude'un limiti bittiğinde veya Orhan "bunu sen yap" dediğinde kodlamayı devralır. |

## Akış

```mermaid
flowchart LR
  O["Orhan: istek"] --> G0["ChatGPT: mimari + görev özeti"]
  G0 -->|"Orhan: Tamam"| G1["ChatGPT: issue açar, claude-hazir"]
  G0 -->|"Orhan: değiştir"| G0
  G1 --> C1["Claude: dal + kod + test"]
  G1 -->|"Claude limiti bitti"| D["Orhan: açık devralma onayı"]
  C1 -->|"limit bitti, iş yarım"| D
  D -->|"devam et / bunu sen kodla"| X1["ChatGPT: yedek kodlama, chatgpt-calisiyor"]
  X1 -->|"Orhan: Claude'a devret"| G1
  C1 -->|"PR, inceleme-bekliyor"| G2["ChatGPT: inceleme"]
  X1 -->|"PR, chatgpt-yazdi"| G2
  G2 -->|degisiklik-istendi| C1
  G2 -->|"Orhan onayı"| M["ChatGPT: Squash and merge, issue kapanır"]
  M --> L["ChatGPT Sites: yayın + canlı doğrulama"]
  L -->|başarılı| K["Issue: canlida"]
  L -->|hata| B["Geri al, inceleme-bekliyor kaldırılır, yeni bug görevi"]
  K -.->|chatgpt-yazdi| R["Claude: sonradan gözden geçirme"]
```

1. **İstek.** Orhan isteği ChatGPT'ye anlatır.
2. **Mimari ve görev özeti.** ChatGPT mimariyi tasarlar ve [görev şablonundaki](../.github/ISSUE_TEMPLATE/gorev.md) bölümlere göre kısa bir görev özeti hazırlar: amaç, kapsam, kapsam dışı, mimari kararlar, etkilenen dosyalar, veri ve şema değişikliği, kabul ölçütleri, test senaryoları, canlı doğrulama. Özeti issue açmadan **önce Orhan'a sunar**.
3. **Onay ve issue.** Orhan "Tamam" derse ChatGPT issue'yu şablonla açar ve `claude-hazir` etiketini ekler. Orhan değişiklik isterse ChatGPT özeti düzeltip tekrar sunar. Onaysız issue açılmaz; etiketsiz issue taslak sayılır, Claude ona dokunmaz.
4. **Uygulama.** Claude issue'yu alır: `claude-hazir` etiketini kaldırıp `claude-calisiyor` ekler ve issue'ya başladığını yazar. `issue-<numara>-<kisa-ad>` dalında çalışır, [CLAUDE.md](../CLAUDE.md) kurallarına uyar. İlk anlamlı commit'ten sonra **taslak (draft) PR** açar ve her adımdan sonra dalı push'lar. Taslak PR'daki "Durum" listesi neyin bittiğini, neyin kaldığını gösterir; limit ortada biterse iş kaybolmaz.
5. **PR.** Claude [PR şablonunu](../.github/pull_request_template.md) doldurur: `Closes #<numara>`, kabul ölçütlerinin tek tek durumu, `npm test`, `npx tsc --noEmit`, `npm run build` sonuçları ve [geliştirme günlüğüne](GELISTIRME_GUNLUGU.md) bir girdi. PR'ı incelemeye hazır yapar; issue'dan `claude-calisiyor` etiketini kaldırıp `inceleme-bekliyor` ekler. Claude birleştirmez ve yayımlamaz.
6. **İnceleme.** ChatGPT PR'ı issue'daki kabul ölçütlerine göre inceler. Düzeltme gerekiyorsa PR'a yorum yazar; issue'dan `inceleme-bekliyor` etiketini kaldırıp `degisiklik-istendi` ekler. Claude düzeltmeye başlarken `degisiklik-istendi` yerine `claude-calisiyor` koyar, aynı dalda düzeltir, yorumları yanıtlar ve bitince `claude-calisiyor` yerine `inceleme-bekliyor` koyar.
7. **Birleştirme.** PR uygunsa ChatGPT Orhan'a özet sunar ve onay ister. Orhan onay verdikten sonra ChatGPT PR'ı **Squash and merge** ile `main`'e birleştirir. PR'daki `Closes #<numara>` satırı issue'yu birleştirme anında kapatır; issue bu sırada `inceleme-bekliyor` etiketini taşımaya devam eder.
8. **Yayın ve `canlida`.** ChatGPT birleşen commit'i ChatGPT Sites paneline yayımlar ve issue'daki "Canlı doğrulama" adımlarını yapar. Yayın ve doğrulama **başarılı olursa** kapalı issue'dan `inceleme-bekliyor` etiketini kaldırıp `canlida` ekler ve sonucu issue'ya yorum olarak yazar. Başarısız olursa "Canlıda sorun çıkarsa" bölümü uygulanır; `canlida` verilmez. GitHub'a push tek başına canlı sürümü değiştirmez.

## Durum geçişleri

Bir issue'da aynı anda **yalnızca bir** durum etiketi bulunur. Her geçişte geçişi yapan kişi **önce eski etiketi kaldırır, sonra yenisini ekler**; ikisi aynı anda görünmez. Böylece issue hiçbir zaman iki iş kuyruğunda birden yer almaz.

| Eski etiket | Yeni etiket | Kim | Ne zaman |
| --- | --- | --- | --- |
| (yok) | `claude-hazir` | ChatGPT | Orhan görev özetine "Tamam" dedi, issue açıldı. |
| `claude-hazir` | `claude-calisiyor` | Claude | Claude işe başladı. |
| `claude-hazir` | `chatgpt-calisiyor` | ChatGPT | **Yalnızca Orhan açık devralma onayı verdiğinde** ("Claude'un limiti bitti, devam et" veya "bunu sen kodla"). |
| `claude-calisiyor` | `chatgpt-calisiyor` | ChatGPT | Claude'un limiti bitti **ve Orhan açık devralma onayı verdi**; devir notu yazıldı. Limitin bitmesi tek başına devralmayı başlatmaz. |
| `chatgpt-calisiyor` | `claude-hazir` | ChatGPT | Orhan "Claude'a devret" dedi; devir notu yazıldı. |
| `claude-calisiyor` veya `chatgpt-calisiyor` | `soru-var` | Soruyu soran geliştirici | Belirsizlik var; soru issue'ya yazıldı. |
| `soru-var` | `claude-hazir` | ChatGPT | Cevap yazıldı; soruyu Claude sormuştu. |
| `soru-var` | `chatgpt-calisiyor` | ChatGPT | Cevap yazıldı; soruyu ChatGPT (yedek geliştirici) sormuştu. |
| `claude-calisiyor` veya `chatgpt-calisiyor` | `inceleme-bekliyor` | Kodu yazan | PR incelemeye hazır. |
| `inceleme-bekliyor` | `degisiklik-istendi` | ChatGPT | İncelemede düzeltme gerekti. |
| `degisiklik-istendi` | `claude-calisiyor` | Claude | Claude düzeltmeye başladı. |
| `inceleme-bekliyor` | `canlida` | ChatGPT | Squash and merge yapıldı (issue kapandı), yayın ve canlı doğrulama başarılı. |
| `inceleme-bekliyor` | (yok) | ChatGPT | Squash and merge yapıldı (issue kapandı) ama **yayın veya canlı doğrulama başarısız**; yayın geri alındı (iki hedefli yayında yalnız başarısız hedef), sonuç yoruma yazıldı. Kapalı issue durum etiketsiz kalır, `soru-var` almaz; düzeltme ve açık sorular yeni bir bug göreviyle yürütülür. |

Bu tablodaki geçişler dışında durum etiketi değiştirilmez. Bir issue'da iki durum etiketi görülürse ilk fark eden fazlasını kaldırır ve issue'ya not düşer.

## Claude işi nasıl alır

Claude kendiliğinden çalışmaz; bir oturum açılınca işe başlar. Orhan, Claude Code'da (web veya telefon) bu depoyu seçip şunu yazar:

> Sıradaki görevi al.

Claude bu cümleyle şu sırayı izler:

0. **Durum senkronu (her oturumda).** [Geliştirme günlüğünün](GELISTIRME_GUNLUGU.md) son girdilerini ve `main`'deki son commit'leri okur. `chatgpt-yazdi` etiketli birleşmiş PR'ları gözden geçirir (aşağıda "Claude geri döndüğünde"). Böylece ChatGPT'nin yaptığı her şeyden haberdar olur.
1. `degisiklik-istendi` etiketli açık issue varsa PR yorumlarını düzeltir.
2. Yoksa `claude-hazir` etiketli en küçük numaralı açık issue'yu alır. Cevabı gelmiş sorular ve Claude'a geri devredilen işler de bu etiketle döner. Issue'nun dalı veya taslak PR'ı zaten varsa sıfırdan başlamaz; devir notunu ve sorunun cevabını okuyup oradan devam eder.
3. Hiçbiri yoksa "Hazır görev yok" der ve değişiklik yapmaz.

`chatgpt-calisiyor` ve `soru-var` etiketli issue'lara dokunmaz. Belirli bir iş için "#18 numaralı görevi al" da yazılabilir. İstenirse Claude'da bu kontrolü belli saatlerde yapan zamanlanmış bir görev kurulabilir.

## ChatGPT yedek geliştirici modu

Claude'un kullanım limiti bittiğinde geliştirme durmaz. Bu modu yalnızca Orhan başlatır: "Claude'un limiti bitti, devam et" veya "bunu sen kodla" der. ChatGPT kendi kararıyla kodlamaya geçmez.

**Devralma**

- Issue `claude-hazir` ise: ChatGPT `claude-hazir` etiketini kaldırıp `chatgpt-calisiyor` ekler ve `issue-<numara>-<kisa-ad>` dalını açar.
- Issue `claude-calisiyor` ise (Claude yarıda kaldıysa): ChatGPT Claude'un dalını ve taslak PR'ındaki "Durum" listesini okur, issue'ya devir notu yazar ("ChatGPT devraldı; biten: …, kalan: …"), `claude-calisiyor` etiketini kaldırıp `chatgpt-calisiyor` ekler ve **aynı dalda** devam eder.

**Kodlama**

- Kodu Codex ile veya GitHub'a yazabilen başka bir yolla yazar. Codex depodaki [AGENTS.md](../AGENTS.md) dosyasını okur; kurallar Claude'unkiyle aynıdır.
- `npm test`, `npx tsc --noEmit` ve `npm run build` çalıştırır. Çalıştıramadıysa PR'da "Test edilmedi" diye açıkça yazar.
- PR şablonunda "Yazan" alanına `ChatGPT` yazar, [geliştirme günlüğüne](GELISTIRME_GUNLUGU.md) girdi ekler, PR'a `chatgpt-yazdi` etiketini koyar ve issue'dan `chatgpt-calisiyor` etiketini kaldırıp `inceleme-bekliyor` ekler.

**İnceleme ve yayın**

- Kodu yazan ChatGPT olduğu için kendi incelemesini PR şablonundaki listeyle yapar ve Orhan'a riskleri açıkça söyler. Testler çalıştırılmadıysa bunu Orhan'ın onayından önce belirtir.
- Orhan onaylarsa normal akıştaki gibi Squash and merge yapar, yayımlar ve doğrulama başarılıysa `canlida` verir. `chatgpt-yazdi` etiketi PR'da kalır.

**Claude'a geri devir**

Claude'un limiti döndüğünde iş yarımsa Orhan ChatGPT'ye "Claude'a devret" der. ChatGPT o ana kadarki işi dala push'lar, issue'ya devir notu yazar, `chatgpt-calisiyor` etiketini kaldırıp `claude-hazir` ekler. Claude aynı daldan devam eder.

## Claude geri döndüğünde

Claude her oturumun başında (adım 0) ChatGPT'nin yaptıklarını öğrenir:

1. [Geliştirme günlüğünde](GELISTIRME_GUNLUGU.md) kendi son girdisinden sonraki girdileri okur.
2. `chatgpt-yazdi` etiketli birleşmiş PR'ların değişikliklerini `CLAUDE.md` kurallarına ve issue'nun kabul ölçütlerine göre gözden geçirir, testleri `main` üzerinde çalıştırır.
3. Sorun yoksa PR'a "Claude gözden geçirdi, sorun yok" yorumu yazar ve `chatgpt-yazdi` etiketini kaldırır.
4. Sorun varsa PR'a bulguyu yazar ve `bug` etiketli, durum etiketi **olmayan** bir issue açar. ChatGPT bu issue'yu inceler, mimari kararı ekler ve görev özetini Orhan'a sunar; "Tamam" gelince `claude-hazir` ekler. Claude sonra `chatgpt-yazdi` etiketini kaldırır.
5. Bu gözden geçirmenin özetini Orhan'a tek paragrafla bildirir, sonra sıradaki göreve geçer.

## Etiketler

**Durum etiketleri.** Bir issue'da aynı anda bunlardan yalnızca biri bulunur; geçişler yukarıdaki tabloya göre yapılır.

| Etiket | Kim koyar | Anlamı |
| --- | --- | --- |
| `claude-hazir` | ChatGPT | Orhan onayladı, issue tamam, Claude alabilir. |
| `claude-calisiyor` | Claude | Claude bu issue üzerinde çalışıyor. |
| `chatgpt-calisiyor` | ChatGPT | Yedek geliştirici modunda ChatGPT kodluyor; Claude dokunmaz. |
| `inceleme-bekliyor` | Kodu yazan | PR açık, inceleme ve Orhan onayı bekleniyor. Birleştirmeden sonra `canlida` gelene kadar kapalı issue'da kalır. |
| `degisiklik-istendi` | ChatGPT | PR'da düzeltme gerekiyor, Claude devralır. |
| `soru-var` | Soruyu soran geliştirici | Belirsizlik var; soru issue'da yazılı, cevap gelene kadar iş durur. |
| `canlida` | ChatGPT | Birleştirildi, yayımlandı ve canlıda doğrulandı. |

**İşaret etiketi.** Durum etiketiyle birlikte durabilir.

| Etiket | Kim koyar | Kim kaldırır | Anlamı |
| --- | --- | --- | --- |
| `chatgpt-yazdi` | ChatGPT | Claude | Kodu ChatGPT yazdı; Claude henüz gözden geçirmedi. |

## Geliştirme günlüğü

[GELISTIRME_GUNLUGU.md](GELISTIRME_GUNLUGU.md), kim yazarsa yazsın her PR'da bir girdi alır: tarih, issue, PR, yazan, ne değişti, yeni mimari kararlar ve dikkat edilecekler. Girdiler dosyanın sonuna eklenir. Bu dosya Claude ile ChatGPT'nin ortak hafızasıdır; ikisi de oturuma başlarken son girdileri okur.

## Belirsizlik

Claude veya ChatGPT kabul ölçütünde çelişki, eksik bilgi veya kapsam dışına taşan bir ihtiyaç görürse tahminle ilerlemez. Sorusunu issue'ya yazar; kendi çalışma etiketini (`claude-calisiyor` veya `chatgpt-calisiyor`) kaldırıp `soru-var` ekler. ChatGPT cevabı issue'ya yazar (karar Orhan'a aitse ona sorar), `soru-var` etiketini kaldırır ve soruyu Claude sorduysa `claude-hazir`, ChatGPT sorduysa `chatgpt-calisiyor` ekler.

## ChatGPT GitHub'a yazamazsa

ChatGPT'nin GitHub bağlantısı bazı oturumlarda yalnızca okuma yapabilir. O durumda sıra değişmez, yalnızca GitHub'daki tıklamaları Orhan yapar:

- **Issue:** ChatGPT önce görev özetini Orhan'a sunar. Orhan "Tamam" dedikten sonra ChatGPT başlığı ve şablona göre doldurulmuş gövdeyi kopyalanabilir bir blok olarak verir. Orhan GitHub'da "New issue → Görev (ChatGPT → Claude)" ile açar, gövdeyi yapıştırır ve `claude-hazir` etiketini ekler.
- **İnceleme:** ChatGPT inceleme notlarını dosya ve satır belirterek verir. Orhan notları PR'a yorum olarak ekler, issue'dan `inceleme-bekliyor` etiketini kaldırıp `degisiklik-istendi` ekler.
- **Yedek kodlama:** ChatGPT, Orhan'ın Codex'e yapıştıracağı görev metnini verir (depo, issue numarası, dal adı, `AGENTS.md`'ye uy, PR aç, `chatgpt-yazdi` etiketi).
- **Birleştirme:** Orhan onayını verdiği PR'ı GitHub'da **Squash and merge** ile birleştirir; issue bu anda kapanır. Yayını ve canlı doğrulamayı ChatGPT Sites panelinden ChatGPT yapar; başarılıysa Orhan veya ChatGPT `inceleme-bekliyor` yerine `canlida` koyar.

## Canlıda sorun çıkarsa

ChatGPT yayında veya canlı doğrulamada hata görürse yayını önceki sürüme geri alır ve eski issue'ya `canlida` vermez. İki hedefli yayında yalnızca hatanın görüldüğü hedef geri alınır (demo için "Statik demo yayını" 7. adım). Kapalı issue'dan `inceleme-bekliyor` etiketini kaldırır, sonucu yorum olarak yazar ve `bug` etiketli yeni bir görev açar (önce görev özeti Orhan'a sunulur, "Tamam" gelince `claude-hazir`). Yeni issue eski issue'ya bağlantı verir. Kapanmış issue yeniden açılmaz ve kapalı issue'ya `soru-var` dahil yeni durum etiketi verilmez; açık soru varsa takip issue'sunda sorulur.

## Statik demo yayını ve yayın kapısı (#35)

Girişsiz demo, üretim panelinden ayrı bir Sites projesine (**Ticaret Entegre Paneli Demo**) statik arşiv olarak yayımlanır. Demo Site'ının oluşturulması, adresi, Herkese açık erişimi ve her yayın Orhan'ın ayrı onayıyla ChatGPT tarafından yapılır. Üretim Site'ının erişimi ve sürümü bu akışta değişmez.

1. **Kimlik:** Orhan demo Site'ını onayladıktan sonra proje kimliği bir PR ile `demo/site.json` dosyasına (`projectId`) yazılır. Kimlik boşken `npm run pack:demo` arşiv üretmez ve yayın kapısı demo yayınını reddeder.
2. **Paket ve kaynak SHA'ları:** İki SHA ayrı tutulur. **İncelenen SHA**, GitHub'da incelenip birleştirilen `main` commit'idir. **Sites kaynak SHA**'sı, demo Sites projesinin kaynak dalına gönderilen ve Sites'ta kaydedilen sürümün commit'idir. Son TAR her zaman Sites kaynak SHA'sını taşır. Hangi yolun izleneceği demo Sites kaynak dalına göre seçilir:
   - **A. Sites kaynağı GitHub commit'inin kendisi (SHA'lar aynı):** İncelenen commit'in temiz çalışma ağacında `npm run pack:demo` çalıştırılır.
   - **B. Sites kaynak dalı ayrı bir commit taşıyor (SHA'lar farklı; mevcut demo böyledir):** Paket GitHub deposundan üretilir, Sites ağacında `pack:demo` çalıştırılmaz (o ağaçtaki `.openai/hosting.json` demo kimliğini taşır; betik onu üretim kimliği sanıp reddeder). Adımlar:
     1. GitHub deposunda incelenen SHA'ya geç, çalışma ağacı temiz olsun: `git checkout <incelenen SHA>`.
     2. Demo Sites kaynak dalının çalışma kopyasını ayrı bir klasöre al (ör. `../demo-sites-kaynak`). Bu ağaçta yalnızca `.openai/hosting.json` ve `dist/` bulunmalı.
     3. `npm run prepare:demo-source -- --source-dir ../demo-sites-kaynak` → incelenen demo derlemesi Sites ağacına `dist/` olarak bayt bayt kopyalanır, `.openai/hosting.json` tek tanımdan (demo kimliği + `not_found_handling: "none"`) yazılır. Ağaçta başka dosya varsa hiçbir şey yazılmaz. Sites deposu yayımlanacak dosyaları Git'te yok sayıyorsa (`.gitignore`, `info/exclude`) hazırlık durur.
     4. Sites ağacında değişiklikleri commit edip Sites kaynak dalına gönder; gönderilen commit'in tam SHA'sını not et (`git -C ../demo-sites-kaynak rev-parse HEAD`). Sites'taki kaynak SHA'nın bu değer olduğunu doğrula.
     5. GitHub deposunda (hâlâ incelenen SHA'da): `npm run pack:demo -- --source-dir ../demo-sites-kaynak --reviewed <incelenen SHA>`. Betik iki ağacın temiz olduğunu denetler ve dosyaları **çalışma klasöründen değil, Sites HEAD commit'inin Git ağacındaki blob'lardan** okur. Commit ağacı incelenen derlemeyle ve üretilen Sites manifestiyle bayt bayt aynı olmalı; commit'te olmayan (ör. yok sayılan) `dist/`, normal dosya (mod 100644) dışındaki Git türleri (çalıştırılabilir, sembolik bağ, alt modül) veya fazla dosya varsa arşiv üretilmez. Arşiv bu blob'lardan, kaynak commit = Sites SHA ile üretilir. Çıktıda `sourceCommit` (Sites SHA) ve `reviewedCommit` (incelenen SHA) ayrı yazılır.

   Her iki yolda çıktı `demo-paketi/ticaret-paneli-demo-<kaynak SHA>.tar` arşivini (Sites'ın kabul ettiği sıkıştırmasız TAR), SHA-256 özetini, proje kimliğini ve kaynak commit'i yazar. Arşivin `.openai/hosting.json` dosyası bulunmayan yolların 404 dönmesi için `static.not_found_handling: "none"` taşır (#40); yanına yazılan `<ad>.hosting.json` arşivdekiyle bayt bayt aynıdır. Bu `.tar` Sites'a yüklenecek **tek** son arşivdir; yeniden paketlenmez, sıkıştırılmaz veya başka biçime çevrilmez. GitHub SHA'sıyla üretilmiş bir arşiv Sites SHA'sıyla kapıdan geçmez; B yolunda yalnızca 5. adımın arşivi kullanılır.
3. **Kapı:** Yüklemeden önce aynı arşivle:
   - A: `npm run guard:publish -- demo --archive <tar> --target <demo proje kimliği> --commit <incelenen SHA> --sha256 <özet> --reviewed <incelenen SHA>`
   - B: `npm run guard:publish -- demo --archive <tar> --target <demo proje kimliği> --commit <Sites kaynak SHA> --sha256 <özet> --reviewed <incelenen SHA> --source-dir ../demo-sites-kaynak`

   B'de kapı ayrıca Sites ağacının HEAD'inin `--commit` ile aynı ve temiz olduğunu, arşivdeki `.openai/hosting.json` ve `dist/` dosyalarının **`--commit` commit'inin Git ağacındaki blob'larla** bayt bayt aynı olduğunu denetler; çalışma klasörü karşılaştırılmaz. Gerekli dosya commit'te yoksa, Git dosya türü desteklenmiyorsa veya baytlar farklıysa kapı geçmez. `--reviewed` ile `--commit` farklıyken `--source-dir` verilmezse kapı geçmez. Çıktı issue'ya yazılır; "Bulunmayan yollar (static.not_found_handling): none", Sites manifesti SHA-256'sı, kaynak ve incelenen commit ile Sites kaynak ağacı satırları bulunur. Ayar eksik, yanlış veya bilinmeyen ek yapılandırma varsa kapı geçmez. **`GEÇTİ` yoksa yükleme ve yayın yapılmaz.**
4. **Yükleme ve yayın:** Sites'a tam olarak denetlenen `.tar` dosyası, SHA-256'sı kapı çıktısıyla aynıyken yüklenir (`sha256sum <tar>`). Kapıdan sonra arşiv ve Sites ağacı değiştirilmez; değişirse 2. adımdan yeniden başlanır. Yayımlamadan önce Sites'ta kaydedilen sürümün proje kimliği ve kaynak commit'i kapı çıktısıyla karşılaştırılır; farklıysa yayımlanmaz. Yalnızca demo projesi yayımlanır.
5. **Üretim yayını:** Üretim paketi kendi hedefiyle ayrıca doğrulanabilir: `npm run build` sonrasında `npm run guard:publish -- production --target <üretim proje kimliği>`. Demo kimliği boş olsa da bu doğrulama çalışır.
6. **Canlı HTTP denetimi (demo):** Yayından sonra çerezsiz istekle ana sayfa 200; `/api/market`, `/api/profits`, `/mcp` ve bulunmayan bir statik varlık 404 dönmeli ve bu yanıtlarda demo ana sayfası veya API verisi olmamalıdır. Üç ekran açılmalı, istekler yalnızca demonun kendi kaynağındaki statik varlıklara gitmelidir. Bir denetim başarısızsa 7. adım uygulanır.
7. **Geri dönüş ve etiketler (demo):** Demo yayınında veya canlı denetimde hata çıkarsa (Sites `not_found_handling: "none"` ayarına rağmen 404 vermezse dahil):
   1. Yalnızca demo projesi önceki sürümüne alınır (ilk yayınsa demo yayını kaldırılır). Üretim Site'ına dokunulmaz ve üretim yeniden yayımlanmaz.
   2. Yayın işi birleştirmede kapandığı için **kapalı issue'ya `soru-var` verilmez.** Kapalı issue'dan `inceleme-bekliyor` kaldırılır ve issue durum etiketsiz kalır (Durum geçişleri: `inceleme-bekliyor` → (yok)). Bulgu (istek, durum kodu, gövde özeti, demo sürümü, geri dönüş) kapalı issue'ya yorum olarak yazılır; `canlida` verilmez, issue yeniden açılmaz.
   3. Takip işi "Canlıda sorun çıkarsa" bölümüne göre açılır: görev özeti Orhan'a sunulur, "Tamam" gelince `bug` + `claude-hazir` etiketli yeni issue açılır ve kapalı issue'ya bağlantı verir.
   4. Sites'ın davranışı belirsizse (ör. ayar destekleniyor mu) soru bu takip issue'sunda sorulur: işi alan geliştirici normal geçişle `claude-calisiyor` (veya `chatgpt-calisiyor`) → `soru-var` yapar. Cevap gelince durum tablosundaki `soru-var` geçişleri uygulanır.

### Ortak özellikleri iki hedefe aynı kaynak commit'ten yayımlama (#40)

Ortak arayüz geliştirmesi (ör. #38 stok satış senaryosu) hem üretim Site'ında hem demo Site'ında görünür. İkisi aynı yayın turunda, GitHub'da incelenip birleştirilmiş **aynı kaynak commit'ten** ayrı paketlenir ve ayrı hedeflerde doğrulanır. Üretim ve demo birbirinin paketini veya kimliğini kullanmaz.

1. **Ortak kaynak:** Orhan onayıyla birleştirilen `main` commit'i (tam SHA) ortak kaynaktır. İki paket de bu commit'in temiz çalışma ağacından üretilir.
2. **Üretim:** `npm run build` → `npm run guard:publish -- production --target <üretim proje kimliği>` (`GEÇTİ`) → üretim Site'ına yayın. Yalnızca üretim hedefi kullanılır.
3. **Demo:** "Statik demo yayını" 2–4. adımları. Sites kaynağı ortak kaynak commit'iyse A yolu (`--commit` = ortak kaynak SHA). Demo Sites kaynak dalı ayrı commit taşıyorsa B yolu: `prepare:demo-source` → Sites commit'i ve gönderim → `pack:demo -- --source-dir … --reviewed <ortak kaynak SHA>` → kapıda `--commit <Sites kaynak SHA> --reviewed <ortak kaynak SHA> --source-dir …` (`GEÇTİ`) → aynı TAR'ın demo Site'ına yüklenmesi ve yayını.
4. **Kayıt:** Issue'ya (ve gerekiyorsa PR'a) şu tablo yazılır:

   | Alan | Üretim | Demo |
   | --- | --- | --- |
   | Ortak kaynak SHA (GitHub, birleştirilmiş) | … | … (aynı) |
   | Projeye gönderilen kaynak SHA (Sites'taki sürümün commit'i) | … | … |
   | Paket denetimi | `guard:publish production` GEÇTİ | `guard:publish demo` GEÇTİ, arşiv SHA-256, Sites manifesti SHA-256, `not_found_handling: none` |
   | Canlı sürüm | Sites sürüm no | Sites sürüm no |
   | Canlı doğrulama | ilgili ekran ve erişim ayarı | çerezsiz HTTP denetimi (6. adım), üç ekran |

   Ortak kaynak SHA iki sütunda aynı olmalıdır. Projeye gönderilen kaynak SHA ortak kaynaktan farklıysa (demo Sites kaynak dalı ayrı commit taşır) ikisi ayrı kaydedilir. Demo için farkın yalnızca incelenen derlemenin kopyası ve üretilen Sites manifestinden oluştuğunu `pack:demo --source-dir` ve kapının `--source-dir` denetimi gösterir; kapı çıktısındaki "Sites kaynak ağacı … bayt bayt aynı" satırı tabloya eklenir.
5. **Hedefe özgü işler:** Üretim erişim ayarı, üretim Worker'ı, mağaza verisi ve uçları, sırlar ve şema yalnızca üretim yayınında ele alınır. Yalnız demo değişiklikleri (demo paketi, demo Sites manifesti, demo örnekleri) yalnız demoda yayımlanır ve üretimi yeniden yayımlamayı gerektirmez. Bir hedefte doğrulama başarısız olursa yalnız o hedef geri alınır; diğer hedefin sürümü kayda olduğu gibi yazılır. Etiketler "Statik demo yayını" 7. adımı ve "Canlıda sorun çıkarsa" bölümüne göre değişir.

## Kurallar

- `main` dalına doğrudan commit atılmaz; her değişiklik bir PR'dan geçer ve Orhan'ın onayından sonra **Squash and merge** ile birleştirilir.
- Squash commit mesajında oturum bağlantısı veya oturum bilgisi bırakılmaz.
- Bir PR tek bir issue'yu kapatır. Büyük işler ChatGPT tarafından küçük issue'lara bölünür.
- Aynı issue'da aynı anda yalnızca bir geliştirici çalışır; devir her zaman issue'ya yazılan devir notuyla yapılır.
- Claude birleştirmez ve yayımlamaz. ChatGPT, Orhan onaylamadan issue açmaz, birleştirmez ve yayımlamaz.

## Güvenlik

Mağaza anahtarları, `CHANNEL_VAULT_KEY`, oturum bilgileri ve oturum bağlantıları issue'ya, PR'a, yoruma, günlüğe veya loga yazılmaz. Canlı mağaza ya da yayın erişimi isteyen doğrulamalar PR'da ayrıca belirtilir ve ChatGPT tarafından yayından önce yapılır.
