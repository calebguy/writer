import { describe, expect, test } from "bun:test";

const testEnvironment = {
	APP_ENV: "DEVELOPMENT",
	DATABASE_URL: "postgres://test:test@localhost/test",
	RPC_URL: "http://localhost:8545",
	WS_RPC_URL: "ws://localhost:8545",
	FACTORY_ADDRESS: "0x1111111111111111111111111111111111111111",
	RELAY_URL: "http://localhost:9000",
	TARGET_CHAIN_ID: "10",
	START_BLOCK: "0",
	PRIVY_APP_ID: "test",
	PRIVY_SECRET: "test",
};

function runValidation(script: string) {
	return Bun.spawnSync([process.execPath, "--no-env-file", "-e", script], {
		cwd: import.meta.dir,
		env: testEnvironment,
		stdout: "pipe",
		stderr: "pipe",
	});
}

describe("Zod 4 migration", () => {
	test("preserves numeric ingestor health port defaults", () => {
		const result = runValidation(`
			const { env } = await import('../../ingestor/src/env.ts');
			console.log(JSON.stringify(env.HEALTH_PORT));
		`);
		expect(result.stdout.toString().trim()).toBe("3001");
	});

	test("formats missing environment values without throwing in the error map", () => {
		const result = runValidation(`
			delete process.env.RPC_URL;
			try { await import('./env.ts'); }
			catch (error) { console.log(error.issues?.find(i => i.path[0] === 'RPC_URL')?.message); }
		`);
		expect(result.stdout.toString().trim()).toBe(
			"RPC_URL: expected string, received undefined",
		);
	});

	test("accepts onchain entry zero through Hono validation", () => {
		const result = runValidation(`
			import { Hono } from 'hono';
			const { addressAndIDParamSchema } = await import('./middleware.ts');
			const app = new Hono().get('/:address/:id', addressAndIDParamSchema,
				c => c.text(c.req.valid('param').id.toString()));
			const response = await app.request('/${testEnvironment.FACTORY_ADDRESS}/0');
			console.log(response.status + ':' + await response.text());
		`);
		expect(result.stdout.toString().trim()).toBe("200:0");
	});

	test("rejects malformed addresses through Hono validation", () => {
		const result = runValidation(`
			import { Hono } from 'hono';
			const { addressAndIDParamSchema } = await import('./middleware.ts');
			const app = new Hono().get('/:address/:id', addressAndIDParamSchema, c => c.text('accepted'));
			console.log((await app.request('/invalid/0')).status);
		`);
		expect(result.stdout.toString().trim()).toBe("400");
	});
});
