/**
 * Embedding search: every reference page is embedded once as an image, so
 * diagrams and formulas count as much as words. The index is saved while it is
 * built, so an interrupted run (e.g. a daily quota) resumes where it stopped.
 */
import { bytesToBase64, renderPdfPages } from "../pdf";
import type { SlideContent } from "../llm/types";
import type { Passage, Reference, Retriever } from "./types";

export type EmbedInput =
	| { kind: "text"; text: string }
	| { kind: "image"; mimeType: string; base64: string };

/** Turns inputs into unit-length vectors, one per input, in order. */
export interface Embedder {
	/** Identifies model and vector size; a saved index of another id is discarded. */
	readonly id: string;
	readonly maxBatch: number;
	embed(inputs: EmbedInput[]): Promise<number[][]>;
}

/** Where indexes are kept between runs, one entry per reference path. */
export interface IndexStore {
	load(path: string): Promise<string | null>;
	save(path: string, data: string): Promise<void>;
}

interface SavedIndex {
	embedder: string;
	version: string;
	/** Page number → base64 of the Float32 vector. */
	pages: Record<string, string>;
}

/** 1.5 ≈ 108 dpi: body text of a book page stays legible. */
const PAGE_RENDER_SCALE = 1.5;
const TOP_PAGES = 5;
/**
 * Pages with less text than this share of the document's typical page (titles,
 * blanks) are skipped: they resemble everything a little, and have nothing to
 * pass on to the LLM. Relative, so that slide handouts are not skipped whole.
 */
const MIN_PAGE_SHARE = 0.2;
/**
 * How much of the deck's average slide to subtract: 0 = none, 1 = all.
 * Off: once near-empty pages were skipped, it did not help in the benchmark.
 */
const DECK_WEIGHT = 0;
const SAVE_EVERY_BATCHES = 5;

interface EmbeddedPage {
	passage: Passage;
	vector: Float32Array;
}

export class EmbeddingRetriever implements Retriever {
	private deck?: { slides: SlideContent[]; queries: Map<SlideContent, number[]> };

	private constructor(
		private readonly embedder: Embedder,
		private readonly pages: EmbeddedPage[],
		private readonly deckWeight: number,
	) {}

	static async create(
		refs: Reference[],
		embedder: Embedder,
		store: IndexStore,
		onProgress?: (label: string) => void,
		deckWeight = DECK_WEIGHT,
	): Promise<EmbeddingRetriever> {
		const pages: EmbeddedPage[] = [];
		for (const [i, ref] of refs.entries()) {
			const vectors = await indexReference(ref, embedder, store, onProgress);
			const lengths = ref.pages.map((p) => p.text.length).sort((a, b) => a - b);
			const minLength = Math.max(1, lengths[lengths.length >> 1] * MIN_PAGE_SHARE);
			for (const { page, text } of ref.pages) {
				const vector = vectors.get(page);
				if (vector && text.length >= minLength) pages.push({ passage: { ref: i + 1, page, text }, vector });
			}
		}
		return new EmbeddingRetriever(embedder, pages, deckWeight);
	}

	/** Each slide searches on its own; a page counts by its best slide. */
	async rank(batch: SlideContent[], deck: SlideContent[]): Promise<Passage[]> {
		if (this.deck?.slides !== deck) {
			this.deck = { slides: deck, queries: await this.embedDeck(deck) };
		}
		const { queries } = this.deck;
		const vectors = batch.flatMap((s) => {
			const v = queries.get(s);
			return v ? [v] : [];
		});
		if (vectors.length === 0) return [];
		return this.pages
			.map((p) => ({
				passage: p.passage,
				score: Math.max(...vectors.map((v) => dot(v, p.vector))),
			}))
			.sort((a, b) => b.score - a.score)
			.slice(0, TOP_PAGES)
			.map((s) => s.passage);
	}

	/**
	 * Slide vectors minus (part of) the deck's average slide. Without this, a
	 * page resembling the lecture as a whole is found for every single slide.
	 */
	private async embedDeck(
		deck: SlideContent[],
	): Promise<Map<SlideContent, number[]>> {
		const slides: SlideContent[] = [];
		const inputs: EmbedInput[] = [];
		for (const s of deck) {
			const query = slideQuery(s);
			if (!query) continue;
			slides.push(s);
			inputs.push(query);
		}
		const vectors: number[][] = [];
		for (let i = 0; i < inputs.length; i += this.embedder.maxBatch) {
			vectors.push(
				...(await this.embedder.embed(inputs.slice(i, i + this.embedder.maxBatch))),
			);
		}
		if (vectors.length === 0) return new Map();
		const mean = vectors[0].map(
			(_, i) => vectors.reduce((sum, v) => sum + v[i], 0) / vectors.length,
		);
		return new Map(
			slides.map((s, i) => [
				s,
				vectors[i].map((x, j) => x - this.deckWeight * mean[j]),
			]),
		);
	}
}

function slideQuery(slide: SlideContent): EmbedInput | null {
	if (slide.imageBase64) {
		return {
			kind: "image",
			mimeType: slide.imageMimeType ?? "image/png",
			base64: slide.imageBase64,
		};
	}
	return slide.text.trim() ? { kind: "text", text: slide.text } : null;
}

async function indexReference(
	ref: Reference,
	embedder: Embedder,
	store: IndexStore,
	onProgress?: (label: string) => void,
): Promise<Map<number, Float32Array>> {
	const saved = await loadSaved(ref, embedder, store);
	const missing = ref.pages.map((p) => p.page).filter((n) => !saved.pages[n]);
	if (missing.length > 0) {
		const total = ref.pages.length;
		let done = total - missing.length;
		let batches = 0;
		let queue: { page: number; input: EmbedInput }[] = [];
		const flush = async () => {
			if (queue.length === 0) return;
			const batch = queue;
			queue = [];
			const vectors = await embedder.embed(batch.map((q) => q.input));
			batch.forEach((q, i) => {
				saved.pages[q.page] = encodeVector(vectors[i]);
			});
			done += batch.length;
			onProgress?.(`Indexing ${ref.basename} (${done}/${total})`);
			if (++batches % SAVE_EVERY_BATCHES === 0) {
				await store.save(ref.path, JSON.stringify(saved));
			}
		};
		onProgress?.(`Indexing ${ref.basename} (${done}/${total})`);
		try {
			await renderPdfPages(
				await ref.readBytes(),
				missing,
				PAGE_RENDER_SCALE,
				async (page, png) => {
					queue.push({
						page,
						input: { kind: "image", mimeType: "image/png", base64: bytesToBase64(png) },
					});
					if (queue.length >= embedder.maxBatch) await flush();
				},
			);
			await flush();
		} finally {
			await store.save(ref.path, JSON.stringify(saved));
		}
	}
	return new Map(
		Object.entries(saved.pages).map(([n, v]) => [Number(n), decodeVector(v)]),
	);
}

async function loadSaved(
	ref: Reference,
	embedder: Embedder,
	store: IndexStore,
): Promise<SavedIndex> {
	const raw = await store.load(ref.path);
	if (raw) {
		try {
			const saved = JSON.parse(raw) as SavedIndex;
			if (saved.embedder === embedder.id && saved.version === ref.version) {
				return saved;
			}
		} catch (e) {
			console.warn(`slide-autosummarize: rebuilding damaged index of ${ref.path}`, e);
		}
	}
	return { embedder: embedder.id, version: ref.version, pages: {} };
}

function encodeVector(v: number[]): string {
	return bytesToBase64(new Uint8Array(Float32Array.from(v).buffer));
}

function decodeVector(s: string): Float32Array {
	return new Float32Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
	return sum;
}
