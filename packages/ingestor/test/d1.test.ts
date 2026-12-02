import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { D1Db } from "db/d1";
import {
	encodeAbiParameters,
	encodeEventTopics,
	parseAbiParameters,
	type Log,
	type PublicClient,
} from "viem";
import schema from "../../db/d1/migrations/0000_fat_hulk.sql?raw";
import journal from "../../db/d1/migrations/0001_stiff_bloodaxe.sql?raw";
import { createD1EventProcessor, D1BatchYield } from "../src/worker/d1-event";
import { AddressRegistry } from "../src/addresses";
import {
	CHUNK_RECEIVED,
	ENTRY_CREATED,
	ENTRY_UPDATED,
	ENTRY_REMOVED,
	NEW_WRITER_CREATED,
	OLD_WRITER_CREATED,
	LEGACY_WRITER_CREATED_WITH_ID,
	LEGACY_CHUNK_RECEIVED,
	LOGIC_SET,
	TITLE_SET,
} from "../src/events";

const db = new D1Db(env.DB);
const author = "0x1111111111111111111111111111111111111111";
const place = "0x2222222222222222222222222222222222222222";
const storage = "0x3333333333333333333333333333333333333333";
const hash = `0x${"a".repeat(64)}` as const;
const ciphertext = "enc:v5:br:unchanged-ciphertext";
beforeAll(async () => {
	for (const statement of `${schema}\n${journal}`
		.split(";")
		.map((s) => s.replace(/--> statement-breakpoint/g, "").trim())
		.filter(Boolean))
		await env.DB.prepare(statement).run();
});
beforeEach(async () => {
	await env.DB.batch(
		[
			"saved_entry",
			"saved_writer",
			"chunk",
			"entry",
			"writer",
			"relay_tx",
			"user",
			"ingestor_cursor",
			"ingestor_event",
		].map((table) => env.DB.prepare(`DELETE FROM "${table}"`)),
	);
	await db.upsertWriter({
		address: place,
		storageAddress: storage,
		title: "Fixture",
		admin: author,
		managers: [author],
	});
});

