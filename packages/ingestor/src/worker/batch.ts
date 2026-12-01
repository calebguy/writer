import { Socket } from "node:net";
import { Db } from "db";
import { Client } from "pg";
import { createPublicClient, http } from "viem";
import { AddressRegistry } from "../addresses";
import { ingestBlockRange } from "./range";
import type { IngestionConfig } from "./config";
import { createEventProcessor } from "./process-event";

const MAX_BLOCKS_PER_RUN = 2_000n;
const ADVISORY_LOCK_ID = 872_019;

export interface BatchResult {
	lastBlock: string;
	tip: string;
	behind: boolean;
}

export async function runBatch(
	config: IngestionConfig,
	connectionString: string,
): Promise<BatchResult> {
	const rpc = createPublicClient({
		transport: http(config.RPC_URL, { timeout: 15_000, retryCount: 1 }),
	});
	if ((await rpc.getChainId()) !== config.TARGET_CHAIN_ID)
		throw new Error("RPC chain does not match ingestion configuration");
	const tip = await rpc.getBlock({ blockTag: config.BLOCK_TAG });
	if (tip.number === null)
		throw new Error("RPC did not return a numbered block");
	const client = new Client({
		stream: () => new Socket(),
		connectionString,
		connectionTimeoutMillis: 10_000,
		query_timeout: 30_000,
	});
	await client.connect();
	try {
		await client.query("BEGIN");
		await client.query("SET LOCAL statement_timeout = '30s'");
		const lock = await client.query<{ acquired: boolean }>(
			"SELECT pg_try_advisory_xact_lock($1) AS acquired",
			[ADVISORY_LOCK_ID],
		);
		if (!lock.rows[0]?.acquired)
			throw new Error(
				"Another Cloudflare ingestion batch holds the database lock",
			);
		const db = Db.fromClient(client);
		const cursor = await db.getCursor();
		const fromBlock = cursor === null ? config.START_BLOCK : cursor + 1n;
		let lastBlock = fromBlock - 1n;
		if (fromBlock <= tip.number) {
			const rangeEnd = fromBlock + MAX_BLOCKS_PER_RUN - 1n;
			lastBlock = rangeEnd < tip.number ? rangeEnd : tip.number;
			const registry = new AddressRegistry({
				factories: [config.FACTORY_ADDRESS, ...config.OLD_FACTORY_ADDRESS],
			});
			await registry.seedFromDb(db);
			await ingestBlockRange({
				db,
				client: rpc,
				registry,
				fromBlock,
				toBlock: lastBlock,
				applyLog: createEventProcessor(client),
			});
			await db.setCursor(lastBlock);
		}
		await client.query("COMMIT");
		return {
			lastBlock: lastBlock.toString(),
			tip: tip.number.toString(),
			behind: lastBlock < tip.number,
		};
	} catch (error) {
		await client.query("ROLLBACK").catch(() => undefined);
		throw error;
	} finally {
		await client.end();
	}
}
