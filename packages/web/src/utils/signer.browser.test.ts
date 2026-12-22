import { expect, test } from "bun:test";
import type { ConnectedWallet } from "@privy-io/react-auth";
import { bytesToHex } from "viem";
import {
	getDerivedSigningKeyV1,
	getDerivedSigningKeyV2,
	getDerivedSigningKeyV3,
	getDerivedSigningKeyV4,
	getDerivedSigningKeyV5,
} from "./signer";

const wallet = {
	address: "0x1111111111111111111111111111111111111111",
	getEthereumProvider: async () => ({
		request: async () => `0x${"01".repeat(64)}1b`,
	}),
} as unknown as ConnectedWallet;
const storageId = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

// Captured from the original Buffer implementation with the synthetic signature above.
const compatibilityCases = [
	["v1", getDerivedSigningKeyV1, "0xb69c38d39d2a4968cd78c9f33a4fa026"],
	["v2", getDerivedSigningKeyV2, "0xb69c38d39d2a4968cd78c9f33a4fa026"],
	["v3", getDerivedSigningKeyV3, "0xb69c38d39d2a4968cd78c9f33a4fa026"],
	[
		"v4",
		getDerivedSigningKeyV4,
		"0x8caa48bd438c06bbcc3be1471f68da422934cc6c5c912a647ae65bc49d4f2d37",
	],
	[
		"v5",
		getDerivedSigningKeyV5,
		"0x81be816b7759da765f4642a558956e68e94fafd6874152509375f6c5e9b68d38",
	],
] as const;

for (const [version, deriveKey, expectedKey] of compatibilityCases) {
	test(`${version} preserves existing keys without a browser Buffer global`, async () => {
		const bufferDescriptor = Object.getOwnPropertyDescriptor(
			globalThis,
			"Buffer",
		);
		Reflect.deleteProperty(globalThis, "Buffer");
		try {
			const key = await deriveKey(wallet, storageId);
			expect(bytesToHex(key)).toBe(expectedKey);
		} finally {
			if (bufferDescriptor) {
				Object.defineProperty(globalThis, "Buffer", bufferDescriptor);
			}
		}
	});
}
