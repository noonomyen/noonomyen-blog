import { Elysia, t } from "elysia";
import { getSearchService, SearchIndexUnavailableError } from "./search";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 10;
const MAX_OFFSET = 100_000;
const MAX_QUERY_LENGTH = 200;

const searchQuerySchema = t.Object({
	q: t.Optional(t.String({ maxLength: MAX_QUERY_LENGTH })),
	limit: t.Optional(
		t.Integer({ minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT }),
	),
	offset: t.Optional(
		t.Integer({ minimum: 0, maximum: MAX_OFFSET, default: 0 }),
	),
});

export const apiPlugin = new Elysia({
	prefix: "/api",
})
	.onBeforeHandle(({ set }) => {
		set.headers["Cache-Control"] = "no-store";
		set.headers["X-Robots-Tag"] = "noindex, nofollow";
	})
	.get("/health", () => ({ status: "ok" }))
	.get("/version", () => ({
		status: "ok",
		commit: process.env.APP_COMMIT_HASH || null,
	}))
	.get(
		"/search",
		({ query, set }) => {
			const rawQuery = (query.q ?? "").trim();
			const limit = query.limit ?? DEFAULT_LIMIT;
			const offset = query.offset ?? 0;

			if (!rawQuery) {
				return {
					query: "",
					offset,
					limit,
					hasMore: false,
					results: [],
				};
			}

			try {
				return getSearchService().search(rawQuery, offset, limit);
			} catch (error) {
				if (error instanceof SearchIndexUnavailableError) {
					set.status = 503;
					return { error: "Search is unavailable" };
				}
				console.error("Search request failed:", error);
				set.status = 500;
				return { error: "Search failed" };
			}
		},
		{
			query: searchQuerySchema,
		},
	);
