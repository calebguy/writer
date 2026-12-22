import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig(({ mode }) => ({
	accountId: "1e1d23d623382146c4ca714472fe4e7e",
	worker: defineWorker({
		name: mode === "live" ? "writer-web" : "writer-web-preview",
		entrypoint: "vinext/server/fetch-handler",
		compatibilityDate: "2026-12-22",
		compatibilityFlags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
		workersDev: true,
		domains:
			mode === "live"
				? ["writer.place", "www.writer.place"]
				: ["next.writer.place"],
		observability: { enabled: true, traces: { enabled: true } },
		assets: {
			htmlHandling: "none",
			notFoundHandling: "none",
			runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
		},
		env: {
			ASSETS: bindings.assets(),
			PRIVY_SECRET: bindings.secret(),
			WRITER_CSP_MODE: bindings.text("report-only"),
			WRITER_PREVIEW: bindings.text(mode === "live" ? "false" : "true"),
		},
	}),
}));
