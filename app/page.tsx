import Panel from "./panel";
import { disabledMessage, ledgerRead, resolveAccess } from "./access";
import { chatGPTSignOutPath } from "./chatgpt-auth";
import { listChannels } from "@/lib/commerce/storage";
import { readDirectPanel } from "@/lib/commerce/direct-store";
import { emptyDirectPanel } from "@/lib/commerce/direct-sale";
import { accessView, needs, ownerView, permits } from "@/lib/commerce/access";
import { filterChannels, filterDirect } from "@/lib/commerce/access-filter";
import { signInUrl, siteName } from "@/lib/site-name";
export const dynamic = "force-dynamic";
/**
 * #127: ilk sunucu yanıtı API ile aynı erişim kurallarını izler. Üye sahibin çalışma alanının yalnız açık sekmelerinin
 * verisini alır; kapalı sekmenin verisi sayfaya gömülmez. Erişimi kapatılmış üyeye veri gönderilmez.
 */
export default async function Home() {
  const auth=await resolveAccess();
  if(auth.kind==="disabled")return <div className="access-empty"><main id="main" tabIndex={-1}><div className="access-message"><div><h1>{siteName}</h1>
    <p role="alert">{disabledMessage}</p><a className="text-btn" href={chatGPTSignOutPath("/")}>Oturumu kapat</a></div></div></main></div>;
  const access=auth.kind==="ok"?auth.access:null;
  const [channels,direct]=access?await Promise.allSettled([
    permits(access,needs.channels.read)?listChannels(access.owner).then(list=>filterChannels(access,list)):Promise.resolve([]),
    permits(access,needs.direct.read)?ledgerRead(access,()=>readDirectPanel(access.owner)).then(panel=>filterDirect(access,panel)):Promise.resolve(emptyDirectPanel),
  ]):[];
  return <Panel initial={channels?.status==="fulfilled"?channels.value:[]}
    initialError={channels?.status==="rejected"?"Kayıtlı mağazalar yüklenemedi. Paneli yenileyip tekrar deneyin.":""}
    initialDirect={direct?.status==="fulfilled"?direct.value:emptyDirectPanel}
    initialDirectError={direct?.status==="rejected"?"Doğrudan satış kayıtları yüklenemedi.":""}
    directSignInUrl={signInUrl("dogrudan-satis")} marketSignInUrl={signInUrl("piyasa")}
    signedIn={!!access} initialTime={Date.now()} access={access?accessView(access):ownerView()}/>;
}
