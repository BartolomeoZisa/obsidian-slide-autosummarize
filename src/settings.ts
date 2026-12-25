import {
	App,
	PluginSettingTab,
	Setting,
	SettingDefinitionControl,
	SettingDefinitionItem,
	requireApiVersion,
} from "obsidian";
import type SlideAutosummarizePlugin from "./main";
import { DEFAULT_SETTINGS, SummarizerSettings } from "./summarizer";
import { getProvider, ProviderId } from "./llm/factory";

const CUSTOM_MODEL_OPTION = "__custom__";
/** Control-key prefix of the model dropdowns; the rest is the settings key. */
const MODEL_PICK = "pick:";

type ModelKey =
	| "geminiModel"
	| "openaiModel"
	| "anthropicModel"
	| "ollamaModel"
	| "customModel";

const MODEL_PROVIDERS: Record<ModelKey, ProviderId> = {
	geminiModel: "gemini",
	openaiModel: "openai",
	anthropicModel: "anthropic",
	ollamaModel: "ollama",
	customModel: "custom",
};

/** Where to get a key, as a clickable link, and where it ends up. */
function keyHelp(intro: string, url: string): DocumentFragment {
	return createFragment((f) => {
		f.appendText(`${intro} `);
		f.createEl("a", { text: "get a key", href: url });
		f.appendText(
			". Paste it here; it is saved in this vault, so don't share the plugin's data.json.",
		);
	});
}

function isVisible({ visible }: SettingDefinitionControl): boolean {
	return typeof visible !== "function" || visible();
}

interface SettingsGroup {
	heading?: string;
	items: SettingDefinitionControl[];
}

/**
 * All settings are declared once in groups(). Obsidian 1.13+ renders and
 * indexes them through getSettingDefinitions(); older versions call display(),
 * which draws the same declarations by hand.
 */
export class SlideAutosummarizeSettingTab extends PluginSettingTab {
	plugin: SlideAutosummarizePlugin;
	/** Model settings whose free-text field is open, even if the id is a known one. */
	private readonly customModels = new Set<string>();

	constructor(app: App, plugin: SlideAutosummarizePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.groups().map((g) => ({ type: "group", ...g }));
	}

	getControlValue(key: string): unknown {
		if (key.startsWith(MODEL_PICK)) {
			const modelKey = key.slice(MODEL_PICK.length) as ModelKey;
			return this.isCustomModel(modelKey)
				? CUSTOM_MODEL_OPTION
				: this.plugin.settings[modelKey];
		}
		return this.plugin.settings[key as keyof SummarizerSettings];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		if (key.startsWith(MODEL_PICK)) {
			const modelKey = key.slice(MODEL_PICK.length);
			if (value === CUSTOM_MODEL_OPTION) {
				this.customModels.add(modelKey);
				settings[modelKey] = "";
			} else {
				this.customModels.delete(modelKey);
				settings[modelKey] = value;
			}
		} else if (key in MODEL_PROVIDERS) {
			// Keep the field open while typing passes through a known id.
			this.customModels.add(key);
			settings[key] = String(value).trim();
		} else if (
			key === "outputFolder" ||
			key === "summaryFolderName" ||
			key === "figureFolderName" ||
			key === "imageFolder" ||
			key === "groundingFolderName"
		) {
			settings[key] = String(value).trim() || DEFAULT_SETTINGS[key];
		} else if (key === "maxTokens") {
			const n = Math.floor(Number(value));
			if (!(n > 0)) return;
			settings[key] = n;
		} else if (key === "customInstructions" || key === "groundingPaths") {
			settings[key] = value;
		} else {
			settings[key] = typeof value === "string" ? value.trim() : value;
		}
		await this.plugin.saveSettings();
		if (requireApiVersion("1.13.0")) this.refreshDomState();
	}

	/** Fallback for Obsidian versions older than 1.13. */
	display(): void {
		this.renderFallback();
	}

	private renderFallback(): void {
		const { containerEl } = this;
		containerEl.empty();
		for (const group of this.groups()) {
			const items = group.items.filter(isVisible);
			if (items.length === 0) continue;
			if (group.heading) {
				new Setting(containerEl).setName(group.heading).setHeading();
			}
			for (const item of items) {
				this.renderControl(containerEl, item, () => this.renderFallback());
			}
		}
	}

