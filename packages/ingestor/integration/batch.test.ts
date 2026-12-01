import { Socket } from "node:net";
import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import {
	encodeAbiParameters,
	encodeEventTopics,
	parseAbiParameters,
} from "viem";
import {
	NEW_WRITER_CREATED,
	ENTRY_CREATED,
	CHUNK_RECEIVED,
} from "../src/events";
import { runBatch } from "../src/worker/batch";
import { parseConfig } from "../src/worker/config";

const writer = "0x1111111111111111111111111111111111111111";
const storage = "0x2222222222222222222222222222222222222222";
const author = "0x3333333333333333333333333333333333333333";
const hash = `0x${"a".repeat(64)}`;
const blockHash = `0x${"b".repeat(64)}`;
const content = "enc:v5:br:opaque-ciphertext-kept-byte-for-byte";
let client: Client;
let reportedChain = "0xa";
let tip = 100n;
let logsUnavailable = false;
let includeLaterChunk = false;
let malformedFactory = false;

function fixtureLogs() {
	const base = {
		blockNumber: "0x64",
		blockHash,
		transactionHash: hash,
		transactionIndex: "0x0",
		removed: false,
	};
	const logs = [
		{
			...base,
			address: env.FACTORY_ADDRESS.toLowerCase(),
			logIndex: "0x0",
			topics: encodeEventTopics({
				abi: [NEW_WRITER_CREATED],
				args: { writerAddress: writer, storeAddress: storage, admin: author },
			}),
			data: encodeAbiParameters(parseAbiParameters("string,address[],bool"), [
				"Test Place",
				[author],
				false,
			]),
		},
		{
			...base,
			address: storage,
			logIndex: "0x1",
			topics: encodeEventTopics({ abi: [ENTRY_CREATED], args: { id: 0n } }),
			data: encodeAbiParameters(parseAbiParameters("address"), [author]),
		},
		{
			...base,
			address: storage,
			logIndex: "0x2",
			topics: encodeEventTopics({
				abi: [CHUNK_RECEIVED],
				args: { author, id: 0n, index: 0n },
			}),
			data: encodeAbiParameters(parseAbiParameters("string"), [content]),
		},
	];
	if (malformedFactory) logs[0].data = "0x";
	if (includeLaterChunk) {
		logs.push({
			...logs[2],
			logIndex: "0x3",
			topics: encodeEventTopics({
				abi: [CHUNK_RECEIVED],
				args: { author, id: 0n, index: 1n },
			}),
		});
	}
	return logs;
}

beforeEach(async () => {
	client = new Client({
		stream: () => new Socket(),
		connectionString: env.HYPERDRIVE.connectionString,
	});
	await client.connect();
	await client.query(
		"TRUNCATE chunk, entry, writer, relay_tx, ingestor_cursor CASCADE",
	);
	await client.query(
		"ALTER TABLE chunk DROP CONSTRAINT IF EXISTS reject_fixture",
	);
	await client.query(
		"INSERT INTO ingestor_cursor(id,last_block,updated_at) VALUES (1,99,now())",
	);
	reportedChain = "0xa";
	tip = 100n;
	logsUnavailable = false;
	includeLaterChunk = false;
	malformedFactory = false;
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const request = new Request(input, init);
		if (new URL(request.url).hostname !== "rpc.test")
			throw new Error("Unexpected network request");
		const body = (await request.json()) as {
			id: number;
			method: string;
			params: unknown[];
		};
		let result: unknown;
		switch (body.method) {
			case "eth_chainId":
				result = reportedChain;
				break;
			case "eth_getBlockByNumber":
				result = {
					number:
						body.params[0] === "safe"
							? "0x5a"
							: body.params[0] === "latest"
								? `0x${tip.toString(16)}`
								: String(body.params[0]),
					hash: blockHash,
					parentHash: hash,
					timestamp: "0x6553f100",
					transactions: [],
				};
				break;
			case "eth_getTransactionByHash":
				result = {
					hash,
					from: author,
					nonce: "0x1",
					blockHash,
					blockNumber: "0x64",
					transactionIndex: "0x0",
					type: "0x0",
					value: "0x0",
					gas: "0x100000",
					gasPrice: "0x1",
					input: "0x",
					to: writer,
				};
				break;
			case "eth_getLogs": {
				if (logsUnavailable)
					return Response.json({
						jsonrpc: "2.0",
						id: body.id,
						error: { code: -32000, message: "RPC unavailable" },
					});
				const query = body.params[0] as {
					address: string[];
					fromBlock: string;
					toBlock: string;
				};
				result = fixtureLogs().filter(
					(log) =>
						query.address.includes(log.address) &&
						BigInt(query.fromBlock) <= 100n &&
						BigInt(query.toBlock) >= 100n,
				);
				break;
			}
			default:
				throw new Error(`Unexpected RPC method ${body.method}`);
		}
		return Response.json({ jsonrpc: "2.0", id: body.id, result });
	});
});

