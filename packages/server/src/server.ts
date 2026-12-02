import type { D1Database } from "db/d1";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { isChainWrite, nudgeIngestor } from "./ingestor";
import { runWithDatabase } from "./constants";
import { pollPendingTransactions } from "./poller";
import { runWithRelayBinding } from "./relay";
import adminRoutes from "./routes/admin";
import relayRoutes from "./routes/relay";
import savedRoutes from "./routes/saved";
import writerRoutes from "./routes/writer";
import x402Routes from "./routes/x402";

interface WorkerExecutionContext {
	waitUntil(promise: Promise<unknown>): void;
	passThroughOnException(): void;
	props: unknown;
}

interface WorkerEnv {
	DATABASE_BACKEND?: string;
	WRITES_PAUSED?: string;
	DB?: D1Database;
	INGESTOR?: { nudge(): Promise<void> };
	HYPERDRIVE: {
		connectionString: string;
	};
	RELAY?: {
		fetch(request: Request): Promise<Response>;
	};
}

const app = new Hono<{ Bindings: WorkerEnv }>();

app.use("*", cors());
app.use("*", async (c, next) => {
	if (
		c.env.WRITES_PAUSED === "true" &&
		!["GET", "HEAD", "OPTIONS"].includes(c.req.method)
	) {
		c.header("Retry-After", "60");
		return c.json(
			{
				error:
					"Writes are briefly paused for database maintenance. Please retry shortly.",
			},
			503,
		);
	}
	await next();
});
app.use("*", async (c, next) => {
	await next();
	if (c.env.INGESTOR && c.res.ok && isChainWrite(c.req.raw)) {
		c.executionCtx.waitUntil(nudgeIngestor(c.env.INGESTOR));
	}
});
app.get("/", (c) => c.text("write today, forever"));

app.use("*", async (c, next) =>
	runWithDatabase(c.env, () => runWithRelayBinding(c.env.RELAY, next)),
);

const api = app
	.basePath("/")
	.route("/", adminRoutes)
	.route("/", relayRoutes)
	.route("/", savedRoutes)
	.route("/", x402Routes)
	.route("/", writerRoutes);

export type Api = typeof api;

export default {
	fetch(request: Request, env: WorkerEnv, ctx: WorkerExecutionContext) {
		return app.fetch(request, env, ctx);
	},
	scheduled(_event: unknown, env: WorkerEnv, ctx: WorkerExecutionContext) {
		if (env.WRITES_PAUSED === "true") return;
		ctx.waitUntil(
			runWithDatabase(env, () =>
				runWithRelayBinding(env.RELAY, () => pollPendingTransactions()),
			),
		);
	},
};