	/** Draws only the provider, its credentials and its model. */
	renderProvider(containerEl: HTMLElement, redraw: () => void): void {
		for (const item of this.providerGroups().flatMap((g) => g.items)) {
			if (isVisible(item)) this.renderControl(containerEl, item, redraw);
		}
	}

	private renderControl(
		containerEl: HTMLElement,
		{ name, desc, control }: SettingDefinitionControl,
		redraw: () => void,
	): void {
		const setting = new Setting(containerEl).setName(name);
		if (desc) setting.setDesc(desc);
		const value = this.getControlValue(control.key);
		const save = (v: unknown) => this.setControlValue(control.key, v);
		// Toggles and dropdowns can show or hide other settings.
		const saveAndRedraw = async (v: unknown) => {
			await save(v);
			redraw();
		};
		switch (control.type) {
			case "toggle":
				setting.addToggle((t) =>
					t.setValue(Boolean(value)).onChange(saveAndRedraw),
				);
				break;
			case "dropdown":
				setting.addDropdown((d) =>
					d
						.addOptions(control.options)
						.setValue(String(value))
						.onChange(saveAndRedraw),
				);
				break;
			case "slider":
				setting.addSlider((sl) =>
					sl
						.setLimits(control.min, control.max, control.step)
						.setValue(Number(value))
						.onChange(save),
				);
				break;
			case "textarea":
				setting.addTextArea((t) =>
					t
						.setPlaceholder(control.placeholder ?? "")
						.setValue(String(value))
						.onChange(save),
				);
				break;
			case "text":
			case "number":
				setting.addText((t) =>
					t
						.setPlaceholder(control.placeholder ?? "")
						.setValue(String(value))
						.onChange(save),
				);
				break;
			default:
				throw new Error(`Unsupported setting control: ${control.type}`);
		}
	}

	private isCustomModel(key: ModelKey): boolean {
		return (
			this.customModels.has(key) ||
			!getProvider(MODEL_PROVIDERS[key]).defaultModels.includes(
				this.plugin.settings[key],
			)
		);
	}

	/**
	 * Model dropdown fed by the provider's curated defaults, plus a
	 * "Custom…" entry revealing a free-text field for any other model id.
	 * Providers without curated models only get the text field.
	 */
	private modelPicker(
		key: ModelKey,
		name: string,
		desc: string,
	): SettingDefinitionControl[] {
		const provider = MODEL_PROVIDERS[key];
		const models = getProvider(provider).defaultModels;
		const active = () => this.plugin.settings.provider === provider;
		if (models.length === 0) {
			return [
				{
					name,
					desc,
					visible: active,
					control: { type: "text", key, placeholder: "model-id" },
				},
			];
		}
		const options: Record<string, string> = {};
		for (const m of models) options[m] = m;
		options[CUSTOM_MODEL_OPTION] = "Custom… (type below)";
		return [
			{
				name,
				desc,
				visible: active,
				control: { type: "dropdown", key: `${MODEL_PICK}${key}`, options },
			},
			{
				name: `${name} (custom)`,
				desc: "Exact model id, as listed by the provider.",
				visible: () => active() && this.isCustomModel(key),
				control: { type: "text", key, placeholder: models[0] },
			},
		];
	}

