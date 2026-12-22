/** The languages users download, as they are in the repository. */
import ar from "../../languages/ar.json";
import de from "../../languages/de.json";
import es from "../../languages/es.json";
import fr from "../../languages/fr.json";
import he from "../../languages/he.json";
import ko from "../../languages/ko.json";
import pt from "../../languages/pt.json";
import type { DownloadLocale, LocaleTable } from "../i18n";

export const languages: Record<DownloadLocale, LocaleTable> = { ar, de, es, fr, he, ko, pt };
