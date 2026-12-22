/** The symbols offered under the value of a part. `name` is the end of a text key ("circuits.sign.<name>"). */
export interface UnitSymbol<Name extends string> {
	text: string;
	name: Name;
}

const group = <Id extends string, Name extends string>(id: Id, all: Record<Name, string>) => ({ id, symbols: (Object.entries(all) as [Name, string][]).map(([name, text]): UnitSymbol<Name> => ({ name, text })) });

export const UNIT_SYMBOLS = [
	group("units", { ohm: "Ω", volt: "V", ampere: "A", watt: "W", farad: "F", henry: "H", hertz: "Hz", second: "s", siemens: "S", coulomb: "C", ampereHour: "Ah", wattHour: "Wh", voltAmpere: "VA", tesla: "T", weber: "Wb", decibel: "dB", celsius: "°C" }),
	group("prefixes", { pico: "p", nano: "n", micro: "µ", milli: "m", kilo: "k", mega: "M", giga: "G" }),
	group("signs", { plusMinus: "±", percent: "%", ac: "∼", dc: "⎓", phase: "∅", degree: "°", delta: "Δ", phi: "φ", lambda: "λ", omega: "ω", pi: "π", root: "√", squared: "²", times: "×", dot: "·", atMost: "≤", atLeast: "≥", about: "≈", infinity: "∞" }),
] as const;

/** `text` with `symbol` in place of what is selected, and where the caret goes. Null: no room for it. */
export function insertSymbol(text: string, from: number, to: number, symbol: string, max: number): { text: string; caret: number } | null {
	const next = text.slice(0, from) + symbol + text.slice(to);
	return next.length > max ? null : { text: next, caret: from + symbol.length };
}
