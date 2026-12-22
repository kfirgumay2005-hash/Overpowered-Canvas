/** Asks for the number and the value of a symbol. */
import { Modal, setTooltip, Setting, type App } from "obsidian";
import type { Translate } from "../../i18n";
import { insertSymbol, UNIT_SYMBOLS } from "./unit-symbols";

const MAX = 80;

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
				input.maxLength = MAX;
				input.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && submit());
			});
			return input;
		};
		const number = field("number", t("circuits.number"), "R1");
		const value = field("value", t("circuits.value"), "10kΩ");
		// They go where the caret is; the value, unless the number is being written.
		let target = value;
		number.addEventListener("focus", () => (target = number));
		value.addEventListener("focus", () => (target = value));
		const signs = this.contentEl.createDiv({ cls: "opc-unit-symbols" });
		for (const group of UNIT_SYMBOLS) {
			signs.createDiv({ cls: "opc-unit-symbols-title", text: t(`circuits.signs.${group.id}`) });
			const row = signs.createDiv({ cls: "opc-unit-symbols-row" });
			for (const { name, text } of group.symbols) {
				const button = row.createEl("button", { cls: "opc-unit-symbol", text, attr: { type: "button" } });
				setTooltip(button, t(`circuits.sign.${name}`), { placement: "top" });
				// The field keeps the focus, so its caret and an on-screen keyboard stay.
				button.addEventListener("mousedown", (e) => e.preventDefault());
				button.addEventListener("click", () => {
					const end = target.value.length;
					const next = insertSymbol(target.value, target.selectionStart ?? end, target.selectionEnd ?? end, text, MAX);
					if (!next) return;
					target.value = next.text;
					target.setSelectionRange(next.caret, next.caret);
					target.dispatchEvent(new Event("input", { bubbles: true }));
				});
			}
		}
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
