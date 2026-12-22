/** The parts of each effect that have a color of their own, and how the style sheet hears of them. */
import type { CardEffect, EdgeFlow, PartColors } from "../../data/schema";

export type Effect = CardEffect | EdgeFlow;
type PartName = "light" | "border" | "inner" | "shadow" | "tint" | "dots" | "dashes" | "color";

/** In order: part 1 is `--opc-fx1` in the style sheet. `css` is what it looks like when nothing was chosen. */
export const PARTS: Record<Effect, readonly { name: PartName; css: string }[]> = {
	glow: [{ name: "light", css: "var(--opc-glow)" }],
	neon: [
		{ name: "border", css: "var(--opc-glow)" },
		{ name: "light", css: "var(--opc-glow)" },
		{ name: "inner", css: "var(--opc-glow)" },
	],
	shadow: [{ name: "shadow", css: "#000000" }],
	glass: [
		{ name: "tint", css: "var(--opc-glow)" },
		{ name: "border", css: "#ffffff" },
	],
	aurora: ["#ff5f8f", "#ffb84d", "#4dd9a6", "#4d9fff", "#b56cff"].map((css) => ({ name: "color", css })),
	pulse: [{ name: "light", css: "var(--opc-glow)" }],
	dots: [{ name: "dots", css: "var(--opc-glow)" }],
	dashes: [{ name: "dashes", css: "var(--background-primary)" }],
};

const KEYS = ["1", "2", "3", "4", "5"] as const;

export function setColors(el: HTMLElement | SVGElement, colors: PartColors | undefined): void {
	for (const key of KEYS) {
		const color = colors?.[key];
		if (color) el.style.setProperty(`--opc-fx${key}`, color);
		else el.style.removeProperty(`--opc-fx${key}`);
	}
}

/** Settings: the colors chosen last for each effect. */
export function cleanColors(raw: unknown): Partial<Record<Effect, PartColors>> {
	const out: Partial<Record<Effect, PartColors>> = {};
	if (typeof raw !== "object" || raw === null) return out;
	for (const effect of Object.keys(PARTS) as Effect[]) {
		const from = (raw as Record<string, unknown>)[effect];
		if (typeof from !== "object" || from === null) continue;
		const colors: PartColors = {};
		for (const key of KEYS) {
			const color = (from as Record<string, unknown>)[key];
			if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) colors[key] = color;
		}
		if (Object.keys(colors).length) out[effect] = colors;
	}
	return out;
}
