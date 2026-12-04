// Girişsiz statik demo (#35, #48): üretim panelinin kendisi (`app/dashboard.tsx`), aynı dokuz sekme ve aynı ekran
// bileşenleriyle. Veri istemcisi tarayıcı belleğindeki örnek çalışma alanıdır (`demo/demo-backend.ts`): mağaza,
// sipariş, fiziki stok, gider ve komisyon işlemleri sekmeler arasında korunur, sayfa yenilenince başlangıç örnekleri
// geri gelir. Canlı istemci (`app/panel-api.ts`), giriş adresleri ve sağlayıcı bağlantı formu bu pakete girmez.
import { useState } from "react";
import Dashboard, { type Sandbox } from "@/app/dashboard";
import { createDemoBackend } from "./demo-backend";

/** Eski demo bağlantıları: `#genel` Genel bakışı açar; diğer eski bölümler (#urunler, #piyasa, #karlilik, #yonetim) aynı adlarla açılır. */
export const sandbox: Sandbox = {
  badge: "Demo · örnek veriler · kayıt yapılmaz",
  notice: "Demo: işlemler yalnızca bu sekmede, örnek verilerle yapılır. Sayfayı yenileyince örnek çalışma alanı başa döner; gerçek mağazaya bağlanılmaz ve sunucuya kayıt yapılmaz.",
  aliases: {genel: "ozet"},
};

export default function DemoApp() {
  const [backend] = useState(() => createDemoBackend(Date.now()));
  const {client, samples, initial} = backend;
  return <Dashboard client={client} initial={initial.channels} initialError="" initialDirect={initial.panel} initialDirectError=""
    connect={{kind: "samples", samples, help: "Demoda hazır örnek mağazalardan birini seç. Anahtar istenmez; bağlantı yalnızca bu sayfadaki örnek çalışma alanına eklenir."}}
    directSignInUrl="#dogrudan-satis" marketSignInUrl="#piyasa" channelSignInUrl="#kanallar" profitSignInUrl="#karlilik"
    signedIn initialTime={backend.initialTime} sandbox={sandbox}/>;
}