async function createEntry(id = 0n) {
	const [row] = await db.upsertEntry({
		storageAddress: storage,
		onChainId: id,
		author,
		exists: true,
	});
	if (!row) throw new Error("Missing fixture entry");
	return row;
}
it("preserves entry zero, ciphertext, dates and exact large integers", async () => {
	const row = await createEntry();
	await db.upsertChunk({ entryId: row.id, index: 0, content: ciphertext });
	const large = 2n ** 200n;
	await createEntry(large);
	const fetched = await db.getEntryByOnchainId(storage, 0n);
	expect({
		id: fetched?.onChainId,
		content: fetched?.chunks[0].content,
		date: fetched?.createdAt instanceof Date,
		large: (await db.getEntryByOnchainId(storage, large))?.onChainId,
	}).toEqual({ id: 0n, content: ciphertext, date: true, large });
});
it("keeps stable entry IDs and frozen encryption identities during replay", async () => {
	const first = await createEntry();
	const [second] = await db.upsertEntry({
		storageAddress: storage,
		storageId: author,
		onChainId: 0n,
		author,
		exists: true,
	});
	expect({ id: second?.id, storageId: second?.storageId }).toEqual({
		id: first.id,
		storageId: storage,
	});
});
it("handles simultaneous independent creates without lost entries", async () => {
	await Promise.all(
		Array.from({ length: 30 }, (_, i) => createEntry(BigInt(i))),
	);
	expect((await db.getWriter(place))?.entries.length).toBe(30);
});
it("preserves saved references through writer address migrations", async () => {
	const row = await createEntry();
	await db.saveWriter(author, place);
	await db.saveEntry(author, row.id);
	await db.updateWriterAddressByStorage(storage, author);
	const saved = await db.getSaved(author);
	expect({
		place: saved.writers[0].writer.address,
		entry: saved.entries[0].entry.id,
	}).toEqual({ place: author, entry: row.id });
});
it("hides and restores Places without losing user preferences", async () => {
	await db.upsertUser({
		address: author,
		color: "blue",
		customBackgroundColor: "#123456",
	});
	await db.setHomeWriterOrder(author, [place]);
	await db.deleteWriter(place);
	const hidden = await db.getHiddenWritersByManager(author);
	await db.restoreWriter(place);
	expect({
		hidden: hidden.length,
		visible: (await db.getWritersByManager(author)).length,
		order: (await db.getUser(author))?.homeWriterOrder,
		color: (await db.getUser(author))?.color,
	}).toEqual({ hidden: 1, visible: 1, order: [place], color: "blue" });
});
it("supports lists exceeding D1's bound parameter limit", async () => {
	const addresses = Array.from(
		{ length: 125 },
		(_, i) => `0x${(i + 10).toString(16).padStart(40, "0")}`,
	);
	for (const address of addresses)
		await db.upsertWriter({
			address,
			storageAddress: address,
			title: "Place",
			admin: author,
			managers: [author],
		});
	expect((await db.getWriterSummariesByManager(author)).length).toBe(126);
});
it("retains pending and recently confirmed overlays but excludes old confirmations", async () => {
	for (const status of ["PENDING", "SUBMITTED", "CONFIRMED"] as const)
		await db.createTx({
			id: status,
			status,
			chainId: 10n,
			functionSignature: "create",
			args: { content: ciphertext },
			targetAddress: place,
		});
	await env.DB.prepare(
		"UPDATE relay_tx SET updated_at=0 WHERE id='CONFIRMED'",
	).run();
	expect(
		(await db.getPendingTxsForTargets(Array(150).fill(place)))
			.map((t) => t.status)
			.sort(),
	).toEqual(["PENDING", "SUBMITTED"]);
});
function context() {
	return {
		db,
		tx: { from: author, nonce: 1, hash },
		block: { number: 100n, timestamp: 1700000000n },
		registry: new AddressRegistry({ factories: [] }),
		client: {} as PublicClient,
	};
}
function eventLog(): Log {
	return {
		address: storage,
		blockHash: hash,
		transactionHash: hash,
		transactionIndex: 0,
		blockNumber: 100n,
		logIndex: 0,
		removed: false,
		topics: encodeEventTopics({
			abi: [ENTRY_CREATED],
			args: { id: 0n },
		}) as Log["topics"],
		data: encodeAbiParameters(parseAbiParameters("address"), [author]),
	};
}
it("atomically confirms an event and prevents its replay", async () => {
	await db.createTx({
		id: `dw:${author}:1`,
		status: "PENDING",
		chainId: 10n,
		functionSignature: "create",
		args: {},
	});
	const apply = createD1EventProcessor(db);
	await apply(eventLog(), context());
	await env.DB.prepare("UPDATE entry SET deleted_at=1").run();
	await apply(eventLog(), context());
	expect({
		status: (await db.getTxById(`dw:${author}:1`))?.status,
		count: (
			await env.DB.prepare("SELECT count(*) AS n FROM ingestor_event").first<{
				n: number;
			}>()
		)?.n,
		deleted: (await db.getEntryByOnchainId(storage, 0n))?.deletedAt?.getTime(),
	}).toEqual({ status: "CONFIRMED", count: 1, deleted: 1 });
});
it("rolls back an entire failed event and processes later events", async () => {
	const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
	await db.createTx({
		id: `dw:${author}:1`,
		status: "PENDING",
		chainId: 10n,
		functionSignature: "create",
		args: {},
	});
	await createEntry();
	await env.DB.prepare(
		"CREATE TRIGGER reject_chunk BEFORE INSERT ON chunk WHEN NEW.\"index\"=0 BEGIN SELECT RAISE(ABORT,'constraint failed'); END",
	).run();
	const apply = createD1EventProcessor(db);
	const log = {
		...eventLog(),
		topics: encodeEventTopics({
			abi: [CHUNK_RECEIVED],
			args: { author, id: 0n, index: 0n },
		}) as Log["topics"],
		data: encodeAbiParameters(parseAbiParameters("string"), [ciphertext]),
	};
	try {
		await apply(log, context());
		expect((await db.getTxById(`dw:${author}:1`))?.status).toBe("PENDING");
		await apply(
			{
				...log,
				logIndex: 1,
				topics: encodeEventTopics({
					abi: [CHUNK_RECEIVED],
					args: { author, id: 0n, index: 1n },
				}) as Log["topics"],
			},
			context(),
		);
		expect(
			(await db.getEntryByOnchainId(storage, 0n))?.chunks.map((c) => c.index),
		).toEqual([1]);
	} finally {
		await env.DB.prepare("DROP TRIGGER reject_chunk").run();
		error.mockRestore();
	}
});

it("yields a busy range and resumes from atomic event markers", async () => {
	const apply = createD1EventProcessor(db);
	for (let i = 0; i < 100; i++)
		await apply(
			{
				...eventLog(),
				logIndex: i,
				topics: encodeEventTopics({
					abi: [ENTRY_CREATED],
					args: { id: BigInt(i) },
				}) as Log["topics"],
			},
			context(),
		);
	const next = {
		...eventLog(),
		logIndex: 100,
		topics: encodeEventTopics({
			abi: [ENTRY_CREATED],
			args: { id: 100n },
		}) as Log["topics"],
	};
	await expect(apply(next, context())).rejects.toBeInstanceOf(D1BatchYield);
	const resume = createD1EventProcessor(db);
	await resume(eventLog(), context());
	await resume(next, context());
	expect((await db.getWriter(place))?.entries.length).toBe(101);
});

