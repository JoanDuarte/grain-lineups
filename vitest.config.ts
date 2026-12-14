import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

// Real downloaded files are served to the Workers runtime through a service binding, so the parsers are
// tested in workerd exactly as they run in production. fixtures/raw/ is git-ignored (see docs/sources.md);
// fixtures/derived/ holds the parsed rows (committed) so the rest of the suite runs from a clean clone.
const FIXTURE_DIRS = ["fixtures/raw", "fixtures/magyp", "fixtures/derived"];

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          MCP_TOKEN: "test-mcp-token",
          DEV_LOGIN: "true",
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
          FIXTURE_NAMES: FIXTURE_DIRS.filter(existsSync).flatMap((d) => readdirSync(d)),
          // The deployed schedule, so a test can check it (test/observability.test.ts).
          CRON_TRIGGERS: JSON.parse(readFileSync("./wrangler.cron.jsonc", "utf8").match(/"crons":\s*(\[[^\]]*\])/)![1]),
        },
        serviceBindings: {
          FIXTURES(req: Request) {
            const name = path.basename(new URL(req.url).pathname);
            const dir = FIXTURE_DIRS.find((d) => existsSync(path.join(d, name)));
            return dir ? new Response(readFileSync(path.join(dir, name))) : new Response("missing fixture", { status: 404 });
          },
        },
      },
    }),
  ],
  test: {
    setupFiles: ["./test/setup.ts"],
    exclude: [...configDefaults.exclude, ".agents/skills/**", ".claude/skills/**"],
  },
}));
