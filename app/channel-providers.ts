// Üretim mağaza bağlantı formu (#48'de channel-settings.tsx'ten ayrıldı): sağlayıcı alanları ve resmi rehber adresleri.
// Yalnızca üretim paneli (`app/panel.tsx`) verir; statik demo hazır örnek mağazaları kullanır ve bu adresleri içermez.
import type { ConnectOptions } from "./channel-settings";

export const credentialForm: ConnectOptions = {kind: "credentials", providers: {
  trendyol:{
    doc:"https://developers.trendyol.com/docs/2-authorization", account:"Satıcı ID", placeholder:"Örn. 123456", mode:"numeric",
    key:"API Key", secret:"API Secret",
    help:"Trendyol Satıcı Paneli’nde Hesap Bilgilerim → Entegrasyon Bilgileri bölümündeki üretim hesabı bilgilerini girin.",
  },
  shopify:{
    doc:"https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant",
    account:"Mağaza adresi", placeholder:"magazaniz.myshopify.com", mode:"url", key:"Client ID", secret:"Client secret",
    help:"Kendi Shopify kuruluşunuzdaki mağazaya kurulu uygulamanın bilgilerini girin. Sipariş ve katalog için read_orders, read_products ve read_inventory, stok eşitlemesi için write_inventory izni gerekir.",
  },
  hepsiburada:{
    doc:"https://developers.hepsiburada.com/tr/companies/hepsiburada?guide=entegratore-servis-anahtari-eklemegoruntuleme&product=api-authentication&view=guide",
    account:"Satıcı ID (Merchant ID)", placeholder:"Hepsiburada satıcı kimliği", mode:"text",
    key:"Entegratör adı (User-Agent)", secret:"Servis anahtarı",
    help:"Hepsiburada Satıcı Paneli’nde Bilgilerim → Entegrasyon → Entegratör Bilgileri bölümünden bu bağlantıya ait servis anahtarını alın.",
  },
  n11:{
    doc:"https://developer.n11.com/documentation/n11-siparis-entegrasyonu/siparis-listeleme-servisi/",
    account:"Satıcı ID (sellerId)", placeholder:"Örn. 1234567", mode:"numeric", key:"AppKey", secret:"AppSecret",
    help:"n11 Mağaza Paneli’nden bu satıcı hesabına ait entegrasyon anahtarlarını alın.",
  },
}};
