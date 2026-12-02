import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(
	new URL("../../ingestor/package.json", import.meta.url),
);
const { getPlatformProxy } = require("wrangler");
const tables = [
	"relay_tx",
	"writer",
	"entry",
	"chunk",
	"user",
	"saved_writer",
	"saved_entry",
	"ingestor_cursor",
];
const jsonColumns = new Set(["args", "managers", "home_writer_order"]);
function convert(row) {
	return Object.fromEntries(
		Object.entries(row).map(([key, value]) => {
			if (value === null) return [key, null];
			if (jsonColumns.has(key)) return [key, JSON.stringify(value)];
			if (typeof value === "boolean") return [key, Number(value)];
			if (/_at$|_datetime$/.test(key)) {
				const millis = Date.parse(value);
				if (!Number.isFinite(millis))
					throw new Error(`Invalid timestamp column ${key}`);
				return [key, millis];
			}
			return [key, value];
		}),
	);
}
function canonical(value) {
	if (Array.isArray(value)) return value.map(canonical);
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.keys(value)
				.sort()
				.map((k) => [k, canonical(value[k])]),
		);
	return value;
}
function digest(rows) {
	const values = rows
		.map((row) =>
			JSON.stringify(
				canonical(
					Object.fromEntries(
						Object.entries(row).map(([k, v]) => [
							k,
							jsonColumns.has(k) && v !== null ? JSON.parse(v) : v,
						]),
					),
				),
			),
		)
		.sort();
	return createHash("sha256").update(values.join("\n")).digest("hex");
}
const [mode, snapshotPath, confirmation] = process.argv.slice(2);
if (!["import", "verify"].includes(mode) || !snapshotPath)
	throw new Error(
		"Usage: node d1-copy.mjs import|verify snapshot.json [--replace-offline]",
	);
const snapshot = JSON.parse(await fs.readFile(snapshotPath, "utf8"));
if (tables.some((t) => !Array.isArray(snapshot.tables[t])))
	throw new Error("Incomplete snapshot");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-d1-copy-"));
let proxy;
try {
	const configPath = path.join(dir, "wrangler.json");
	await fs.writeFile(
		configPath,
		JSON.stringify({
			name: "writer-d1-copy-local",
			account_id: "1e1d23d623382146c4ca714472fe4e7e",
			compatibility_date: "2026-11-30",
			d1_databases: [
				{
					binding: "DB",
					database_name: "writer-db",
					database_id: "8c9f2044-23a0-40c7-87b0-10665f29f0e7",
					remote: true,
				},
			],
		}),
	);
	proxy = await getPlatformProxy({ configPath, persist: false });
	const db = proxy.env.DB;
	if (mode === "import") {
		const existing = await db
			.prepare("SELECT count(*) AS n FROM writer")
			.first();
		if (existing.n > 0 && confirmation !== "--replace-offline")
			throw new Error(
				"Refusing to replace populated D1 without --replace-offline",
			);
		// Final import requires both production database writers to be stopped.
		await db.batch(
			[...tables]
				.reverse()
				.map((table) => db.prepare(`DELETE FROM "${table}"`))
				.concat(db.prepare("DELETE FROM ingestor_event")),
		);
		for (const table of tables) {
			const rows = snapshot.tables[table].map(convert);
			for (let offset = 0; offset < rows.length; offset += 50) {
				const statements = rows.slice(offset, offset + 50).map((row) => {
					const columns = Object.keys(row);
					return db
						.prepare(
							`INSERT INTO "${table}" (${columns
								.map((k) => `"${k}"`)
								.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
						)
						.bind(...Object.values(row));
				});
				await db.batch(statements);
			}
			console.log(JSON.stringify({ imported: table, rows: rows.length }));
		}
	}
	for (const table of tables) {
		const expected = snapshot.tables[table].map(convert);
		const { results: actual } = await db
			.prepare(`SELECT * FROM "${table}"`)
			.all();
		const expectedHash = digest(expected),
			actualHash = digest(actual);
		if (expectedHash !== actualHash)
			throw new Error(`Verification failed for ${table}`);
		console.log(
			JSON.stringify({
				verified: table,
				rows: actual.length,
				sha256: actualHash,
			}),
		);
	}
	const { results: violations } = await db
		.prepare("PRAGMA foreign_key_check")
		.all();
	if (violations.length) throw new Error("Foreign key verification failed");
	console.log("All tables match the snapshot; foreign keys valid.");
} catch (error) {
	console.error(
		error instanceof Error &&
			/Verification failed|Foreign key|Refusing/.test(error.message)
			? error.message
			: "D1 copy failed; source snapshot retained.",
	);
	process.exitCode = 1;
} finally {
	if (proxy) await proxy.dispose();
	await fs.rm(dir, { recursive: true, force: true });
}
