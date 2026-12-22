import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { fileURLToPath } from "node:url";

export default defineConfig({
	resolve: {
		alias: {
			"@/utils/ogAssets": fileURLToPath(
				new URL("./cloudflare/og-assets.ts", import.meta.url),
			),
		},
	},
	plugins: [
		vinext(),
		cloudflare({
			viteEnvironment: {
				name: "rsc",
				childEnvironments: ["ssr"],
			},
		}),
	],
});
