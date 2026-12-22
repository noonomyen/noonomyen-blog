import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import type { SearchResponse, SearchResultItem } from "../types/search";

const DEFAULT_DB_PATH = path.resolve("./dist/system/search.db");
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 10;
const MAX_QUERY_LENGTH = 200;
const MAX_TERMS = 8;
const MIN_FTS_TERM_LENGTH = 3;
const BM25_WEIGHTS = "12.0, 5.0, 8.0, 4.0, 1.0";
const SEARCHABLE_FIELD = "d.searchable";
const SHORT_TERM_FILTER = ` AND instr(${SEARCHABLE_FIELD}, ?) > 0`;

interface DocRow {
	url: string;
	title: string;
	description: string;
	tags: string;
	category: string;
	content: string;
}

interface RankedDocRow extends DocRow {
	rank: number;
	match_count: number;
}

export class SearchIndexUnavailableError extends Error {
	constructor(message = "Search index is unavailable") {
		super(message);
		this.name = "SearchIndexUnavailableError";
	}
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => {
		switch (char) {
			case "&":
				return "&amp;";
			case "<":
				return "&lt;";
			case ">":
				return "&gt;";
			case '"':
				return "&quot;";
			default:
				return "&#39;";
		}
	});
}

function buildTermPattern(terms: string[]): RegExp | null {
	const uniqueTerms = [...new Set(terms.filter(Boolean))].sort(
		(a, b) => [...b].length - [...a].length,
	);
	if (uniqueTerms.length === 0) {
		return null;
	}
	return new RegExp(uniqueTerms.map(escapeRegExp).join("|"), "giu");
}

function highlightText(text: string, terms: string[]): string {
	if (!text) {
		return "";
	}
	const pattern = buildTermPattern(terms);
	if (!pattern) {
		return escapeHtml(text);
	}

	let result = "";
	let cursor = 0;
	for (const match of text.matchAll(pattern)) {
		const index = match.index ?? 0;
		result += escapeHtml(text.slice(cursor, index));
		result += `<mark>${escapeHtml(match[0])}</mark>`;
		cursor = index + match[0].length;
	}
	result += escapeHtml(text.slice(cursor));
	return result;
}

function buildExcerpt(text: string, terms: string[], maxLength = 180): string {
	const cleanText = text.replace(/\s+/g, " ").trim();
	if (!cleanText) {
		return "";
	}

	const pattern = buildTermPattern(terms);
	const matchIndex = pattern ? cleanText.search(pattern) : -1;
	const anchor = Math.max(matchIndex, 0);
	let start = Math.max(0, anchor - 45);
	const end = Math.min(cleanText.length, start + maxLength);
	if (end === cleanText.length) {
		start = Math.max(0, end - maxLength);
	}

	const excerpt = cleanText.slice(start, end).trim();
	const prefix = start > 0 ? "…" : "";
	const suffix = end < cleanText.length ? "…" : "";
	return `${prefix}${highlightText(excerpt, terms)}${suffix}`;
}

