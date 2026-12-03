// Statik demo (#35): kanal logoları dış alan adlarından yüklenmez (üçüncü taraf isteği ve CSP ihlali olmasın).
// `vite.demo.config.ts` bu modülü `@/lib/commerce/channel-logos` yerine koyar; kanal işareti baş harflerle gösterilir.
import type { Channel } from "@/lib/commerce/model";

export const channelLogos: Partial<Record<Channel, string>> = {};
