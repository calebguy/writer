import { AsyncLocalStorage } from "node:async_hooks";

import { Client } from "pg";
import { createPublicClient, http } from "viem";
import { getTargetChain } from "./chain";
import { env } from "./env";

import { Db, type Database } from "db";
import { D1Db, type D1Database } from "db/d1";

export const CREATE_FUNCTION_SIGNATURE =
	"create(string title, address admin, address[] managers, bool publicWritable, bytes32 salt)";
export const CREATE_WITH_CHUNK_WITH_SIG_FUNCTION_SIGNATURE =
	"createWithChunkWithSig(bytes signature, uint256 nonce, uint256 chunkCount, string chunkContent)";
export const ADD_CHUNK_WITH_SIG_FUNCTION_SIGNATURE =
	"addChunkWithSig(bytes signature, uint256 nonce, uint256 id, uint256 index, string content)";
export const UPDATE_ENTRY_WITH_SIG_FUNCTION_SIGNATURE =
	"updateWithSig(bytes signature, uint256 nonce, uint256 id, uint256 totalChunks, string content)";
export const SET_TITLE_WITH_SIG_FUNCTION_SIGNATURE =
	"setTitleWithSig(bytes signature, uint256 nonce, string newTitle)";
export const DELETE_ENTRY_FUNCTION_SIGNATURE =
	"removeWithSig(bytes signature, uint256 nonce, uint256 id)";

const fallbackDb = new Db(env.DATABASE_URL);
const databaseContext = new AsyncLocalStorage<Database | undefined>();

function currentDb(): Database {
	return databaseContext.getStore() ?? fallbackDb;
}

export async function runWithHyperdriveDatabase<T>(
	connectionString: string,
	callback: () => T | Promise<T>,
): Promise<T> {
	const client = new Client({ connectionString });
	await client.connect();
	return databaseContext.run(Db.fromClient(client), callback);
}

export const db = new Proxy(fallbackDb, {
	get(_target, property, receiver) {
		const activeDb = currentDb();
		const value = Reflect.get(activeDb, property, receiver);
		return typeof value === "function" ? value.bind(activeDb) : value;
	},
}) as Database;
export const publicClient = createPublicClient({
	chain: getTargetChain(),
	transport: http(env.RPC_URL),
});

export interface DatabaseBindings {
	DATABASE_BACKEND?: string;
	DB?: D1Database;
	HYPERDRIVE: { connectionString: string };
}
export function runWithDatabase<T>(
	bindings: DatabaseBindings,
	callback: () => T | Promise<T>,
): Promise<T> {
	if (bindings.DATABASE_BACKEND === "d1") {
		if (!bindings.DB) throw new Error("Missing D1 binding");
		return Promise.resolve(
			databaseContext.run(new D1Db(bindings.DB), callback),
		);
	}
	return runWithHyperdriveDatabase(
		bindings.HYPERDRIVE.connectionString,
		callback,
	);
}
