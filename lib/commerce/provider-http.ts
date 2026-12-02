export class PanelError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export const invalidReply = () => new PanelError("Kanalın yanıtı okunamadı. Son başarılı aktarım korunuyor.", 502);

export async function providerJson(url: string | URL, options: RequestInit): Promise<unknown> {
  let response: Response;
  try { response = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(18000) }); }
  catch { throw new PanelError("Mağaza servisine ulaşılamadı. Biraz sonra tekrar deneyin.",502); }
  if ([400,401,403].includes(response.status)) throw new PanelError("Mağaza erişimi reddetti. Hesap bilgilerini, kurulumu ve okuma izinlerini kontrol edin.",422);
  if (response.status === 429) throw new PanelError("Mağazanın istek sınırına ulaşıldı. Biraz sonra tekrar deneyin.",429);
  if (!response.ok) throw new PanelError("Mağaza servisi yanıt veremedi (HTTP " + response.status + ").",502);
  try { return await response.json(); } catch { throw invalidReply(); }
}
