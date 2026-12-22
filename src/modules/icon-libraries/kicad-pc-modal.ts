/** Which of the libraries of the KiCad on this computer to bring in: all of them would be hundreds of megabytes. */
import { Modal, type App } from "obsidian";
import type { Translate } from "../../i18n";
import { BASIC_LIBRARIES, type PcLibrary } from "./kicad-sources";

export class PcLibrariesModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly libraries: readonly PcLibrary[],
		/** Names of the libraries that are in the vault already. */
		private readonly here: ReadonlySet<string>,
		private readonly onChoose: (chosen: PcLibrary[]) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { t, contentEl, libraries } = this;
		const basic = (l: PcLibrary) => (BASIC_LIBRARIES as readonly string[]).includes(l.name);
		const chosen = new Set(libraries.filter((l) => basic(l) && !l.mine && !this.here.has(l.name)));
		this.setTitle(t("iconLibraries.fromPc"));
		contentEl.addClass("opc-pc-libraries");
		contentEl.createEl("p", { cls: "setting-item-description", text: t("iconLibraries.fromPc.help") });
		const search = contentEl.createEl("input", { type: "search", attr: { placeholder: t("iconLibraries.fromPc.search"), "aria-label": t("iconLibraries.fromPc.search"), spellcheck: "false" } });
		const list = contentEl.createDiv({ cls: "opc-pc-libraries-list" });
		const foot = contentEl.createDiv({ cls: "modal-button-container" });
		const sum = foot.createSpan({ cls: "opc-pc-libraries-sum" });
		foot.createEl("button", { text: t("common.cancel") }).addEventListener("click", () => this.close());
		const ok = foot.createEl("button", { cls: "mod-cta", text: t("iconLibraries.import") });
		ok.addEventListener("click", () => {
			this.close();
			this.onChoose(libraries.filter((l) => chosen.has(l)));
		});
		const mb = (size: number) => (size / 1e6).toFixed(size < 1e6 ? 2 : 1);
		const count = () => {
			ok.disabled = !chosen.size;
			sum.setText(t("iconLibraries.fromPc.chosen", { count: chosen.size, size: mb([...chosen].reduce((n, l) => n + l.size, 0)) }));
		};
		// The ones to start with come first.
		const rows = [...libraries].sort((a, b) => Number(basic(b)) - Number(basic(a))).map((l) => {
			const row = list.createEl("label", { cls: "opc-pc-library" });
			const box = row.createEl("input", { type: "checkbox" });
			box.checked = chosen.has(l);
			// Another version of it would come in as a second library of that name.
			box.disabled = this.here.has(l.name);
			row.toggleClass("is-here", box.disabled);
			box.addEventListener("change", () => {
				if (box.checked) chosen.add(l);
				else chosen.delete(l);
				count();
			});
			row.createSpan({ cls: "opc-pc-library-name", text: l.name.replace(/_/g, " ") });
			const note = this.here.has(l.name) ? t("iconLibraries.fromPc.here") : l.mine ? t("iconLibraries.fromPc.mine") : "";
			if (note) row.createSpan({ cls: "opc-pc-library-note", text: note });
			row.createSpan({ cls: "opc-pc-library-size", text: `${mb(l.size)} MB` });
			return { row, name: `${l.name} ${l.name.replace(/_/g, " ")}`.toLocaleLowerCase() };
		});
		search.addEventListener("input", () => {
			const query = search.value.trim().toLocaleLowerCase();
			for (const { row, name } of rows) row.toggle(name.includes(query));
		});
		count();
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}
