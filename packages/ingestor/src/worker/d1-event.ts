import { eq } from "drizzle-orm";
import { D1Db } from "db/d1";
import { chunk, entry, relayTx, writer } from "db/d1/schema";
import { decodeEventLog, type Log, type Hex } from "viem";
import { WriterAbi } from "utils";
import { ALL_EVENTS, TOPIC0 } from "../events";
import { makeRelayTxId } from "../relay";
import type { LogContext, processLog } from "./handlers";
import { logSkippedEvent } from "./event-errors";

type Statement = { toSQL(): { sql: string; params: unknown[] } };

function prepare(binding: D1Database, statement: Statement) {
	const query = statement.toSQL();
	return binding.prepare(query.sql).bind(...query.params);
}

const MAX_EVENTS_PER_ALARM = 100;
export class D1BatchYield extends Error {}

function isInfrastructureFailure(error: unknown): boolean {
	const message = String(
		error instanceof Error ? `${error.message} ${error.cause}` : error,
	);
	if (/SQLITE_CONSTRAINT|constraint failed/i.test(message)) return false;
	return /D1_ERROR|D1_EXEC_ERROR|overloaded|too many (?:API|subrequest)|network|connection|timeout/i.test(
		message,
	);
}

export function createD1EventProcessor(db: D1Db): typeof processLog {
	let processed: Set<string> | undefined;
	let handled = 0;
	return async (log, context) => {
		if (!Object.values(TOPIC0).some((topic) => topic === log.topics[0])) return;
		if (!processed) {
			const { results } = await db.binding
				.prepare("SELECT id FROM ingestor_event")
				.all<{ id: string }>();
			processed = new Set(results.map((row) => row.id));
		}
		const key = `${log.blockHash}:${log.logIndex}`;
		if (processed.has(key)) return;
		if (handled >= MAX_EVENTS_PER_ALARM) throw new D1BatchYield();
		handled += 1;
		try {
			const statements = await eventStatements(log, { ...context, db });
			await db.binding.batch([
				...statements.map((statement) => prepare(db.binding, statement)),
				db.binding
					.prepare("INSERT INTO ingestor_event(id) VALUES (?)")
					.bind(key),
			]);
		} catch (error) {
			if (isInfrastructureFailure(error)) throw error;
			await db.binding
				.prepare(
					"INSERT INTO ingestor_event(id) VALUES (?) ON CONFLICT DO NOTHING",
				)
				.bind(key)
				.run();
			logSkippedEvent(log, error);
		}
		processed.add(key);
	};
}

type EventContext = Omit<LogContext, "db"> & { db: D1Db };

async function eventStatements(
	log: Log,
	context: EventContext,
): Promise<Statement[]> {
	const { db, tx, block } = context;
	const orm = db.orm;
	const decoded = decodeEventLog({
		abi: ALL_EVENTS,
		topics: log.topics,
		data: log.data,
	});
	const relayId = makeRelayTxId(tx.from, tx.nonce);
	const relay = await db.getTxById(relayId);
	const transactionId = relay?.id ?? null;
	const now = new Date();
	const chainDate = new Date(Number(block.timestamp) * 1000);
	const statements: Statement[] = [];
	if (relay && decoded.eventName !== "LogicSet") {
		statements.push(
			orm
				.update(relayTx)
				.set({
					status: "CONFIRMED",
					hash: tx.hash,
					blockNumber: block.number,
					updatedAt: now,
				})
				.where(eq(relayTx.id, relayId)),
		);
	}
	switch (decoded.eventName) {
		case "WriterCreated": {
			const args = decoded.args;
			const address = args.writerAddress.toLowerCase();
			const storageAddress = args.storeAddress.toLowerCase();
			const mutable = {
				storageAddress,
				title: args.title,
				admin: args.admin.toLowerCase(),
				managers: [
					...new Set(args.managers.map((address) => address.toLowerCase())),
				],
				createdAtHash: tx.hash,
				createdAtBlock: block.number,
				createdAtBlockDatetime: chainDate,
				transactionId,
				updatedAt: now,
			};
			statements.push(
				orm
					.insert(writer)
					.values({
						...mutable,
						address,
						storageId: storageAddress,
						publicWritable:
							"publicWritable" in args ? args.publicWritable : false,
						legacyDomain: log.topics[0] !== TOPIC0.NEW_WRITER_CREATED,
						createdAt: now,
					})
					.onConflictDoUpdate({ target: writer.address, set: mutable }),
			);
			return statements;
		}
		case "EntryCreated":
		case "EntryUpdated":
		case "EntryRemoved": {
			const args = decoded.args;
			const storageAddress = log.address.toLowerCase();
			const place = await db.getWriterByStorageAddress(storageAddress);
			const identity = {
				storageAddress,
				onChainId: args.id,
				storageId: place?.storageId ?? storageAddress,
			};
			const base = {
				author: args.author.toLowerCase(),
				exists: decoded.eventName !== "EntryRemoved",
				updatedAt: now,
			};
			const metadata =
				decoded.eventName === "EntryCreated"
					? {
							createdAtHash: tx.hash,
							createdAtBlock: block.number,
							createdAtBlockDatetime: chainDate,
							...(transactionId
								? { createdAtTransactionId: transactionId }
								: {}),
						}
					: decoded.eventName === "EntryUpdated"
						? {
								updatedAtHash: tx.hash,
								updatedAtBlock: block.number,
								updatedAtBlockDatetime: chainDate,
								...(transactionId
									? { updatedAtTransactionId: transactionId }
									: {}),
							}
						: {
								deletedAtHash: tx.hash,
								deletedAtBlock: block.number,
								deletedAtBlockDatetime: chainDate,
								deletedAt: chainDate,
								...(transactionId
									? { deletedAtTransactionId: transactionId }
									: {}),
							};
			const mutable = { ...base, ...metadata };
			statements.push(
				orm
					.insert(entry)
					.values({ ...identity, ...mutable, createdAt: now })
					.onConflictDoUpdate({
						target: [entry.storageAddress, entry.onChainId],
						set: mutable,
					}),
			);
			return statements;
		}
		case "ChunkReceived": {
			const args = decoded.args;
			const parent = await db.getEntryByOnchainId(log.address as Hex, args.id);
			if (!parent) throw new Error("Missing entry for chunk");
			const content = {
				content: args.content,
				...(transactionId ? { createdAtTransactionId: transactionId } : {}),
			};
			statements.push(
				orm
					.insert(chunk)
					.values({
						...content,
						entryId: parent.id,
						index: Number(args.index),
						createdAt: now,
					})
					.onConflictDoUpdate({
						target: [chunk.entryId, chunk.index],
						set: content,
					}),
			);
			return statements;
		}
		case "LogicSet": {
			const newAddress = decoded.args.logicAddress.toLowerCase();
			const current = await db.getWriterByStorageAddress(log.address);
			if (current && current.address.toLowerCase() !== newAddress) {
				statements.push(
					orm
						.update(writer)
						.set({ address: newAddress, legacyDomain: false, updatedAt: now })
						.where(eq(writer.storageAddress, log.address.toLowerCase())),
				);
			}
			return statements;
		}
		case "TitleSet": {
			const args = relay?.args as { title?: unknown } | undefined;
			const title =
				typeof args?.title === "string"
					? args.title
					: await context.client.readContract({
							address: log.address,
							abi: WriterAbi,
							functionName: "title",
							blockNumber: block.number,
						});
			statements.push(
				orm
					.update(writer)
					.set({ title, updatedAt: now })
					.where(eq(writer.address, log.address.toLowerCase())),
			);
			return statements;
		}
	}
}
