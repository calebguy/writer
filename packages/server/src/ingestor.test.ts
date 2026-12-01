import { describe, expect, test } from "bun:test";
import { isChainWrite, nudgeIngestor } from "./ingestor";

describe("ingestor wakeup", () => {
	for (const path of [
		"/factory/create",
		"/writer/0x123/title",
		"/writer/0x123/entry/createWithChunk",
		"/writer/0x123/entry/0/update",
		"/writer/0x123/entry/0/addChunk",
		"/writer/0x123/entry/0/delete",
		"/x402/factory/create",
		"/x402/writer/0x123/entry/0/delete",
	]) {
		test(`recognizes ${path}`, () => {
			expect(
				isChainWrite(
					new Request(`https://api.test${path}`, { method: "POST" }),
				),
			).toBe(true);
		});
	}
	for (const path of [
		"/writer/0x123/hide",
		"/manager/0x123/order",
		"/saved",
		"/nudge",
	]) {
		test(`ignores ${path}`, () => {
			expect(
				isChainWrite(
					new Request(`https://api.test${path}`, { method: "POST" }),
				),
			).toBe(false);
		});
	}
	test("ignores reads", () => {
		expect(isChainWrite(new Request("https://api.test/factory/create"))).toBe(
			false,
		);
	});
	test("does not fail an accepted write when the ingestor is unavailable", async () => {
		await expect(
			nudgeIngestor({
				async nudge() {
					throw new Error("unavailable");
				},
			}),
		).resolves.toBeUndefined();
	});
});
