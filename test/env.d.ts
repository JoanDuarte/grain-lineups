declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    RAW: R2Bucket;
    ENABLED_SOURCES: string;
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    FIXTURE_NAMES: string[];
    FIXTURES: Fetcher;
  }
}
