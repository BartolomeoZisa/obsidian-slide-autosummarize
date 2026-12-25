/**
 * Runs several searches and merges their rankings (reciprocal rank fusion).
 * Only positions are compared, because the scores of different methods are on
 * unrelated scales. A page ranked well by several methods rises to the top.
 */
import type { SlideContent } from "../llm/types";
import type { Passage, Retriever } from "./types";

/** Pages taken from each method. */
const TOP_PAGES = 5;
/** Usual constant: keeps a single first place from outweighing agreement. */
const RANK_OFFSET = 60;

export interface NamedRetriever {
	name: string;
	retriever: Retriever;
}

export class CombinedRetriever implements Retriever {
	/** A method that fails is dropped, and the others finish the deck. */
	constructor(
		private active: NamedRetriever[],
		private readonly fallback: Retriever,
		private readonly onFailed: (name: string, reason: string) => void,
	) {}

	async rank(batch: SlideContent[], deck: SlideContent[]): Promise<Passage[]> {
		// Kept in the order of the methods, so that ties always resolve alike.
		const results = await Promise.all(
			this.active.map(async (method) => {
				try {
					return { method, ranking: await method.retriever.rank(batch, deck) };
				} catch (e) {
					this.onFailed(method.name, e instanceof Error ? e.message : String(e));
					return null;
				}
			}),
		);
		const working = results.filter((r) => r !== null);
		this.active = working.map((r) => r.method);
		if (this.rulesOut(batch)) return [];
		const rankings = working.map((r) => r.ranking);
		if (rankings.length === 0) return this.fallback.rank(batch, deck);
		if (rankings.length === 1) return rankings[0];
		const merged = new Map<string, { score: number; passages: Passage[] }>();
		for (const ranking of rankings) {
			topPages(ranking).forEach(([key, passages], position) => {
				const page = merged.get(key) ?? { score: 0, passages: [] };
				page.score += 1 / (RANK_OFFSET + position + 1);
				// Methods return a page whole or in parts: keep the fuller version.
				if (textLength(passages) > textLength(page.passages)) {
					page.passages = passages;
				}
				merged.set(key, page);
			});
		}
		return [...merged.values()]
			.sort((a, b) => b.score - a.score)
			.flatMap((p) => p.passages);
	}

	rulesOut(batch: SlideContent[]): boolean {
		return this.active.some((m) => m.retriever.rulesOut?.(batch));
	}
}

/** The best pages of a ranking, each with its passages, best first. */
function topPages(ranking: Passage[]): [string, Passage[]][] {
	const pages = new Map<string, Passage[]>();
	for (const p of ranking) {
		const key = `${p.ref}:${p.page}`;
		const passages = pages.get(key);
		if (passages) passages.push(p);
		else pages.set(key, [p]);
	}
	return [...pages].slice(0, TOP_PAGES);
}

function textLength(passages: Passage[]): number {
	return passages.reduce((sum, p) => sum + p.text.length, 0);
}
