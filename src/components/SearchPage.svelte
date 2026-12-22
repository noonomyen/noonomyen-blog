<script lang="ts">
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import Icon from "@iconify/svelte";
import { url } from "@utils/url-utils.ts";
import { onMount } from "svelte";
import type { SearchResponse } from "@/types/search";

const PAGE_SIZE = 6;
const MAX_QUERY_LENGTH = 200;
const MAX_OFFSET = 100_000;

let inputQuery = "";
let submittedQuery = "";
let results: SearchResponse["results"] = [];
let offset = 0;
let page = 1;
let hasMore = false;
let searched = false;
let loading = false;
let errorMessage = "";

let activeController: AbortController | null = null;

function normalizeOffset(value: number): number {
	if (!Number.isFinite(value)) {
		return 0;
	}
	const clamped = Math.min(MAX_OFFSET, Math.max(0, Math.trunc(value)));
	return clamped - (clamped % PAGE_SIZE);
}

function syncUrl(): void {
	const params = new URLSearchParams();
	if (submittedQuery) {
		params.set("q", submittedQuery);
		if (offset > 0) {
			params.set("offset", String(offset));
		}
	}
	const searchString = params.toString();
	const nextUrl = `${window.location.pathname}${searchString ? `?${searchString}` : ""}${window.location.hash}`;
	const currentState =
		window.history.state && typeof window.history.state === "object"
			? window.history.state
			: {};
	window.history.replaceState(
		{
			...currentState,
			url: nextUrl,
			random: Math.random(),
			source: "swup",
		},
		"",
		nextUrl,
	);
}

async function runSearch(
	rawQuery: string,
	targetOffset: number,
): Promise<void> {
	const trimmedQuery = rawQuery.trim().slice(0, MAX_QUERY_LENGTH);
	const normalizedTargetOffset = normalizeOffset(targetOffset);
	activeController?.abort();

	if (!trimmedQuery) {
		activeController = null;
		submittedQuery = "";
		results = [];
		offset = 0;
		page = 1;
		hasMore = false;
		searched = false;
		loading = false;
		errorMessage = "";
		syncUrl();
		return;
	}

	const controller = new AbortController();
	activeController = controller;
	submittedQuery = trimmedQuery;
	loading = true;
	errorMessage = "";

	try {
		const params = new URLSearchParams({
			q: trimmedQuery,
			limit: String(PAGE_SIZE),
			offset: String(normalizedTargetOffset),
		});
		const response = await fetch(`${url("/api/search")}?${params.toString()}`, {
			signal: controller.signal,
			headers: { Accept: "application/json" },
		});
		if (!response.ok) {
			throw new Error(`Search request failed with status ${response.status}`);
		}
		const data = (await response.json()) as SearchResponse;
		if (controller.signal.aborted) {
			return;
		}

		results = data.results;
		offset = normalizeOffset(data.offset);
		page = Math.floor(offset / PAGE_SIZE) + 1;
		hasMore = data.hasMore;
		inputQuery = data.query;
		searched = true;
		syncUrl();
	} catch (error) {
		if (controller.signal.aborted) {
			return;
		}
		console.error("Search error:", error);
		results = [];
		offset = 0;
		page = 1;
		hasMore = false;
		searched = true;
		errorMessage = "Search is unavailable right now.";
		syncUrl();
	} finally {
		if (activeController === controller) {
			activeController = null;
			loading = false;
		}
	}
}

function handleSubmit(): void {
	runSearch(inputQuery, 0);
}

function getResultUrl(itemUrl: string): string {
	const params = new URLSearchParams();
	if (submittedQuery) {
		params.set("highlight", submittedQuery);
	}
	const queryString = params.toString();
	return queryString ? `${itemUrl}?${queryString}` : itemUrl;
}

function goToOffset(targetOffset: number): void {
	const nextOffset = normalizeOffset(targetOffset);
	if (loading || nextOffset === offset || (nextOffset > offset && !hasMore)) {
		return;
	}
	runSearch(submittedQuery, nextOffset);
	window.scrollTo({ top: 0, behavior: "smooth" });
}

onMount(() => {
	const params = new URLSearchParams(window.location.search);
	const query = (params.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);
	const offsetParam = Number.parseInt(params.get("offset") ?? "0", 10);
	if (query) {
		inputQuery = query;
		runSearch(query, normalizeOffset(offsetParam));
	}
	return () => {
		activeController?.abort();
	};
});
</script>