	private providerGroups(): SettingsGroup[] {
		const s = () => this.plugin.settings;
		const curated = "Curated defaults, or Custom for any other model id.";
		return [
			{
				items: [
					{
						name: "LLM provider",
						desc: "Modular backend. Gemini first; Ollama runs fully local.",
						control: {
							type: "dropdown",
							key: "provider",
							options: {
								gemini: "Google Gemini",
								openai: "OpenAI",
								anthropic: "Anthropic Claude",
								ollama: "Ollama (local)",
								custom: "Custom OpenAI-compatible",
							},
						},
					},
				],
			},
			{
				heading: "Provider credentials & models",
				items: [
					{
						name: "Gemini API key",
						desc: keyHelp("Needed to start. Free to create with a Google account:", "https://aistudio.google.com/apikey"),
						visible: () =>
							s().provider === "gemini" ||
							(s().groundingEnabled && s().groundingEmbeddings),
						control: { type: "text", key: "geminiApiKey", placeholder: "Paste key…" },
					},
					...this.modelPicker("geminiModel", "Gemini model", curated),
					{
						name: "OpenAI API key",
						desc: keyHelp("Needed to start. Billed separately from ChatGPT:", "https://platform.openai.com/api-keys"),
						visible: () => s().provider === "openai",
						control: { type: "text", key: "openaiApiKey", placeholder: "Paste key…" },
					},
					...this.modelPicker("openaiModel", "OpenAI model", curated),
					{
						name: "Anthropic API key",
						desc: keyHelp("Needed to start. Billed separately from a Claude subscription:", "https://console.anthropic.com/settings/keys"),
						visible: () => s().provider === "anthropic",
						control: { type: "text", key: "anthropicApiKey", placeholder: "Paste key…" },
					},
					...this.modelPicker("anthropicModel", "Anthropic model", curated),
					{
						name: "Ollama base URL",
						desc: "OpenAI-compatible endpoint. The default local server address works as-is.",
						visible: () => s().provider === "ollama",
						control: { type: "text", key: "ollamaBaseUrl" },
					},
					...this.modelPicker(
						"ollamaModel",
						"Ollama model",
						"Vision-capable model recommended (qwen3-vl, gemma4, molmo3), or Custom for any installed tag.",
					),
					{
						name: "Base URL",
						desc: "Any OpenAI-compatible /chat/completions endpoint",
						visible: () => s().provider === "custom",
						control: { type: "text", key: "customBaseUrl" },
					},
					{
						name: "API key (if needed)",
						visible: () => s().provider === "custom",
						control: { type: "text", key: "customApiKey" },
					},
					...this.modelPicker(
						"customModel",
						"Model",
						"Exact model id served by the endpoint.",
					),
				],
			},
		];
	}

