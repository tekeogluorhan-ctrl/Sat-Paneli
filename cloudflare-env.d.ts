declare namespace Cloudflare {
  interface Env {
    CHANNEL_VAULT_KEY?: string;
    PANEL_OWNER_EMAIL?: string;
    PANEL_OWNER_ACCOUNT_ID?: string;
    PANEL_STOCK_JOB_TOKEN?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
