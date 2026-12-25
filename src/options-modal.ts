import { App, Modal, Setting, TFile } from "obsidian";
import { resolveReferences } from "./grounding";
import type { SummarizerSettings } from "./summarizer";

type OptionKey =
	| "aiExplanations"
	| "embedImagesInNote"
	| "groundingEnabled"
	| "groundingKeywords"
	| "groundingContents"
	| "groundingEmbeddings"
	| "customInstructions";

export type RunOptions = Pick<SummarizerSettings, OptionKey>;

/** The settings that change most often, at hand for one deck. */
export class SummarizeOptionsModal extends Modal {
	private readonly options: RunOptions;

	constructor(
		app: App,
		private readonly deck: TFile,
		private readonly settings: SummarizerSettings,
		private readonly onSubmit: (options: RunOptions, remember: boolean) => void,
	) {
		super(app);
		this.options = {
			aiExplanations: settings.aiExplanations,
			embedImagesInNote: settings.embedImagesInNote,
			groundingEnabled: settings.groundingEnabled,
			groundingKeywords: settings.groundingKeywords,
			groundingContents: settings.groundingContents,
			groundingEmbeddings: settings.groundingEmbeddings,
			customInstructions: settings.customInstructions,
		};
	}

	onOpen(): void {
		this.titleEl.setText(`Summarize ${this.deck.basename}`);
		this.draw();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private draw(): void {
		const { contentEl, options } = this;
		contentEl.empty();
		new Setting(contentEl)
			.setName("AI explanations")
			.setDesc("Answers open questions and fills gaps, in boxes marked “AI”. Can be wrong.")
			.addToggle((t) =>
				t.setValue(options.aiExplanations).onChange((v) => {
					options.aiExplanations = v;
				}),
			);
		// Figures are found in the slide images, so they need them.
		if (this.settings.includeImages) {
			new Setting(contentEl)
				.setName("Figures")
				.setDesc("Crops the relevant figures from the slides into the note.")
				.addToggle((t) =>
					t.setValue(options.embedImagesInNote).onChange((v) => {
						options.embedImagesInNote = v;
					}),
				);
		}
		new Setting(contentEl)
			.setName("Use reference books")
			.setDesc(this.describeBooks())
			.addToggle((t) =>
				t.setValue(options.groundingEnabled).onChange((v) => {
					options.groundingEnabled = v;
					this.draw();
				}),
			);
		if (options.groundingEnabled) {
			this.addSearch("Keywords", "Local and instant.", "groundingKeywords");
			this.addSearch(
				"Table of contents",
				"One extra request to your LLM.",
				"groundingContents",
			);
			this.addSearch(
				"Embeddings (Gemini)",
				this.settings.geminiApiKey
					? "Sends slides and book pages to Google; slow the first time."
					: "Needs a Gemini API key (see the plugin settings).",
				"groundingEmbeddings",
			);
		}
		new Setting(contentEl).setName("Extra instructions").addTextArea((t) =>
			t
				.setPlaceholder("Focus on the proofs")
				.setValue(options.customInstructions)
				.onChange((v) => {
					options.customInstructions = v;
				}),
		);
		new Setting(contentEl)
			.addButton((b) =>
				b.setButtonText("Save as default and summarize").onClick(() => this.submit(true)),
			)
			.addButton((b) =>
				b
					.setButtonText("Summarize")
					.setCta()
					.onClick(() => this.submit(false)),
			);
	}

	private addSearch(
		name: string,
		desc: string,
		key: "groundingKeywords" | "groundingContents" | "groundingEmbeddings",
	): void {
		new Setting(this.contentEl)
			.setName(`Search: ${name}`)
			.setDesc(desc)
			.addToggle((t) =>
				t.setValue(this.options[key]).onChange((v) => {
					this.options[key] = v;
				}),
			);
	}

	private describeBooks(): string {
		const { groundingPaths, groundingFolderName } = this.settings;
		try {
			const books = resolveReferences(
				this.app.vault,
				groundingPaths,
				groundingFolderName,
				this.deck,
			);
			return books.length > 0
				? `Found: ${books.map((b) => b.basename).join(", ")}`
				: `None found. Put PDFs in a folder named “${groundingFolderName}” next to this PDF or in a parent folder.`;
		} catch (e) {
			return e instanceof Error ? e.message : String(e);
		}
	}

	private submit(remember: boolean): void {
		this.close();
		this.onSubmit(this.options, remember);
	}
}
