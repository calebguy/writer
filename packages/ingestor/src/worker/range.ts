import type { Database as Db } from "db";
import { decodeEventLog, type Log, type PublicClient } from "viem";
import type { AddressRegistry } from "../addresses";
import { ALL_EVENTS, TOPIC0 } from "../events";
import type { processLog } from "./handlers";
import { logSkippedEvent, processLogSkippingErrors } from "./event-errors";
import { fetchInBatches } from "./rpc-batches";

interface RangeContext {
	db: Db;
	client: PublicClient;
	registry: AddressRegistry;
	fromBlock: bigint;
	toBlock: bigint;
	applyLog?: typeof processLog;
}

function discoverAddresses(log: Log, registry: AddressRegistry) {
	const topic = log.topics[0];
	const factoryEvent =
		registry.isFactory(log.address) &&
		[
			TOPIC0.NEW_WRITER_CREATED,
			TOPIC0.OLD_WRITER_CREATED,
			TOPIC0.LEGACY_WRITER_CREATED_WITH_ID,
		].some((selector) => selector === topic);
	const migrationEvent =
		registry.isStorage(log.address) && topic === TOPIC0.LOGIC_SET;
	if (!factoryEvent && !migrationEvent) return;
	const event = decodeEventLog({
		abi: ALL_EVENTS,
		data: log.data,
		topics: log.topics,
	});
	if (event.eventName === "WriterCreated") {
		registry.addStorageAddress(event.args.storeAddress);
		registry.addWriterAddress(event.args.writerAddress);
	} else if (event.eventName === "LogicSet") {
		registry.addWriterAddress(event.args.logicAddress);
	}
}

// Discover contracts before applying events, so newly created contracts and
// logic migrations participate in the same global block/log ordering.
async function collectLogs(context: RangeContext) {
	let addresses = context.registry.getAllAddresses();
	const logs = new Map<string, Log>();
	while (addresses.length > 0) {
		const batch = await context.client.getLogs({
			address: addresses,
			fromBlock: context.fromBlock,
			toBlock: context.toBlock,
		});
		for (const log of batch) {
			if (
				log.blockNumber === null ||
				log.logIndex === null ||
				!log.transactionHash ||
				log.removed
			) {
				throw new Error("RPC returned an unconfirmed or removed log");
			}
			try {
				discoverAddresses(log, context.registry);
				logs.set(`${log.blockNumber}:${log.logIndex}`, log);
			} catch (error) {
				logSkippedEvent(log, error);
			}
		}
		addresses = context.registry.drainNewlyDiscovered();
	}
	return [...logs.values()].sort((left, right) => {
		if (left.blockNumber !== right.blockNumber)
			return left.blockNumber! < right.blockNumber! ? -1 : 1;
		return left.logIndex! - right.logIndex!;
	});
}

export async function ingestBlockRange(context: RangeContext): Promise<void> {
	const logs = await collectLogs(context);
	const transactionHashes = [
		...new Set(logs.map((log) => log.transactionHash!)),
	];
	const blockNumbers = [...new Set(logs.map((log) => log.blockNumber!))];
	const transactionResults = await fetchInBatches(transactionHashes, (hash) =>
		context.client.getTransaction({ hash }),
	);
	const blockResults = await fetchInBatches(blockNumbers, (blockNumber) =>
		context.client.getBlock({ blockNumber }),
	);
	const transactions = new Map(transactionResults.map((tx) => [tx.hash, tx]));
	const blocks = new Map(blockResults.map((block) => [block.number, block]));
	for (const log of logs) {
		const transaction = transactions.get(log.transactionHash!)!;
		const block = blocks.get(log.blockNumber!)!;
		if (
			block.hash !== log.blockHash ||
			transaction.blockHash !== log.blockHash
		) {
			throw new Error("Chain changed while fetching event data; retry range");
		}
		await (context.applyLog ?? processLogSkippingErrors)(log, {
			tx: {
				from: transaction.from,
				nonce: transaction.nonce,
				hash: transaction.hash,
			},
			block: { number: log.blockNumber!, timestamp: block.timestamp },
			db: context.db,
			registry: context.registry,
			client: context.client,
		});
	}
}
