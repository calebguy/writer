import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: "./wrangler.jsonc" },
			miniflare: {
				bindings: { INGESTOR_ENABLED: "true", RPC_URL: "https://rpc.test" },
				hyperdrives: { HYPERDRIVE: "postgres://test:test@127.0.0.1:5432/test" },
			},
		}),
	],
	test: { include: ["test/**/*.test.ts"] },
});
