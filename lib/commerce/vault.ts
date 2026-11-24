import { type Channel, type Credentials } from "./model";
import { PanelError } from "./providers";

const enc = new TextEncoder();
const base64 = (data: Uint8Array) => btoa(String.fromCharCode(...data));
const bytes = (data: string) => Uint8Array.from(atob(data), c => c.charCodeAt(0));
async function key(secret: string | undefined) {
  if (!secret) throw new PanelError("Bağlantı anahtar kasası kullanılamıyor. Daha sonra tekrar deneyin.",503);
  return crypto.subtle.importKey("raw",bytes(secret),"AES-GCM",false,["encrypt","decrypt"]);
}
function parameters(iv: Uint8Array<ArrayBuffer>, owner: string, channel: Channel) {
  return {name:"AES-GCM",iv,additionalData:enc.encode(JSON.stringify([owner,channel]))};
}
export async function seal(data: Credentials, master: string | undefined, owner: string, channel: Channel) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const output = await crypto.subtle.encrypt(parameters(iv,owner,channel),await key(master),enc.encode(JSON.stringify(data)));
  return base64(iv) + "." + base64(new Uint8Array(output));
}
export async function unseal(value: string, master: string | undefined, owner: string, channel: Channel): Promise<Credentials> {
  const [iv,cipher] = value.split(".");
  try {
    const plain=await crypto.subtle.decrypt(parameters(bytes(iv),owner,channel),await key(master),bytes(cipher));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch { throw new PanelError("Kayıtlı bağlantı bilgileri açılamadı. Bağlantıyı yeniden kurun.",503); }
}
