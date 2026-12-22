/** Color fields side by side, one for each part of something, with a button that brings the original colors back. */
import { setIcon, setTooltip } from "obsidian";

export interface SwatchPart {
	id: string;
	label: string;
	/** "#rrggbb" shown now. */
	color: string;
}

/** Any CSS color, also with variables of `el`, as "#rrggbb". */
export function toHex(css: string, el: Element): string {
	const doc = el.ownerDocument;
	const probe = doc.body.createDiv();
	// Variables are read where they are set; the probe only computes the color.
	probe.style.color = css.replace(/var\((--[\w-]+)\)/g, (_, name: string) => getComputedStyle(el).getPropertyValue(name).trim() || "#808080");
	const color = getComputedStyle(probe).color;
	probe.remove();
	const g = doc.createElement("canvas").getContext("2d", { willReadFrequently: true });
	if (!g) return "#808080";
	g.fillStyle = color;
	g.fillRect(0, 0, 1, 1);
	return `#${[...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Fills `el`. `preview` runs while a color is being chosen, `commit` once it is. The returned function
 * commits a color that was still being chosen (the panel closed under it).
 */
export function colorSwatches(el: HTMLElement, parts: readonly SwatchPart[], on: { preview(id: string, color: string): void; commit(id: string, color: string): void; reset: { label: string; run(): void } }): () => void {
	const row = el.createDiv({ cls: "opc-swatches" });
	let open: { id: string; color: string } | null = null;
	const flush = () => {
		const last = open;
		open = null;
		if (last) on.commit(last.id, last.color);
	};
	for (const part of parts) {
		const box = row.createEl("label", { cls: "opc-swatch", attr: { "data-part": part.id } });
		const input = box.createEl("input", { type: "color", value: part.color, attr: { "aria-label": part.label } });
		box.createSpan({ text: part.label });
		input.addEventListener("input", () => {
			if (open && open.id !== part.id) flush();
			open = { id: part.id, color: input.value };
			on.preview(part.id, input.value);
		});
		input.addEventListener("change", flush);
	}
	const reset = row.createEl("button", { cls: "clickable-icon opc-swatch-reset" });
	setIcon(reset, "rotate-ccw");
	setTooltip(reset, on.reset.label);
	reset.addEventListener("click", () => {
		open = null;
		on.reset.run();
	});
	return flush;
}
