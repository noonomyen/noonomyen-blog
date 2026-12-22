export interface SearchResultItem {
	url: string;
	title: string;
	titleHtml: string;
	excerptHtml: string;
	matchCount: number;
}

export interface SearchResponse {
	query: string;
	offset: number;
	limit: number;
	hasMore: boolean;
	results: SearchResultItem[];
}
