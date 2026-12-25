import { App, Modal, Setting } from "obsidian";
import type { SlideAutosummarizeSettingTab } from "./settings";

/** Provider, API key and model, without going through the settings. */
export class ProviderModal extends Modal {
	constructor(
		app: App,
		private readonly tab: SlideAutosummarizeSettingTab,
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText("Provider and API key");
		this.draw();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private draw(): void {
		this.contentEl.empty();
		this.tab.renderProvider(this.contentEl, () => this.draw());
		new Setting(this.contentEl)
			.setDesc("Changes are saved as you make them.")
			.addButton((b) =>
				b
					.setButtonText("Done")
					.setCta()
					.onClick(() => this.close()),
			);
	}
}
