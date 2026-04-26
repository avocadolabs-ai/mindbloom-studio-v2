import zh from "@/locales/zh.json";

type LocaleDict = typeof zh;
export type I18nKey = keyof LocaleDict;

export type Lang = "zh" | "en" | "es" | "lo" | "th" | "id" | "vi";

export const LANG_I18N_KEYS: Record<Lang, I18nKey> = {
  zh: "langNameZh",
  en: "langNameEn",
  es: "langNameEs",
  lo: "langNameLo",
  th: "langNameTh",
  id: "langNameId",
  vi: "langNameVi",
};

export const LANG_NATIVE_KEYS: Record<Lang, I18nKey> = {
  zh: "langNativeZh",
  en: "langNativeEn",
  es: "langNativeEs",
  lo: "langNativeLo",
  th: "langNativeTh",
  id: "langNativeId",
  vi: "langNativeVi",
};

export const ALL_LANGS: Lang[] = ["zh", "en", "es", "lo", "th", "id", "vi"];
