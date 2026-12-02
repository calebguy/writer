import { sql } from "drizzle-orm";
import {
	customType,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

const chainInteger = customType<{ data: bigint; driverData: string }>({
	dataType: () => "text",
	toDriver: (value) => value.toString(),
	fromDriver: (value) => BigInt(value),
});
const timestamp = () => integer({ mode: "timestamp_ms" });
const now = sql`(cast(unixepoch('subsec') * 1000 as integer))`;

export const writer = sqliteTable("writer", {
	address: text().primaryKey(),
	storageAddress: text().unique().notNull(),
	// Frozen, durable identifier for this writer. Set at creation time and
	// never changed. For new writers this equals storageAddress; for legacy
	// writers it is backfilled to equal storageAddress. The encryption key
	// derivation (v4) binds to this value, so a writer that gets migrated to
	// a different chain (or even just a different storage contract) keeps the
	// same encryption key as long as `storage_id` is preserved across the
	// migration. Treat this column as immutable: never UPDATE it after insert.
	storageId: text().notNull(),
	// If true, this writer is a public message board: anyone can author
	// entries, only the original author can edit/remove their own.
	// Set at writer creation, frozen on chain (Writer.publicWritable is
	// `immutable`), and never updated after insert here.
	publicWritable: integer({ mode: "boolean" }).notNull().default(false),
	// Whether this writer's on-chain EIP-712 domain includes `chainId`.
	// True for writers created by the old factory (pre-redeploy). False
	// for writers created by the new factory (chain-portable domain).
	// Flipped to false when the writer's logic is migrated via
	// `WriterStorage.setLogic` (the indexer's LogicSet handler does this).
	// The frontend reads this to decide whether to include chainId when
	// signing write operations. Defaults to true so legacy writers work
	// out of the box without any user action.
	legacyDomain: integer({ mode: "boolean" }).notNull().default(true),
	title: text().notNull(),
	admin: text().notNull(),
	managers: text({ mode: "json" }).$type<string[]>().notNull(),
	createdAtHash: text(),
	createdAtBlock: chainInteger(),
	createdAtBlockDatetime: timestamp(),
	createdAt: timestamp().default(now).notNull(),
	updatedAt: timestamp().notNull(),
	deletedAt: timestamp(),
	transactionId: text()
		.unique()
		.references(() => relayTx.id),
});

export const entry = sqliteTable(
	"entry",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		exists: integer({ mode: "boolean" }).notNull(),
		onChainId: chainInteger(),
		author: text().notNull(),
		createdAtHash: text(),
		createdAtBlock: chainInteger(),
		createdAtBlockDatetime: timestamp(),
		deletedAtHash: text(),
		deletedAtBlock: chainInteger(),
		deletedAtBlockDatetime: timestamp(),
		updatedAtHash: text(),
		updatedAtBlock: chainInteger(),
		updatedAtBlockDatetime: timestamp(),
		createdAt: timestamp().default(now).notNull(),
		updatedAt: timestamp().notNull(),
		deletedAt: timestamp(),
		// - intentionally not a foreign key because we don't want to enforce that the writer exists
		//   so we are able to seed data in an async manner
		// - we reference the storage address of the writer as the entries exist on the writer's storage
		storageAddress: text().notNull(),
		// Denormalized copy of writer.storage_id at the time the entry was
		// created. Frozen for the life of the entry. This avoids a join +
		// prop-drilling at every v4 decryption site: each entry already
		// knows which encryption key identity it belongs to. Safe to
		// denormalize because storage_id is itself frozen on the writer
		// table — the two values can never get out of sync.
		storageId: text().notNull(),
		createdAtTransactionId: text()
			.unique()
			.references(() => relayTx.id),
		deletedAtTransactionId: text()
			.unique()
			.references(() => relayTx.id),
		updatedAtTransactionId: text()
			.unique()
			.references(() => relayTx.id),
	},
	(entries) => ({
		onChainStorageAddressIndex: uniqueIndex(
			"storage_address_on_chain_id_idx",
		).on(entries.storageAddress, entries.onChainId),
		storageAddressIndex: index("storage_address_idx").on(
			entries.storageAddress,
		),
	}),
);

export const chunk = sqliteTable(
	"chunk",
	{
		id: integer().primaryKey({ autoIncrement: true }),
		entryId: integer().notNull(),
		index: integer().notNull(),
		content: text().notNull(),
		createdAt: timestamp().default(now).notNull(),
		createdAtTransactionId: text()
			.unique()
			.references(() => relayTx.id),
	},
	(chunks) => ({
		entryIdIndex: uniqueIndex("entry_index_idx").on(
			chunks.entryId,
			chunks.index,
		),
	}),
);

const requestStatuses = [
	"PENDING",
	"PROCESSED",
	"SUBMITTED",
	"CONFIRMED",
	"PAUSED",
	"ABANDONED",
] as const;

export const relayTx = sqliteTable(
	"relay_tx",
	{
		id: text("id").primaryKey(),
		wallet: text(),
		nonce: integer(),
		chainId: chainInteger().notNull(),
		blockNumber: chainInteger(),
		hash: text(),
		status: text({ enum: requestStatuses }).default("PENDING").notNull(),
		source: text(),
		functionSignature: text().notNull(),
		args: text({ mode: "json" }).$type<unknown>().notNull(),
		// Address of the writer this tx targets: the writer contract for
		// entry routes, or the deterministically-computed writer address
		// for factory creates. Lets us look up pending txs by writer with
		// a simple indexed lookup instead of JSONB gymnastics across
		// heterogeneous `args` shapes.
		targetAddress: text(),
		error: text(),
		createdAt: timestamp().default(now).notNull(),
		updatedAt: timestamp().notNull(),
	},
	(tx) => ({
		targetAddressIndex: index("relay_tx_target_address_idx").on(
			tx.targetAddress,
		),
	}),
);

export const ingestorCursor = sqliteTable("ingestor_cursor", {
	id: integer().primaryKey().default(1),
	lastBlock: chainInteger().notNull(),
	updatedAt: timestamp().notNull(),
});

export const user = sqliteTable("user", {
	address: text().primaryKey(),
	color: text(),
	customBackgroundColor: text(),
	// User-specific ordering for the manager's /home Place grid. Null means
	// "use the default newest-first order"; routes compact stale addresses out.
	homeWriterOrder: text({ mode: "json" }).$type<string[]>(),
	createdAt: timestamp().default(now).notNull(),
	updatedAt: timestamp().notNull(),
});

export const savedWriter = sqliteTable(
	"saved_writer",
	{
		userAddress: text().notNull(),
		writerAddress: text()
			.notNull()
			.references(() => writer.address, { onUpdate: "cascade" }),
		createdAt: timestamp().default(now).notNull(),
	},
	(table) => ({
		pk: primaryKey({ columns: [table.userAddress, table.writerAddress] }),
		userAddressIndex: index("saved_writer_user_address_idx").on(
			table.userAddress,
		),
	}),
);

export const savedEntry = sqliteTable(
	"saved_entry",
	{
		userAddress: text().notNull(),
		entryId: integer()
			.notNull()
			.references(() => entry.id),
		createdAt: timestamp().default(now).notNull(),
	},
	(table) => ({
		pk: primaryKey({ columns: [table.userAddress, table.entryId] }),
		userAddressIndex: index("saved_entry_user_address_idx").on(
			table.userAddress,
		),
	}),
);

export const ingestorEvent = sqliteTable("ingestor_event", {
	id: text().primaryKey(),
});
