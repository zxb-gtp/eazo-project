"use client";

import { useCallback, useSyncExternalStore } from "react";
import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  changeLocale,
  getLocalePreference,
  normalizeLocale,
  supportedLocales,
  type LocaleCode,
  type LocalePreference,
} from "@/i18n";

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();

  const subscribePreference = useCallback(
    (sync: () => void) => {
      i18n.on("languageChanged", sync);
      window.addEventListener("eazo-locale-preference-changed", sync);
      window.addEventListener("storage", sync);
      return () => {
        i18n.off("languageChanged", sync);
        window.removeEventListener("eazo-locale-preference-changed", sync);
        window.removeEventListener("storage", sync);
      };
    },
    [i18n]
  );

  const preference = useSyncExternalStore(
    subscribePreference,
    getLocalePreference,
    () => "system" as LocalePreference
  );

  const activeLocale = normalizeLocale(i18n.resolvedLanguage || i18n.language) ?? "zh-CN";
  const resolvedLabel = supportedLocales.find((l) => l.code === activeLocale)?.nativeLabel ?? activeLocale;

  async function handleChange(value: string) {
    if (value === "system") {
      await changeLocale("system");
      return;
    }
    const locale = normalizeLocale(value);
    if (locale) await changeLocale(locale as LocaleCode);
  }

  return (
    <div className="me-locale-pill">
      <Languages className="me-locale-icon" aria-hidden="true" />
      <label htmlFor="app-locale" className="sr-only">
        {t("language.label")}
      </label>
      <select
        id="app-locale"
        className="me-locale-select"
        data-el="language-select"
        value={preference}
        onChange={(e) => void handleChange(e.target.value)}
        title={preference === "system" ? t("language.followSystemWithLanguage", { language: resolvedLabel }) : resolvedLabel}
      >
        <option value="system" style={{ backgroundColor: "#131024", color: "#f7f4ff" }}>
          {t("language.followSystem")}
        </option>
        <option value="zh-CN" style={{ backgroundColor: "#131024", color: "#f7f4ff" }}>
          {t("language.zhCN")}
        </option>
        <option value="en-US" style={{ backgroundColor: "#131024", color: "#f7f4ff" }}>
          {t("language.enUS")}
        </option>
      </select>
    </div>
  );
}
