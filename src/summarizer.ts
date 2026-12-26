import { UsageTotal, type TokenUsage } from "./llm/cost";
import { Notice, TFile, TFolder, Vault, normalizePath } from "obsidian";
import {
	bytesToBase64,
	extractPdfSlides,
	ExtractedPage,
	TextBox,
} from "./pdf";
import { getProvider, ProviderId } from "./llm/factory";
import { DEFAULT_ANTHROPIC_MODEL } from "./llm/anthropic";
import { DEFAULT_GEMINI_MODEL } from "./llm/gemini";
import { DEFAULT_OLLAMA_MODEL, DEFAULT_OPENAI_MODEL } from "./llm/openai-compatible";
import { ProviderConfig, SlideContent } from "./llm/types";
import {
	DEFAULT_SYSTEM_PROMPT,
	buildBatchPrompt,
	buildGroundingSection,
	buildPriorNotesSection,
} from "./llm/prompt";
import {
	applyFigureEmbeds,
	boxToPixels,
	cropPng,
	fitCropAroundText,
	parseFigureReferences,
} from "./figures";
import { BookCoverage } from "./coverage";
import { Grounding, citationKey, linkCitations } from "./grounding";
import { useDollarMath } from "./math";
import { separateTables } from "./tables";
import {
	clearProgress,
	loadProgress,
	saveProgress,
	type FinishedBatch,
	type ProgressStore,
} from "./progress";
import type { IndexStore } from "./retrieval/embedding";
import type { SearchMethod } from "./retrieval/factory";

export interface SummarizerSettings {
	provider: ProviderId;
	// per-provider credentials/models
	geminiApiKey: string;
	geminiModel: string;
	openaiApiKey: string;
	openaiModel: string;
	anthropicApiKey: string;
	anthropicModel: string;
	ollamaBaseUrl: string;
	ollamaModel: string;
	customBaseUrl: string;
	customApiKey: string;
	customModel: string;
	// pipeline
	/** Keep notes and figures in folders of each subject, not outputFolder/imageFolder. */
	notesPerSubject: boolean;
	summaryFolderName: string;
	figureFolderName: string;
	outputFolder: string;
	imageFolder: string;
	includeImages: boolean;
	/** Rewrite math delimiters that Obsidian does not render. */
	fixMath: boolean;
	/** Let the model answer open questions and fill gaps, in marked callouts. */
	aiExplanations: boolean;
	/** The user was told once that books are there but not used. */
	booksHintShown: boolean;
	/** Embed the LLM-picked figure crops in the note (full slides never). */
	embedImagesInNote: boolean;
	/** Also save full slide renders to disk (not embedded, for reference). */
	saveFullPages: boolean;
	pagesPerBatch: number;
	renderScale: number;
	/** When true (default), temperature is omitted from API calls. */
	useDefaultTemperature: boolean;
	/** Manual temperature, used only when useDefaultTemperature is false. */
	temperature: number;
	maxTokens: number;
	customInstructions: string;
	autoSummarizeOnCreate: boolean;
	/** Retries per batch on transient API errors (429/5xx, timeouts). 0 = fail immediately. */
	maxRetries: number;
	/** Back the notes with passages from reference PDFs. */
	groundingEnabled: boolean;
	/** Folder looked up near each deck for the books of its subject. */
	groundingFolderName: string;
	/** Reference PDFs or folders used for every deck, one vault path per line. */
	groundingPaths: string;
	/** Search methods, in any combination; keywords when all are off. */
	groundingKeywords: boolean;
	groundingContents: boolean;
	groundingEmbeddings: boolean;
	/** Max characters of reference passages sent with each batch. */
	groundingBudgetChars: number;
}

