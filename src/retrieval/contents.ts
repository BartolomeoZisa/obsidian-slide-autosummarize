/**
 * Table-of-contents search: the LLM reads the books' section titles and the
 * whole deck once, and says which sections cover each slide.
 */
import type { SlideContent } from "../llm/types";
import type { PdfLine, PdfOutlineEntry } from "../pdf";
import type { Passage, Reference, Retriever, Section } from "./types";

/** Sends slides (text only) with instructions to the user's LLM. */
export type AskLlm = (
	system: string,
	instructions: string,
	slides: SlideContent[],
) => Promise<string>;

/** Long sections are cut: their first pages say what they are about. */
const MAX_SECTION_PAGES = 4;
const MAX_CHOICES = 3;
/** Enough for several textbooks (about 25k tokens). */
const MAX_CONTENTS_CHARS = 100_000;
/** Headings are set at least this much larger than the body text. */
const HEADING_SCALE = 1.12;

const SYSTEM =
	"You are a librarian who knows which textbook section explains what a lecture slide is about.";

export class ContentsRetriever implements Retriever {
	private readonly sections: (Section & { ref: number })[];
	/** Slides for which the LLM explicitly chose no section. */
	private readonly uncovered = new Set<number>();
	/** False when a book or part of its contents is missing from the list. */
	private listComplete: boolean;
	private answer?: { deck: SlideContent[]; choices: Promise<Map<number, number[]>> };

	constructor(
		private readonly refs: Reference[],
		private readonly ask: AskLlm,
	) {
		this.sections = refs.flatMap((r, i) =>
			r.sections.map((s) => ({ ...s, ref: i + 1 })),
		);
		this.listComplete = refs.every((r) => r.sections.length > 0);
		if (this.sections.length === 0) {
			throw new Error("The reference PDFs have no table of contents or recognizable headings.");
		}
	}

	async rank(batch: SlideContent[], deck: SlideContent[]): Promise<Passage[]> {
		if (this.answer?.deck !== deck) {
			this.answer = { deck, choices: this.chooseSections(deck) };
		}
		const choices = await this.answer.choices;
		const pages = new Map<string, { passage: Passage; score: number }>();
		for (const slide of batch) {
			(choices.get(slide.pageNumber) ?? []).forEach((index, position) => {
				const { ref, page: first, endPage } = this.sections[index];
				const last = Math.min(endPage, first + MAX_SECTION_PAGES - 1);
				for (let page = first; page <= last; page++) {
					const text = this.refs[ref - 1].pages[page - 1]?.text;
					if (!text) continue;
					const key = `${ref}:${page}`;
					const hit = pages.get(key) ?? { passage: { ref, page, text }, score: 0 };
					// The page where the next section begins holds only the tail.
					const share = page === endPage && page > first ? 0.5 : 1;
					hit.score += share / (position + 1);
					pages.set(key, hit);
				}
			});
		}
		return [...pages.values()]
			.sort((a, b) => b.score - a.score)
			.map((h) => h.passage);
	}

	rulesOut(batch: SlideContent[]): boolean {
		return this.listComplete && batch.every((s) => this.uncovered.has(s.pageNumber));
	}

	private async chooseSections(deck: SlideContent[]): Promise<Map<number, number[]>> {
		const reply = await this.ask(
			SYSTEM,
			this.instructions(),
			deck.map(({ pageNumber, text }) => ({ pageNumber, text })),
		);
		const choices = new Map<number, number[]>();
		this.uncovered.clear();
		for (const m of reply.matchAll(/^\W*SLIDE\s+(\d+)\W*:(.*)$/gim)) {
			const picked = (m[2].match(/\d+/g) ?? [])
				.map(Number)
				.filter((n) => n < this.sections.length);
			if (/^\W*none\W*$/i.test(m[2])) this.uncovered.add(Number(m[1]));
			choices.set(Number(m[1]), [...new Set(picked)].slice(0, MAX_CHOICES));
		}
		if (choices.size === 0) {
			throw new Error("The LLM did not answer the table-of-contents question in the expected format.");
		}
		return choices;
	}

	private instructions(): string {
		const lines: string[] = [];
		let used = 0;
		let ref = 0;
		for (const [i, s] of this.sections.entries()) {
			if (s.ref !== ref) {
				ref = s.ref;
				lines.push(`\nBOOK: ${this.refs[ref - 1].basename}`);
			}
			const line = `${"  ".repeat(s.level)}[${i}] ${s.title}`;
			used += line.length + 1;
			if (used > MAX_CONTENTS_CHARS) {
				this.listComplete = false;
				console.warn("slide-autosummarize: table of contents too long, cut at", s.title);
				break;
			}
			lines.push(line);
		}
		return `Below are the sections of the reference books, each with a number in brackets, followed by the slides of a lecture.
For EVERY slide, choose the sections that explain what the slide is about, best first, at most ${MAX_CHOICES}. Prefer the most specific section. A slide's neighbours tell you its context. Choose none for title, organisation, bibliography or empty slides, and when no section really covers the slide.

Reply with one line per slide and nothing else:
SLIDE <slide number>: <section numbers separated by commas, or none>

--- SECTIONS ---${lines.join("\n")}
--- END OF SECTIONS ---`;
	}
}

/** Sections from the PDF's own outline, or else from its headings. */
export function buildSections(
	outline: PdfOutlineEntry[],
	lines: PdfLine[][],
): Section[] {
	const entries = outline.length > 1 ? outline : detectHeadings(lines);
	return entries.map((e, i) => ({
		...e,
		endPage: Math.max(e.page, entries[i + 1]?.page ?? lines.length),
	}));
}

/** Lines set clearly larger than the body text, levelled by size. */
function detectHeadings(pages: PdfLine[][]): PdfOutlineEntry[] {
	const chars = new Map<number, number>();
	for (const { text, height } of pages.flat()) {
		chars.set(height, (chars.get(height) ?? 0) + text.length);
	}
	const body = [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
	const found = pages.flatMap((lines, i) =>
		lines
			.filter(
				(l) =>
					l.height >= body * HEADING_SCALE &&
					l.text.length <= 120 &&
					/\p{L}{3}/u.test(l.text),
			)
			.map((l) => ({ title: l.text, page: i + 1, height: l.height })),
	);
	// Running titles repeat on many pages; a heading occurs once or twice.
	const seen = new Map<string, number>();
	for (const f of found) seen.set(f.title, (seen.get(f.title) ?? 0) + 1);
	const headings = found.filter((f) => (seen.get(f.title) ?? 0) <= 2);
	const sizes = [...new Set(headings.map((h) => h.height))].sort((a, b) => b - a);
	return headings.map(({ title, page, height }) => ({
		title,
		page,
		level: Math.min(sizes.indexOf(height), 3),
	}));
}
