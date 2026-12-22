import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { normalizeSearchText } from "../scripts/build-search-index";
import { app } from "../src/server/app";
import {
	resetSearchServiceForTests,
	SearchIndexUnavailableError,
	SearchService,
} from "../src/server/search";

interface TestDoc {
	url: string;
	title: string;
	description?: string;
	tags?: string[];
	category?: string;
	content?: string;
}

const tempDirs: string[] = [];

function createSearchDb(docs: TestDoc[]): string {
	const dir = mkdtempSync(path.join(tmpdir(), "blog-search-test-"));
	tempDirs.push(dir);
	const dbPath = path.join(dir, "search.db");
	const db = new Database(dbPath);
	db.run(
		"CREATE TABLE docs (id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, tags TEXT NOT NULL, category TEXT NOT NULL, content TEXT NOT NULL, searchable TEXT NOT NULL)",
	);
	db.run(
		"CREATE VIRTUAL TABLE docs_fts USING fts5(title, description, tags, category, content, content='docs', content_rowid='id', tokenize='trigram')",
	);
	const insert = db.prepare(
		"INSERT INTO docs (id, url, title, description, tags, category, content, searchable) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
	);
	docs.forEach((doc, index) => {
		const tags = (doc.tags ?? []).join(", ");
		insert.run(
			index + 1,
			doc.url,
			doc.title,
			doc.description ?? "",
			tags,
			doc.category ?? "",
			doc.content ?? "",
			normalizeSearchText(
				[
					doc.title,
					doc.description ?? "",
					tags,
					doc.category ?? "",
					doc.content ?? "",
				].join(" "),
			),
		);
	});
	db.run("INSERT INTO docs_fts(docs_fts) VALUES('rebuild')");
	db.close();
	return dbPath;
}

afterEach(() => {
	resetSearchServiceForTests();
	delete process.env.SEARCH_DB_PATH;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) {
			rmSync(dir, { recursive: true, force: true });
		}
	}
});

