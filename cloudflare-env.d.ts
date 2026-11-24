declare namespace Cloudflare {
  interface Env {
    CHANNEL_VAULT_KEY?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
