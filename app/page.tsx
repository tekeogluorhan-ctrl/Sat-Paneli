import Dashboard from "./dashboard";
import { getChatGPTUser } from "./chatgpt-auth";
import { listChannels } from "@/lib/commerce/storage";
import { readDirectPanel } from "@/lib/commerce/direct-store";
import { emptyDirectPanel } from "@/lib/commerce/direct-sale";
import { signInUrl } from "@/lib/site-name";
export const dynamic = "force-dynamic";
export default async function Home() {
  const user=await getChatGPTUser();
  const [channels,direct]=user?await Promise.allSettled([listChannels(user.userId),readDirectPanel(user.userId)]):[];
  return <Dashboard initial={channels?.status==="fulfilled"?channels.value:[]}
    initialError={channels?.status==="rejected"?"Kayıtlı mağazalar yüklenemedi. Paneli yenileyip tekrar deneyin.":""}
    initialDirect={direct?.status==="fulfilled"?direct.value:emptyDirectPanel}
    initialDirectError={direct?.status==="rejected"?"Doğrudan satış kayıtları yüklenemedi.":""}
    directSignInUrl={signInUrl("dogrudan-satis")} marketSignInUrl={signInUrl("piyasa")}
    signedIn={!!user} initialTime={Date.now()} />;
}
