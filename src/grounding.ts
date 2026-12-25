/**
 * Grounding in reference PDFs (textbook, lecture script, papers…): finds the
 * references of a deck, picks the passages sent with each batch of slides, and
 * turns the LLM's citations into page links. Only relevant passages are sent,
 * so whole textbooks work with every provider. Searching is in src/retrieval/.
 */
import { TAbstractFile, TFile, TFolder, Vault, normalizePath } from "obsidian";
import { extractPdfSlides } from "./pdf";
import type { SlideContent } from "./llm/types";
import {
	RetrieverOptions,
	SearchMethod,
	createSearch,
} from "./retrieval/factory";
import { buildSections } from "./retrieval/contents";
import type { Passage, Reference, Retriever } from "./retrieval/types";

/** A passage cut shorter than this is not worth sending. */
const MIN_PASSAGE_CHARS = 300;

type ReferenceText = Pick<Reference, "pages" | "sections">;

/** Extracted text per reference, reused across runs until the file changes. */
const textCache = new Map<
	string,
	{ mtime: number; size: number } & ReferenceText
>();

/** One vault path (PDF or folder) per line. */
export function parseGroundingPaths(raw: string): string[] {
	const paths = raw
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l.length > 0)
		.map((l) => normalizePath(l));
	return [...new Set(paths)];
}

/** True for a listed reference, or anything inside a reference folder. */
export function isGroundingPath(
	raw: string,
	folderName: string,
	path: string,
): boolean {
	const folders = path.split("/").slice(0, -1);
	return (
		folders.some((f) => sameName(f, folderName)) ||
		parseGroundingPaths(raw).some(
			(p) => path === p || path.startsWith(`${p}/`),
		)
	);
}

function sameName(a: string, b: string): boolean {
	return a.toLowerCase() === b.trim().toLowerCase();
}

/** PDFs at or below an entry; only the configured folders are ever listed. */
function pdfsUnder(entry: TAbstractFile | null): TFile[] {
	if (entry instanceof TFile) {
		return entry.extension.toLowerCase() === "pdf" ? [entry] : [];
	}
	return entry instanceof TFolder ? entry.children.flatMap(pdfsUnder) : [];
}

/**
 * The subject's own books: the closest reference folder, looking next to the
 * deck first and then in each parent folder.
 */
export function subjectReferences(deck: TFile, folderName: string): TFile[] {
	for (let dir = deck.parent; dir; dir = dir.parent) {
		const folder = dir.children.find(
			(c) => c instanceof TFolder && sameName(c.name, folderName),
		);
		if (folder) return pdfsUnder(folder);
	}
	return [];
}

/** Subject books plus the ones listed for every deck, minus the deck itself. */
export function resolveReferences(
	vault: Vault,
	raw: string,
	folderName: string,
	deck: TFile,
): TFile[] {
	const found = new Map<string, TFile>();
	for (const f of subjectReferences(deck, folderName)) found.set(f.path, f);
	for (const p of parseGroundingPaths(raw)) {
		const pdfs = pdfsUnder(vault.getAbstractFileByPath(p));
		if (pdfs.length === 0) {
			throw new Error(`Reference books: no PDF found at "${p}" in the vault. Check “Books for all subjects” in the settings.`);
		}
		for (const f of pdfs) found.set(f.path, f);
	}
	found.delete(deck.path);
	return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}

async function readReference(
	vault: Vault,
	file: TFile,
	onProgress?: (label: string) => void,
): Promise<ReferenceText> {
	const { mtime, size } = file.stat;
	const cached = textCache.get(file.path);
	if (cached && cached.mtime === mtime && cached.size === size) {
		return cached;
	}
	let text: ReferenceText;
	try {
		const extracted = await extractPdfSlides(await vault.readBinary(file), {
			renderImages: false,
			structure: true,
			onProgress: (done, total) =>
				onProgress?.(`Reading reference ${file.basename} (${done}/${total})`),
		});
		text = {
			pages: extracted.pages.map((p) => ({ page: p.pageNumber, text: p.text })),
			sections: buildSections(
				extracted.outline,
				extracted.pages.map((p) => p.lines ?? []),
			),
		};
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		throw new Error(`Could not read reference PDF "${file.path}": ${msg}`);
	}
	textCache.set(file.path, { mtime, size, ...text });
	return text;
}

/** References of one deck, searchable. */
export class Grounding {
	private constructor(
		/** files[i] is cited as R(i+1). */
		readonly files: Reference[],
		private readonly retriever: Retriever,
	) {}

