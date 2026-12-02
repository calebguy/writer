import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { runBatch, runD1Batch, type BatchResult } from "./batch";
import { parseConfig } from "./config";

const IDLE_INTERVAL_MS = 10_000;
const ACTIVE_INTERVAL_MS = 2_000;
const ACTIVE_WINDOW_MS = 120_000;
const MAX_RETRY_DELAY_MS = 60_000;
const RECOVERY_INTERVAL_MS = 60_000;

interface Progress {
	lastBlock?: string;
	tip?: string;
	lastSuccessAt?: number;
	failures: number;
	retryAfter: number;
}

export class ChainIngestor extends DurableObject<Env> {
	async nudge() {
		if (this.env.INGESTOR_ENABLED !== "true") return;
		await this.ctx.storage.put("activeUntil", Date.now() + ACTIVE_WINDOW_MS);
		await this.ensureScheduled();
	}

	async ensureScheduled() {
		if (this.env.INGESTOR_ENABLED !== "true") return;
		const progress = await this.ctx.storage.get<Progress>("progress");
		const due = Math.max(
			Date.now() + ACTIVE_INTERVAL_MS,
			progress?.retryAfter ?? 0,
		);
		const alarm = await this.ctx.storage.getAlarm();
		if (alarm === null || alarm > due) await this.ctx.storage.setAlarm(due);
	}

	async status() {
		return {
			enabled: this.env.INGESTOR_ENABLED === "true",
			progress: (await this.ctx.storage.get<Progress>("progress")) ?? null,
			nextAlarm: await this.ctx.storage.getAlarm(),
		};
	}

	protected async ingest(): Promise<BatchResult> {
		if (this.env.DATABASE_BACKEND === "d1")
			return runD1Batch(parseConfig(this.env), this.env.DB);

		return runBatch(
			parseConfig(this.env),
			this.env.HYPERDRIVE.connectionString,
		);
	}

	async alarm() {
		if (this.env.INGESTOR_ENABLED !== "true") {
			await this.ctx.storage.deleteAlarm();
			return;
		}
		// Persist a recovery wake before external I/O; process termination must
		// not strand the loop after the platform's automatic retries expire.
		await this.ctx.storage.setAlarm(Date.now() + RECOVERY_INTERVAL_MS);
		let result: BatchResult;
		try {
			result = await this.ingest();
		} catch {
			const previous = await this.ctx.storage.get<Progress>("progress");
			const failures = (previous?.failures ?? 0) + 1;
			const delay = Math.min(
				MAX_RETRY_DELAY_MS,
				ACTIVE_INTERVAL_MS * 2 ** Math.min(failures, 5),
			);
			const retryAfter = Date.now() + delay;
			await this.ctx.storage.put("progress", {
				...previous,
				failures,
				retryAfter,
			});
			await this.ctx.storage.setAlarm(retryAfter);
			// RPC/SQL errors can contain credentials or entry contents.
			console.error(
				JSON.stringify({ event: "ingestion_failed", failures, retryAfter }),
			);
			return;
		}
		await this.ctx.storage.put("progress", {
			...result,
			lastSuccessAt: Date.now(),
			failures: 0,
			retryAfter: 0,
		});
		const activeUntil =
			(await this.ctx.storage.get<number>("activeUntil")) ?? 0;
		const delay =
			result.behind || activeUntil > Date.now()
				? ACTIVE_INTERVAL_MS
				: IDLE_INTERVAL_MS;
		await this.ctx.storage.setAlarm(Date.now() + delay);
	}
}

export default class IngestorWorker extends WorkerEntrypoint<Env> {
	private coordinator() {
		return this.env.INGESTOR.getByName(`chain:${this.env.TARGET_CHAIN_ID}`);
	}

	async nudge() {
		await this.coordinator().nudge();
	}

	async status() {
		return this.coordinator().status();
	}

	async scheduled() {
		await this.coordinator().ensureScheduled();
	}

	async fetch() {
		return new Response("Not found", { status: 404 });
	}
}