describe("SearchService", () => {
	it("ranks by match count and returns the count with highlights", () => {
		const service = new SearchService(
			createSearchDb([
				{
					url: "/posts/few",
					title: "Rust Notes",
					content: "A short mention of rust in the body.",
				},
				{
					url: "/posts/many",
					title: "Rust Guide",
					description: "Learn rust basics",
					tags: ["rust"],
					content: "Rust programming guide with rust examples and more rust.",
				},
			]),
		);

		const response = service.search("rust");
		expect(response.results).toHaveLength(2);
		expect(response.hasMore).toBe(false);
		expect(response.offset).toBe(0);
		expect(response.limit).toBe(10);
		expect(response.results[0].url).toBe("/posts/many");
		expect(response.results[0].titleHtml).toContain("<mark>Rust</mark>");
		expect(response.results[0].excerptHtml).toContain("mark>");
		expect(response.results[0].matchCount).toBeGreaterThan(
			response.results[1].matchCount,
		);
		service.close();
	});

	it("supports Thai substring queries", () => {
		const service = new SearchService(
			createSearchDb([
				{
					url: "/posts/thai",
					title: "ทดสอบภาษาไทย",
					content: "นี่คือบทความ درباره การเขียนโปรแกรมภาษาไทย และความปลอดภัย",
				},
			]),
		);

		const response = service.search("ภาษาไทย");
		expect(response.results).toHaveLength(1);
		expect(response.results[0].titleHtml).toContain("<mark>ภาษาไทย</mark>");
		expect(response.results[0].matchCount).toBeGreaterThanOrEqual(1);

		const substringResponse = service.search("โปรแกรม");
		expect(substringResponse.results).toHaveLength(1);
		expect(substringResponse.results[0].excerptHtml).toContain(
			"<mark>โปรแกรม</mark>",
		);
		service.close();
	});

	it("searches category for both long and short queries", () => {
		const service = new SearchService(
			createSearchDb([
				{
					url: "/posts/category",
					title: "Other",
					category: "SecretCategory",
					content: "body text",
				},
			]),
		);

		const longResponse = service.search("SecretCategory");
		expect(longResponse.results).toHaveLength(1);
		expect(longResponse.results[0].matchCount).toBe(1);

		const shortResponse = service.search("Se");
		expect(shortResponse.results).toHaveLength(1);
		expect(shortResponse.results[0].matchCount).toBe(1);
		service.close();
	});

	it("matches non-ASCII case using normalized searchable text", () => {
		const service = new SearchService(
			createSearchDb([
				{
					url: "/posts/unicode",
					title: "ÄÖÜ Guide",
					content: "Über ΣΟΦΟΣ",
				},
			]),
		);

		const response = service.search("äöü");
		expect(response.results).toHaveLength(1);
		expect(response.results[0].matchCount).toBeGreaterThanOrEqual(1);

		const shortResponse = service.search("äö");
		expect(shortResponse.results).toHaveLength(1);
		expect(shortResponse.results[0].matchCount).toBeGreaterThanOrEqual(1);
		service.close();
	});

	it("supports short queries below the trigram minimum", () => {
		const service = new SearchService(
			createSearchDb([
				{
					url: "/posts/go",
					title: "Go Language",
					content: "A compiled language",
				},
			]),
		);

		const response = service.search("go");
		expect(response.results).toHaveLength(1);
		expect(response.results[0].titleHtml).toContain("<mark>Go</mark>");
		expect(response.results[0].matchCount).toBe(1);
		service.close();
	});

	it("uses strict matching first and falls back to loose matching", () => {
		const service = new SearchService(
			createSearchDb([
				{
					url: "/posts/both",
					title: "Python SQL",
					content: "python and sql tutorial",
				},
				{
					url: "/posts/python-only",
					title: "Python Only",
					content: "python tutorial",
				},
			]),
		);

		const strictResponse = service.search("python sql");
		expect(strictResponse.results).toHaveLength(1);
		expect(strictResponse.results[0].url).toBe("/posts/both");

		const looseResponse = service.search("python missingword");
		expect(looseResponse.results).toHaveLength(2);
		service.close();
	});

	it("uses offset pagination without counting all matches", () => {
		const docs: TestDoc[] = Array.from({ length: 7 }, (_, index) => ({
			url: `/posts/ctf-${index + 1}`,
			title: `CTF writeup ${index + 1}`,
			content: `ctf challenge number ${index + 1}`,
		}));
		const service = new SearchService(createSearchDb(docs));

		const firstPage = service.search("ctf", 0, 3);
		expect(firstPage.results).toHaveLength(3);
		expect(firstPage.hasMore).toBe(true);
		expect("total" in firstPage).toBe(false);
		expect("totalPages" in firstPage).toBe(false);

		const middlePage = service.search("ctf", 3, 3);
		expect(middlePage.results).toHaveLength(3);
		expect(middlePage.hasMore).toBe(true);

		const lastPage = service.search("ctf", 6, 3);
		expect(lastPage.results).toHaveLength(1);
		expect(lastPage.hasMore).toBe(false);

		service.close();
	});

	it("caps limit at 10 and ignores invalid numeric arguments", () => {
		const docs: TestDoc[] = Array.from({ length: 12 }, (_, index) => ({
			url: `/posts/doc-${index + 1}`,
			title: `Rust doc ${index + 1}`,
			content: "rust rust",
		}));
		const service = new SearchService(createSearchDb(docs));

		const capped = service.search("rust", 0, 50);
		expect(capped.limit).toBe(10);
		expect(capped.results).toHaveLength(10);
		expect(capped.hasMore).toBe(true);

		const weird = service.search("rust", -5, Number.NaN);
		expect(weird.offset).toBe(0);
		expect(weird.limit).toBe(10);
		service.close();
	});

	it("escapes HTML and handles FTS syntax characters safely", () => {
		const service = new SearchService(
			createSearchDb([
				{
					url: "/posts/html",
					title: '<script>alert("x")</script>',
					content: 'Content with <b>tags</b> and " OR * symbols',
				},
			]),
		);

		const response = service.search("script");
		expect(response.results[0].titleHtml).not.toContain("<script>");
		expect(response.results[0].titleHtml).toContain("&lt;");
		expect(response.results[0].titleHtml).toContain("<mark>script</mark>");
		expect(response.results[0].titleHtml).toContain("&quot;x&quot;");

		expect(() => service.search('" OR *')).not.toThrow();
		service.close();
	});

	it("sanitizes control characters in queries", () => {
		const service = new SearchService(
			createSearchDb([
				{ url: "/posts/nul", title: "Rust", content: "rust drop" },
			]),
		);

		expect(() => service.search("rust\u0000drop")).not.toThrow();
		const response = service.search("rust\u0000drop");
		expect(response.results).toHaveLength(1);
		expect(response.query).toBe("rust drop");
		service.close();
	});

	it("is safe to close more than once", () => {
		const service = new SearchService(
			createSearchDb([{ url: "/posts/a", title: "A" }]),
		);
		service.close();
		expect(() => service.close()).not.toThrow();
	});

	it("throws when the database file is missing", () => {
		expect(
			() => new SearchService("/tmp/definitely-missing-search-index.db"),
		).toThrow(SearchIndexUnavailableError);
	});

	it("throws when the database schema is invalid", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "blog-search-test-"));
		tempDirs.push(dir);
		const dbPath = path.join(dir, "invalid.db");
		const db = new Database(dbPath);
		db.run("CREATE TABLE docs (id INTEGER PRIMARY KEY, url TEXT)");
		db.close();
		expect(() => new SearchService(dbPath)).toThrow(
			SearchIndexUnavailableError,
		);
	});
});

