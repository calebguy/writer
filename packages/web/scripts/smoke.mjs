import assert from "node:assert/strict";

const origin = process.argv[2];
const isProduction = process.argv.includes("--production");
assert(origin, "Usage: node scripts/smoke.mjs <frontend-origin>");

async function read(path, options = {}) {
	const response = await fetch(new URL(path, origin), {
		...options,
		signal: AbortSignal.timeout(30_000),
	});
	assert.equal(response.status, 200, `${path}: HTTP ${response.status}`);
	return response;
}

const home = await read("/");
const html = await home.text();
assert.match(html, /Writer/);
assert.match(home.headers.get("cache-control"), /no-store|private/);
if (isProduction) {
	assert.doesNotMatch(home.headers.get("x-robots-tag") ?? "", /noindex/);
} else {
	assert.match(home.headers.get("x-robots-tag"), /noindex/);
}
const csp =
	home.headers.get("content-security-policy-report-only") ??
	home.headers.get("content-security-policy");
const nonce = csp?.match(/'nonce-([^']+)'/)?.[1];
assert(nonce, "Home must send a CSP nonce");
assert(
	html.includes(`nonce="${nonce}"`),
	"Rendered scripts must use the CSP nonce",
);

const hinted = await read("/", {
	headers: { cookie: "privy-session=smoke-hint" },
});
const hintedHtml = await hinted.text();
assert.match(hinted.headers.get("cache-control"), /no-store|private/);
assert.match(
	hintedHtml,
	/localStorage\.getItem\("writer-custom-background-color"\)/,
);
assert.doesNotMatch(html, /const background = localStorage\.getItem/);
const freshHome = await read("/");
assert.notEqual(
	freshHome.headers.get("content-security-policy-report-only"),
	csp,
);
await freshHome.body.cancel();
console.log("PASS home, CSP nonces, and uncached auth hints");

for (const path of [
	"/docs",
	"/explore",
	"/about",
	"/fund",
	"/home",
	"/saved",
]) {
	const response = await read(path);
	assert.match(response.headers.get("content-type"), /text\/html/);
	await response.body.cancel();
}
console.log("PASS public HTML routes");

for (const path of ["/docs", "/explore"]) {
	const explicit = await read(`${path}.md`);
	const negotiated = await read(path, { headers: { accept: "text/markdown" } });
	assert.match(explicit.headers.get("content-type"), /text\/markdown/);
	assert.match(negotiated.headers.get("content-type"), /text\/markdown/);
	assert.match(negotiated.headers.get("vary"), /Accept/i);
	assert.equal(await explicit.text(), await negotiated.text());
}
console.log("PASS Markdown rewrites and content negotiation");

const discovery = await (await read("/explore.md")).text();
const address = discovery.match(/\/writer\/(0x[a-fA-F0-9]{40})/)?.[1];
if (address) {
	const place = await read(`/writer/${address}`);
	assert.match(place.headers.get("content-type"), /text\/html/);
	await place.body.cancel();
	const placeMarkdown = await (await read(`/writer/${address}.md`)).text();
	const entryPath = placeMarkdown.match(
		/\/writer\/0x[a-fA-F0-9]{40}\/\d+\.md/,
	)?.[0];
	if (entryPath) {
		const entry = await read(entryPath);
		assert.match(entry.headers.get("content-type"), /text\/markdown/);
		assert((await entry.text()).length > 0);
	}
	console.log("PASS dynamic Place and public entry routes");
}

for (const path of [
	"/.well-known/writer-agent.json",
	"/.well-known/x402.json",
	"/.well-known/ai-catalog.json",
	"/openapi.json",
]) {
	const response = await read(path);
	assert.match(response.headers.get("content-type"), /application\/json/);
	assert.equal(typeof (await response.json()), "object");
}
console.log("PASS agent discovery and OpenAPI");

for (const path of ["/agents.md", "/llms.txt", "/robots.txt", "/sitemap.xml"]) {
	const response = await read(path);
	assert((await response.text()).length > 0);
}
const fontPath = html.match(/(?:href|src)="([^" ]+\.woff2)"/)?.[1];
assert(fontPath, "Expected a bundled font in home HTML");
const font = await read(fontPath);
assert((await font.arrayBuffer()).byteLength > 1_000);
console.log("PASS static documents and bundled fonts");

const image = await read("/opengraph-image");
assert.match(image.headers.get("content-type"), /image\/png/);
const imageBytes = new Uint8Array(await image.arrayBuffer());
assert.deepEqual(
	Array.from(imageBytes.slice(0, 8)),
	[137, 80, 78, 71, 13, 10, 26, 10],
);
console.log("PASS social image generation");

const missing = await fetch(new URL("/__writer_smoke_missing__", origin));
assert.equal(missing.status, 404);
await missing.body.cancel();
console.log("PASS missing-route response");

if (isProduction && new URL(origin).hostname === "www.writer.place") {
	const redirect = await fetch("https://writer.place/docs.md?smoke=1", {
		redirect: "manual",
	});
	assert.equal(redirect.status, 308);
	assert.equal(
		redirect.headers.get("location"),
		"https://www.writer.place/docs.md?smoke=1",
	);
	await redirect.body?.cancel();
	console.log("PASS canonical redirect preserves path and query");
}
