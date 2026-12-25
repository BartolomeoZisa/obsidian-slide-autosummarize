/**
 * Gemini Embedding 2: images and text in one vector space.
 * Docs: https://ai.google.dev/gemini-api/docs/embeddings
 */
import { RetryInfo, fetchWithRetry, throwIfBad } from "../llm/types";
import type { EmbedInput, Embedder } from "./embedding";

const MODEL = "gemini-embedding-2";
const DIMENSIONS = 768;

export class GeminiEmbedder implements Embedder {
	readonly id = `${MODEL}/${DIMENSIONS}`;
	/** The API accepts at most 6 images per request. */
	readonly maxBatch = 6;

	constructor(
		private readonly apiKey: string,
		private readonly maxRetries: number,
		private readonly onRetry?: (info: RetryInfo) => void,
	) {
		if (!apiKey.trim()) {
			throw new Error(
				"Embedding search needs a Gemini API key, whichever LLM provider you use. Set it in Settings → Slide Autosummarize, or switch to keyword search.",
			);
		}
	}

	async embed(inputs: EmbedInput[]): Promise<number[][]> {
		const res = await fetchWithRetry(
			`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:batchEmbedContents`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-goog-api-key": this.apiKey.trim(),
				},
				body: JSON.stringify({
					requests: inputs.map((input) => ({
						model: `models/${MODEL}`,
						content: { parts: [toPart(input)] },
						outputDimensionality: DIMENSIONS,
					})),
				}),
			},
			{
				maxRetries: this.maxRetries,
				providerLabel: "Gemini embedding",
				onRetry: this.onRetry,
			},
		);
		await throwIfBad(res, "Gemini embedding");
		const json = (await res.json()) as { embeddings?: { values?: number[] }[] };
		const vectors = (json.embeddings ?? []).map((e) => e.values ?? []);
		if (
			vectors.length !== inputs.length ||
			vectors.some((v) => v.length !== DIMENSIONS)
		) {
			throw new Error("Gemini embedding returned an unexpected response.");
		}
		return vectors;
	}
}

function toPart(input: EmbedInput): unknown {
	return input.kind === "image"
		? { inlineData: { mimeType: input.mimeType, data: input.base64 } }
		: { text: `task: search result | query: ${input.text}` };
}
