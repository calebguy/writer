import type { InferResponseType } from "hono/client";
import { hc } from "hono/client";
import type { Api } from "server/src/server";
import { type Hex, getAddress } from "viem";

import { env } from "./env";

const client = hc<Api>(env.NEXT_PUBLIC_BASE_URL);

export const WRITER_QUERY_STALE_TIME = 60 * 1000;
export const ENTRY_QUERY_STALE_TIME = 60 * 1000;

export function writerQueryKey(address: string) {
	return ["writer", address.toLowerCase()] as const;
}

export function entryQueryKey(address: string, id: string | number) {
	return ["entry", address.toLowerCase(), id.toString()] as const;
}

export async function hideWriter({
	address,
	authToken,
}: {
	address: Hex | string;
	authToken: string;
}) {
	const res = await client.writer[":address"].hide.$post(
		{
			param: { address: getAddress(address) },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function unhideWriter({
	address,
	authToken,
}: {
	address: Hex | string;
	authToken: string;
}) {
	const res = await client.writer[":address"].unhide.$post(
		{
			param: { address: getAddress(address) },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function updateWriterTitle({
	address,
	signature,
	nonce,
	title,
	authToken,
}: {
	address: Hex | string;
	signature: string;
	nonce: number;
	title: string;
	authToken: string;
}) {
	const res = await client.writer[":address"].title.$post(
		{
			param: { address: getAddress(address) },
			json: { signature, nonce, title },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function getMe(address: Hex) {
	const res = await client.me[":address"].$get({
		param: { address },
	});
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function updateTheme({
	address,
	authToken,
	color,
	customBackgroundColor,
}: {
	address: Hex | string;
	authToken: string;
	color?: string | null;
	customBackgroundColor?: string | null;
}) {
	const json = {
		...(color !== undefined ? { color } : {}),
		...(customBackgroundColor !== undefined ? { customBackgroundColor } : {}),
	};
	const res = await client.me[":address"].theme.$patch(
		{
			param: { address: getAddress(address) },
			json,
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function getWriter(
	address: Hex,
	signal?: AbortSignal,
): Promise<Writer> {
	const res = await client.writer[":address"].$get(
		{
			param: { address: getAddress(address) },
		},
		{
			init: { signal },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).writer;
}

export async function getWriterSummary(
	address: Hex,
	signal?: AbortSignal,
): Promise<WriterSummary> {
	const res = await client.writer[":address"].summary.$get(
		{
			param: { address: getAddress(address) },
		},
		{
			init: { signal },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).writer;
}

export async function getTransactionStatus(id: string) {
	const res = await client.tx[":id"].$get({
		param: { id },
	});
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).transaction;
}

export async function getEntry(
	address: Hex,
	id: number,
	signal?: AbortSignal,
): Promise<Entry> {
	const res = await client.writer[":address"].entry[":id"].$get(
		{
			param: { address, id: String(id) },
		},
		{
			init: { signal },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).entry;
}

export async function editEntry({
	address,
	id,
	signature,
	nonce,
	totalChunks,
	content,
	authToken,
}: {
	address: string;
	id: number;
	signature: string;
	nonce: number;
	totalChunks: number;
	content: string;
	authToken: string;
	// Plaintext the user typed. Not sent — only used by `onMutate` to
	// populate the optimistic cache entry's `decompressed`.
	decompressed?: string;
}) {
	const res = await client.writer[":address"].entry[":id"].update.$post(
		{
			param: { address, id: String(id) },
			json: { signature, nonce, totalChunks, content },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function addEntryChunk({
	address,
	id,
	signature,
	nonce,
	index,
	content,
	authToken,
}: {
	address: string;
	id: number;
	signature: string;
	nonce: number;
	index: number;
	content: string;
	authToken: string;
}) {
	const res = await client.writer[":address"].entry[":id"].addChunk.$post(
		{
			param: { address, id: String(id) },
			json: { signature, nonce, index, content },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function deleteEntry({
	address,
	id,
	signature,
	nonce,
	authToken,
}: {
	address: string;
	id: number;
	signature: string;
	nonce: number;
	authToken: string;
}) {
	const res = await client.writer[":address"].entry[":id"].delete.$post(
		{
			param: { address, id: String(id) },
			json: { signature, nonce },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function getWritersByManager(
	address: Hex | string,
	signal?: AbortSignal,
): Promise<Writer[]> {
	const res = await client.manager[":address"].$get(
		{
			param: { address: getAddress(address) },
		},
		{
			init: { signal },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).writers;
}

export async function getWriterSummariesByManager(
	address: Hex | string,
	signal?: AbortSignal,
): Promise<WriterSummary[]> {
	const res = await client.manager[":address"].summary.$get(
		{
			param: { address: getAddress(address) },
		},
		{
			init: { signal },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).writers;
}

export async function getHiddenWritersByManager({
	userAddress,
	authToken,
	signal,
}: {
	userAddress: Hex | string;
	authToken: string;
	signal?: AbortSignal;
}): Promise<HiddenWriter[]> {
	const res = await client.manager[":userAddress"].hidden.$get(
		{
			param: { userAddress: getAddress(userAddress) },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
			init: { signal },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).writers;
}

export async function reconcileManager({
	userAddress,
	authToken,
}: {
	userAddress: Hex | string;
	authToken: string;
}) {
	const res = await client.manager[":userAddress"].reconcile.$post(
		{
			param: { userAddress: getAddress(userAddress) },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function reorderWriters({
	userAddress,
	addresses,
	authToken,
}: {
	userAddress: Hex | string;
	addresses: Array<Hex | string>;
	authToken: string;
}) {
	const res = await client.manager[":userAddress"].order.$post(
		{
			param: { userAddress: getAddress(userAddress) },
			json: { addresses: addresses.map((address) => getAddress(address)) },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function getRelayWallets() {
	const res = await client.relay.wallets.$get();
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).wallets;
}

export type RelayWallet = Awaited<ReturnType<typeof getRelayWallets>>[number];

export async function getPublicWriters() {
	const res = await client.writer.public.$get();
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return (await res.json()).writers;
}

export async function getSaved(userAddress: Hex | string) {
	const res = await client.saved[":userAddress"].$get({
		param: { userAddress: getAddress(userAddress) },
	});
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function saveWriter({
	userAddress,
	writerAddress,
	authToken,
}: {
	userAddress: Hex | string;
	writerAddress: Hex | string;
	authToken: string;
}) {
	const res = await client.saved[":userAddress"].writer[":address"].$post(
		{
			param: {
				userAddress: getAddress(userAddress),
				address: getAddress(writerAddress),
			},
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function unsaveWriter({
	userAddress,
	writerAddress,
	authToken,
}: {
	userAddress: Hex | string;
	writerAddress: Hex | string;
	authToken: string;
}) {
	const res = await client.saved[":userAddress"].writer[":address"].$delete(
		{
			param: {
				userAddress: getAddress(userAddress),
				address: getAddress(writerAddress),
			},
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function saveEntry({
	userAddress,
	entryId,
	authToken,
}: {
	userAddress: Hex | string;
	entryId: number;
	authToken: string;
}) {
	const res = await client.saved[":userAddress"].entry[":id"].$post(
		{
			param: {
				userAddress: getAddress(userAddress),
				id: String(entryId),
			},
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function unsaveEntry({
	userAddress,
	entryId,
	authToken,
}: {
	userAddress: Hex | string;
	entryId: number;
	authToken: string;
}) {
	const res = await client.saved[":userAddress"].entry[":id"].$delete(
		{
			param: {
				userAddress: getAddress(userAddress),
				id: String(entryId),
			},
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function factoryCreate({
	admin,
	managers,
	title,
	authToken,
}: {
	admin: string | Hex;
	managers: string[] | Hex[];
	title: string;
	authToken: string;
}) {
	const res = await client.factory.create.$post(
		{
			json: {
				admin: getAddress(admin),
				managers: managers.map((manager) => getAddress(manager)),
				title,
			},
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export async function createWithChunk({
	address,
	authToken,
	signature,
	nonce,
	chunkCount,
	chunkContent,
}: {
	address: string;
	signature: string;
	nonce: number;
	chunkCount: number;
	chunkContent: string;
	authToken: string;
	// Plaintext the user typed. Not sent to the server — only used by
	// `onMutate` to populate the optimistic cache entry's `decompressed`.
	decompressed?: string;
	// Author address. Not sent to the server (the server recovers it from
	// the signature) — used by `onMutate` to set the optimistic entry's author.
	author?: string;
}) {
	const res = await client.writer[":address"].entry.createWithChunk.$post(
		{
			param: { address },
			json: { signature, nonce, chunkCount, chunkContent },
		},
		{
			headers: { Authorization: `Bearer ${authToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(res.statusText);
	}
	return res.json();
}

export type GetWritersResponse = InferResponseType<
	(typeof client.manager)[":address"]["$get"]
>;
export type Writer = GetWritersResponse["writers"][number];
export type Entry = Writer["entries"][number];
export type HiddenWriter = Writer;

export type GetWriterSummariesResponse = InferResponseType<
	(typeof client.manager)[":address"]["summary"]["$get"]
>;
export type WriterSummary = GetWriterSummariesResponse["writers"][number];
export type GetPublicWritersResponse = InferResponseType<
	(typeof client.writer)["public"]["$get"]
>;
export type PublicWriter = GetPublicWritersResponse["writers"][number];

export type GetSavedResponse = InferResponseType<
	(typeof client.saved)[":userAddress"]["$get"],
	200
>;
export type SavedWriter = GetSavedResponse["writers"][number];
export type SavedEntry = GetSavedResponse["entries"][number];
