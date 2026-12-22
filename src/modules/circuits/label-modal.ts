/** Asks for the number and the value of a symbol. */
import { Modal, Setting, type App } from "obsidian";
import type { Translate } from "../../i18n";

export interface NumberAndValue {
	number: string;
	value: string;
}

export class LabelModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly now: NumberAndValue,
		private readonly onSubmit: (next: NumberAndValue) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { t } = this;
		const next = { ...this.now };
		this.setTitle(t("circuits.label"));
		this.contentEl.createEl("p", { cls: "setting-item-description", text: t("circuits.label.help") });
		const submit = () => {
			this.close();
			this.onSubmit({ number: next.number.trim(), value: next.value.trim() });
		};
		const field = (key: keyof NumberAndValue, name: string, placeholder: string) => {
			let input!: HTMLInputElement;
			new Setting(this.contentEl).setName(name).addText((text) => {
				input = text.setPlaceholder(placeholder).setValue(next[key]).onChange((v) => (next[key] = v)).inputEl;
				input.addClass(`opc-symbol-${key}`);
				input.maxLength = 80;
				input.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && submit());
			});
			return input;
		};
		const number = field("number", t("circuits.number"), "R1");
		const value = field("value", t("circuits.value"), "10kΩ");
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => this.close()))
			.addButton((b) => b.setButtonText(t("common.apply")).setCta().onClick(submit));
		// New symbols come with a number: the value is what is missing.
		window.setTimeout(() => {
			const first = next.number ? value : number;
			first.focus();
			first.select();
		});
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}