export const DEFAULT_SETTINGS: SummarizerSettings = {
	provider: "gemini",
	geminiApiKey: "",
	geminiModel: DEFAULT_GEMINI_MODEL,
	openaiApiKey: "",
	openaiModel: DEFAULT_OPENAI_MODEL,
	anthropicApiKey: "",
	anthropicModel: DEFAULT_ANTHROPIC_MODEL,
	ollamaBaseUrl: "http://localhost:11434/v1",
	ollamaModel: DEFAULT_OLLAMA_MODEL,
	customBaseUrl: "http://localhost:11434/v1",
	customApiKey: "",
	customModel: "",
	notesPerSubject: true,
	summaryFolderName: "Summary",
	figureFolderName: "Attachments",
	outputFolder: "Summaries",
	imageFolder: "Attachments/slides",
	includeImages: true,
	fixMath: true,
	aiExplanations: true,
	booksHintShown: false,
	embedImagesInNote: true,
	saveFullPages: false,
	pagesPerBatch: 3,
	renderScale: 2.0,
	useDefaultTemperature: true,
	temperature: 0.3,
	maxTokens: 8192,
	customInstructions: "",
	autoSummarizeOnCreate: false,
	maxRetries: 5,
	groundingEnabled: false,
	groundingFolderName: "References",
	groundingPaths: "",
	groundingKeywords: true,
	groundingContents: false,
	groundingEmbeddings: false,
	groundingBudgetChars: 12000,
};

function searchMethods(s: SummarizerSettings): SearchMethod[] {
	const methods: SearchMethod[] = [];
	if (s.groundingKeywords) methods.push("keyword");
	// The order breaks ties between pages; this one was benchmarked.
	if (s.groundingEmbeddings) methods.push("gemini-embedding");
	if (s.groundingContents) methods.push("contents");
	return methods;
}

export function providerConfigFor(
	s: SummarizerSettings,
): { providerId: ProviderId; config: ProviderConfig } {
	const temperature = s.useDefaultTemperature ? undefined : s.temperature;
	switch (s.provider) {
		case "gemini":
			return {
				providerId: "gemini",
				config: {
					apiKey: s.geminiApiKey,
					model: s.geminiModel || DEFAULT_GEMINI_MODEL,
					temperature,
					maxTokens: s.maxTokens,
				},
			};
		case "openai":
			return {
				providerId: "openai",
				config: {
					apiKey: s.openaiApiKey,
					model: s.openaiModel || DEFAULT_OPENAI_MODEL,
					baseUrl: "https://api.openai.com/v1",
					temperature,
					maxTokens: Math.min(s.maxTokens, 16384),
				},
			};
		case "anthropic":
			return {
				providerId: "anthropic",
				config: {
					apiKey: s.anthropicApiKey,
					model: s.anthropicModel || DEFAULT_ANTHROPIC_MODEL,
					temperature,
					maxTokens: Math.min(s.maxTokens, 8192),
				},
			};
		case "ollama":
			return {
				providerId: "ollama",
				config: {
					model: s.ollamaModel || DEFAULT_OLLAMA_MODEL,
					baseUrl: s.ollamaBaseUrl || "http://localhost:11434/v1",
					temperature,
					maxTokens: s.maxTokens,
					timeoutMs: 600_000,
				},
			};
		case "custom":
			return {
				providerId: "custom",
				config: {
					apiKey: s.customApiKey,
					model: s.customModel,
					baseUrl: s.customBaseUrl,
					temperature,
					maxTokens: s.maxTokens,
					timeoutMs: 300_000,
				},
			};
	}
}

export interface SummarizeProgress {
	phase: "extract" | "summarize" | "write";
	done: number;
	total: number;
	label: string;
}

function chunk<T>(arr: T[], size: number): T[][] {
	const out: T[][] = [];
	const n = Math.max(1, Math.floor(size) || 1);
	for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
	return out;
}