describe("Search API", () => {
	it("returns offset-based results with no-store headers", async () => {
		process.env.SEARCH_DB_PATH = createSearchDb([
			{ url: "/posts/a", title: "Rust Guide", content: "rust programming" },
			{ url: "/posts/b", title: "Rust Tips", content: "more rust tips" },
		]);
		resetSearchServiceForTests();

		const response = await app.handle(
			new Request("http://localhost/api/search?q=rust&limit=1&offset=1"),
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		const data = await response.json();
		expect(data.query).toBe("rust");
		expect(data.offset).toBe(1);
		expect(data.limit).toBe(1);
		expect(data.hasMore).toBe(false);
		expect(data.results).toHaveLength(1);
		expect(data.results[0].titleHtml).toContain("<mark>Rust</mark>");
		expect(typeof data.results[0].matchCount).toBe("number");
		expect("total" in data).toBe(false);
		expect("totalPages" in data).toBe(false);
	});

	it("returns an empty response for a blank query and preserves offset", async () => {
		const response = await app.handle(
			new Request("http://localhost/api/search?q=&offset=12"),
		);
		expect(response.status).toBe(200);
		const data = await response.json();
		expect(data).toEqual({
			query: "",
			offset: 12,
			limit: 10,
			hasMore: false,
			results: [],
		});
	});

	it("does not fail or leak errors on control characters", async () => {
		process.env.SEARCH_DB_PATH = createSearchDb([
			{ url: "/posts/nul", title: "Rust", content: "rust drop" },
		]);
		resetSearchServiceForTests();

		const response = await app.handle(
			new Request("http://localhost/api/search?q=rust%00drop"),
		);
		expect(response.status).toBe(200);
		const body = await response.text();
		expect(body).not.toContain("SQLite");
		expect(body).not.toContain("unterminated");
	});

	it("validates query types and bounds", async () => {
		process.env.SEARCH_DB_PATH = createSearchDb([
			{ url: "/posts/a", title: "a".repeat(200), content: "a" },
		]);
		resetSearchServiceForTests();

		const invalidQueries = [
			"limit=11",
			"limit=0",
			"limit=abc",
			"limit=1.5",
			"offset=-1",
			"offset=abc",
			"offset=100001",
			`q=${"a".repeat(201)}`,
		];
		for (const queryString of invalidQueries) {
			const response = await app.handle(
				new Request(`http://localhost/api/search?q=rust&${queryString}`),
			);
			expect(response.status).toBe(422);
			await response.text();
		}

		const boundaryResponse = await app.handle(
			new Request(`http://localhost/api/search?q=${"a".repeat(200)}`),
		);
		expect(boundaryResponse.status).toBe(200);
		await boundaryResponse.text();
	});

	it("returns 503 when the search index is unavailable", async () => {
		process.env.SEARCH_DB_PATH = "/tmp/definitely-missing-search-index.db";
		resetSearchServiceForTests();

		const response = await app.handle(
			new Request("http://localhost/api/search?q=rust"),
		);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: "Search is unavailable" });
	});

	it("returns 503 for a database with an invalid schema", async () => {
		const dir = mkdtempSync(path.join(tmpdir(), "blog-search-test-"));
		tempDirs.push(dir);
		const dbPath = path.join(dir, "invalid.db");
		const db = new Database(dbPath);
		db.run("CREATE TABLE docs (id INTEGER PRIMARY KEY, url TEXT)");
		db.close();
		process.env.SEARCH_DB_PATH = dbPath;
		resetSearchServiceForTests();

		const response = await app.handle(
			new Request("http://localhost/api/search?q=rust"),
		);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: "Search is unavailable" });
	});
});
