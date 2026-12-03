// Statik demo derlemesi (#35): `npm run build:demo` → dist-demo/. Yalnızca React istemci paketi üretir; vinext,
// Cloudflare, Sites eklentisi, Worker, D1/R2, kimlik veya bağlantı yapılandırması kullanılmaz.
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("./", import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL("./demo/", import.meta.url)),
  base: "./",
  publicDir: false,
  envPrefix: "PANEL_DEMO_BUILD_NEVER_",
  plugins: [react()],
  resolve: {
    alias: [
      // Kanal logoları dış adreslerden yüklenmez; demo modülü boş logo listesi verir.
      { find: "@/lib/commerce/channel-logos", replacement: fileURLToPath(new URL("./demo/channel-logos.ts", import.meta.url)) },
      { find: /^@\//, replacement: root },
    ],
  },
  css: { postcss: { plugins: [] } },
  build: {
    outDir: fileURLToPath(new URL("./dist-demo/", import.meta.url)),
    emptyOutDir: true,
    sourcemap: false,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
});