afterEach(async () => {
	vi.restoreAllMocks();
	await client.query(
		"ALTER TABLE chunk DROP CONSTRAINT IF EXISTS reject_fixture",
	);
	await client.end();
});

function ingest() {
	return runBatch(parseConfig(env), env.HYPERDRIVE.connectionString);
}

it("discovers a new Place and indexes entry zero and encrypted chunks in the same range", async () => {
	await ingest();
	const result = await client.query(
		"SELECT entry.on_chain_id, entry.storage_id, chunk.content FROM entry JOIN chunk ON chunk.entry_id=entry.id",
	);
	expect(result.rows).toEqual([
		{ on_chain_id: "0", storage_id: storage, content },
	]);
});

it("logs a failed event and advances the checkpoint past it", async () => {
	const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
	await client.query(
		"ALTER TABLE chunk ADD CONSTRAINT reject_fixture CHECK (content = 'reject')",
	);
	await ingest();
	const result = await client.query(
		"SELECT last_block, (SELECT count(*) FROM entry) AS entries, (SELECT count(*) FROM chunk) AS chunks FROM ingestor_cursor",
	);
	expect(result.rows).toEqual([
		{ last_block: "100", entries: "1", chunks: "0" },
	]);
	expect(
		errors.mock.calls.map(([line]) => JSON.parse(String(line))),
	).toContainEqual(
		expect.objectContaining({
			event: "ingestion_event_skipped",
			block: "100",
			logIndex: 2,
		}),
	);
});

it("does not automatically replay skipped data after the error clears", async () => {
	await client.query(
		"ALTER TABLE chunk ADD CONSTRAINT reject_fixture CHECK (content = 'reject')",
	);
	await ingest();
	await client.query("ALTER TABLE chunk DROP CONSTRAINT reject_fixture");
	await ingest();
	const result = await client.query("SELECT count(*) AS chunks FROM chunk");
	expect(result.rows).toEqual([{ chunks: "0" }]);
});

it("continues processing later events after a SQL error", async () => {
	includeLaterChunk = true;
	await client.query(
		'ALTER TABLE chunk ADD CONSTRAINT reject_fixture CHECK ("index" <> 0)',
	);
	await ingest();
	const result = await client.query('SELECT "index", content FROM chunk');
	expect(result.rows).toEqual([{ index: 1, content }]);
});

it("skips a malformed factory event without stopping the range", async () => {
	malformedFactory = true;
	expect(await ingest()).toEqual({
		lastBlock: "100",
		tip: "100",
		behind: false,
	});
});

it("retries RPC failures without advancing the checkpoint", async () => {
	logsUnavailable = true;
	await expect(ingest()).rejects.toThrow();
	expect(
		(await client.query("SELECT last_block FROM ingestor_cursor")).rows,
	).toEqual([{ last_block: "99" }]);
	logsUnavailable = false;
	await ingest();
	expect(
		(await client.query("SELECT count(*) AS chunks FROM chunk")).rows,
	).toEqual([{ chunks: "1" }]);
});

it("rolls back successful events if saving the checkpoint fails", async () => {
	await client.query(
		"ALTER TABLE ingestor_cursor ADD CONSTRAINT reject_checkpoint CHECK (last_block < 100)",
	);
	try {
		await expect(ingest()).rejects.toThrow();
		const result = await client.query(
			"SELECT last_block, (SELECT count(*) FROM entry) AS entries FROM ingestor_cursor",
		);
		expect(result.rows).toEqual([{ last_block: "99", entries: "0" }]);
	} finally {
		await client.query(
			"ALTER TABLE ingestor_cursor DROP CONSTRAINT reject_checkpoint",
		);
	}
});

it("replays an already committed block idempotently", async () => {
	await ingest();
	await client.query("UPDATE ingestor_cursor SET last_block=99");
	await ingest();
	const result = await client.query("SELECT count(*) AS count FROM chunk");
	expect(result.rows).toEqual([{ count: "1" }]);
});

it("rejects an RPC endpoint for the wrong chain without advancing", async () => {
	reportedChain = "0x1";
	await expect(ingest()).rejects.toThrow("RPC chain");
	expect(
		(await client.query("SELECT last_block FROM ingestor_cursor")).rows,
	).toEqual([{ last_block: "99" }]);
});

it("bounds a large backlog to one range per alarm", async () => {
	// No fixture events in this range, so only the checkpoint should change.
	await client.query("UPDATE ingestor_cursor SET last_block=100");
	tip = 10_000n;
	expect(await ingest()).toEqual({
		lastBlock: "2100",
		tip: "10000",
		behind: true,
	});
});

it("indexes the latest block even when the safe head is behind", async () => {
	expect(await ingest()).toEqual({
		lastBlock: "100",
		tip: "100",
		behind: false,
	});
});
