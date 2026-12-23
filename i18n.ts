import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './messages/en.json';
import sw from './messages/sw.json';
import ha from './messages/ha.json';
import fr from './messages/fr.json';

export type LanguageCode = 'en' | 'sw' | 'ha' | 'fr' | 'es' | 'zh' | 'ar';

export interface LanguageMetadata {
  code: LanguageCode;
  name: string;
  nativeName: string;
  dir: 'ltr' | 'rtl';
}

export const languageMetadata: Record<LanguageCode, LanguageMetadata> = {
  en: { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' },
  sw: { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', dir: 'ltr' },
  ha: { code: 'ha', name: 'Hausa', nativeName: 'Hausa', dir: 'ltr' },
  fr: { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr' },
  es: { code: 'es', name: 'Spanish', nativeName: 'Español', dir: 'ltr' },
  zh: { code: 'zh', name: 'Chinese', nativeName: '中文', dir: 'ltr' },
  ar: { code: 'ar', name: 'Arabic', nativeName: 'العربية', dir: 'rtl' },
};

const resources = {
  en: { translation: en },
  sw: { translation: sw },
  ha: { translation: ha },
  fr: { translation: fr },
  es: { translation: en },
  zh: { translation: en },
  ar: { translation: en },
};

export const supportedLngs: LanguageCode[] = ['en', 'sw', 'ha', 'fr', 'es', 'zh', 'ar'];

export const getDir = (lng: string): 'ltr' | 'rtl' =>
  languageMetadata[lng as LanguageCode]?.dir ?? 'ltr';

export const getLanguageMetadata = (lng: string): LanguageMetadata =>
  languageMetadata[lng as LanguageCode] ?? languageMetadata.en;

export const getSupportedLanguages = (): LanguageMetadata[] =>
  supportedLngs.map((code) => languageMetadata[code]);

export function initI8n() {
  if (!i18n.isInitialized) {
    i18n.use(initReactI18next).init({
      resources,
      fallbackLng: 'en',
      supportedLngs: [...supportedLngs],
      interpolation: { escapeValue: false },
    });
  }
  return i18n;
}

export default i18n;