function sanitizeQueryInput(query: string): string {
	return query
		.normalize("NFKC")
		.replace(/\p{Cc}/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function tokenizeQuery(query: string): string[] {
	const normalized = sanitizeQueryInput(query).toLowerCase();
	if (!normalized) {
		return [];
	}

	const seen = new Set<string>();
	const terms: string[] = [];
	for (const term of normalized.split(" ")) {
		if (!term || seen.has(term)) {
			continue;
		}
		seen.add(term);
		terms.push(term);
		if (terms.length >= MAX_TERMS) {
			break;
		}
	}
	return terms;
}

function isFtsTerm(term: string): boolean {
	return [...term].length >= MIN_FTS_TERM_LENGTH;
}

function quoteFtsTerm(term: string): string {
	return `"${term.replace(/"/g, '""')}"`;
}

function buildMatchCountExpression(terms: string[]): {
	sql: string;
	params: Array<string | number>;
} {
	if (terms.length === 0) {
		return { sql: "0", params: [] };
	}
	const expressions = terms.map(
		() =>
			`(length(${SEARCHABLE_FIELD}) - length(replace(${SEARCHABLE_FIELD}, ?, ''))) / ?`,
	);
	const params: Array<string | number> = [];
	for (const term of terms) {
		params.push(term, Math.max(1, [...term].length));
	}
	return {
		sql: expressions.join(" + "),
		params,
	};
}

function chooseExcerptSource(row: DocRow, terms: string[]): string {
	const pattern = buildTermPattern(terms);
	const candidates = [row.content, row.description, row.tags, row.category];
	if (pattern) {
		for (const candidate of candidates) {
			if (!candidate) {
				continue;
			}
			pattern.lastIndex = 0;
			if (pattern.test(candidate)) {
				return candidate;
			}
		}
	}
	return row.content || row.description;
}

function toResultItem(row: RankedDocRow, terms: string[]): SearchResultItem {
	return {
		url: row.url,
		title: row.title,
		titleHtml: highlightText(row.title, terms),
		excerptHtml: buildExcerpt(chooseExcerptSource(row, terms), terms),
		matchCount: Math.max(0, Math.trunc(Number(row.match_count) || 0)),
	};
}

function clampLimit(limit: number): number {
	if (!Number.isFinite(limit)) {
		return DEFAULT_LIMIT;
	}
	return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(limit)));
}

function clampOffset(offset: number): number {
	if (!Number.isFinite(offset)) {
		return 0;
	}
	return Math.max(0, Math.trunc(offset));
}

export class SearchService {
	private db: Database;
	private closed = false;

	constructor(dbPath = process.env.SEARCH_DB_PATH || DEFAULT_DB_PATH) {
		if (!fs.existsSync(dbPath)) {
			throw new SearchIndexUnavailableError();
		}
		let db: Database | null = null;
		try {
			db = new Database(dbPath, { readonly: true });
			db.run("PRAGMA cache_size = -2000");
			const columns = db.query("PRAGMA table_info(docs)").all() as Array<{
				name: string;
			}>;
			const columnNames = new Set(columns.map((column) => column.name));
			const requiredColumns = [
				"url",
				"title",
				"description",
				"tags",
				"category",
				"content",
				"searchable",
			];
			const hasFtsTable = db
				.query(
					"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'docs_fts' LIMIT 1",
				)
				.get();
			if (
				!hasFtsTable ||
				!requiredColumns.every((column) => columnNames.has(column))
			) {
				throw new SearchIndexUnavailableError();
			}
			this.db = db;
		} catch (error) {
			db?.close();
			if (error instanceof SearchIndexUnavailableError) {
				throw error;
			}
			throw new SearchIndexUnavailableError();
		}
	}

	search(query: string, offset = 0, limit = DEFAULT_LIMIT): SearchResponse {
		const trimmedQuery = sanitizeQueryInput(query).slice(0, MAX_QUERY_LENGTH);
		const terms = tokenizeQuery(trimmedQuery);
		const pageSize = clampLimit(limit);
		const safeOffset = clampOffset(offset);

		if (terms.length === 0) {
			return {
				query: trimmedQuery,
				offset: safeOffset,
				limit: pageSize,
				hasMore: false,
				results: [],
			};
		}

		const longTerms = terms.filter(isFtsTerm);
		const shortTerms = terms.filter((term) => !isFtsTerm(term));

		const rows =
			longTerms.length > 0
				? this.searchFtsTerms(
						longTerms,
						shortTerms,
						terms,
						safeOffset,
						pageSize,
					)
				: this.searchShortTerms(terms, safeOffset, pageSize);

		const hasMore = rows.length > pageSize;
		const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
		return {
			query: trimmedQuery,
			offset: safeOffset,
			limit: pageSize,
			hasMore,
			results: pageRows.map((row) => toResultItem(row, terms)),
		};
	}

	close(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		this.db.close();
	}

