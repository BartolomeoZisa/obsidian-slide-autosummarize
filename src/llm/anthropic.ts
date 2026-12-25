/**
 * Anthropic Messages API provider (plain fetch).
 */
import {
	ChatOptions,
	LLMProvider,
	ProviderConfig,
	SlideContent,
	THINKING_TOKENS,
	fetchWithRetry,
	throwIfBad,
} from "./types";
import { buildTextPartForSlide } from "./prompt";

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-6";

export const ANTHROPIC_DEFAULT_MODELS = [
	"claude-sonnet-5-6",
	"claude-haiku-5-5",
	"claude-opus-5-6",
	"claude-fable-5-2",
];
/** Models before Claude 4.7: no thinking unless asked, temperature allowed. */
const OLDER_MODEL = /^claude-(\d|(opus|sonnet|haiku)-4(-[0-6])?(-\d{8})?$)/;
const ANTHROPIC_VERSION = "2023-06-01";

export class AnthropicProvider implements LLMProvider {
	readonly id = "anthropic";
	readonly displayName = "Anthropic Claude";
	readonly supportsVision = true;
	readonly defaultModels = ANTHROPIC_DEFAULT_MODELS;

	validateConfig(config: ProviderConfig): void {
		if (!config.apiKey?.trim()) {
			throw new Error(
				"Anthropic API key is missing. Set it in Settings → Slide Autosummarize, where a link shows how to get one.",
			);
		}
		if (!config.model.trim()) throw new Error("Anthropic model name is empty.");
	}

	async summarizeSlides(
		slides: SlideContent[],
		instructions: string,
		config: ProviderConfig,
		options?: ChatOptions,
	): Promise<string> {
		this.validateConfig(config);
		const timeoutMs = config.timeoutMs ?? 180_000;

		const content: unknown[] = [{ type: "text", text: instructions }];
		for (const s of slides) {
			content.push({
				type: "text",
				text: buildTextPartForSlide(s.pageNumber, s.text),
			});
			if (s.imageBase64) {
				content.push({
					type: "image",
					source: {
						type: "base64",
						media_type: s.imageMimeType ?? "image/png",
						data: s.imageBase64,
					},
				});
			}
		}

		const model = config.model.trim();
		const thinks = !OLDER_MODEL.test(model);
		const body: Record<string, unknown> = {
			model,
			max_tokens:
				(options?.maxTokens ?? config.maxTokens ?? 4096) + (thinks ? THINKING_TOKENS : 0),
			system:
				options?.systemPrompt ??
				"You are a precise lecture-slide explainer writing Obsidian Markdown with valid LaTeX.",
			messages: [{ role: "user", content }],
		};
		const temperature = options?.temperature ?? config.temperature;
		// Newer models reject any temperature but their default.
		if (temperature !== undefined && !thinks) body.temperature = temperature;

		const res = await fetchWithRetry(
			"https://api.anthropic.com/v1/messages",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-api-key": config.apiKey!.trim(),
					"anthropic-version": ANTHROPIC_VERSION,
					"anthropic-dangerous-direct-browser-access": "true",
				},
				body: JSON.stringify(body),
			},
			{
				timeoutMs,
				maxRetries: config.maxRetries ?? 5,
				providerLabel: "Anthropic",
				onRetry: options?.onRetry,
			},
		);
		await throwIfBad(res, "Anthropic");
		const json = (await res.json()) as {
			content?: Array<{ type?: string; text?: string }>;
			stop_reason?: string;
			usage?: {
				input_tokens?: number;
				cache_read_input_tokens?: number | null;
				cache_creation_input_tokens?: number | null;
				output_tokens?: number;
			};
		};
		const u = json.usage;
		options?.onUsage?.(
			u?.input_tokens === undefined
				? undefined
				: {
						input: u.input_tokens,
						cached: u.cache_read_input_tokens ?? 0,
						cacheWrite: u.cache_creation_input_tokens ?? 0,
						output: u.output_tokens ?? 0,
					},
		);
		if (json.stop_reason === "refusal") {
			throw new Error(
				"Claude declined these slides for safety reasons. Try another model or provider.",
			);
		}
		const text = (json.content ?? [])
			.filter((b) => b.type === "text")
			.map((b) => b.text ?? "")
			.join("")
			.trim();
		if (!text) {
			throw new Error(
				json.stop_reason === "max_tokens"
					? "Claude used up Max tokens before answering. Raise it in the settings."
					: "Anthropic returned an empty response.",
			);
		}
		return text;
	}
}
