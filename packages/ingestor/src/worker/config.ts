import { isAddress } from "viem";
import { z } from "zod";

const address = z.string().refine(isAddress, "Invalid contract address");
const configSchema = z.object({
	RPC_URL: z.url(),
	TARGET_CHAIN_ID: z.coerce.number().int().positive(),
	FACTORY_ADDRESS: address,
	OLD_FACTORY_ADDRESS: z
		.string()
		.default("")
		.transform((value) => {
			if (!value.trim()) return [];
			return value.trim().startsWith("[")
				? JSON.parse(value)
				: value.trim().split(/[\s,]+/);
		})
		.pipe(z.array(address)),
	START_BLOCK: z.string().regex(/^\d+$/).transform(BigInt),
	BLOCK_TAG: z.enum(["latest", "safe", "finalized"]),
});

export type IngestionConfig = z.infer<typeof configSchema>;

export function parseConfig(bindings: unknown): IngestionConfig {
	return configSchema.parse(bindings);
}
