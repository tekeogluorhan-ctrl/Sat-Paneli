# Bağımsız Cloudflare yayını

Worker için D1 ve özel R2 oluşturun veya mevcut ayrı kaynakları kullanın. İlk kurulumda Cloudflare Access One-time PIN kullanır ve uygulama politikasında yalnız sahibin e-postası yer alır. Ekip üyesi eklendiğinde aynı e-posta için Cloudflare Access ve panel üyeliği birlikte ayarlanır. `workers.dev` ya da özel alan adındaki ilgili Worker URL’si Access ile korunur.

## Yapılandırma

`npm run build` tamamlandıktan sonra aşağıdaki değişkenleri çalışma ortamında ayarlayıp `node scripts/configure-cloudflare-panel.mjs` çalıştırın.

| Değişken | Değer |
| --- | --- |
| `CF_PANEL_WORKER` | Yeni Worker adı |
| `CF_PANEL_D1_NAME`, `CF_PANEL_D1_ID` | Cloudflare hesabındaki hedef D1 adı ve kimliği |
| `CF_PANEL_R2_BUCKET` | Özel R2 bucket adı |
| `CF_ACCESS_TEAM_URL` | HTTPS Cloudflare Access ekip adresi |
| `CF_ACCESS_AUDIENCE` | Access uygulamasının Audience etiketi |
| `PANEL_OWNER_EMAIL` | Access politikasındaki doğrulanmış sahip adresi |
| `PANEL_OWNER_ACCOUNT_ID` | Sahip veri anahtarı. Mevcut kayıtların aktarımında orijinal değeri koruyun. |

Oluşan `wrangler.panel.json` yerel kalır. Worker sırlarını Cloudflare üzerinden tanımlayın. Mağaza kimlik bilgileri taşınacaksa şifreleme anahtarı ve sahip veri anahtarı orijinal değerleriyle eşleşmelidir. SerpApi ve fatura okuma sırları yalnız ilgili özellikler kullanılacaksa gerekir.

## İlk yayın ve doğrulama

1. Hedef D1’in doğrulanmış yeni veritabanı olduğunu denetleyin. Boş hedef için `npx wrangler d1 migrations apply DB --remote --config wrangler.panel.json` çalıştırın.
2. `npx wrangler deploy --config wrangler.panel.json` ile Worker’ı yayımlayın. Worker adresini Access politikasına bağlayın. Yayın öncesinde politika oluşturulamadıysa doğrulama tamamlanana kadar adresi test kullanıcılarıyla paylaşın.
3. Oturumsuz erişimin Access girişine yönlendirildiğini, doğru e-postaya kod gönderildiğini, sahibin Kullanıcılar ve Yetkiler ekranını açabildiğini ve başka e-postanın erişemediğini kontrol edin.
4. Mevcut Sites projesinin D1 ve R2 dışa aktarımının kapsamını doğrulayın. Kaydı ve dosyayı hedefte ayrı ayrı karşılaştırın. Aktif üyelerin önceki sağlayıcı kimlikleri varsa yeni sağlayıcıya geçişi ayrı bir üyelik doğrulamasıyla ele alın.
