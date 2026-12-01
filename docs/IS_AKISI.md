# ChatGPT ve Claude iş akışı

Bu depoda üç taraf çalışır. Her işin tek kaydı GitHub Issue'dur. Konuşmalar, kararlar ve inceleme notları issue ile PR üzerinde tutulur.

| Rol | Kim | Ne yapar |
| --- | --- | --- |
| İstek sahibi | Orhan | ChatGPT'ye ne istediğini söyler, canlıya alma kararını onaylar. |
| Mimar ve gözden geçiren | ChatGPT | Mimariyi tasarlar, issue'yu yazar, PR'ı inceler, birleştirir ve canlıya alır. |
| Geliştirici | Claude | `claude-hazir` etiketli issue'yu alır, dalda uygular, PR açar, inceleme notlarını düzeltir. |

## Akış

```mermaid
flowchart LR
  O["Orhan: istek"] --> G1["ChatGPT: mimari + issue"]
  G1 -->|claude-hazir| C1["Claude: dal + kod + test"]
  C1 -->|PR, inceleme-bekliyor| G2["ChatGPT: inceleme"]
  G2 -->|degisiklik-istendi| C1
  G2 -->|onay| M["ChatGPT: merge"]
  M --> L["ChatGPT Sites: canlı yayın"]
  L -->|canlida| K["Issue kapanır"]
```

1. **İstek.** Orhan isteği ChatGPT'ye anlatır.
2. **Mimari ve issue.** ChatGPT [görev şablonuyla](../.github/ISSUE_TEMPLATE/gorev.md) bir issue açar: amaç, kapsam, kapsam dışı, mimari kararlar, etkilenen dosyalar, veri ve şema değişikliği, kabul ölçütleri, test senaryoları. Issue hazır olduğunda `claude-hazir` etiketini ekler. Etiketsiz issue taslak sayılır, Claude ona dokunmaz.
3. **Uygulama.** Claude açık ve `claude-hazir` etiketli issue'lardan en küçük numaralıyı alır. `claude-hazir` yerine `claude-calisiyor` koyar ve issue'ya başladığını yazar. `issue-<numara>-<kisa-ad>` dalında çalışır, [CLAUDE.md](../CLAUDE.md) kurallarına uyar.
4. **PR.** Claude [PR şablonunu](../.github/pull_request_template.md) doldurur. Açıklamaya `Closes #<numara>`, kabul ölçütlerinin tek tek durumunu ve `npm test`, `npx tsc --noEmit`, `npm run build` sonuçlarını yazar. Issue'daki `claude-calisiyor` etiketini `inceleme-bekliyor` ile değiştirir. Claude birleştirmez ve yayımlamaz.
5. **İnceleme.** ChatGPT PR'ı issue'daki kabul ölçütlerine göre inceler. Düzeltme gerekiyorsa PR'a yorum yazar ve issue'ya `degisiklik-istendi` ekler. Claude aynı dalda düzeltir, yorumları yanıtlar ve etiketi tekrar `inceleme-bekliyor` yapar.
6. **Canlıya alma.** Orhan onay verdikten sonra ChatGPT PR'ı `main`'e birleştirir (`Closes #` satırı issue'yu kapatır), birleşen commit'i ChatGPT Sites paneline yayımlar, issue'daki "Canlı doğrulama" adımlarını yapar ve issue'ya `canlida` ekler. GitHub'a push tek başına canlı sürümü değiştirmez.

## Claude işi nasıl alır

Claude kendiliğinden çalışmaz; bir oturum açılınca işe başlar. Orhan, Claude Code'da (web veya telefon) bu depoyu seçip şunu yazar:

> Sıradaki görevi al.

Claude bu cümleyle şu sırayla bakar ve ilk bulduğunu yapar:

1. `degisiklik-istendi` etiketli açık issue varsa PR yorumlarını düzeltir.
2. `soru-var` etiketli issue'larda cevap gelmişse işe devam eder.
3. Yoksa `claude-hazir` etiketli en küçük numaralı issue'yu alır.
4. Hiçbiri yoksa "Hazır görev yok" der ve değişiklik yapmaz.

Belirli bir iş için "#18 numaralı görevi al" da yazılabilir. İstenirse Claude'da bu kontrolü belli saatlerde yapan zamanlanmış bir görev kurulabilir.

## ChatGPT GitHub'a yazamazsa

ChatGPT'nin GitHub bağlantısı bazı oturumlarda yalnızca okuma yapabilir. O durumda akış bozulmaz:

- **Issue:** ChatGPT başlığı ve şablona göre doldurulmuş gövdeyi kopyalanabilir bir blok olarak verir. Orhan GitHub'da "New issue → Görev (ChatGPT → Claude)" ile açar, gövdeyi yapıştırır ve `claude-hazir` etiketini ekler.
- **İnceleme:** ChatGPT inceleme notlarını dosya ve satır belirterek verir. Orhan notları PR'a yorum olarak ekler ve issue etiketini `degisiklik-istendi` yapar.
- **Birleştirme:** Orhan GitHub'da "Squash and merge" düğmesine basar; yayını ChatGPT Sites panelinden ChatGPT yapar.

## Canlıda sorun çıkarsa

ChatGPT canlı doğrulamada hata görürse yayını önceki commit'e geri alır, `bug` etiketli yeni bir görev issue'su açar ve eski issue'yu bağlantı olarak yazar. Kapanmış issue yeniden açılmaz.

## Kurallar

- `main` dalına doğrudan commit atılmaz; her değişiklik bir PR'dan geçer.
- Bir PR tek bir issue'yu kapatır. Büyük işler ChatGPT tarafından küçük issue'lara bölünür.
- Claude birleştirmez ve yayımlamaz. ChatGPT, Orhan onaylamadan birleştirmez ve yayımlamaz.

## Etiketler

| Etiket | Kim koyar | Anlamı |
| --- | --- | --- |
| `claude-hazir` | ChatGPT | Issue tamam, Claude alabilir. |
| `claude-calisiyor` | Claude | Claude bu issue üzerinde çalışıyor. |
| `inceleme-bekliyor` | Claude | PR açık, ChatGPT incelemesi bekleniyor. |
| `degisiklik-istendi` | ChatGPT | PR'da düzeltme gerekiyor, Claude devralır. |
| `soru-var` | İkisi de | Belirsizlik var; soru issue'da yazılı, cevap gelene kadar iş durur. |
| `canlida` | ChatGPT | Değişiklik yayında, issue kapanabilir. |

Bir issue'da aynı anda bu durum etiketlerinden yalnızca biri bulunur.

## Belirsizlik

Claude kabul ölçütünde çelişki, eksik bilgi veya kapsam dışına taşan bir ihtiyaç görürse tahminle ilerlemez. Sorusunu issue'ya yazar ve `soru-var` ekler. ChatGPT veya Orhan cevapladığında `soru-var` kaldırılır, `claude-hazir` geri konur.

## Güvenlik

Mağaza anahtarları, `CHANNEL_VAULT_KEY` ve oturum bilgileri issue'ya, PR'a, yoruma veya loga yazılmaz. Canlı mağaza ya da yayın erişimi isteyen doğrulamalar PR'da ayrıca belirtilir ve ChatGPT tarafından yayından önce yapılır.
