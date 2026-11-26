import { z } from "zod";

export enum AppEnv {
	Development = "DEVELOPMENT",
	Production = "PRODUCTION",
}

const minString = () => z.string().min(1);

const formatEnvironmentError: z.ZodErrorMap = (issue) => {
	if (issue.code === "invalid_type") {
		const { path, expected, input } = issue;
		const received = input === null ? "null" : typeof input;
		return {
			message: `${path?.join(".") ?? "environment"}: expected ${expected}, received ${received}`,
		};
	}
	return undefined;
};
z.setErrorMap(formatEnvironmentError);

const schema = z
	.object({
		APP_ENV: z.enum([AppEnv.Development, AppEnv.Production]),
		DATABASE_URL: minString(),
		RPC_URL: minString(),
		FACTORY_ADDRESS: minString(),
		RELAY_URL: z.string().default(""),
		RELAY_API_KEY: z.string().default(""),
		LOCAL_RELAY_PRIVATE_KEY: z
			.string()
			.regex(/^0x[0-9a-fA-F]{64}$/, "must be a 32-byte hex private key")
			.optional(),
		TARGET_CHAIN_ID: minString().transform((val) => Number(val)),
		ADMIN_KEY: z.string().min(1).optional(),
		PRIVY_APP_ID: minString(),
		PRIVY_SECRET: minString(),
		CDP_API_KEY_ID: z.string().min(1).optional(),
		CDP_API_KEY_SECRET: z.string().min(1).optional(),
		X402_PAY_TO_ADDRESS: z.string().min(1).optional(),
		X402_NETWORK: z.string().min(1).default("eip155:8453"),
		X402_FACILITATOR_URL: z
			.string()
			.min(1)
			.default("https://api.cdp.coinbase.com/platform/v2/x402"),
		X402_PLACE_CREATE_PRICE: z.string().min(1).default("$0.01"),
		X402_ENTRY_CREATE_PRICE: z.string().min(1).default("$0.002"),
		X402_ENTRY_UPDATE_PRICE: z.string().min(1).default("$0.002"),
		X402_ENTRY_DELETE_PRICE: z.string().min(1).default("$0.001"),
	})
	.superRefine((value, ctx) => {
		if (!value.LOCAL_RELAY_PRIVATE_KEY && !value.RELAY_URL) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["RELAY_URL"],
				message: "RELAY_URL is required unless LOCAL_RELAY_PRIVATE_KEY is set",
			});
		}
	});

export const env = schema.parse(process.env);

export const isDev = env.APP_ENV === AppEnv.Development;
export const isProd = env.APP_ENV === AppEnv.Production;
