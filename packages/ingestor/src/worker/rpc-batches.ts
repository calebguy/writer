const RPC_FETCH_CONCURRENCY = 10;

export async function fetchInBatches<Input, Result>(
	items: readonly Input[],
	fetchItem: (item: Input) => Promise<Result>,
): Promise<Result[]> {
	const results: Result[] = [];
	for (let offset = 0; offset < items.length; offset += RPC_FETCH_CONCURRENCY) {
		const batch = items.slice(offset, offset + RPC_FETCH_CONCURRENCY);
		results.push(...(await Promise.all(batch.map(fetchItem))));
	}
	return results;
}
