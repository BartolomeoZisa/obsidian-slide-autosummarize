/**
 * OpenAI-compatible chat provider.
 * Covers: OpenAI itself, Ollama (OpenAI endpoint), vLLM, LM Studio,
 * OpenRouter, Mistral, Together, etc. — anything speaking
 * POST {baseUrl}/chat/completions with OpenAI message format.
 *
 * Vision: sent as image_url data-URLs. Text-only models simply ignore
 * images poorly, so set supportsVision=true but the plugin lets users
 * disable images (then only text is sent).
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

export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";
export const DEFAULT_OLLAMA_MODEL = "qwen3-vl:8b-instruct";
export const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434/v1";

/** OpenAI models that reason before answering: GPT-5 and later, and o1, o3… */
const REASONING_MODEL = /^(gpt-([5-9]|\d{2,})|o\d)/;

function joinUrl(base: string, path: string): string {
	return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

export class OpenAICompatibleProvider implements LLMProvider {
	readonly id: string;
	readonly displayName: string;
	readonly supportsVision = true;
	readonly defaultModels: string[];
	private readonly defaultBaseUrl: string;
	private readonly defaultModel: string;
	private readonly apiKeyRequired: boolean;

	constructor(opts: {
		id: string;
		displayName: string;
		defaultBaseUrl: string;
		defaultModel: string;
		defaultModels: string[];
		apiKeyRequired: boolean;
	}) {
		this.id = opts.id;
		this.displayName = opts.displayName;
		this.defaultBaseUrl = opts.defaultBaseUrl;
		this.defaultModel = opts.defaultModel;
		this.defaultModels = opts.defaultModels;
		this.apiKeyRequired = opts.apiKeyRequired;
	}

	validateConfig(config: ProviderConfig): void {
		if (this.apiKeyRequired && !config.apiKey?.trim()) {
			throw new Error(
				`${this.displayName} API key is missing. Set it in Settings → Slide Autosummarize, where a link shows how to get one.`,
			);
		}
		const base = (config.baseUrl || this.defaultBaseUrl).trim();
		if (!base) throw new Error(`${this.displayName} base URL is empty.`);
		const model = (config.model || this.defaultModel).trim();
		if (!model) throw new Error(`${this.displayName} model name is empty.`);
	}

	async summarizeSlides(
		slides: SlideContent[],
		instructions: string,
		config: ProviderConfig,
		options?: ChatOptions,
	): Promise<string> {
		this.validateConfig(config);
		const baseUrl = (config.baseUrl || this.defaultBaseUrl).trim();
		const url = joinUrl(baseUrl, "/chat/completions");
		const timeoutMs = config.timeoutMs ?? 180_000;

		const userContent: unknown[] = [{ type: "text", text: instructions }];
		for (const s of slides) {
			userContent.push({
				type: "text",
				text: buildTextPartForSlide(s.pageNumber, s.text),
			});
			if (s.imageBase64) {
				userContent.push({
					type: "image_url",
					image_url: {
						url: `data:${s.imageMimeType ?? "image/png"};base64,${s.imageBase64}`,
						detail: "high",
					},
				});
			}
		}

		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		if (config.apiKey?.trim()) headers["Authorization"] = `Bearer ${config.apiKey.trim()}`;

		const body: Record<string, unknown> = {
			model: config.model.trim() || this.defaultModel,
			messages: [
				{
					role: "system",
					content:
						options?.systemPrompt ??
						"You are a precise lecture-slide explainer writing Obsidian Markdown with valid LaTeX.",
				},
				{ role: "user", content: userContent },
			],
		};
		const maxTokens = options?.maxTokens ?? config.maxTokens ?? 4096;
		const temperature = options?.temperature ?? config.temperature;
		const reasons = this.id === "openai" && REASONING_MODEL.test(String(body.model));
		if (this.id === "openai") {
			body.max_completion_tokens = maxTokens + (reasons ? THINKING_TOKENS : 0);
		} else {
			// Other servers may only know the older name.
			body.max_tokens = maxTokens;
		}
		// Reasoning models reject any temperature but their default.
		if (temperature !== undefined && !reasons) body.temperature = temperature;

		const res = await fetchWithRetry(
			url,
			{ method: "POST", headers, body: JSON.stringify(body) },
			{
				timeoutMs,
				maxRetries: config.maxRetries ?? 5,
				providerLabel: this.displayName,
				onRetry: options?.onRetry,
			},
		);
		await throwIfBad(res, this.displayName);
		const json = (await res.json()) as {
			choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
			usage?: {
				prompt_tokens?: number;
				completion_tokens?: number;
				prompt_tokens_details?: {
					cached_tokens?: number;
					cache_write_tokens?: number;
				} | null;
			} | null;
		};
		const u = json.usage;
		const cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
		const cacheWrite = u?.prompt_tokens_details?.cache_write_tokens ?? 0;
		options?.onUsage?.(
			u?.prompt_tokens === undefined
				? undefined
				: {
						input: Math.max(0, u.prompt_tokens - cached - cacheWrite),
						cached,
						cacheWrite,
						output: u.completion_tokens ?? 0,
					},
		);
		const text = (json.choices?.[0]?.message?.content ?? "").trim();
		if (!text) {
			throw new Error(
				json.choices?.[0]?.finish_reason === "length"
					? `${this.displayName} used up Max tokens before answering. Raise it in the settings.`
					: `${this.displayName} returned an empty response.`,
			);
		}
		return text;
	}
}

/** Pre-built flavours sharing the same transport. */
export function createOpenAIProvider(): OpenAICompatibleProvider {
	return new OpenAICompatibleProvider({
		id: "openai",
		displayName: "OpenAI",
		defaultBaseUrl: "https://api.openai.com/v1",
		defaultModel: DEFAULT_OPENAI_MODEL,
		defaultModels: ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"],
		apiKeyRequired: true,
	});
}

export function createOllamaProvider(): OpenAICompatibleProvider {
	return new OpenAICompatibleProvider({
		id: "ollama",
		displayName: "Ollama (local)",
		defaultBaseUrl: DEFAULT_OLLAMA_BASE_URL,
		defaultModel: DEFAULT_OLLAMA_MODEL,
		defaultModels: ["qwen3-vl:8b-instruct", "qwen3-vl:4b-instruct", "gemma4", "qwen3.5", "molmo3", "qwen2.5vl"],
		apiKeyRequired: false,
	});
}

export function createCustomProvider(): OpenAICompatibleProvider {
	return new OpenAICompatibleProvider({
		id: "custom",
		displayName: "Custom OpenAI-compatible",
		defaultBaseUrl: "http://localhost:11434/v1",
		defaultModel: DEFAULT_OLLAMA_MODEL,
		defaultModels: [],
		apiKeyRequired: false,
	});
}
