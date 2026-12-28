'use client';

import { useTranslation as useI18nTranslation } from 'react-i18next';
import type { SupportedLanguage } from '@/lib/i18n/config';
import { SUPPORTED_LANGUAGES, isRTL, normalizeLanguage } from '@/lib/i18n/config';
import { useLanguage } from '@/contexts/LanguageContext';

interface UseAppTranslationReturn {
  t: ReturnType<typeof useI18nTranslation>['t'];
  language: SupportedLanguage;
  changeLanguage: (lang: SupportedLanguage) => Promise<void>;
  isRTLLanguage: boolean;
  supportedLanguages: ReadonlyArray<SupportedLanguage>;
  formatDate: (date: Date, options?: Intl.DateTimeFormatOptions) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatCurrency: (value: number, currency?: string) => string;
}

const LOCALE_MAP: Record<SupportedLanguage, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
  ja: 'ja-JP',
  zh: 'zh-CN',
  hi: 'hi-IN',
  ar: 'ar-SA',
  sw: 'sw-KE',
  ha: 'ha-NG',
};

export function useAppTranslation(): UseAppTranslationReturn {
  const { t, i18n } = useI18nTranslation();
  const languageContext = useLanguage();

  // Prefer the LanguageContext language so the selector and translations stay in sync,
  // falling back to the i18next instance when the provider is not mounted.
  const language = normalizeLanguage(languageContext?.language ?? i18n.language);

  const locale = LOCALE_MAP[language];

  async function changeLanguage(lang: SupportedLanguage): Promise<void> {
    const normalized = normalizeLanguage(lang);

    if (!SUPPORTED_LANGUAGES.includes(normalized)) {
      console.warn(
        `[useTranslation] Unsupported language "${lang}" requested; falling back to "${normalized}".`
      );
    }

    if (languageContext?.setLanguage) {
      await languageContext.setLanguage(normalized);
    }

    await i18n.changeLanguage(normalized);
    // Update <html> dir and lang attributes for accessibility + RTL prep
    document.documentElement.lang = normalized;
    document.documentElement.dir = isRTL(normalized) ? 'rtl' : 'ltr';
  }

  function formatDate(date: Date, options?: Intl.DateTimeFormatOptions): string {
    return new Intl.DateTimeFormat(locale, options).format(date);
  }

  function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(locale, options).format(value);
  }

  function formatCurrency(value: number, currency = 'USD'): string {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    }).format(value);
  }

  return {
    t,
    language,
    changeLanguage,
    isRTLLanguage: isRTL(language),
    supportedLanguages: SUPPORTED_LANGUAGES,
    formatDate,
    formatNumber,
    formatCurrency,
  };
}

export default useAppTranslation;
