/**
 * What a summary cost, from the token counts the provider reports.
 *
 * Prices are US dollars per million tokens for normal (not batch or priority)
 * requests, from the providers' own pages, checked 2026-12-25:
 * https://ai.google.dev/gemini-api/docs/pricing
 * https://developers.openai.com/api/docs/pricing
 * https://platform.claude.com/docs/en/about-claude/pricing
 * The surcharge for very long requests (over 100,000 tokens) is not covered:
 * a batch of slides stays far below that.
 */

/** Tokens of one request. All counts are separate: none includes another. */
export interface TokenUsage {
	/** Input at the normal price. */
	input: number;
	/** Input read from the provider's cache, which is cheaper. */
	cached: number;
	/** Input written to the provider's cache, which costs a bit more. */
	cacheWrite: number;
	/** Output, including thinking. */
	output: number;
}

interface Price {
	input: number;
	cached: number;
	cacheWrite: number;
	output: number;
	/** First day (UTC) this price applies; later entries win. */
	from?: string;
}

/** OpenAI and Claude charge 1.25 times the input price for cache writes. */
function price(input: number, cached: number, output: number, from?: string): Price {
	return { input, cached, cacheWrite: input * 1.25, output, from };
}

const FLASH = [price(0.75, 0.075, 3.75), price(1.5, 0.15, 7.5, "2027-01-01")];

const PRICES: Record<string, Record<string, Price[]>> = {
	gemini: {
		"gemini-3.5-flash-lite": [price(0.3, 0.03, 2.5)],
		"gemini-3.8-flash": FLASH,
		"gemini-3.6-flash": FLASH,
		"gemini-3.1-flash-lite": [price(0.25, 0.025, 1.5)],
	},
	openai: {
		"gpt-6-luna": [price(0.1, 0.01, 0.5)],
		"gpt-6.1-terra": [price(1, 0.05, 5)],
		"gpt-6.2-sol": [price(2, 0.1, 10)],
		"gpt-6.3-astra": [price(8, 0.4, 40)],
	},
	anthropic: {
		"claude-haiku-5-5": [price(0.1, 0.01, 0.5)],
		"claude-sonnet-5-6": [price(2, 0.1, 10)],
		"claude-opus-5-6": [price(4, 0.2, 20)],
		"claude-fable-5-2": [price(8, 0.2, 40)],
	},
};

/** Dollars, or undefined if the price of this model is not known. */
export function costOf(
	providerId: string,
	model: string,
	usage: TokenUsage,
	today = new Date().toISOString().slice(0, 10),
): number | undefined {
	// Providers also accept names with a release date at the end.
	const name = model.trim().replace(/-\d{4}-?\d{2}-?\d{2}$/, "");
	const p = PRICES[providerId]?.[name]?.filter((x) => !x.from || x.from <= today).pop();
	if (!p) return undefined;
	return (
		(usage.input * p.input +
			usage.cached * p.cached +
			usage.cacheWrite * p.cacheWrite +
			usage.output * p.output) /
		1_000_000
	);
}

/** Adds up the requests of one run. */
export class UsageTotal {
	private readonly sum: TokenUsage = { input: 0, cached: 0, cacheWrite: 0, output: 0 };
	private reported = 0;
	private requests = 0;

	/** Call for every answered request; without usage the total is incomplete. */
	add(usage: TokenUsage | undefined): void {
		this.requests++;
		if (!usage) return;
		this.reported++;
		this.sum.input += usage.input;
		this.sum.cached += usage.cached;
		this.sum.cacheWrite += usage.cacheWrite;
		this.sum.output += usage.output;
	}

	/** The line for the top of the note and its properties, or nothing. */
	describe(
		providerId: string,
		model: string,
		usedEmbeddings: boolean,
	): { line: string; properties: string[] } | undefined {
		// A partial total would look cheaper than the run was.
		if (this.requests === 0 || this.reported < this.requests) return undefined;
		const tokensIn = this.sum.input + this.sum.cached + this.sum.cacheWrite;
		const out = `${count(this.sum.output)} out`;
		const properties = [`tokens-in: ${tokensIn}`, `tokens-out: ${this.sum.output}`];
		const cost = costOf(providerId, model, this.sum);
		if (cost === undefined) return { line: `**Tokens:** ${count(tokensIn)} in, ${out}.`, properties };
		const notes = [
			usedEmbeddings ? " Search by embeddings is not included." : "",
			providerId === "gemini" ? " Free if your key is on Gemini's free tier." : "",
		].join("");
		return {
			line: `**Cost:** about ${dollars(cost)} (${count(tokensIn)} tokens in, ${out}).${notes}`,
			properties: [`cost-usd: ${Number(cost.toFixed(5))}`, ...properties],
		};
	}
}

function count(n: number): string {
	return n.toLocaleString("en-US");
}

/** Two digits that matter, also for tiny amounts: $1.24, $0.013, $0.0042. */
function dollars(x: number): string {
	if (x >= 0.1) return `$${x.toFixed(2)}`;
	if (x < 0.0001) return "less than $0.0001";
	return `$${x.toFixed(x >= 0.01 ? 3 : 4)}`;
}
