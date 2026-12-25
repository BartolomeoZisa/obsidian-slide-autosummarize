/** Keyword search (BM25). Runs locally, needs no index on disk and no API. */
import type { SlideContent } from "../llm/types";
import { withoutRepeatedText } from "./repeated-text";
import type { Passage, Reference, Retriever } from "./types";

const PASSAGE_CHARS = 1200;
/** Passages scoring below this fraction of the best match are noise. */
const MIN_RELATIVE_SCORE = 0.2;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

interface IndexedPassage {
	passage: Passage;
	termCounts: Map<string, number>;
	length: number;
}

export class KeywordRetriever implements Retriever {
	private readonly passages: IndexedPassage[] = [];
	private readonly docFreq = new Map<string, number>();
	private readonly avgLength: number;

	constructor(refs: Reference[]) {
		let totalLength = 0;
		refs.forEach((r, i) => {
			for (const { page, text } of r.pages) {
				for (const piece of splitPassages(text)) {
					const terms = tokenize(piece);
					if (terms.length === 0) continue;
					const termCounts = new Map<string, number>();
					for (const t of terms) termCounts.set(t, (termCounts.get(t) ?? 0) + 1);
					for (const t of termCounts.keys()) {
						this.docFreq.set(t, (this.docFreq.get(t) ?? 0) + 1);
					}
					totalLength += terms.length;
					this.passages.push({
						passage: { ref: i + 1, page, text: piece },
						termCounts,
						length: terms.length,
					});
				}
			}
		});
		this.avgLength = this.passages.length ? totalLength / this.passages.length : 0;
	}

	rank(batch: SlideContent[], deck: SlideContent[]): Promise<Passage[]> {
		const cleaned = withoutRepeatedText(deck.map((s) => s.text));
		const query = batch.map((s) => cleaned[deck.indexOf(s)] ?? s.text);
		const terms = new Set(tokenize(query.join("\n")));
		const scored = this.passages
			.map((p) => ({ passage: p.passage, score: this.score(p, terms) }))
			.filter((s) => s.score > 0)
			.sort((a, b) => b.score - a.score);
		return Promise.resolve(
			scored
				.filter((s) => s.score >= scored[0].score * MIN_RELATIVE_SCORE)
				.map((s) => s.passage),
		);
	}

	private score(p: IndexedPassage, terms: ReadonlySet<string>): number {
		const total = this.passages.length;
		let score = 0;
		for (const t of terms) {
			const tf = p.termCounts.get(t);
			if (!tf) continue;
			const df = this.docFreq.get(t) ?? 0;
			const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
			const norm = BM25_K1 * (1 - BM25_B + (BM25_B * p.length) / this.avgLength);
			score += (idf * tf * (BM25_K1 + 1)) / (tf + norm);
		}
		return score;
	}
}

/** Lower-cased words; single characters carry no signal. */
function tokenize(text: string): string[] {
	const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu);
	return (words ?? []).filter((w) => w.length > 1);
}

/** Split a page into passages, preferring to break at whitespace. */
function splitPassages(text: string): string[] {
	const out: string[] = [];
	let rest = text.trim();
	while (rest.length > PASSAGE_CHARS) {
		const space = rest.lastIndexOf(" ", PASSAGE_CHARS);
		const cut = space > PASSAGE_CHARS / 2 ? space : PASSAGE_CHARS;
		out.push(rest.slice(0, cut).trim());
		rest = rest.slice(cut).trim();
	}
	if (rest) out.push(rest);
	return out;
}
