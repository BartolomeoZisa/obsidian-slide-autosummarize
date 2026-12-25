/**
 * Models this plugin used to offer that their provider has shut down, or will.
 * A saved one is replaced from its shutdown date on; until then it keeps working.
 * Sources: the deprecation pages of Anthropic, Google and OpenAI (December 2026).
 */
const RETIRED_MODELS: Record<string, { replacement: string; shutdown: string }> = {
	"claude-sonnet-4-20250514": { replacement: "claude-sonnet-5-6", shutdown: "2026-06-15" },
	"claude-opus-4-20250514": { replacement: "claude-opus-5-6", shutdown: "2026-06-15" },
	"claude-3-5-sonnet-20241022": { replacement: "claude-sonnet-5-6", shutdown: "2025-10-28" },
	"claude-3-5-haiku-20241022": { replacement: "claude-haiku-5-5", shutdown: "2026-02-19" },
	"gemini-2.0-flash": { replacement: "gemini-3.6-flash", shutdown: "2026-06-01" },
	"gpt-4o-mini": { replacement: "gpt-6-luna", shutdown: "2027-01-14" },
	"gpt-4o": { replacement: "gpt-6-luna", shutdown: "2027-01-14" },
	"gpt-4.1-mini": { replacement: "gpt-6-luna", shutdown: "2027-01-14" },
	"gpt-4.1": { replacement: "gpt-6-luna", shutdown: "2027-01-14" },
};

export function currentModel(id: string, now = Date.now()): string {
	const retired = Object.hasOwn(RETIRED_MODELS, id) ? RETIRED_MODELS[id] : undefined;
	return retired && now >= Date.parse(retired.shutdown) ? retired.replacement : id;
}
