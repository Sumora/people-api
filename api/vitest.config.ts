import { readFileSync } from "node:fs";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The vars come from wrangler.jsonc. The rest is said here, because the tests need no container and
// no Dockerfile. Comments in that file stand on lines of their own.
const { vars, compatibility_date } = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      miniflare: {
        compatibilityDate: compatibility_date,
        d1Databases: ["DB"],
        bindings: {
          ...vars,
          // The tests have prices and limits of their own, so that a new price breaks no test.
          PRICE_WHO_MICRO: "20000", PRICE_COMPANY_MICRO: "10000", PRICE_SIGNALS_MICRO: "20000", PRICE_BUYERS_MICRO: "5000", OWN_KEY_PRICE_MICRO: "5000",
          POOL_USD_PER_DAY: "2.50", ACCOUNT_POOL_USD_PER_DAY: "0.30", FREE_MISSES_PER_DAY: "15",
          EVENT_SEARCHES_PER_DAY: "", // off, but for events.test.ts
          MIGRATIONS: await readD1Migrations("./migrations"),
          DEPLOY_MD: readFileSync("DEPLOY.md", "utf8"),
          HASH_SALT: "test-salt-test-salt-test",
          FINDER_SECRET: "test-secret-test-secret",
          FINDER_URL: "http://finder.test",
          RESEND_API_KEY: "re_test",
        },
      },
    })),
  ],
  test: { setupFiles: ["./test/setup.ts"] },
});