it.each(["current", "previous", "earliest"] as const)(
	"indexes the %s factory format without changing frozen fields on replay",
	async (version) => {
		const factory = "0x4444444444444444444444444444444444444444";
		const address = "0x5555555555555555555555555555555555555555";
		const storeAddress = "0x6666666666666666666666666666666666666666";
		const abi =
			version === "current"
				? NEW_WRITER_CREATED
				: version === "previous"
					? OLD_WRITER_CREATED
					: LEGACY_WRITER_CREATED_WITH_ID;
		const data =
			version === "current"
				? encodeAbiParameters(parseAbiParameters("string,address[],bool"), [
						"Title",
						[author],
						true,
					])
				: version === "previous"
					? encodeAbiParameters(parseAbiParameters("string,address[]"), [
							"Title",
							[author],
						])
					: encodeAbiParameters(
							parseAbiParameters("string,address,address[]"),
							["Title", storeAddress, [author]],
						);
		const log: Log = {
			...eventLog(),
			address: factory,
			topics: encodeEventTopics({
				abi: [abi],
				args: { id: 0n, writerAddress: address, storeAddress, admin: author },
			}) as Log["topics"],
			data,
		};
		const apply = createD1EventProcessor(db);
		await apply(log, context());
		const created = await db.getWriter(address);
		await env.DB.prepare("UPDATE writer SET storage_id=? WHERE address=?")
			.bind(storage, address)
			.run();
		await apply({ ...log, logIndex: 1 }, context());
		expect({
			title: created?.title,
			publicWritable: created?.publicWritable,
			legacy: created?.legacyDomain,
			frozenId: (await db.getWriter(address))?.storageId,
		}).toEqual({
			title: "Title",
			publicWritable: version === "current",
			legacy: version !== "current",
			frozenId: storage,
		});
	},
);

it("indexes entry updates, legacy chunks and deletion while preserving saved IDs", async () => {
	const apply = createD1EventProcessor(db);
	await apply(eventLog(), context());
	const original = await db.getEntryByOnchainId(storage, 0n);
	await db.saveEntry(author, original!.id);
	await apply(
		{
			...eventLog(),
			logIndex: 1,
			topics: encodeEventTopics({
				abi: [ENTRY_UPDATED],
				args: { id: 0n },
			}) as Log["topics"],
		},
		context(),
	);
	await apply(
		{
			...eventLog(),
			logIndex: 2,
			topics: encodeEventTopics({
				abi: [LEGACY_CHUNK_RECEIVED],
				args: { id: 0n },
			}) as Log["topics"],
			data: encodeAbiParameters(parseAbiParameters("uint256,string,address"), [
				0n,
				ciphertext,
				author,
			]),
		},
		context(),
	);
	await apply(
		{
			...eventLog(),
			logIndex: 3,
			topics: encodeEventTopics({
				abi: [ENTRY_REMOVED],
				args: { id: 0n },
			}) as Log["topics"],
		},
		context(),
	);
	const row = await db.getEntryByOnchainId(storage, 0n);
	expect({
		id: row?.id,
		exists: row?.exists,
		updated: row?.updatedAtHash,
		deleted: row?.deletedAtHash,
		ciphertext: row?.chunks[0].content,
		savedId: await env.DB.prepare("SELECT entry_id FROM saved_entry").first(
			"entry_id",
		),
	}).toEqual({
		id: original!.id,
		exists: false,
		updated: hash,
		deleted: hash,
		ciphertext,
		savedId: original!.id,
	});
});

it("indexes title changes and logic migrations with saved Place references", async () => {
	await db.saveWriter(author, place);
	await db.createTx({
		id: `dw:${author}:1`,
		chainId: 10n,
		functionSignature: "setTitle",
		args: { title: "Updated title" },
	});
	const apply = createD1EventProcessor(db);
	await apply(
		{
			...eventLog(),
			address: place,
			topics: encodeEventTopics({
				abi: [TITLE_SET],
				args: { title: "Updated title" },
			}) as Log["topics"],
			data: "0x",
		},
		context(),
	);
	await apply(
		{
			...eventLog(),
			logIndex: 1,
			topics: encodeEventTopics({
				abi: [LOGIC_SET],
				args: { logicAddress: author },
			}) as Log["topics"],
			data: "0x",
		},
		context(),
	);
	const row = await db.getWriter(author);
	expect({
		title: row?.title,
		legacy: row?.legacyDomain,
		storageId: row?.storageId,
		saved: (await db.getSaved(author)).writers[0].writer.address,
	}).toEqual({
		title: "Updated title",
		legacy: false,
		storageId: storage,
		saved: author,
	});
});
