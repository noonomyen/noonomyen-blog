import { expect, test } from "bun:test";
import { app } from "../src/server/app";

test("health check returns 200", async () => {
	const response = await app.handle(new Request("http://localhost/api/health"));
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ status: "ok" });
});

test("correct security headers", async () => {
	const response = await app.handle(new Request("http://localhost/api/health"));
	expect(response.headers.get("Cache-Control")).toBe("no-store");
	expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
	await response.text();
});

test("unknown endpoint returns 404", async () => {
	const response = await app.handle(
		new Request("http://localhost/api/unknown-endpoint"),
	);
	expect(response.status).toBe(404);
	await response.text();
});

for (const path of [
	"/search.db",
	"/system/search.db",
	"/dist/system/search.db",
	"/%2e%2e/system/search.db",
	"/..%2fsystem/search.db",
	"/posts/%2e%2e/%2e%2e/system/search.db",
	"/system/",
]) {
	test(`search index is not exposed at ${path}`, async () => {
		const response = await app.handle(new Request(`http://localhost${path}`));
		expect(response.status).toBe(404);
		const body = await response.text();
		expect(body).not.toContain("SQLite format 3");
	});
}