<div class="card-base px-5 pb-6 pt-6 md:px-8">
	<form class="flex flex-col gap-2 sm:flex-row" on:submit|preventDefault={handleSubmit}>
		<div class="relative flex-1">
			<Icon icon="material-symbols:search" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[1.25rem] text-black/30 transition dark:text-white/30"></Icon>
			<input
				bind:value={inputQuery}
				maxlength="200"
				placeholder={i18n(I18nKey.search)}
				aria-label={i18n(I18nKey.search)}
				class="h-11 w-full rounded-xl bg-black/[0.04] pl-10 pr-4 text-sm text-black/70 outline-0 transition hover:bg-black/[0.06] focus:bg-black/[0.06] dark:bg-white/5 dark:text-white/70 dark:hover:bg-white/10 dark:focus:bg-white/10"
			>
		</div>
		<button
			type="submit"
			disabled={loading}
			class="btn-regular h-11 gap-2 rounded-xl px-5 font-bold transition disabled:pointer-events-none disabled:opacity-60"
		>
			<Icon icon="material-symbols:search" class="text-[1.25rem]"></Icon>
			<span>{i18n(I18nKey.search)}</span>
		</button>
	</form>

	<div aria-live="polite">
	{#if errorMessage}
		<div class="py-8 text-center text-sm text-50">{errorMessage}</div>
	{:else if loading && !searched}
		<div class="py-8 text-center text-sm text-50">Searching...</div>
	{:else if !searched}
		<div class="py-8 text-center text-sm text-50">
			Are you looking for something?
		</div>
	{:else if searched}
		<div class="mt-5 flex flex-wrap items-center justify-between gap-2 text-sm text-50">
			<span>Results for "{submittedQuery}"</span>
			<span>Page {page}</span>
		</div>

		{#if results.length === 0}
			<div class="py-10 text-center text-50">
				{loading
					? "Searching..."
					: offset > 0
						? "No more results."
						: `No results found for "${submittedQuery}".`}
			</div>
		{:else}
			<div class="search-highlight mt-4 flex flex-col gap-2.5">
				{#each results as item (item.url)}
					<a
						href={getResultUrl(item.url)}
						class="group flex items-start gap-4 rounded-xl border border-[var(--line-divider)] px-4 py-3 transition hover:border-[var(--primary)] hover:bg-[var(--btn-plain-bg-hover)] active:bg-[var(--btn-plain-bg-active)]"
					>
						<div class="min-w-0 flex-1">
							<div class="text-lg font-bold text-90 transition group-hover:text-[var(--primary)]">
								{@html item.titleHtml}
							</div>
							<div class="mt-1 text-sm leading-relaxed text-75">
								{@html item.excerptHtml}
							</div>
						</div>
						<div class="shrink-0 pt-1 text-xs font-medium whitespace-nowrap text-50">
							{item.matchCount} {item.matchCount === 1 ? "match" : "matches"}
						</div>
					</a>
				{/each}
			</div>

			{#if offset > 0 || hasMore}
				<nav aria-label="Search pagination" class="mt-6 flex items-center justify-center gap-3">
					<button
						type="button"
						aria-label="Previous page"
						disabled={loading || offset <= 0}
						on:click={() => goToOffset(offset - PAGE_SIZE)}
						class="btn-plain h-9 w-9 rounded-lg disabled:pointer-events-none disabled:opacity-30"
					>
						<Icon icon="material-symbols:chevron-left-rounded" class="text-[1.5rem]"></Icon>
					</button>

					<span class="min-w-16 text-center text-sm font-medium text-50">
						Page {page}
					</span>

					<button
						type="button"
						aria-label="Next page"
						disabled={loading || !hasMore}
						on:click={() => goToOffset(offset + PAGE_SIZE)}
						class="btn-plain h-9 w-9 rounded-lg disabled:pointer-events-none disabled:opacity-30"
					>
						<Icon icon="material-symbols:chevron-right-rounded" class="text-[1.5rem]"></Icon>
					</button>
				</nav>
			{/if}
		{/if}
	{/if}
	</div>
</div>

<style>
	input:focus {
		outline: 0;
	}
</style>
