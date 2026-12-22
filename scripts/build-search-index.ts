import { Database } from "bun:sqlite";
import { type Dirent, mkdirSync, rmSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const CONTENT_DIR = path.resolve("dist/content-static/posts");
const OUTPUT_DB = path.resolve("dist/system/search.db");

const NAMED_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	copy: "©",
	reg: "®",
	trade: "™",
	hellip: "…",
	ndash: "–",
	mdash: "—",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	laquo: "«",
	raquo: "»",
	times: "×",
	divide: "÷",
	middot: "·",
	bull: "•",
	deg: "°",
	plusmn: "±",
	micro: "µ",
	para: "¶",
	sect: "§",
	cent: "¢",
	pound: "£",
	yen: "¥",
	euro: "€",
};

export interface SearchDocument {
	url: string;
	title: string;
	description: string;
	tags: string[];
	category: string;
	content: string;
}

interface ExtractedMetadata {
	title: string;
	description: string;
	tags: string[];
	category: string;
}

const BLOCK_SELECTORS = [
	"[data-search-body] p",
	"[data-search-body] div",
	"[data-search-body] h1",
	"[data-search-body] h2",
	"[data-search-body] h3",
	"[data-search-body] h4",
	"[data-search-body] h5",
	"[data-search-body] h6",
	"[data-search-body] li",
	"[data-search-body] blockquote",
	"[data-search-body] pre",
	"[data-search-body] table",
	"[data-search-body] tr",
].join(", ");

const IGNORED_SELECTORS = [
	"[data-search-body] .katex",
	"[data-search-body] .katex-display",
	"[data-search-body] .anchor-icon",
	"[data-search-body] script",
	"[data-search-body] style",
	"[data-search-ignore]",
].join(", ");

export function decodeHtmlEntities(value: string): string {
	return value.replace(
		/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
		(match, entity: string) => {
			const lower = entity.toLowerCase();
			if (lower.startsWith("#")) {
				const numeric = lower.startsWith("#x")
					? Number.parseInt(lower.slice(2), 16)
					: Number.parseInt(lower.slice(1), 10);
				if (
					!Number.isInteger(numeric) ||
					numeric < 0 ||
					numeric > 0x10ffff ||
					(numeric >= 0xd800 && numeric <= 0xdfff)
				) {
					return match;
				}
				return numeric === 0 ? " " : String.fromCodePoint(numeric);
			}
			return NAMED_ENTITIES[lower] ?? match;
		},
	);
}

export function normalizeSearchText(value: string): string {
	return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function parseTags(rawValue: string | null): string[] {
	if (!rawValue) {
		return [];
	}
	try {
		const parsed = JSON.parse(rawValue);
		if (!Array.isArray(parsed)) {
			return [];
		}
		return parsed.filter((tag): tag is string => typeof tag === "string");
	} catch {
		return [];
	}
}

async function findPostHtmlFiles(dir: string): Promise<string[]> {
	const entries: Dirent[] = await readdir(dir, { withFileTypes: true });
	const files: string[] = [];
	for (const entry of entries) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...(await findPostHtmlFiles(fullPath)));
		} else if (entry.isFile() && entry.name === "index.html") {
			files.push(fullPath);
		}
	}
	return files;
}

function normalizeBasePath(base: string | undefined): string {
	if (!base || base === "/") {
		return "";
	}
	return `/${base.replace(/^\/+|\/+$/g, "")}`;
}

function buildPostUrl(relativeDir: string): string {
	return `${normalizeBasePath(process.env.BASE_URL)}/posts/${relativeDir}`;
}

