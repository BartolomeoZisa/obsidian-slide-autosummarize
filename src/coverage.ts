/** Which slides got pages of the reference PDFs, for the end of the note. */

export interface CoverageGroup {
	slides: number[];
	/** Pages sent with these slides. */
	pages: { ref: number; page: number }[];
	/** The table of contents search found nothing for them. */
	ruledOut: boolean;
}

const MAX_BOOKS = 5;

export class BookCoverage {
	private readonly groups: CoverageGroup[] = [];

	add(group: CoverageGroup): void {
		this.groups.push(group);
	}

	describe(books: { basename: string }[]): string {
		const sent = this.groups.filter((g) => g.pages.length > 0);
		const none = this.groups.filter((g) => g.pages.length === 0);
		const parts: string[] = [];
		if (sent.length === 0) {
			parts.push("none were sent to the model.");
		} else {
			parts.push(`sent with ${slidesOf(sent)}, from ${this.describeBooks(sent, books)}.`);
		}
		const ruledOut = none.filter((g) => g.ruledOut);
		const unmatched = none.filter((g) => !g.ruledOut);
		if (ruledOut.length > 0) {
			parts.push(
				`The table of contents search found nothing for ${slidesOf(ruledOut)}, so no pages were sent.`,
			);
		}
		if (unmatched.length > 0) {
			parts.push(`No matching pages for ${slidesOf(unmatched)}.`);
		}
		return `**Book pages:** ${parts.join(" ")}`;
	}

	private describeBooks(sent: CoverageGroup[], books: { basename: string }[]): string {
		const byBook = new Map<number, Set<number>>();
		for (const { ref, page } of sent.flatMap((g) => g.pages)) {
			const pages = byBook.get(ref) ?? new Set<number>();
			pages.add(page);
			byBook.set(ref, pages);
		}
		const sorted = [...byBook].sort((a, b) => b[1].size - a[1].size || a[0] - b[0]);
		const named = sorted
			.slice(0, MAX_BOOKS)
			.map(([ref, pages]) => `${books[ref - 1]?.basename ?? "?"} (p. ${ranges([...pages])})`);
		const more = sorted.length - named.length;
		return named.join(", ") + (more > 0 ? ` and ${more} more` : "");
	}
}

function slidesOf(groups: CoverageGroup[]): string {
	const slides = groups.flatMap((g) => g.slides);
	return `${slides.length === 1 ? "slide" : "slides"} ${ranges(slides)}`;
}

/** [1, 2, 3, 7] → "1–3, 7" */
function ranges(numbers: number[]): string {
	const sorted = [...new Set(numbers)].sort((a, b) => a - b);
	const out: string[] = [];
	for (let i = 0; i < sorted.length; ) {
		let j = i;
		while (sorted[j + 1] === sorted[j] + 1) j++;
		out.push(i === j ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`);
		i = j + 1;
	}
	return out.join(", ");
}
