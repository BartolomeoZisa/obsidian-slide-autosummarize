import type { ProgressStore } from "./progress";
import { App, FuzzySuggestModal, Menu, Notice, Plugin, TFile, normalizePath } from "obsidian";
import {
	DEFAULT_SETTINGS,
	SummarizerSettings,
	summarizePdfFile,
} from "./summarizer";
import { isGroundingPath, subjectReferences } from "./grounding";
import { SummarizeOptionsModal } from "./options-modal";
import { currentModel } from "./llm/retired-models";
import { ProviderModal } from "./provider-modal";
import { SlideAutosummarizeSettingTab } from "./settings";

class PdfPickerModal extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly pdfs: TFile[],
		private readonly onPick: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder("Pick a PDF to summarize");
	}

	getItems(): TFile[] {
		return this.pdfs;
	}

	getItemText(file: TFile): string {
		return file.name;
	}

	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}

export default class SlideAutosummarizePlugin extends Plugin {
	settings: SummarizerSettings = { ...DEFAULT_SETTINGS };
	private readonly running = new Map<string, { name: string; stop: () => void }>();

	async onload(): Promise<void> {
		await this.loadSettings();
		const settingTab = new SlideAutosummarizeSettingTab(this.app, this);
		this.addSettingTab(settingTab);
		const openProvider = () => new ProviderModal(this.app, settingTab).open();

		// A click only opens the menu, so that a stray one costs nothing.
		const openMenu = (evt: MouseEvent) => {
			const menu = new Menu();
			for (const run of this.running.values()) {
				menu.addItem((item) =>
					item
						.setTitle(`Stop summarizing ${run.name}`)
						.setIcon("circle-stop")
						.onClick(run.stop),
				);
			}
			const f = this.activePdfFile();
			if (f && !this.running.has(f.path)) this.addSummarizeItems(menu, f);
			menu.addItem((item) =>
				item
					.setTitle("Pick a PDF from the current folder…")
					.setIcon("folder-open")
					.onClick(() => this.pickPdf()),
			);
			menu.addItem((item) =>
				item
					.setTitle("Change provider or API key…")
					.setIcon("key-round")
					.onClick(openProvider),
			);
			menu.showAtMouseEvent(evt);
		};
		// Obsidian stores the icon's position and visibility under this title:
		// changing it resets both for everyone.
		const ribbon = this.addRibbonIcon("sparkles", "Summarize active PDF", (evt) => {
			// Obsidian also reports right and middle clicks here.
			if (evt.button === 0) openMenu(evt);
		});
		this.registerDomEvent(ribbon, "contextmenu", (evt) => {
			// Replaces Obsidian's own ribbon menu on this icon only.
			evt.preventDefault();
			evt.stopPropagation();
			openMenu(evt);
		});

		this.addCommand({
			id: "stop-summarizing",
			name: "Stop summarizing",
			checkCallback: (checking) => {
				if (this.running.size === 0) return false;
				if (!checking) for (const run of this.running.values()) run.stop();
				return true;
			},
		});

		this.addCommand({
			id: "summarize-active-pdf",
			name: "Summarize active PDF",
			checkCallback: (checking) => {
				const f = this.activePdfFile();
				if (!f) return false;
				if (!checking) void this.runForFile(f);
				return true;
			},
		});

		this.addCommand({
			id: "summarize-active-pdf-options",
			name: "Summarize active PDF with options…",
			checkCallback: (checking) => {
				const f = this.activePdfFile();
				if (!f) return false;
				if (!checking) this.openOptions(f);
				return true;
			},
		});

		this.addCommand({
			id: "change-provider",
			name: "Change provider or API key…",
			callback: openProvider,
		});

		this.addCommand({
			id: "summarize-pdf-picker",
			name: "Summarize a PDF from the current folder…",
			callback: () => this.pickPdf(),
		});

		// Right-click on a PDF in explorer / link.
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFile && file.extension.toLowerCase() === "pdf") {
					this.addSummarizeItems(menu, file);
				}
			}),
		);

		// Optional auto-summarize for newly added PDFs.
		this.registerEvent(
			this.app.vault.on("create", (file) => {
				if (
					this.settings.autoSummarizeOnCreate &&
					file instanceof TFile &&
					file.extension.toLowerCase() === "pdf" &&
					// Reference material is a source, not a deck to summarize.
					!(
						this.settings.groundingEnabled &&
						isGroundingPath(
							this.settings.groundingPaths,
							this.settings.groundingFolderName,
							file.path,
						)
					)
				) {
					// small delay so the binary is fully flushed to disk
					this.registerInterval(
						window.setTimeout(() => void this.runForFile(file), 1500),
					);
				}
			}),
		);
	}

	async loadSettings(): Promise<void> {
		const data = (await this.loadData()) as Partial<SummarizerSettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data ?? {});
		for (const key of ["geminiModel", "openaiModel", "anthropicModel"] as const) {
			this.settings[key] = currentModel(this.settings[key]);
		}
		// Whoever chose their own folders before this option existed keeps it.
		if (
			data &&
			data.notesPerSubject === undefined &&
			((data.outputFolder ?? DEFAULT_SETTINGS.outputFolder) !==
				DEFAULT_SETTINGS.outputFolder ||
				(data.imageFolder ?? DEFAULT_SETTINGS.imageFolder) !==
					DEFAULT_SETTINGS.imageFolder)
		) {
			this.settings.notesPerSubject = false;
		}
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private activePdfFile(): TFile | null {
		const f = this.app.workspace.getActiveFile();
		return f && f.extension.toLowerCase() === "pdf" ? f : null;
	}

	/** Embedding indexes live in the plugin folder, outside the user's notes. */
	/** Files in a subfolder of the plugin, one per PDF. */
	private fileStore(folder: string): ProgressStore {
		const { adapter, configDir } = this.app.vault;
		const dir = normalizePath(
			`${this.manifest.dir ?? `${configDir}/plugins/${this.manifest.id}`}/${folder}`,
		);
		const fileFor = async (path: string) => {
			const hash = await crypto.subtle.digest(
				"SHA-256",
				new TextEncoder().encode(path),
			);
			const name = Array.from(new Uint8Array(hash).slice(0, 12), (b) =>
				b.toString(16).padStart(2, "0"),
			).join("");
			return `${dir}/${name}.json`;
		};
		return {
			load: async (path) => {
				const file = await fileFor(path);
				return (await adapter.exists(file)) ? adapter.read(file) : null;
			},
			save: async (path, data) => {
				if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
				await adapter.write(await fileFor(path), data);
			},
			remove: async (path) => {
				const file = await fileFor(path);
				if (await adapter.exists(file)) await adapter.remove(file);
			},
		};
	}

	private addSummarizeItems(menu: Menu, file: TFile): void {
		menu.addItem((item) =>
			item
				.setTitle("Summarize PDF slides")
				.setIcon("sparkles")
				.onClick(() => void this.runForFile(file)),
		);
		menu.addItem((item) =>
			item
				.setTitle("Summarize with options…")
				.setIcon("sliders-horizontal")
				.onClick(() => this.openOptions(file)),
		);
	}

	private pickPdf(): void {
		const folder =
			this.app.workspace.getActiveFile()?.parent ?? this.app.vault.getRoot();
		const pdfs = folder.children.filter(
			(f): f is TFile =>
				f instanceof TFile && f.extension.toLowerCase() === "pdf",
		);
		if (pdfs.length === 0) {
			new Notice(
				"No PDF next to the active file. Right-click any PDF in the explorer and choose “Summarize PDF slides”.",
				8000,
			);
			return;
		}
		new PdfPickerModal(this.app, pdfs, (f) => void this.runForFile(f)).open();
	}

	private openOptions(file: TFile): void {
		new SummarizeOptionsModal(this.app, file, this.settings, (options, remember) => {
			void (async () => {
				if (remember) {
					Object.assign(this.settings, options);
					await this.saveSettings();
				}
				await this.runForFile(file, { ...this.settings, ...options });
			})();
		}).open();
	}

	/** Says once that a subject has books while the setting for them is off. */
	private async hintUnusedBooks(file: TFile): Promise<void> {
		const { settings } = this;
		if (settings.groundingEnabled || settings.booksHintShown) return;
		if (subjectReferences(file, settings.groundingFolderName).length === 0) return;
		settings.booksHintShown = true;
		new Notice(
			`This subject has a “${settings.groundingFolderName}” folder, but its books are not used. To use them, turn on “Use reference books” in the settings of Slide Autosummarize.`,
			12000,
		);
		await this.saveSettings();
	}

	/** Guarded entry: one run per file at a time, errors surfaced via Notice. */
	async runForFile(file: TFile, settings = this.settings): Promise<void> {
		if (this.running.has(file.path)) {
			new Notice(`Already summarizing ${file.basename}…`);
			return;
		}
		if (settings === this.settings) await this.hintUnusedBooks(file);
		const controller = new AbortController();
		const { signal } = controller;
		let writing = false;
		let finishedBatches = 0;
		const stop = () => {
			// Too late once the note is being written.
			if (!writing) controller.abort();
		};
		this.running.set(file.path, { name: file.basename, stop });
		let status: HTMLElement | undefined;
		const notice = new Notice(
			createFragment((f) => {
				status = f.createDiv({
					text: `Summarizing ${file.basename}… (extracting slides)`,
				});
				const button = f.createEl("button", {
					text: "Stop",
					cls: "slide-autosummarize-stop",
				});
				button.addEventListener("click", (evt) => {
					evt.stopPropagation();
					stop();
				});
			}),
			0,
		);
		try {
			const stopped = new Promise<never>((_, reject) => {
				signal.addEventListener("abort", () => reject(new Error("Stopped")));
			});
			const work = summarizePdfFile(
				this.app.vault,
				file,
				settings,
				this.fileStore("embeddings"),
				this.fileStore("progress"),
				(p) => {
					signal.throwIfAborted();
					if (p.phase === "write") writing = true;
					if (p.phase === "summarize") finishedBatches = p.done;
					status?.setText(`Summarizing ${file.basename}… ${p.label}`);
				},
				signal,
			);
			// A request already sent cannot be recalled: stop waiting for it, and
			// the run ends by itself at its next step.
			const outPath = await Promise.race([work, stopped]);
			notice.setMessage(`Done → ${outPath}`);
			this.registerInterval(window.setTimeout(() => notice.hide(), 5000));
			const out = this.app.vault.getAbstractFileByPath(outPath);
			if (out instanceof TFile) {
				await this.app.workspace.getLeaf(false).openFile(out);
			}
		} catch (e) {
			notice.hide();
			const next =
				finishedBatches > 0
					? " The finished slides are saved: summarize this PDF again to continue."
					: "";
			if (signal.aborted) {
				new Notice(
					`Stopped summarizing ${file.basename}. No note was written.${next}`,
					8000,
				);
				return;
			}
			const msg = e instanceof Error ? e.message : String(e);
			console.error("slide-autosummarize failed:", e);
			new Notice(`Slide Autosummarize failed: ${msg}${next}`, 15000);
		} finally {
			this.running.delete(file.path);
		}
	}
}
