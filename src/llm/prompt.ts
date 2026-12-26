/**
 * Default system + per-batch prompts.
 * Notes style: concise class notes per slide. Figures: the model marks
 * relevant pictures with 0–1000 bounding boxes (FIGURE lines), which the
 * plugin crops from the slide render and embeds — nothing else is embedded.
 */

export const DEFAULT_SYSTEM_PROMPT = `You are a student taking excellent class notes in Obsidian-flavoured Markdown.`;

const GROUNDED_SOURCE_RULE =
	"Do NOT invent content: everything must come from the slides or from the REFERENCE PASSAGES below";

/** The only place where the model may go beyond the slides, so it is labelled. */
const AI_EXPLANATION_RULES = `
AI EXPLANATIONS (your own knowledge, always marked as such):
When a slide asks a question without answering it, or leaves a gap that would stop a student from following it (an unexplained claim, a skipped step, an undefined symbol or term), explain it yourself in this callout, with a blank line before it:

> [!info] AI: <the question or the unclear point, in a few words>
> <the direct answer and the reason, in 1–3 sentences>

Rules for AI explanations:
- Always answer a question that the slide leaves open. Never just report it, as in "the slide asks why…".
- Answer the question the slide really asks, and do not turn it into a different one. For a yes/no question, start with the answer (Yes, No, Not necessarily…). Read the following slides first: they often show what the question leads to. For example, if a slide asks "Do we really need X?" and the next ones present a method without X, answer "Not necessarily", name that method and give the trade-off, instead of defending X.
- Skip topics that the slide only announces for a later lecture.
- If a slide in this range answers it, use that answer in the normal notes instead, without a callout.
- Otherwise use a callout only for a real gap. Most slides need none; at most 2 per slide.
- Everything you add from your own knowledge goes inside the callout, never in the normal notes. Do not repeat the slide in it.
- If you are not sure, say so in the callout, e.g. "Probably because…".
- Start every line of the callout with ">". Inside it use only inline math $...$, and put FIGURE lines outside it.
`;

export function buildBatchPrompt(
	startPage: number,
	endPage: number,
	customInstructions = "",
	grounded = false,
	aiExplanations = false,
): string {
	return `Take class notes for PDF slides (pages ${startPage}–${endPage}). For EACH slide output exactly:

## <title> (<N>)
<concise notes: the substance a student must remember — definitions, results, derivations, and every formula on the slide. Short bullets or tight paragraphs. Formulas in LaTeX: inline $...$, display $$...$$ on their own lines. Skip filler; if a slide is only a title, agenda or section divider, say so in one line. Where it genuinely helps understanding, add a short concrete example — a mini worked example, one numerical case, or a quick analogy — clearly introduced as an example. Keep it brief and skip it when the slide already contains one or when it would only restate the slide.>

<title> must be a meaningful title taken from the slide itself — its own heading, or a short accurate phrase drawn from its content. Never use a generic "Slide <N>" as the title. <N> is the slide's page number, in parentheses, e.g. "## The Chain Rule (12)".

FIGURES (only for slides with pictures worth keeping in notes):
For every RELEVANT figure — a diagram, chart, plot, photo, table or illustration that the notes would be worse without — output ONE line directly under the notes:
FIGURE [x1, y1, x2, y2] | short caption describing the figure

Rules for FIGURE lines:
- Coordinates are integers 0–1000 relative to the slide image, origin top-left. The box must tightly enclose the figure.
- The box must include ALL text that belongs to the figure: labels, axis ticks and numbers, legend entries, in-figure titles and the figure caption. Never cut through a line of text.
- If the figure cannot be enclosed without clipping its text (or would have to swallow unrelated slide text), omit it entirely — no FIGURE line. All of it or none of it.
- If the notes already reproduce the slide's content in full — for example a slide that is only an equation, which LaTeX captures exactly — do NOT output a FIGURE line for it. Keep a figure only when the picture itself carries information the text cannot: a diagram, plot, photo, chart or table.
- Only real content figures. NEVER box plain text, bullet lists, titles, logos, page numbers or decorative backgrounds.
- Most text-only slides have NO figures — then output no FIGURE line at all.
- At most 5 FIGURE lines per slide.
${aiExplanations ? AI_EXPLANATION_RULES : ""}
General rules:
- Cover every slide in the range, in order.
- Leave out no formula: include each one on the slide, also those inside images, the general form next to a worked example, and a second variant of the same formula. Being concise applies to the wording, never to the formulas.
- Before you answer, compare each section with its slide once more and add any formula, definition or condition that is missing. Do not mention this check.
- Write about the subject, never about the slides: no "the slide says/shows/estimates/lists/asks/compares…", no "on the earlier slide", no "is presented as…", also not in captions or AI callouts. State the content itself:
  - not "The slide estimates about 1 GB per image", but "About 1 GB per image (rough estimate)"
  - not "The slide compares the $L_1$ and $L_2$ loss", but "$L_2$ grows quadratically, $L_1$ linearly"
  - not "The slide points to SSD as a fix", but "SSD addresses this (next lecture)"
  Keep what the wording carried: an estimate stays an estimate, an example an example. The only exceptions are an unreadable slide and a contradiction with a reference passage.
- Preserve technical terms and theorem/definition names exactly.
- Follow the notation of the slides: write formulas with the same symbols, indices, numbering and order of terms as on the slide, even if another form is more common.
- Delimit math only with $ and $$, never with backslash-parentheses or backslash-brackets.
- Start tables at the beginning of the line, never indented under a bullet, with a blank line before and after. Inside a table write \\vert instead of | in math.
- LaTeX must be valid (never use Unicode math symbols in place of LaTeX commands).
- Output ONLY the ## <title> (<N>) sections (notes + FIGURE lines), no preamble, no postamble.
- ${grounded ? GROUNDED_SOURCE_RULE : "Do NOT invent content that is not on the slides"}${aiExplanations ? " (only the AI callouts may go beyond that)" : ""}; if a slide image is blurry, say so briefly and use the extracted text.
${customInstructions ? `\nAdditional instructions from the user:\n${customInstructions}\n` : ""}`.trim();
}

