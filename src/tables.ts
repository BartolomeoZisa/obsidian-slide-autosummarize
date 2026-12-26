/** The line under a table's header: |---|:---:| */
const DELIMITER_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/;
const FENCE_RE = /^\s*(```|~~~)/;

/**
 * Obsidian may not draw a table that is indented under a bullet or directly
 * attached to text. Move tables to the margin, with a blank line around them.
 */
export function separateTables(markdown: string): string {
	const lines = markdown.split("\n");
	const out: string[] = [];
	let inCode = false;
	for (let i = 0; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) inCode = !inCode;
		const isHeader =
			!inCode &&
			/^\s*\|/.test(lines[i]) &&
			i + 1 < lines.length &&
			DELIMITER_RE.test(lines[i + 1]);
		if (!isHeader) {
			out.push(lines[i]);
			continue;
		}
		if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
		while (i < lines.length && /^\s*\|/.test(lines[i])) out.push(lines[i++].trim());
		if (i < lines.length && lines[i].trim() !== "") out.push("");
		i--;
	}
	return out.join("\n");
}
