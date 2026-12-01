declare namespace Cloudflare {
  interface Env {
    CHANNEL_VAULT_KEY?: string;
    PANEL_OWNER_EMAIL?: string;
    PANEL_OWNER_ACCOUNT_ID?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
