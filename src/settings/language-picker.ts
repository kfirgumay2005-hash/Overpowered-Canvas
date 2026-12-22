/** The list of languages in the settings, narrowed by typing. */
import { SuggestModal, type App } from "obsidian";
import { BUILT_IN, DOWNLOADS, type DownloadLocale, type LanguageSetting, type Locale, type Translate } from "../i18n";
import { matches, normalize, queryWords } from "./search";

export interface LanguageChoice {
	id: LanguageSetting;
	label: string;
	/** What typing is compared with: the label, the language's own name and its English name. */
	search: string;
}

/** The name of a language, written in another one. Empty when the device doesn't know it. */
function nameIn(locale: Locale, language: Locale): string {
	try {
		return new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(language) ?? "";
	} catch {
		return "";
	}
}

/** "Same as Obsidian" first, then every language, named in `locale` with its own name beside it. */
export function languageChoices(t: Translate, locale: Locale): LanguageChoice[] {
	const choice = (id: LanguageSetting, label: string): LanguageChoice => ({
		id,
		label,
		search: normalize([label, id, ...(id === "auto" ? [] : [nameIn("en", id), nameIn(id, id)])].join(" ")),
	});
	return [
		choice("auto", t("settings.language.auto")),
		...BUILT_IN.map((id) => choice(id, t(`settings.language.${id}`))),
		...(Object.keys(DOWNLOADS) as DownloadLocale[]).map((id) => {
			const found = nameIn(locale, id);
			const name = found.charAt(0).toLocaleUpperCase(locale) + found.slice(1);
			const own = DOWNLOADS[id];
			return choice(id, !name || own.toLowerCase().startsWith(name.toLowerCase()) ? own : `${name} (${own})`);
		}),
	];
}

export function findLanguages(choices: readonly LanguageChoice[], query: string): LanguageChoice[] {
	const words = queryWords(query);
	return choices.filter((c) => matches(words, c.search));
}

export class LanguagePickModal extends SuggestModal<LanguageChoice> {
	constructor(
		app: App,
		placeholder: string,
		private readonly choices: readonly LanguageChoice[],
		private readonly onPick: (language: LanguageSetting) => unknown,
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.modalEl.addClass("opc-language-list");
	}

	getSuggestions(query: string): LanguageChoice[] {
		return findLanguages(this.choices, query);
	}

	renderSuggestion(choice: LanguageChoice, el: HTMLElement): void {
		el.setText(choice.label);
	}

	onChooseSuggestion(choice: LanguageChoice): void {
		this.onPick(choice.id);
	}
}
