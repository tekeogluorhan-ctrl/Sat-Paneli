import Dashboard from "./dashboard";
import { getChatGPTUser } from "./chatgpt-auth";
import { listChannels } from "@/lib/commerce/storage";
import type { Connected } from "@/lib/commerce/model";
export const dynamic = "force-dynamic";
export default async function Home() {
  const user=await getChatGPTUser();
  let channels: Connected[] = [];
  let loadError = "";
  if (user) {
    try { channels=await listChannels(user.userId); }
    catch { loadError="Kayıtlı mağazalar yüklenemedi. Paneli yenileyip tekrar deneyin."; }
  }
  return <Dashboard initial={channels} initialError={loadError} signedIn={!!user} initialTime={Date.now()} />;
}