function sanitizeBase(name: string): string {
	return name.replace(/[\\/:*?"<>|#^[\]]/g, "_").trim() || "slides";
}

/**
 * Output folder mirroring the deck's own folder, so decks with the same name
 * in different subjects do not overwrite each other.
 */
function mirroredFolder(root: string, deck: TFile): string {
	const folders = deck.path.split("/").slice(0, -1).map(sanitizeBase);
	return normalizePath([root, ...folders].join("/"));
}

export async function summarizePdfFile(
	vault: Vault,
	pdfFile: TFile,
	settings: SummarizerSettings,
	indexStore: IndexStore,
	progressStore: ProgressStore,
	/** Called at every step. Throwing here stops the run; nothing is written. */
	onProgress?: (p: SummarizeProgress) => void,
	signal?: AbortSignal,
): Promise<string> {
	const { providerId, config } = providerConfigFor(settings);
	config.maxRetries = settings.maxRetries;
	const provider = getProvider(providerId);
	provider.validateConfig(config);
	const usage = new UsageTotal();
	const requests: (TokenUsage | null)[] = [];
	const onUsage = (u: TokenUsage | undefined) => {
		usage.add(u);
		requests.push(u ?? null);
	};

	// 0. Reference PDFs first, so a wrong path fails before any rendering
	const grounding = settings.groundingEnabled
		? await Grounding.load(vault, pdfFile, {
				paths: settings.groundingPaths,
				folderName: settings.groundingFolderName,
				methods: searchMethods(settings),
				geminiApiKey: settings.geminiApiKey,
				maxRetries: settings.maxRetries,
				store: indexStore,
				askLlm: (systemPrompt, instructions, slides) =>
					provider.summarizeSlides(slides, instructions, config, {
						systemPrompt,
						temperature: config.temperature,
						maxTokens: config.maxTokens,
						onUsage,
					}),
				onProgress: (label) =>
					onProgress?.({ phase: "extract", done: 0, total: 1, label }),
				onFailed: (name, reason) => {
					// Stopping the run also interrupts the search.
					signal?.throwIfAborted();
					new Notice(
						`${name} failed, so this deck continues without it. ${reason.slice(0, 200)}`,
						12000,
					);
				},
			})
		: null;
	if (settings.groundingEnabled && !grounding) {
		new Notice(
			`No books found for ${pdfFile.basename}, so the notes use only the slides. To use books, put their PDFs in “${subjectFolder(pdfFile, settings.groundingFolderName)}”.`,
			10000,
		);
	}
	const shownPages = new Set<string>();
	const coverage = new BookCoverage();

	// 1. Read + extract
	onProgress?.({ phase: "extract", done: 0, total: 1, label: "Reading PDF…" });
	const bin = await vault.readBinary(pdfFile);
	const { pages, numPages } = await extractPdfSlides(bin, {
		renderScale: settings.renderScale,
		renderImages: settings.includeImages,
		onProgress: (done, total) =>
			onProgress?.({ phase: "extract", done, total, label: `Rendering slide ${done}/${total}` }),
	});
	if (pages.length === 0) throw new Error("PDF has no pages to summarize.");

	// 2. Optionally stash full page renders (reference only, never embedded)
	const base = sanitizeBase(pdfFile.basename);
	const flat = await hasFlatNote(vault, settings, pdfFile);
	const folderFor = (root: string) =>
		flat ? normalizePath(root) : mirroredFolder(root, pdfFile);
	const perSubject = settings.notesPerSubject && !flat;
	const outDir = perSubject
		? subjectFolder(pdfFile, settings.summaryFolderName)
		: folderFor(settings.outputFolder);
	const outPath = await freeNotePath(vault, outDir, base, pdfFile);
	// Named after the note, which is unique even if two decks share a name.
	const noteName = outPath.split("/").pop()?.replace(/\.md$/, "") ?? base;
	const imgDir = normalizePath(
		perSubject
			? `${subjectFolder(pdfFile, settings.figureFolderName)}/${noteName}`
			: `${folderFor(settings.imageFolder)}/${base}`,
	);
	const renders = new Map<
		number,
		{
			bytes: Uint8Array;
			width: number;
			height: number;
			textBoxes: TextBox[];
		}
	>();
	for (const p of pages) {
		if (p.imageBytes && p.imageWidth && p.imageHeight) {
			renders.set(p.pageNumber, {
				bytes: p.imageBytes,
				width: p.imageWidth,
				height: p.imageHeight,
				textBoxes: p.textBoxes ?? [],
			});
		}
	}
	if (settings.saveFullPages && renders.size > 0) {
		await ensureFolder(vault, imgDir);
		for (const p of pages) {
			const r = renders.get(p.pageNumber);
			if (!r) continue;
			const fname = `${base}-p${String(p.pageNumber).padStart(2, "0")}.png`;
			await writeBinary(vault, normalizePath(`${imgDir}/${fname}`), r.bytes);
		}
	}

	// 3. Build LLM inputs (dimensions included so bboxes map back to pixels)
	const slides: SlideContent[] = pages.map((p: ExtractedPage) => ({
		pageNumber: p.pageNumber,
		text: p.text,
		imageBase64:
			settings.includeImages && p.imageBytes
				? bytesToBase64(p.imageBytes)
				: undefined,
		imageMimeType: "image/png",
		imageWidth: p.imageWidth,
		imageHeight: p.imageHeight,
	}));

	// 4. Batch through the LLM, feeding prior notes back for consistency
	const batches = chunk(slides, Math.max(1, settings.pagesPerBatch));
	const parts: string[] = [];
	const finished: FinishedBatch[] = [];
	let priorNotes = "";
	const finish = (done: FinishedBatch) => {
		finished.push(done);
		parts.push(done.notes);
		priorNotes += (priorNotes ? "\n\n" : "") + done.notes;
		coverage.add(done.coverage);
		for (const p of done.coverage.pages) shownPages.add(citationKey(p.ref, p.page));
	};
	const fingerprint = await fingerprintOf([
		pdfFile.stat.mtime,
		pdfFile.stat.size,
		providerId,
		config.model,
		config.baseUrl,
		settings.pagesPerBatch,
		settings.includeImages,
		settings.renderScale,
		settings.useDefaultTemperature,
		settings.temperature,
		settings.maxTokens,
		settings.fixMath,
		searchMethods(settings),
		settings.groundingBudgetChars,
		grounding?.files.map((f) => [f.path, f.version]),
		DEFAULT_SYSTEM_PROMPT,
		buildBatchPrompt(1, 1, settings.customInstructions, true, settings.aiExplanations),
	]);
	const earlier = await loadProgress(progressStore, pdfFile.path, fingerprint);
	if (earlier && earlier.batches.length <= batches.length) {
		earlier.batches.forEach(finish);
		for (const u of earlier.usage) onUsage(u ?? undefined);
		if (finished.length > 0) {
			new Notice(
				`${pdfFile.basename}: continuing an unfinished run, ${finished.length} of ${batches.length} batches were done.`,
				8000,
			);
		}
	}
	let n = finished.length;
	for (const batch of batches.slice(n)) {
		n++;
		const start = batch[0].pageNumber;
		const end = batch[batch.length - 1].pageNumber;
		onProgress?.({
			phase: "summarize",
			done: n - 1,
			total: batches.length,
			label: `Summarizing slides ${start}–${end} (batch ${n}/${batches.length})…`,
		});
		const passages = grounding
			? await grounding.passagesFor(batch, slides, settings.groundingBudgetChars)
			: [];
		let prompt = buildBatchPrompt(
			start,
			end,
			settings.customInstructions,
			passages.length > 0,
			settings.aiExplanations,
		);
		const groundingSection = buildGroundingSection(passages);
		if (groundingSection) prompt += `\n\n${groundingSection}`;
		const priorSection = buildPriorNotesSection(priorNotes);
		if (priorSection) prompt += `\n\n${priorSection}`;
		const md = await provider.summarizeSlides(batch, prompt, config, {
			systemPrompt: DEFAULT_SYSTEM_PROMPT,
			temperature: settings.useDefaultTemperature ? undefined : settings.temperature,
			maxTokens: settings.maxTokens,
			onUsage,
			onRetry: (r) =>
				onProgress?.({
					phase: "summarize",
					done: n - 1,
					total: batches.length,
					label: `Batch ${n}/${batches.length} hit ${r.reason} — retry ${r.retry}/${r.maxRetries} in ${Math.max(1, Math.round(r.waitMs / 1000))}s…`,
				}),
		});
		const tidy = separateTables(md.trim());
		const trimmed = settings.fixMath ? useDollarMath(tidy) : tidy;
		finish({
			notes: trimmed,
			coverage: {
				slides: batch.map((s) => s.pageNumber),
				pages: passages.map(({ ref, page }) => ({ ref, page })),
				ruledOut: grounding?.rulesOut(batch) ?? false,
			},
		});
		// A stopped run may have been restarted already: leave its progress alone.
		if (!signal?.aborted) {
			await saveProgress(progressStore, pdfFile.path, fingerprint, finished, requests);
		}
		onProgress?.({
			phase: "summarize",
			done: n,
			total: batches.length,
			label: `Summarized batch ${n}/${batches.length}`,
		});
	}

	// 5. Crop LLM-picked figures, embed only the crops
	let body = parts.join("\n\n");
	if (settings.includeImages && settings.embedImagesInNote && renders.size > 0) {
		onProgress?.({
			phase: "write",
			done: batches.length,
			total: batches.length,
			label: "Cropping figures…",
		});
		await ensureFolder(vault, imgDir);
		const refs = parseFigureReferences(body);
		const embeds = new Map<number, string>();
		const figCount = new Map<number, number>();
		for (const ref of refs) {
			const r = renders.get(ref.slide);
			if (!r) {
				// Page had no render (text-only fallback): drop the directive.
				embeds.set(ref.lineIndex, "");
				continue;
			}
			// Grow the box to swallow any text it would otherwise slice.
			// null means the figure cannot be taken cleanly: drop it.
			const safe = fitCropAroundText(
				boxToPixels(ref, r.width, r.height),
				r.textBoxes,
				r.width,
				r.height,
			);
			if (!safe) {
				embeds.set(ref.lineIndex, "");
				continue;
			}
			let crop: Uint8Array;
			try {
				crop = await cropPng(r.bytes, safe);
			} catch (e) {
				console.warn(
					`slide-autosummarize: crop failed (slide ${ref.slide}), dropping figure`,
					e,
				);
				embeds.set(ref.lineIndex, "");
				continue;
			}
			const k = (figCount.get(ref.slide) ?? 0) + 1;
			figCount.set(ref.slide, k);
			const fname = `${base}-p${String(ref.slide).padStart(2, "0")}-fig${k}.png`;
			const fpath = normalizePath(`${imgDir}/${fname}`);
			await writeBinary(vault, fpath, crop);
			const caption = ref.caption ? `\n*${ref.caption}*` : "";
			embeds.set(ref.lineIndex, `![[${fpath}]]${caption}`);
		}
		body = applyFigureEmbeds(body, embeds);
	} else {
		// No figure embeds wanted (or no renders): drop leftover FIGURE lines.
		const drop = new Map<number, string>();
		for (const ref of parseFigureReferences(body)) drop.set(ref.lineIndex, "");
		body = applyFigureEmbeds(body, drop);
	}
	if (grounding) body = linkCitations(body, grounding.files, shownPages);
	// release render memory
	renders.clear();
	for (const p of pages) delete p.imageBytes;

	// 6. Assemble note
	const now = new Date().toISOString();
	// Only the books the notes cite: a subject can have dozens.
	const cited = (grounding?.files ?? []).filter((f) => body.includes(`[[${f.path}#page=`));
	const cost = usage.describe(
		providerId,
		config.model,
		grounding !== null && settings.groundingEmbeddings,
	);
	const note = [
		"---",
		`source-pdf: "[[${pdfFile.path}]]"`,
		`generated: ${now}`,
		`provider: ${providerId}`,
		`model: ${config.model}`,
		`slides: ${numPages}`,
		...(cost?.properties ?? []),
		...(cited.length > 0
			? ["grounding-pdfs:", ...cited.map((f) => `  - "[[${f.path}]]"`)]
			: []),
		"---",
		"",
		`# ${base} — Slide Summary`,
		"",
		`> Auto-generated class notes from \`[[${pdfFile.path}]]\` (${numPages} slides) with ${provider.displayName} (\`${config.model}\`) on ${now.slice(0, 10)}.`,
		">",
		...(cost ? [`> ${cost.line}`, ">"] : []),
		"> Equations are in LaTeX: inline `$…$`, display `$$…$$`. Figures were picked and cropped automatically.",
		"",
		body,
		"",
		...(grounding ? ["---", "", coverage.describe(grounding.files), ""] : []),
	].join("\n");

	// 7. Write note
	onProgress?.({ phase: "write", done: 0, total: 1, label: "Writing note…" });
	await ensureFolder(vault, outDir);
	// Use the vault API (not vault.adapter) so the file is indexed and can be
	// opened immediately after creation.
	const existingNote = vault.getAbstractFileByPath(outPath);
	if (existingNote instanceof TFile) {
		await vault.modify(existingNote, note);
	} else {
		await vault.create(outPath, note);
	}
	await clearProgress(progressStore, pdfFile.path);
	onProgress?.({ phase: "write", done: 1, total: 1, label: "Done" });
	return outPath;
}

/** Short stand-in for everything a run's notes depend on. */
async function fingerprintOf(parts: unknown[]): Promise<string> {
	const bytes = new TextEncoder().encode(JSON.stringify(parts));
	const hash = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Folders that only hold the slides of a subject. */
const SLIDE_FOLDER =
	/^(pdfs?|slides?|slide decks?|lectures?|lecture slides|presentations?|handouts?|folien|vorlesung(en)?|lezioni|diapositive)$/i;

/**
 * A subject's folder for notes or figures: an existing one next to the PDF or next to its
 * folder, else a new one. "NLP/Pdf/x.pdf" and "NLP/x.pdf" both give "NLP/Summary".
 */
export function subjectFolder(deck: TFile, name: string): string {
	const dir = deck.parent;
	const up = dir?.parent;
	const inside = (folder: TFolder | null | undefined) =>
		folder?.children.find(
			(c) => c instanceof TFolder && c.name.toLowerCase() === name.toLowerCase(),
		)?.path;
	const existing = inside(dir) ?? (up?.parent ? inside(up) : undefined);
	if (existing) return existing;
	const home = dir && up && SLIDE_FOLDER.test(dir.name) ? up : dir;
	return normalizePath(`${home?.path ?? ""}/${name}`);
}

/** Path for the note, never that of the user's own note or of another deck's. */
async function freeNotePath(
	vault: Vault,
	dir: string,
	base: string,
	deck: TFile,
): Promise<string> {
	for (let i = 0; ; i++) {
		const suffix = i === 0 ? "" : i === 1 ? " (summary)" : ` (summary ${i})`;
		const path = normalizePath(`${dir}/${base}${suffix}.md`);
		const existing = vault.getAbstractFileByPath(path);
		if (!existing) return path;
		if (!(existing instanceof TFile)) continue;
		const source = /^---\r?\n(?:(?!---).*\r?\n)*?source-pdf:(.*)/.exec(
			await vault.read(existing),
		)?.[1];
		if (source === undefined) continue;
		const pdf = /\[\[([^\]|]+)/.exec(source)?.[1] ?? "";
		// A source that is gone was renamed or moved: the note is still ours.
		if (pdf === deck.path || !vault.getAbstractFileByPath(pdf)) return path;
	}
}

/**
 * Up to 0.1.5 all notes were written straight into the output folder. A deck
 * that already has its note there keeps it, instead of getting a second one.
 */
async function hasFlatNote(
	vault: Vault,
	settings: SummarizerSettings,
	deck: TFile,
): Promise<boolean> {
	const note = vault.getAbstractFileByPath(
		normalizePath(`${settings.outputFolder}/${sanitizeBase(deck.basename)}.md`),
	);
	if (!(note instanceof TFile)) return false;
	return (await vault.read(note)).includes(`\nsource-pdf: "[[${deck.path}]]"\n`);
}

async function ensureFolder(vault: Vault, dir: string): Promise<void> {
	const norm = normalizePath(dir);
	if (!norm || norm === "/") return;
	if (vault.getAbstractFileByPath(norm)) return;
	try {
		await vault.createFolder(norm);
	} catch (e) {
		// Folder may have been created concurrently; ignore only that case.
		if (!vault.getAbstractFileByPath(norm)) throw e;
	}
}

async function writeBinary(
	vault: Vault,
	path: string,
	bytes: Uint8Array,
): Promise<void> {
	const existing = vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) {
		await vault.modifyBinary(existing, bytes.buffer as ArrayBuffer);
		return;
	}
	// Leftover non-indexed file (e.g. from an older version): remove it first
	// so createBinary does not fail on a path that exists on disk.
	if (await vault.adapter.exists(path)) await vault.adapter.remove(path);
	await vault.createBinary(path, bytes.buffer as ArrayBuffer);
}
