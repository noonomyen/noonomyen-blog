import { describe, expect, it } from "bun:test";
import {
	decodeHtmlEntities,
	extractDocumentFromHtml,
	normalizeSearchText,
} from "../scripts/build-search-index";

describe("build-search-index helpers", () => {
	it("decodes named and numeric HTML entities once", () => {
		expect(
			decodeHtmlEntities(
				"A &amp; B &lt;tag&gt; &quot;x&quot; &#39;y&#39; &#x26; &#38; &nbsp;",
			),
		).toBe("A & B <tag> \"x\" 'y' & &  ");
		expect(decodeHtmlEntities("&amp;lt;")).toBe("&lt;");
	});

	it("leaves invalid or unknown entities untouched", () => {
		expect(decodeHtmlEntities("&#x110000; &#xD800; &unknown;")).toBe(
			"&#x110000; &#xD800; &unknown;",
		);
	});

	it("normalizes searchable text with Unicode case folding", () => {
		expect(normalizeSearchText("  ÄÖÜ  Guide\tÄÖÜ ")).toBe("äöü guide äöü");
	});

	it("extracts metadata and decoded body while skipping ignored nodes", async () => {
		const html = `
			<div
				data-search-document
				data-search-title="A &amp; B"
				data-search-description="Desc &quot;x&quot;"
				data-search-tags="[&quot;Tag &amp; One&quot;]"
				data-search-category="Cat"
			></div>
			<div data-search-body>
				<h2>Heading <span class="anchor-icon">#</span></h2>
				<p>Hello &amp; &lt;world&gt; <span class="katex">x+y</span></p>
				<pre><code>flag{a &lt; b}</code></pre>
				<script>ignored()</script>
				<p data-search-ignore>hidden</p>
			</div>
		`;

		const document = await extractDocumentFromHtml(html, "/posts/example");
		expect(document).not.toBeNull();
		expect(document?.url).toBe("/posts/example");
		expect(document?.title).toBe("A & B");
		expect(document?.description).toBe('Desc "x"');
		expect(document?.tags).toEqual(["Tag & One"]);
		expect(document?.category).toBe("Cat");
		expect(document?.content).toContain("Heading");
		expect(document?.content).toContain("Hello & <world>");
		expect(document?.content).toContain("flag{a < b}");
		expect(document?.content).not.toContain("x+y");
		expect(document?.content).not.toContain("ignored()");
		expect(document?.content).not.toContain("hidden");
	});

	it("returns null when metadata is missing", async () => {
		const document = await extractDocumentFromHtml(
			"<div data-search-body><p>Body</p></div>",
			"/posts/missing",
		);
		expect(document).toBeNull();
	});
});