	/** Returns null when there are no reference PDFs for this deck. */
	static async load(
		vault: Vault,
		deck: TFile,
		opts: GroundingOptions,
	): Promise<Grounding | null> {
		const files = resolveReferences(vault, opts.paths, opts.folderName, deck);
		if (files.length === 0) return null;
		const refs: Reference[] = [];
		for (const f of files) {
			const { pages, sections } = await readReference(vault, f, opts.onProgress);
			if (!pages.some((p) => p.text)) {
				console.warn(
					`slide-autosummarize: reference ${f.path} has no extractable text, skipping`,
				);
				continue;
			}
			refs.push({
				path: f.path,
				basename: f.basename,
				version: `${f.stat.mtime}-${f.stat.size}`,
				pages,
				sections,
				readBytes: () => vault.readBinary(f),
			});
		}
		if (refs.length === 0) {
			throw new Error(
				"The reference books contain no readable text (scanned?). Run OCR on them first, or turn off “Use reference books”.",
			);
		}
		return new Grounding(refs, await createSearch(opts.methods, refs, opts));
	}

	/** Best passages for these slides within the budget, in reading order. */
	async passagesFor(
		batch: SlideContent[],
		deck: SlideContent[],
		budgetChars: number,
	): Promise<Passage[]> {
		return selectPassages(await this.retriever.rank(batch, deck), budgetChars);
	}

	/** After passagesFor(): whether the books are known not to cover these slides. */
	rulesOut(batch: SlideContent[]): boolean {
		return this.retriever.rulesOut?.(batch) ?? false;
	}
}

export interface GroundingOptions extends RetrieverOptions {
	/** Vault paths used for every deck, one per line. */
	paths: string;
	folderName: string;
	methods: SearchMethod[];
}

/** Fill the budget best-first, then restore reading order. */
export function selectPassages(ranked: Passage[], budgetChars: number): Passage[] {
	const picked: Passage[] = [];
	let left = budgetChars;
	for (const p of ranked) {
		if (p.text.length > left) {
			if (left >= MIN_PASSAGE_CHARS) picked.push({ ...p, text: p.text.slice(0, left) });
			break;
		}
		picked.push(p);
		left -= p.text.length;
	}
	// Array sort is stable, so passages of one page keep their score order.
	return picked.sort((a, b) => a.ref - b.ref || a.page - b.page);
}

/** Key for a page the LLM was actually shown. */
export function citationKey(ref: number, page: number): string {
	return `${ref}:${page}`;
}

// Models also shorten "[R1 p.12; R1 p.13]" to "[R1 p.12, p.13]", "[R1 p.12, 13]"
// or "[R1 pp.12-13]".
const PAGES = String.raw`pp?\.?\s*\d+(?:\s*[-–]\s*\d+)?`;
const NEXT = String.raw`(?:R\d+[\s,]+)?(?:pp?\.?\s*)?\d+(?:\s*[-–]\s*\d+)?`;
const CITATION_GROUP = new RegExp(
	String.raw`[ \t]*\[(R\d+[\s,]+${PAGES}(?:\s*(?:[;,&]|and)\s*${NEXT})*)\]`,
	"g",
);

/** The pages in a citation; one without its own "R1" belongs to the last one. */
function citedPages(group: string): { ref: number; page: number }[] {
	const cited: { ref: number; page: number }[] = [];
	let ref = 0;
	for (const m of group.matchAll(/R(\d+)|(\d+)(?:\s*[-–]\s*(\d+))?/g)) {
		if (m[1]) {
			ref = Number(m[1]);
			continue;
		}
		const first = Number(m[2]);
		// Capped, so that a nonsense range cannot run away.
		const last = Math.min(Number(m[3] ?? first), first + 20);
		for (let page = first; page <= last; page++) cited.push({ ref, page });
	}
	return cited;
}

/**
 * Turn "[R1 p.12]" markers into Obsidian links to that PDF page. Citations of
 * pages that were never sent to the LLM are made up, so they are removed.
 */
export function linkCitations(
	markdown: string,
	files: Pick<Reference, "path" | "basename">[],
	shown: ReadonlySet<string>,
): string {
	return markdown
		.split("\n")
		.map((line) => {
			// An unescaped "|" would split the cell when inside a table row.
			const pipe = line.trimStart().startsWith("|") ? "\\|" : "|";
			return line.replace(CITATION_GROUP, (_match, group: string) => {
				const links: string[] = [];
				for (const { ref, page } of citedPages(group)) {
					const file = files[ref - 1];
					if (!file || !shown.has(citationKey(ref, page))) continue;
					const label = `${file.basename}, p. ${page}`;
					links.push(
						/[[\]|#^]/.test(file.path)
							? label
							: `[[${file.path}#page=${page}${pipe}${label}]]`,
					);
				}
				return links.length > 0 ? ` (${links.join("; ")})` : "";
			});
		})
		.join("\n");
}
