interface IngestorBinding {
	nudge(): Promise<void>;
}

export function isChainWrite(request: Request): boolean {
	if (request.method !== "POST") return false;
	const path = new URL(request.url).pathname.replace(/^\/x402(?=\/)/, "");
	return (
		path === "/factory/create" ||
		/^\/writer\/[^/]+\/(title|entry\/createWithChunk|entry\/[^/]+\/(addChunk|update|delete))$/.test(
			path,
		)
	);
}

export async function nudgeIngestor(binding: IngestorBinding): Promise<void> {
	try {
		await binding.nudge();
	} catch {
		// The write is already accepted; the independent alarm/watchdog will
		// recover without asking the user to resubmit a paid transaction.
		console.warn(JSON.stringify({ event: "ingestor_nudge_failed" }));
	}
}