	private groups(): SettingsGroup[] {
		const s = () => this.plugin.settings;
		return [
			...this.providerGroups(),
			{
				heading: "Notes",
				items: [
					{
						name: "AI explanations",
						desc: "When a slide asks a question without answering it, or leaves something unclear, the model explains it in a box marked “AI”. These come from the model's own knowledge, so they can be wrong.",
						control: { type: "toggle", key: "aiExplanations" },
					},
					{
						name: "Embed relevant figures in the note",
						desc: "Crops the LLM-picked figures (diagrams, charts, photos) via bounding boxes and embeds only those — never full slides.",
						control: { type: "toggle", key: "embedImagesInNote" },
					},
					{
						name: "Extra instructions",
						desc: "Appended to every summarization prompt (language, depth, focus…).",
						control: {
							type: "textarea",
							key: "customInstructions",
							placeholder: "Language, level, and focus instructions.",
						},
					},
					{
						name: "Auto-summarize new PDF files",
						desc: "Watch the vault: every newly created .pdf gets summarized automatically.",
						control: { type: "toggle", key: "autoSummarizeOnCreate" },
					},
				],
			},
			{
				heading: "Reference books",
				items: [
					{
						name: "Use reference books",
						desc: "Look up the slides in your own PDFs (textbook, lecture script, papers), and cite the pages used. Put each subject's books in a References folder beside its slides, for example NLP/References.",
						control: { type: "toggle", key: "groundingEnabled" },
					},
					{
						name: "Book folder name",
						desc: "Put each subject's books in a folder with this name, next to its slides or in a parent folder. Only the closest one is used.",
						visible: () => s().groundingEnabled,
						control: { type: "text", key: "groundingFolderName" },
					},
					{
						name: "Books for all subjects",
						desc: "Optional. Extra books used for every deck: vault paths, one per line. A folder includes every PDF inside it.",
						visible: () => s().groundingEnabled,
						control: {
							type: "textarea",
							key: "groundingPaths",
							placeholder: "Handbooks/maths.pdf",
						},
					},
					{
						name: "Search by keywords",
						desc: "Suggested. Local, free and instant. Turn on several searches to merge their results: we suggest keywords + table of contents, plus embeddings if you have a Gemini API key. With all three off, keywords are used.",
						visible: () => s().groundingEnabled,
						control: { type: "toggle", key: "groundingKeywords" },
					},
					{
						name: "Search by table of contents",
						desc: "Suggested with any provider. Asks your LLM once per deck which book sections fit the slides. Needs books with a table of contents or clear headings.",
						visible: () => s().groundingEnabled,
						control: { type: "toggle", key: "groundingContents" },
					},
					{
						name: "Search by embeddings (Gemini)",
						desc: "Suggested with a Gemini API key. Also matches diagrams and formulas, but sends your slides and an image of every reference page to Google. Large books can take more than a day to index on the free tier.",
						visible: () => s().groundingEnabled,
						control: { type: "toggle", key: "groundingEmbeddings" },
					},
					{
						name: "Reference text per LLM call",
						desc: "Maximum characters of reference passages sent with each batch. Lower it for local models with a small context window.",
						visible: () => s().groundingEnabled,
						control: {
							type: "slider",
							key: "groundingBudgetChars",
							min: 2000,
							max: 40000,
							step: 2000,
						},
					},
				],
			},
			{
				heading: "Folders",
				items: [
					{
						name: "Keep notes with each subject",
						desc: "Notes and figures go into folders beside the subject's slides. Turn off to collect them all in one place.",
						control: { type: "toggle", key: "notesPerSubject" },
					},
					{
						name: "Summary folder name",
						desc: "For example, slides in NLP/Pdf get their notes in NLP/Summary. Created when needed.",
						visible: () => s().notesPerSubject,
						control: { type: "text", key: "summaryFolderName" },
					},
					{
						name: "Figure folder name",
						desc: "For example, figures of slides in NLP/Pdf go into NLP/Attachments, in one folder per note.",
						visible: () => s().notesPerSubject,
						control: { type: "text", key: "figureFolderName" },
					},
					{
						name: "Output folder",
						desc: "Markdown notes are written here, one per PDF, in the same subfolders as the PDFs.",
						visible: () => !s().notesPerSubject,
						control: { type: "text", key: "outputFolder" },
					},
					{
						name: "Image folder",
						visible: () => !s().notesPerSubject,
						desc: "Cropped figures live here, in the same subfolders as the PDFs, and get embedded in the note.",
						control: { type: "text", key: "imageFolder" },
					},
				],
			},
			{
				heading: "Advanced",
				items: [
					{
						name: "Send slide images to the LLM",
						desc: "Multimodal input. Required for figure detection (bounding boxes). Disable for text-only models or to save tokens.",
						control: { type: "toggle", key: "includeImages" },
					},
					{
						name: "Slides per LLM call",
						desc: "Batch size. 2–4 keeps context tight; larger saves calls but risks truncation.",
						control: { type: "slider", key: "pagesPerBatch", min: 1, max: 10, step: 1 },
					},
					{
						name: "Render scale",
						desc: "Higher = sharper images for the LLM, more tokens. 2.0 ≈ good default.",
						control: { type: "slider", key: "renderScale", min: 1, max: 4, step: 0.5 },
					},
					{
						name: "Max tokens",
						desc: "Cap on the answer of each LLM call. OpenAI and Claude models that think first get extra room for that.",
						control: { type: "number", key: "maxTokens", min: 1, step: 1 },
					},
					{
						name: "Temperature",
						desc: "On = omit temperature from API calls (each provider uses its own default). Off = send the slider value. Newer OpenAI and Claude models only accept their default, so it is not sent to them.",
						control: { type: "toggle", key: "useDefaultTemperature" },
					},
					{
						name: "Custom temperature",
						visible: () => !s().useDefaultTemperature,
						control: { type: "slider", key: "temperature", min: 0, max: 2, step: 0.1 },
					},
					{
						name: "Auto-retry on overload",
						desc: "Retries each batch on transient errors (429, 5xx, timeouts) with exponential backoff, respecting any delay the server asks for. 0 = fail immediately.",
						control: { type: "slider", key: "maxRetries", min: 0, max: 10, step: 1 },
					},
					{
						name: "Fix math for Obsidian",
						desc: "Some models write formulas between backslash brackets, which Obsidian shows as plain text. This turns them into $…$ and $$…$$. Turn it off if normal text in brackets ends up as math.",
						control: { type: "toggle", key: "fixMath" },
					},
					{
						name: "Keep full slide renders",
						desc: "Also save every rendered slide PNG to disk for reference (not embedded in the note).",
						control: { type: "toggle", key: "saveFullPages" },
					},
				],
			},
		];
	}
}
