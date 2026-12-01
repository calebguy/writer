import type { Log } from "viem";
import { processLog, type LogContext } from "./handlers";

export function logSkippedEvent(log: Log, error: unknown): void {
	// SQL/RPC error messages can embed entry contents and credentials.
	console.error(
		JSON.stringify({
			event: "ingestion_event_skipped",
			block: log.blockNumber?.toString(),
			logIndex: log.logIndex,
			transactionHash: log.transactionHash,
			address: log.address,
			errorType: error instanceof Error ? error.name : "UnknownError",
		}),
	);
}

export async function processLogSkippingErrors(
	log: Log,
	context: LogContext,
): Promise<void> {
	try {
		await processLog(log, context);
	} catch (error) {
		logSkippedEvent(log, error);
	}
}
