# Ticaret Entegre Paneli

Trendyol ve Shopify siparişlerini, ürünlerini ve stoklarını tek yerde izleyen e-ticaret paneli. Ürün kârlılığı ekranı, ürün kodu ve kanal bazında fiyat ve maliyet senaryolarını hesaplar. Yönetim raporu gerçekleşen sipariş satırlarında net satış, tarihsel alış maliyeti, satıcı kargosu ve son katalog durumunu gösterir. Örnek verilerle mağaza bağlamadan denenebilir.

- [Mimari ve veri akışı](docs/MIMARI.md)
- [Claude Code proje talimatları](CLAUDE.md)
- [Claude Code için ilk iş](docs/ILK_GOREV.md)
- [ChatGPT ve Claude iş akışı](docs/IS_AKISI.md)
- [Geliştirme günlüğü](docs/GELISTIRME_GUNLUGU.md)
- [Codex / ChatGPT yedek geliştirici talimatları](AGENTS.md)

## Yerelde çalıştırma

Node.js 22.13 veya üzeri ile Git kullanın. Kilitli bağımlılıkları kurun, kaynak kodu derleyin ve yerel veritabanını hazırlayın.

```sh
npm run install:ci
npm run build
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_worthless_william_stryker.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0001_product_profitability.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0002_management_report.sql
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0003_category_commissions.sql
npm run dev
```

Her SQL dosyasını yerel veritabanına bir kez uygulayın. Sonraki şema değişikliklerinde `npm run db:generate -- --name <degisiklik>` ile üretilen yeni SQL ve Drizzle metaverisini birlikte gönderin.

Geliştirme sunucusunun yazdığı yerel adresi açın. Normal yerel kurulumda `/signin-with-chatgpt?return_to=%2F%23karlilik` adresi örnek geliştirici oturumunu başlatır. Demo rapor ve elle kârlılık girişi mağaza anahtarına ihtiyaç duymaz. `CHANNEL_VAULT_KEY`, kanal kimlik bilgilerini AES-GCM ile saklamak için sunucu ortamına eklenen Base64 biçiminde 32 baytlık bir anahtardır.

## Kontroller

```sh
npm test
npx tsc --noEmit
npm run build
npm run test:api
```

## Statik demo

Girişsiz, salt okunur demo (Ürünler ve stok, Piyasa Analizi, Ürün kârlılığı) üretim panelinden ayrı derlenir:

```bash
npm run build:demo        # dist-demo/
npm run test:demo-e2e     # derleme + son TAR arşivi + kapı + Playwright (1280 px ve 360 px); temiz çalışma ağacı ister
npm run pack:demo         # Sites'a yüklenecek .tar arşivi; demo/site.json kimliği gerekir
```

Yayın kapısı ve adımları [iş akışında](docs/IS_AKISI.md#statik-demo-yayını-ve-yayın-kapısı-35), ayrıntılar [mimaride](docs/MIMARI.md#statik-demo-35).

## GitHub ve canlı yayın

İşler [ChatGPT ve Claude iş akışıyla](docs/IS_AKISI.md) yürür. ChatGPT mimariyi tasarlar ve [görev şablonuyla](.github/ISSUE_TEMPLATE/gorev.md) issue açar, hazır olunca `claude-hazir` etiketini ekler. Claude değişikliği bir dalda uygular ve inceleme için pull request açar. ChatGPT inceler, birleştirir ve yayımlar. ChatGPT'nin proje talimatı [burada](docs/CHATGPT_TALIMATLARI.md). Sürüm gözden geçirildikten sonra seçilen commit, mevcut özel ChatGPT Sites paneline yayımlanabilir. GitHub’a push, tek başına canlı site sürümünü değiştirmez.

Claude Code’un web arayüzünden GitHub bağlantısını açıp Ticaret Entegre Paneli deposunu seçin ve "Sıradaki görevi al" yazın. [İlk iş metni](docs/ILK_GOREV.md) tamamlanmıştır, örnek olarak duruyor. Bağlantı adımları [Anthropic belgelerinde](https://code.claude.com/docs/en/claude-code-on-the-web) yer alır.