export function buildTextPartForSlide(pageNumber: number, text: string): string {
	const trimmed = (text || "").trim().slice(0, 6000);
	return trimmed
		? `--- SLIDE / PAGE ${pageNumber} (extracted text) ---\n${trimmed}`
		: `--- SLIDE / PAGE ${pageNumber} (no extractable text; rely on the image) ---`;
}

import { stripFigureLines } from "../figures";

/** Reference-PDF passages retrieved for this batch, with citation rules. */
export function buildGroundingSection(
	passages: { ref: number; page: number; text: string }[],
): string {
	if (passages.length === 0) return "";
	return [
		"--- REFERENCE PASSAGES (excerpts from the user's reference PDFs) ---",
		...passages.map((p) => `[R${p.ref} p.${p.page}]\n${p.text}`),
		"--- END OF REFERENCE PASSAGES ---",
		"How to use the reference passages:",
		"- The slides decide WHAT the notes cover. Use the passages to verify, define precisely and explain what the slides only hint at; do not summarize the passages themselves.",
		"- They were retrieved automatically: ignore any that are not relevant to the slide.",
		"- After every statement taken from a passage, cite it with its exact marker, e.g. [R1 p.12]. The number in the marker is the PDF page; ignore page numbers printed in the text. Never cite a page that is not listed above, and never put a marker inside LaTeX, a heading or a FIGURE line. Content from the slides needs no citation.",
		"- The passages may use other symbols, or number and order the terms of a formula differently. Always keep the slide's form of a formula, and translate what you take from a passage into the slide's notation. A difference in notation alone is not a contradiction: do not mention it.",
		"- If a passage contradicts a slide, keep the slide's version and point out the discrepancy briefly, with the citation.",
	].join("\n");
}

/**
 * Context block of previously written notes, so later batches match
 * terminology, notation and style. FIGURE lines are stripped (their bboxes
 * belong to one batch only) and the text is budget-capped head+tail.
 */
export function buildPriorNotesSection(
	priorMarkdown: string,
	budgetChars = 20000,
): string {
	const cleaned = stripFigureLines(priorMarkdown).trim();
	if (!cleaned) return "";
	let notes = cleaned;
	if (notes.length > budgetChars) {
		const headLen = Math.floor(budgetChars * 0.6);
		const tailLen = budgetChars - headLen;
		notes =
			notes.slice(0, headLen) +
			"\n\n[…middle trimmed for length…]\n\n" +
			notes.slice(-tailLen);
	}
	return [
		"--- NOTES WRITTEN SO FAR (earlier slides, for consistency) ---",
		notes,
		"--- END OF PREVIOUS NOTES ---",
		"Match their terminology, symbols and notation. Continue, don't repeat: do not re-explain concepts already covered, do not re-emit FIGURE lines for earlier slides.",
	].join("\n");
}
