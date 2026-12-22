/** Packs the languages as the build does (scripts/locale-packs.mjs), from the same files. */
import { deflateSync, strFromU8, strToU8 } from "fflate";
import { en } from "../i18n/locales/en";
import { hi } from "../i18n/locales/hi";
import { ja } from "../i18n/locales/ja";
import { ru } from "../i18n/locales/ru";
import { zh } from "../i18n/locales/zh";

const pack = (table: Record<string, string>) => btoa(strFromU8(deflateSync(strToU8(JSON.stringify(Object.keys(en).map((key) => table[key])))), true));
export default { zh: pack(zh), ja: pack(ja), hi: pack(hi), ru: pack(ru) };
