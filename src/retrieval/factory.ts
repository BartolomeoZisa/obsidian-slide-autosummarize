/** Registry of search methods. */
import type { RetryInfo } from "../llm/types";
import { CombinedRetriever, NamedRetriever } from "./combined";
import { AskLlm, ContentsRetriever } from "./contents";
import { EmbeddingRetriever, IndexStore } from "./embedding";
import { GeminiEmbedder } from "./gemini-embedder";
import { KeywordRetriever } from "./keyword";
import type { Reference, Retriever } from "./types";

export type SearchMethod = "keyword" | "contents" | "gemini-embedding";

const METHOD_NAMES: Record<SearchMethod, string> = {
	keyword: "Keyword search",
	contents: "Table-of-contents search",
	"gemini-embedding": "Embedding search",
};

export interface RetrieverOptions {
	geminiApiKey: string;
	maxRetries: number;
	store: IndexStore;
	askLlm: AskLlm;
	onProgress?: (label: string) => void;
	/** A method failed; the remaining ones (or keywords) carry on. */
	onFailed: (name: string, reason: string) => void;
}

/** Any combination of methods; keywords when none is given or left. */
export async function createSearch(
	methods: SearchMethod[],
	refs: Reference[],
	opts: RetrieverOptions,
): Promise<Retriever> {
	const active: NamedRetriever[] = [];
	for (const method of methods) {
		const name = METHOD_NAMES[method];
		try {
			active.push({ name, retriever: await createRetriever(method, refs, opts) });
		} catch (e) {
			opts.onFailed(name, e instanceof Error ? e.message : String(e));
		}
	}
	return new CombinedRetriever(active, new KeywordRetriever(refs), opts.onFailed);
}

async function createRetriever(
	method: SearchMethod,
	refs: Reference[],
	opts: RetrieverOptions,
): Promise<Retriever> {
	switch (method) {
		case "keyword":
			return new KeywordRetriever(refs);
		case "gemini-embedding": {
			const onRetry = (r: RetryInfo) =>
				opts.onProgress?.(
					`Embedding hit ${r.reason} — retry ${r.retry}/${r.maxRetries} in ${Math.max(1, Math.round(r.waitMs / 1000))}s…`,
				);
			const embedder = new GeminiEmbedder(opts.geminiApiKey, opts.maxRetries, onRetry);
			return EmbeddingRetriever.create(refs, embedder, opts.store, opts.onProgress);
		}
		case "contents":
			return new ContentsRetriever(refs, opts.askLlm);
	}
}
