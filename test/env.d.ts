declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    RAW: R2Bucket;
    ENABLED_SOURCES: string;
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    FIXTURE_NAMES: string[];
    CRON_TRIGGERS: string[];
    FIXTURES: Fetcher;
    OAUTH_KV: KVNamespace;
    MCP_TOKEN: string;
    DEV_LOGIN: string;
  }
}
