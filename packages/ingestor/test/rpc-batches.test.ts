import { expect, it } from "vitest";
import { fetchInBatches } from "../src/worker/rpc-batches";

it("fetches concurrently without exceeding ten requests and preserves order", async () => {
	let active = 0;
	let peak = 0;
	const items = Array.from({ length: 25 }, (_, index) => index);
	const results = await fetchInBatches(items, async (value) => {
		active += 1;
		peak = Math.max(peak, active);
		await Promise.resolve();
		active -= 1;
		return value;
	});
	expect({ peak, results }).toEqual({ peak: 10, results: items });
});

it("propagates an RPC failure instead of silently omitting data", async () => {
	await expect(
		fetchInBatches([1], async () => {
			throw new Error("RPC unavailable");
		}),
	).rejects.toThrow("RPC unavailable");
});
