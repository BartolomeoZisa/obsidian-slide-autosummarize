/**
 * Removes text repeated across a deck (footers, course names) from the slides'
 * text, so it does not steer the search. Works on runs of three words rather
 * than single ones: "Computer Vision III | Lecture 9" goes, while a term the
 * whole lecture is about ("attention") stays wherever it is used in a sentence.
 */
const RUN = 3;
const MIN_SLIDES = 6;
const MIN_SHARE = 0.5;

export function withoutRepeatedText(texts: string[]): string[] {
	if (texts.length < MIN_SLIDES) return texts;
	const slides = texts.map((t) => t.split(/\s+/).filter(Boolean));
	// Page numbers change from slide to slide.
	const keys = slides.map((words) =>
		words.map((w) => w.toLowerCase().replace(/\d+/g, "#")),
	);
	const counts = new Map<string, number>();
	for (const k of keys) {
		for (const run of new Set(runs(k))) counts.set(run, (counts.get(run) ?? 0) + 1);
	}
	const limit = texts.length * MIN_SHARE;
	return slides.map((words, i) => {
		const drop = new Set<number>();
		runs(keys[i]).forEach((run, start) => {
			if ((counts.get(run) ?? 0) < limit) return;
			for (let j = 0; j < RUN; j++) drop.add(start + j);
		});
		return words.filter((_, j) => !drop.has(j)).join(" ");
	});
}

function runs(words: string[]): string[] {
	return words.slice(0, Math.max(0, words.length - RUN + 1)).map((_, i) =>
		words.slice(i, i + RUN).join(" "),
	);
}
