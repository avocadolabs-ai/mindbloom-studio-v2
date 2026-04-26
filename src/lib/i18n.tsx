import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import zh from "@/locales/zh.json";
import en from "@/locales/en.json";
import es from "@/locales/es.json";
import lo from "@/locales/lo.json";
import th from "@/locales/th.json";
import id from "@/locales/id.json";
import vi from "@/locales/vi.json";
import { type Lang, type I18nKey, ALL_LANGS } from "@/lib/i18n.constants";

type LocaleDict = typeof zh;

const dictionaries: Record<Lang, LocaleDict> = { zh, en, es, lo, th, id, vi };

const STORAGE_KEY = "mindbloom.lang";

function detectInitialLang(): Lang {
  if (typeof window === "undefined") return "en";
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored && (ALL_LANGS as string[]).includes(stored)) return stored as Lang;
  const nav = window.navigator.language?.toLowerCase() ?? "";
  if (nav.startsWith("zh")) return "zh";
  if (nav.startsWith("es")) return "es";
  if (nav.startsWith("lo")) return "lo";
  if (nav.startsWith("th")) return "th";
  if (nav.startsWith("id")) return "id";
  if (nav.startsWith("vi")) return "vi";
  return "en";
}

interface I18nCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: I18nKey) => string;
}

// Safe default so consumers never crash if the provider is briefly missing
// (e.g. during a Vite HMR context swap). Falls back to English.
const defaultCtx: I18nCtx = {
  lang: "en",
  setLang: () => {},
  t: (key) => (en as Record<string, string>)[key as string] ?? String(key),
};

const I18nContext = createContext<I18nCtx>(defaultCtx);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);

  const setLang = (l: Lang) => {
    setLangState(l);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, l);
    }
  };

  useEffect(() => {
    if (typeof document !== "undefined") {
      const map: Record<Lang, string> = {
        zh: "zh-CN", en: "en", es: "es", lo: "lo", th: "th", id: "id", vi: "vi",
      };
      document.documentElement.lang = map[lang];
    }
  }, [lang]);

  const t = (key: I18nKey) => dictionaries[lang][key] ?? String(key);

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>{children}</I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}

export function useSlogan() {
  const { lang, t } = useI18n();
  const english = {
    tagline: "AI Second Brain for Knowledge Evolution",
    heroHint: "Your AI Second Brain for learning, capturing, and evolving.",
    brandTagline: "AI Second Brain for Knowledge Evolution",
  };
  if (lang !== "zh") return english;
  return {
    tagline: t("tagline"),
    heroHint: t("heroHint"),
    brandTagline: t("brandTagline"),
  };
}
