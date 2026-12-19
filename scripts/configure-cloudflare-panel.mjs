import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const variables = {
  CF_PANEL_WORKER: /^[a-z0-9][a-z0-9-]{0,62}$/,
  CF_PANEL_D1_NAME: /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
  CF_PANEL_D1_ID: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
  CF_PANEL_R2_BUCKET: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
  CF_ACCESS_TEAM_URL: /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/,
  CF_ACCESS_AUDIENCE: /^[a-f0-9]{64}$/i,
  PANEL_OWNER_EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  PANEL_OWNER_ACCOUNT_ID: /^\S+$/,
};
const configuration = Object.fromEntries(Object.entries(variables).map(([key, format]) => {
  const value = process.env[key]?.trim();
  if (!value || !format.test(value)) throw new Error(`${key} eksik veya geçersiz.`);
  return [key, value];
}));

const build = JSON.parse(readFileSync("dist/server/wrangler.json", "utf8"));
const config = {
  name: configuration.CF_PANEL_WORKER,
  main: "dist/server/index.js",
  compatibility_date: build.compatibility_date ?? "2026-05-15",
  compatibility_flags: build.compatibility_flags,
  workers_dev: true,
  preview_urls: false,
  assets: { directory: "dist/client" },
  d1_databases: [{
    binding: "DB", database_name: configuration.CF_PANEL_D1_NAME, database_id: configuration.CF_PANEL_D1_ID,
    migrations_dir: "drizzle",
  }],
  r2_buckets: [{ binding: "BUCKET", bucket_name: configuration.CF_PANEL_R2_BUCKET }],
  vars: {
    PANEL_AUTH_PROVIDER: "cloudflare-access",
    CF_ACCESS_TEAM_URL: configuration.CF_ACCESS_TEAM_URL,
    CF_ACCESS_AUDIENCE: configuration.CF_ACCESS_AUDIENCE,
    PANEL_OWNER_EMAIL: configuration.PANEL_OWNER_EMAIL.toLowerCase(),
    PANEL_OWNER_ACCOUNT_ID: configuration.PANEL_OWNER_ACCOUNT_ID,
  },
};
const target = resolve("wrangler.panel.json");
writeFileSync(target, JSON.stringify(config, null, 2) + "\n", {mode: 0o600});
console.log(target);
