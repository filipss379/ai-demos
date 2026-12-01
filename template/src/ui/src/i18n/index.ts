import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import enCommon from "./locales/en/common.json";

// English only. UI strings live in locales/en/common.json; use t("key") in components.
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  supportedLngs: ["en"],
  resources: {
    en: { translation: enCommon },
  },
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
