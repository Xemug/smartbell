import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './locales/en.json';
import esMX from './locales/es-MX.json';

export const defaultLanguage = 'es-MX';
export type Language = 'es-MX' | 'en';

const STORAGE_KEY = 'smartbell.language';

function savedLanguage(): Language {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : defaultLanguage;
  } catch {
    return defaultLanguage; // Storage blocked: the choice lasts until a reload.
  }
}

// Screen readers and the browser read the page in the language it names.
const nameLanguage = (language: string) => {
  // The tests of the build scripts run without a page.
  if (typeof document !== 'undefined') document.documentElement.lang = language;
};
i18n.on('languageChanged', nameLanguage);

void i18n.use(initReactI18next).init({
  resources: { 'es-MX': { translation: esMX }, en: { translation: en } },
  lng: savedLanguage(),
  fallbackLng: defaultLanguage,
  interpolation: { escapeValue: false },
});

/** Switches the app's language and keeps it on this device. */
export function setLanguage(language: Language) {
  void i18n.changeLanguage(language);
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Storage blocked: see savedLanguage.
  }
}

export default i18n;
