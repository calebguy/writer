import { env, exports } from "cloudflare:workers";
import {
	reset,
	runInDurableObject,
	runDurableObjectAlarm,
	evictDurableObject,
} from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";
import { ChainIngestor } from "../src/worker";

afterEach(async () => {
	vi.restoreAllMocks();
	await reset();
});

function coordinator() {
	return env.INGESTOR.getByName(crypto.randomUUID());
}

it("a disabled deployment neither wakes nor processes blocks", async () => {
	const stub = coordinator();
	const status = await runInDurableObject(stub, async (_instance, state) => {
		const disabled = new ChainIngestor(state, {
			...env,
			INGESTOR_ENABLED: "false",
		});
		await disabled.nudge();
		await disabled.alarm();
		return disabled.status();
	});
	expect(status).toEqual({ enabled: false, progress: null, nextAlarm: null });
});

it("watchdog restarts an object without any user writes", async () => {
	const stub = coordinator();
	await stub.ensureScheduled();
	expect((await stub.status()).nextAlarm).toBeGreaterThan(Date.now());
});

it("repeated nudges do not postpone the pending run", async () => {
	const stub = coordinator();
	await stub.nudge();
	const first = (await stub.status()).nextAlarm;
	await stub.nudge();
	expect((await stub.status()).nextAlarm).toBe(first);
});

it("checkpoint status and pending alarm survive eviction", async () => {
	const stub = coordinator();
	await stub.nudge();
	await runInDurableObject(stub, async (_instance, state) => {
		await state.storage.put("progress", {
			lastBlock: "42",
			failures: 0,
			retryAfter: 0,
		});
	});
	const before = await stub.status();
	await evictDurableObject(stub);
	expect(await stub.status()).toEqual(before);
});

it("failure retains progress and schedules recovery beyond platform retries", async () => {
	const stub = coordinator();
	await runInDurableObject(stub, async (instance, state) => {
		await state.storage.put("progress", {
			lastBlock: "42",
			failures: 7,
			retryAfter: 0,
		});
		vi.spyOn(
			instance as ChainIngestor & { ingest: () => Promise<never> },
			"ingest",
		).mockRejectedValue(new Error("outage"));
	});
	await stub.nudge();
	await runDurableObjectAlarm(stub);
	const status = await stub.status();
	expect(status).toMatchObject({
		progress: { lastBlock: "42", failures: 8, retryAfter: status.nextAlarm },
	});
	expect(status.nextAlarm).toBeGreaterThan(Date.now() + 50_000);
});

it("user writes cannot bypass outage backoff", async () => {
	const stub = coordinator();
	const retryAfter = Date.now() + 60_000;
	await runInDurableObject(stub, async (_instance, state) => {
		await state.storage.put("progress", { failures: 8, retryAfter });
		await state.storage.setAlarm(retryAfter);
	});
	await stub.nudge();
	expect((await stub.status()).nextAlarm).toBe(retryAfter);
});

it("successful ingestion clears failures and schedules the next poll", async () => {
	const stub = coordinator();
	await runInDurableObject(stub, async (instance) => {
		vi.spyOn(
			instance as ChainIngestor & {
				ingest: () => Promise<{
					lastBlock: string;
					tip: string;
					behind: boolean;
				}>;
			},
			"ingest",
		).mockResolvedValue({ lastBlock: "45", tip: "45", behind: false });
	});
	await stub.ensureScheduled();
	await runDurableObjectAlarm(stub);
	expect((await stub.status()).progress).toMatchObject({
		lastBlock: "45",
		failures: 0,
	});
	expect((await stub.status()).nextAlarm).toBeGreaterThan(Date.now());
});

it("does not expose a public endpoint for waking ingestion", async () => {
	const response = await exports.default.fetch("https://ingestor.test/nudge", {
		method: "POST",
	});
	expect(response.status).toBe(404);
});
