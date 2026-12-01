import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const connectionString = process.env.INGESTOR_TEST_DATABASE_URL;
if (!connectionString)
	throw new Error(
		"Set INGESTOR_TEST_DATABASE_URL to a disposable local Postgres database",
	);
const database = new URL(connectionString);
if (
	database.hostname !== "127.0.0.1" ||
	database.pathname !== "/writer_ingestor_test"
) {
	throw new Error(
		"Integration tests require 127.0.0.1/writer_ingestor_test; they truncate fixture tables",
	);
}

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: "./wrangler.jsonc" },
			miniflare: {
				bindings: { RPC_URL: "https://rpc.test" },
				hyperdrives: { HYPERDRIVE: connectionString },
			},
		}),
	],
	test: { include: ["integration/**/*.test.ts"] },
});
