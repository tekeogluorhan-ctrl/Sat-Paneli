import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

function binding() {
  if (!env.DB) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Set the `d1` field in .openai/hosting.json to `DB` or let your control plane inject the real binding values before using the database."
    );
  }
  return env.DB;
}

export function getDb() {
  return drizzle(binding(), { schema });
}

/** Native D1 bağlantısı: parametreli ham sorguları tek `batch` işleminde (aynı veritabanı görünümü) çalıştırmak için. */
export function getD1() {
  return binding();
}