	private searchFtsTerms(
		longTerms: string[],
		shortTerms: string[],
		allTerms: string[],
		offset: number,
		limit: number,
	): RankedDocRow[] {
		const strictMatch = longTerms.map(quoteFtsTerm).join(" AND ");
		let match = strictMatch;
		let requiredShortTerms = shortTerms;
		let countTerms = allTerms;

		if (!this.hasFtsMatch(strictMatch, shortTerms) && allTerms.length > 1) {
			const looseMatch = longTerms.map(quoteFtsTerm).join(" OR ");
			if (this.hasFtsMatch(looseMatch, [])) {
				match = looseMatch;
				requiredShortTerms = [];
				countTerms = longTerms;
			}
		}

		return this.queryFtsRows(
			match,
			requiredShortTerms,
			countTerms,
			limit + 1,
			offset,
		);
	}

	private hasFtsMatch(match: string, shortTerms: string[]): boolean {
		const shortFilter = SHORT_TERM_FILTER.repeat(shortTerms.length);
		const row = this.db
			.query(
				`SELECT 1
				 FROM docs_fts
				 JOIN docs d ON d.id = docs_fts.rowid
				 WHERE docs_fts MATCH ?${shortFilter}
				 LIMIT 1`,
			)
			.get(match, ...shortTerms);
		return Boolean(row);
	}

	private queryFtsRows(
		match: string,
		shortTerms: string[],
		countTerms: string[],
		limit: number,
		offset: number,
	): RankedDocRow[] {
		const shortFilter = SHORT_TERM_FILTER.repeat(shortTerms.length);
		const countExpression = buildMatchCountExpression(countTerms);
		return this.db
			.query(
				`SELECT d.url, d.title, d.description, d.tags, d.category, d.content,
				        bm25(docs_fts, ${BM25_WEIGHTS}) AS rank,
				        (${countExpression.sql}) AS match_count
				 FROM docs_fts
				 JOIN docs d ON d.id = docs_fts.rowid
				 WHERE docs_fts MATCH ?${shortFilter}
				 ORDER BY match_count DESC, rank ASC, d.id ASC
				 LIMIT ? OFFSET ?`,
			)
			.all(
				...countExpression.params,
				match,
				...shortTerms,
				limit,
				offset,
			) as RankedDocRow[];
	}

	private searchShortTerms(
		terms: string[],
		offset: number,
		limit: number,
	): RankedDocRow[] {
		const matchAll = terms.length === 1 || this.hasShortMatch(terms, true);
		return this.queryShortRows(terms, matchAll, limit + 1, offset);
	}

	private hasShortMatch(terms: string[], matchAll: boolean): boolean {
		const filters = terms
			.map(() => `instr(${SEARCHABLE_FIELD}, ?) > 0`)
			.join(matchAll ? " AND " : " OR ");
		const row = this.db
			.query(`SELECT 1 FROM docs d WHERE ${filters} LIMIT 1`)
			.get(...terms);
		return Boolean(row);
	}

	private queryShortRows(
		terms: string[],
		matchAll: boolean,
		limit: number,
		offset: number,
	): RankedDocRow[] {
		const filters = terms
			.map(() => `instr(${SEARCHABLE_FIELD}, ?) > 0`)
			.join(matchAll ? " AND " : " OR ");
		const countExpression = buildMatchCountExpression(terms);
		return this.db
			.query(
				`SELECT d.url, d.title, d.description, d.tags, d.category, d.content,
				        0 AS rank,
				        (${countExpression.sql}) AS match_count
				 FROM docs d
				 WHERE ${filters}
				 ORDER BY match_count DESC, d.id ASC
				 LIMIT ? OFFSET ?`,
			)
			.all(
				...countExpression.params,
				...terms,
				limit,
				offset,
			) as RankedDocRow[];
	}
}

let searchService: SearchService | null = null;

export function getSearchService(): SearchService {
	if (!searchService) {
		searchService = new SearchService();
	}
	return searchService;
}

export function resetSearchServiceForTests(): void {
	try {
		searchService?.close();
	} finally {
		searchService = null;
	}
}

export function closeSearchService(): void {
	resetSearchServiceForTests();
}
