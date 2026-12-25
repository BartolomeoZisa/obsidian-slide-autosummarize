/** Code and display math, whose content must stay as it is. */
const PROTECTED_RE = /(```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$)/;

/** \[ … \] on lines of its own. Within a sentence it may be a reference: \[1\] */
const DISPLAY_RE = /^([ \t]*)\\\[([\s\S]*?)\\\][ \t]*$/gm;

/** \( … \) within one line. After another backslash it is a line break: \\( */
const INLINE_RE = /(^|[^\\])\\\(([^\n]*?[^\\\n])\\\)/gm;

/**
 * Models sometimes write math as \( … \) and \[ … \], which Obsidian does not
 * render. Turn it into $ … $ and $$ … $$.
 */
export function useDollarMath(markdown: string): string {
	return markdown
		.split(PROTECTED_RE)
		.map((part, i) => (i % 2 === 1 ? part : convert(part)))
		.join("");
}

function convert(text: string): string {
	return (
		text
			.replace(DISPLAY_RE, (match: string, indent: string, tex: string) =>
				// A bare number is a reference, even on its own line.
				/^\s*\d*\s*$/.test(tex) ? match : `${indent}$$${tex.trim()}$$`,
			)
			// Obsidian needs the dollars right next to the formula.
			.replace(
				INLINE_RE,
				(_match, before: string, tex: string) => `${before}$${tex.trim()}$`,
			)
	);
}
