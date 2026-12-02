import { Db } from "../index";
import { D1Db } from "../d1";
import type { Hex } from "viem";
import { Client } from "pg";
import { Socket } from "node:net";

const tables = [
	"relay_tx",
	"writer",
	"entry",
	"chunk",
	"user",
	"saved_writer",
	"saved_entry",
	"ingestor_cursor",
] as const;

// Run locally with a remote Hyperdrive binding. Never deploy this exporter.
export default {
	async fetch(
		request: Request,
		env: { HYPERDRIVE: Hyperdrive; DB: D1Database },
	) {
		if (!["/snapshot", "/compare"].includes(new URL(request.url).pathname))
			return new Response("Not found", { status: 404 });
		const client = new Client({
			stream: () => new Socket(),
			connectionString: env.HYPERDRIVE.connectionString,
		});
		await client.connect();
		try {
			await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
			if (new URL(request.url).pathname === "/compare") {
				const pg = Db.fromClient(client),
					d1 = new D1Db(env.DB);
				const offset = Number(
					new URL(request.url).searchParams.get("offset") ?? 0,
				);
				if (!Number.isSafeInteger(offset) || offset < 0)
					throw new Error("Invalid offset");
				const rows = (
					await client.query(
						"SELECT address,storage_address,admin FROM writer ORDER BY address LIMIT 20 OFFSET $1",
						[offset],
					)
				).rows;
				const differences: string[] = [];
				for (const row of rows) {
					for (const method of [
						"getWriter",
						"getWriterSummary",
						"getPendingTxsFor",
					] as const) {
						const left = normalize(await pg[method](row.address as Hex));
						const right = normalize(await d1[method](row.address as Hex));
						if (JSON.stringify(left) !== JSON.stringify(right))
							differences.push(
								`${method}:${row.address}:${differingPaths(left, right).join(
									",",
								)}`,
							);
					}
					if (
						stable(await pg.getWriterByStorageAddress(row.storage_address)) !==
						stable(await d1.getWriterByStorageAddress(row.storage_address))
					)
						differences.push("getWriterByStorageAddress");
				}
				if (offset === 0) {
					for (const row of (await client.query('SELECT address FROM "user"'))
						.rows) {
						for (const method of [
							"getUser",
							"getSaved",
							"getWriterSummariesByManager",
							"getHiddenWritersByManager",
						] as const) {
							if (
								stable(await pg[method](row.address as Hex)) !==
								stable(await d1[method](row.address as Hex))
							)
								differences.push(method);
						}
					}
					if (
						stable(await pg.getPublicWriters()) !==
						stable(await d1.getPublicWriters())
					)
						differences.push("getPublicWriters");
				}
				await client.query("COMMIT");
				return Response.json({ checked: rows.length, offset, differences });
			}

			const snapshot: Record<string, unknown> = {};
			for (const table of tables)
				snapshot[table] = (await client.query(`SELECT * FROM "${table}"`)).rows;
			await client.query("COMMIT");
			return Response.json({
				exportedAt: new Date().toISOString(),
				tables: snapshot,
			});
		} catch (error) {
			console.error(
				"Database comparison/export failed",
				error instanceof Error ? error.name : "Unknown",
			);
			await client.query("ROLLBACK").catch(() => undefined);
			return Response.json(
				{ error: "Snapshot export failed" },
				{ status: 500 },
			);
		} finally {
			await client.end();
		}
	},
};

function normalize(value: unknown): unknown {
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "bigint") return value.toString();
	if (Array.isArray(value))
		return value
			.map(normalize)
			.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value)
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([k, v]) => [k, normalize(v)]),
		);
	return value;
}
function stable(value: unknown): string {
	return JSON.stringify(normalize(value));
}

function differingPaths(left: unknown, right: unknown, path = ""): string[] {
	if (JSON.stringify(left) === JSON.stringify(right)) return [];
	if (left && right && typeof left === "object" && typeof right === "object") {
		const a = left as Record<string, unknown>,
			b = right as Record<string, unknown>;
		return [...new Set([...Object.keys(a), ...Object.keys(b)])]
			.flatMap((k) => differingPaths(a[k], b[k], `${path}.${k}`))
			.slice(0, 20);
	}
	return [path];
}
