/** The languages users download, as they are in the repository. */
import files from "language-files";
import type { LocaleTable } from "../i18n";

export const languages: Record<string, LocaleTable | undefined> = files;
