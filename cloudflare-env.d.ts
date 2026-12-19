declare namespace Cloudflare {
  interface Env {
    CHANNEL_VAULT_KEY?: string;
    PANEL_AUTH_PROVIDER?: "cloudflare-access";
    CF_ACCESS_TEAM_URL?: string;
    CF_ACCESS_AUDIENCE?: string;
    PANEL_OWNER_EMAIL?: string;
    PANEL_OWNER_ACCOUNT_ID?: string;
    PANEL_STOCK_JOB_TOKEN?: string;
    /** Piyasa Analizi: SerpApi anahtarı. Yalnızca Sites üretim ortamında sunucu sırrı olarak tanımlanır. */
    SERPAPI_API_KEY?: string;
    /** Satın alma (#114): PDF'den fatura okuma için Claude API anahtarı. Yalnız Sites üretim ortamında sunucu sırrı. */
    ANTHROPIC_API_KEY?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
