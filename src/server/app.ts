import fs from "node:fs";
import { Elysia } from "elysia";
import {
	parseRedirectsToAstroMap,
	REDIRECTS_FILE,
} from "../utils/parse-redirects";
import { apiPlugin } from "./api";
import { staticAssetsPlugin } from "./static";

const SYSTEM_DIR = "./dist/system";
const redirects = parseRedirectsToAstroMap(REDIRECTS_FILE);

export const app = new Elysia()
	// Redirects handling
	.onBeforeHandle(({ path, redirect }) => {
		// Remove trailing slash from path before checking redirects
		if (path.endsWith("/")) path = path.slice(0, -1);
		const rule = redirects[path];
		if (rule) {
			return redirect(
				rule.destination,
				rule.status as 301 | 302 | 303 | 307 | 308,
			);
		}
	})
	// API routes
	.use(apiPlugin)
	// Static assets and content pages
	.use(staticAssetsPlugin)
	// 404 and generic error handler
	.onError(({ code, error, set }) => {
		if (code === "NOT_FOUND") {
			set.status = 404;
			set.headers["Cache-Control"] = "public, max-age=0, must-revalidate";
			const path404 = `${SYSTEM_DIR}/404.html`;
			if (fs.existsSync(path404)) {
				// biome-ignore lint/suspicious/noExplicitAny: Bun is not available in Astro global types
				return (globalThis as any).Bun.file(path404);
			}
			return new Response("404 Not Found", { status: 404 });
		}
		console.error("Unhandled server error:", error);
		set.status = 500;
		set.headers["Cache-Control"] = "no-store";
		return { error: "Internal server error" };
	});

export type App = typeof app;