export async function extractDocumentFromHtml(
	html: string,
	url: string,
): Promise<SearchDocument | null> {
	let metadata: ExtractedMetadata | null = null;
	const textParts: string[] = [];
	let skipDepth = 0;

	const rewriter = new HTMLRewriter()
		.on("[data-search-document]", {
			element(element) {
				metadata = {
					title: decodeHtmlEntities(
						element.getAttribute("data-search-title") ?? "",
					).trim(),
					description: decodeHtmlEntities(
						element.getAttribute("data-search-description") ?? "",
					).trim(),
					tags: parseTags(
						decodeHtmlEntities(element.getAttribute("data-search-tags") ?? ""),
					),
					category: decodeHtmlEntities(
						element.getAttribute("data-search-category") ?? "",
					).trim(),
				};
			},
		})
		.on(IGNORED_SELECTORS, {
			element(element) {
				skipDepth += 1;
				element.onEndTag(() => {
					skipDepth = Math.max(0, skipDepth - 1);
				});
			},
		})
		.on(BLOCK_SELECTORS, {
			element(element) {
				element.onEndTag(() => {
					if (skipDepth === 0) {
						textParts.push("\n");
					}
				});
			},
		})
		.on("[data-search-body]", {
			text(chunk) {
				if (skipDepth === 0) {
					textParts.push(decodeHtmlEntities(chunk.text));
				}
			},
		});

	await rewriter.transform(new Response(html)).text();

	const extracted = metadata as ExtractedMetadata | null;
	if (!extracted?.title) {
		return null;
	}

	return {
		url,
		title: extracted.title,
		description: extracted.description,
		tags: extracted.tags,
		category: extracted.category,
		content: textParts.join("").replace(/\s+/g, " ").trim(),
	};
}

async function extractPost(filePath: string): Promise<SearchDocument | null> {
	const html = await readFile(filePath, "utf-8");
	const relativeDir = path
		.relative(CONTENT_DIR, path.dirname(filePath))
		.split(path.sep)
		.join("/");
	if (!relativeDir || relativeDir.startsWith("..")) {
		return null;
	}
	return extractDocumentFromHtml(html, buildPostUrl(relativeDir));
}

function buildDatabase(documents: SearchDocument[]): void {
	for (const suffix of ["", "-wal", "-shm", "-journal"]) {
		rmSync(`${OUTPUT_DB}${suffix}`, { force: true });
	}
	mkdirSync(path.dirname(OUTPUT_DB), { recursive: true });

	const db = new Database(OUTPUT_DB);
	try {
		db.run("PRAGMA journal_mode = DELETE");
		db.run(`
			CREATE TABLE docs (
				id INTEGER PRIMARY KEY,
				url TEXT NOT NULL,
				title TEXT NOT NULL,
				description TEXT NOT NULL,
				tags TEXT NOT NULL,
				category TEXT NOT NULL,
				content TEXT NOT NULL,
				searchable TEXT NOT NULL
			)
		`);
		db.run(`
			CREATE VIRTUAL TABLE docs_fts USING fts5(
				title,
				description,
				tags,
				category,
				content,
				content='docs',
				content_rowid='id',
				tokenize='trigram'
			)
		`);

		const insertDoc = db.prepare(
			"INSERT INTO docs (id, url, title, description, tags, category, content, searchable) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
		);
		const insertAll = db.transaction((items: SearchDocument[]) => {
			items.forEach((doc, index) => {
				const tags = doc.tags.join(", ");
				insertDoc.run(
					index + 1,
					doc.url,
					doc.title,
					doc.description,
					tags,
					doc.category,
					doc.content,
					normalizeSearchText(
						[doc.title, doc.description, tags, doc.category, doc.content].join(
							" ",
						),
					),
				);
			});
		});
		insertAll(documents);

		db.run("INSERT INTO docs_fts(docs_fts) VALUES('rebuild')");
		db.run("INSERT INTO docs_fts(docs_fts) VALUES('optimize')");
		db.run("VACUUM");
	} finally {
		db.close();
	}
}

async function main(): Promise<void> {
	if (!statSync(CONTENT_DIR, { throwIfNoEntry: false })?.isDirectory()) {
		throw new Error(`Search content directory not found: ${CONTENT_DIR}`);
	}
	const files = await findPostHtmlFiles(CONTENT_DIR);
	if (files.length === 0) {
		throw new Error(`No post HTML files found in: ${CONTENT_DIR}`);
	}

	const documents: SearchDocument[] = [];
	for (const file of files) {
		const document = await extractPost(file);
		if (document) {
			documents.push(document);
		}
	}
	if (documents.length === 0) {
		throw new Error(`No searchable documents extracted from: ${CONTENT_DIR}`);
	}

	documents.sort((a, b) => a.url.localeCompare(b.url));
	buildDatabase(documents);

	const sizeKb = (statSync(OUTPUT_DB).size / 1024).toFixed(1);
	console.log(
		`Search index built: ${documents.length} documents, ${sizeKb} KiB -> ${path.relative(process.cwd(), OUTPUT_DB)}`,
	);
}

if (import.meta.main) {
	main().catch((error) => {
		console.error("Failed to build search index:", error);
		process.exit(1);
	});
}
