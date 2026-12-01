import type { Client } from "pg";
import { logSkippedEvent } from "./event-errors";
import { processLog } from "./handlers";

export function createEventProcessor(client: Client): typeof processLog {
	return async (log, context) => {
		// A failed SQL statement otherwise aborts the enclosing transaction,
		// preventing later events and the checkpoint from being committed.
		await client.query("SAVEPOINT ingestor_event");
		try {
			await processLog(log, context);
		} catch (error) {
			await client.query("ROLLBACK TO SAVEPOINT ingestor_event");
			logSkippedEvent(log, error);
		}
		await client.query("RELEASE SAVEPOINT ingestor_event");
	};
}
