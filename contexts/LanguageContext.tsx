'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

export type Locale = 'en' | 'sw' | 'ha' | 'fr';

export interface LocaleMeta {
  code: Locale;
  label: string;
  nativeLabel: string;
  dir: 'ltr' | 'rtl';
}

export const SUPPORTED_LOCALES: LocaleMeta[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', dir: 'ltr' },
  { code: 'sw', label: 'Swahili', nativeLabel: 'Kiswahili', dir: 'ltr' },
  { code: 'ha', label: 'Hausa', nativeLabel: 'Hausa', dir: 'ltr' },
  { code: 'fr', label: 'French', nativeLabel: 'Français', dir: 'ltr' },
];

export type TranslationKey =
  // Common
  | 'common.appName'
  | 'common.loading'
  | 'common.error'
  | 'common.retry'
  | 'common.cancel'
  | 'common.confirm'
  | 'common.save'
  | 'common.close'
  | 'common.language'
  | 'common.selectLanguage'
  // Key planting
  | 'planting.title'
  | 'planting.subtitle'
  | 'planting.plantKey'
  | 'planting.keyPlanted'
  | 'planting.keyPlantedSuccess'
  | 'planting.keyPlantedError'
  | 'planting.plantingInProgress'
  | 'planting.treeSpecies'
  | 'planting.location'
  | 'planting.quantity'
  | 'planting.notes'
  | 'planting.submit'
  | 'planting.verificationPending'
  | 'planting.verified'
  | 'planting.rejected'
  | 'planting.stewardType'
  | 'planting.farmer'
  | 'planting.nonFarmerSteward'
  | 'planting.urbanPlanter'
  | 'planting.communitySchool'
  | 'planting.verifier'
  // Rewards
  | 'rewards.title'
  | 'rewards.subtitle'
  | 'rewards.balance'
  | 'rewards.claim'
  | 'rewards.claimSuccess'
  | 'rewards.claimError'
  | 'rewards.pending'
  | 'rewards.available'
  | 'rewards.claimed'
  | 'rewards.credits'
  | 'rewards.ecologicalImpact'
  | 'rewards.benefactorFunded'
  | 'rewards.history'
  | 'rewards.noRewards'
  | 'rewards.claimReward'
  | 'rewards.claiming'
  | 'rewards.totalEarned'
  | 'rewards.rewardAmount'
  | 'rewards.rewardDate'
  | 'rewards.rewardStatus'
  | 'rewards.stewardReward'
  | 'rewards.farmerReward'
  // Accessibility / notifications
  | 'a11y.languageChanged'
  | 'a11y.languageChangeFailed'
  | 'a11y.unsupportedLocale';

type TranslationDictionary = Record<TranslationKey, string>;

const en: TranslationDictionary = {
  'common.appName': 'Farm Credit',
  'common.loading': 'Loading...',
  'common.error': 'Something went wrong',
  'common.retry': 'Retry',
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.save': 'Save',
  'common.close': 'Close',
  'common.language': 'Language',
  'common.selectLanguage': 'Select language',

  'planting.title': 'Plant a Key',
  'planting.subtitle': 'Register a planted key and earn ecological impact credits',
  'planting.plantKey': 'Plant Key',
  'planting.keyPlanted': 'Key planted',
  'planting.keyPlantedSuccess': 'Your key has been planted successfully.',
  'planting.keyPlantedError': 'Unable to plant the key. Please try again.',
  'planting.plantingInProgress': 'Planting in progress...',
  'planting.treeSpecies': 'Tree species',
  'planting.location': 'Location',
  'planting.quantity': 'Quantity',
  'planting.notes': 'Notes',
  'planting.submit': 'Submit planting',
  'planting.verificationPending': 'Verification pending',
  'planting.verified': 'Verified',
  'planting.rejected': 'Rejected',
  'planting.stewardType': 'Steward type',
  'planting.farmer': 'Farmer',
  'planting.nonFarmerSteward': 'Non-farmer steward',
  'planting.urbanPlanter': 'Urban planter',
  'planting.communitySchool': 'Community school',
  'planting.verifier': 'Verifier',

  'rewards.title': 'Rewards',
  'rewards.subtitle': 'Ecological impact credits funded by benefactors',
  'rewards.balance': 'Balance',
  'rewards.claim': 'Claim',
  'rewards.claimSuccess': 'Reward claimed successfully.',
  'rewards.claimError': 'Unable to claim reward. Please try again.',
  'rewards.pending': 'Pending',
  'rewards.available': 'Available',
  'rewards.claimed': 'Claimed',
  'rewards.credits': 'Credits',
  'rewards.ecologicalImpact': 'Ecological impact',
  'rewards.benefactorFunded': 'Funded by benefactors',
  'rewards.history': 'Reward history',
  'rewards.noRewards': 'No rewards yet.',
  'rewards.claimReward': 'Claim reward',
  'rewards.claiming': 'Claiming...',
  'rewards.totalEarned': 'Total earned',
  'rewards.rewardAmount': 'Amount',
  'rewards.rewardDate': 'Date',
  'rewards.rewardStatus': 'Status',
  'rewards.stewardReward': 'Steward reward',
  'rewards.farmerReward': 'Farmer reward',

  'a11y.languageChanged': 'Language changed to {language}.',
  'a11y.languageChangeFailed': 'Could not save language preference.',
  'a11y.unsupportedLocale': 'Unsupported language "{locale}". Falling back to English.',
};

const sw: TranslationDictionary = {
  'common.appName': 'Farm Credit',
  'common.loading': 'Inapakia...',
  'common.error': 'Hitilafu imetokea',
  'common.retry': 'Jaribu tena',
  'common.cancel': 'Ghairi',
  'common.confirm': 'Thibitisha',
  'common.save': 'Hifadhi',
  'common.close': 'Funga',
  'common.language': 'Lugha',
  'common.selectLanguage': 'Chagua lugha',

  'planting.title': 'Panda Ufunguo',
  'planting.subtitle': 'Sajili ufunguo uliopandwa na upate mikopo ya athari za mazingira',
  'planting.plantKey': 'Panda Ufunguo',
  'planting.keyPlanted': 'Ufunguo umepandwa',
  'planting.keyPlantedSuccess': 'Ufunguo wako umepandwa kwa mafanikio.',
  'planting.keyPlantedError': 'Imeshindwa kupanda ufunguo. Tafadhali jaribu tena.',
  'planting.plantingInProgress': 'Upandaji unaendelea...',
  'planting.treeSpecies': 'Aina ya mti',
  'planting.location': 'Mahali',
  'planting.quantity': 'Idadi',
  'planting.notes': 'Maelezo',
  'planting.submit': 'Wasilisha upandaji',
  'planting.verificationPending': 'Uthibitishaji unasubiri',
  'planting.verified': 'Imethibitishwa',
  'planting.rejected': 'Imekataliwa',
  'planting.stewardType': 'Aina ya msimamizi',
  'planting.farmer': 'Mkulima',
  'planting.nonFarmerSteward': 'Msimamizi asiye mkulima',
  'planting.urbanPlanter': 'Mpandaji wa mijini',
  'planting.communitySchool': 'Shule ya jamii',
  'planting.verifier': 'Mthibitishaji',

  'rewards.title': 'Zawadi',
  'rewards.subtitle': 'Mikopo ya athari za mazingira inayofadhiliwa na wafadhili',
  'rewards.balance': 'Salio',
  'rewards.claim': 'Dai',
  'rewards.claimSuccess': 'Zawadi imedaiwa kwa mafanikio.',
  'rewards.claimError': 'Imeshindwa kudai zawadi. Tafadhali jaribu tena.',
  'rewards.pending': 'Inasubiri',
  'rewards.available': 'Inapatikana',
  'rewards.claimed': 'Imedaiwa',
  'rewards.credits': 'Mikopo',
  'rewards.ecologicalImpact': 'Athari za mazingira',
  'rewards.benefactorFunded': 'Inafadhiliwa na wafadhili',
  'rewards.history': 'Historia ya zawadi',
  'rewards.noRewards': 'Bado hakuna zawadi.',
  'rewards.claimReward': 'Dai zawadi',
  'rewards.claiming': 'Inadai...',
  'rewards.totalEarned': 'Jumla iliyopatikana',
  'rewards.rewardAmount': 'Kiasi',
  'rewards.rewardDate': 'Tarehe',
  'rewards.rewardStatus': 'Hali',
  'rewards.stewardReward': 'Zawadi ya msimamizi',
  'rewards.farmerReward': 'Zawadi ya mkulima',

  'a11y.languageChanged': 'Lugha imebadilishwa kuwa {language}.',
  'a11y.languageChangeFailed': 'Imeshindwa kuhifadhi mapendeleo ya lugha.',
  'a11y.unsupportedLocale': 'Lugha "{locale}" haitumiki. Inatumia Kiingereza.',
};

const ha: TranslationDictionary = {
  'common.appName': 'Farm Credit',
  'common.loading': 'Ana lodi...',
  'common.error': 'Wani abu ya yi kuskure',
  'common.retry': 'Sake gwadawa',
  'common.cancel': 'Soke',
  'common.confirm': 'Tabbatar',
  'common.save': 'Ajiye',
  'common.close': 'Rufe',
  'common.language': 'Harshe',
  'common.selectLanguage': 'Zaɓi harshe',

  'planting.title': 'Dasa Maɓalli',
  'planting.subtitle': 'Yi rijistar maɓallin da aka dasa kuma sami kuɗin tasirin muhalli',
  'planting.plantKey': 'Dasa Maɓalli',
  'planting.keyPlanted': 'An dasa maɓalli',
  'planting.keyPlantedSuccess': 'An yi nasarar dasa maɓallinka.',
  'planting.keyPlantedError': 'Ba a iya dasa maɓallin ba. Don Allah sake gwadawa.',
  'planting.plantingInProgress': 'Ana dasawa...',
  'planting.treeSpecies': 'Nau\'in itace',
  'planting.location': 'Wuri',
  'planting.quantity': 'Adadi',
  'planting.notes': 'Bayanai',
  'planting.submit': 'Aika dasawa',
  'planting.verificationPending': 'Ana jiran tabbatarwa',
  'planting.verified': 'An tabbatar',
  'planting.rejected': 'An ƙi',
  'planting.stewardType': 'Nau\'in mai kula',
  'planting.farmer': 'Manomi',
  'planting.nonFarmerSteward': 'Mai kula ba manomi ba',
  'planting.urbanPlanter': 'Mai dasawa a birni',
  'planting.communitySchool': 'Makarantar al\'umma',
  'planting.verifier': 'Mai tabbatarwa',

  'rewards.title': 'Lada',
  'rewards.subtitle': 'Kuɗin tasirin muhalli da masu taimako ke bayarwa',
  'rewards.balance': 'Ma\'auni',
  'rewards.claim': 'Nema',
  'rewards.claimSuccess': 'An yi nasarar neman lada.',
  'rewards.claimError': 'Ba a iya neman lada ba. Don Allah sake gwadawa.',
  'rewards.pending': 'Ana jira',
  'rewards.available': 'Akwai',
  'rewards.claimed': 'An nemi',
  'rewards.credits': 'Kuɗi',
  'rewards.ecologicalImpact': 'Tasirin muhalli',
  'rewards.benefactorFunded': 'Masu taimako ne suka bayar',
  'rewards.history': 'Tarihin lada',
  'rewards.noRewards': 'Babu lada tukuna.',
  'rewards.claimReward': 'Nemi lada',
  'rewards.claiming': 'Ana nema...',
  'rewards.totalEarned': 'Jimillar da aka samu',
  'rewards.rewardAmount': 'Adadi',
  'rewards.rewardDate': 'Kwanan wata',
  'rewards.rewardStatus': 'Matsayi',
  'rewards.stewardReward': 'Ladar mai kula',
  'rewards.farmerReward': 'Ladar manomi',

  'a11y.languageChanged': 'An canza harshe zuwa {language}.',
  'a11y.languageChangeFailed': 'Ba a iya adana zaɓin harshe ba.',
  'a11y.unsupportedLocale': 'Harshen "{locale}" ba a goyan bayansa. Ana amfani da Turanci.',
};

const fr: TranslationDictionary = {
  'common.appName': 'Farm Credit',
  'common.loading': 'Chargement...',
  'common.error': 'Une erreur est survenue',
  'common.retry': 'Réessayer',
  'common.cancel': 'Annuler',
  'common.confirm': 'Confirmer',
  'common.save': 'Enregistrer',
  'common.close': 'Fermer',
  'common.language': 'Langue',
  'common.selectLanguage': 'Choisir la langue',

  'planting.title': 'Planter une clé',
  'planting.subtitle': 'Enregistrez une clé plantée et gagnez des crédits d\'impact écologique',
  'planting.plantKey': 'Planter la clé',
  'planting.keyPlanted': 'Clé plantée',
  'planting.keyPlantedSuccess': 'Votre clé a été plantée avec succès.',
  'planting.keyPlantedError': 'Impossible de planter la clé. Veuillez réessayer.',
  'planting.plantingInProgress': 'Plantation en cours...',
  'planting.treeSpecies': 'Espèce d\'arbre',
  'planting.location': 'Emplacement',
  'planting.quantity': 'Quantité',
  'planting.notes': 'Notes',
  'planting.submit': 'Soumettre la plantation',
  'planting.verificationPending': 'Vérification en attente',
  'planting.verified': 'Vérifié',
  'planting.rejected': 'Rejeté',
  'planting.stewardType': 'Type de gardien',
  'planting.farmer': 'Agriculteur',
  'planting.nonFarmerSteward': 'Gardien non agriculteur',
  'planting.urbanPlanter': 'Planteur urbain',
  'planting.communitySchool': 'École communautaire',
  'planting.verifier': 'Vérificateur',

  'rewards.title': 'Récompenses',
  'rewards.subtitle': 'Crédits d\'impact écologique financés par des bienfaiteurs',
  'rewards.balance': 'Solde',
  'rewards.claim': 'Réclamer',
  'rewards.claimSuccess': 'Récompense réclamée avec succès.',
  'rewards.claimError': 'Impossible de réclamer la récompense. Veuillez réessayer.',
  'rewards.pending': 'En attente',
  'rewards.available': 'Disponible',
  'rewards.claimed': 'Réclamé',
  'rewards.credits': 'Crédits',
  'rewards.ecologicalImpact': 'Impact écologique',
  'rewards.benefactorFunded': 'Financé par des bienfaiteurs',
  'rewards.history': 'Historique des récompenses',
  'rewards.noRewards': 'Aucune récompense pour le moment.',
  'rewards.claimReward': 'Réclamer la récompense',
  'rewards.claiming': 'Réclamation...',
  'rewards.totalEarned': 'Total gagné',
  'rewards.rewardAmount': 'Montant',
  'rewards.rewardDate': 'Date',
  'rewards.rewardStatus': 'Statut',
  'rewards.stewardReward': 'Récompense du gardien',
  'rewards.farmerReward': 'Récompense de l\'agriculteur',

  'a11y.languageChanged': 'Langue changée en {language}.',
  'a11y.languageChangeFailed': 'Impossible d\'enregistrer la préférence de langue.',
  'a11y.unsupportedLocale': 'Langue "{locale}" non prise en charge. Retour à l\'anglais.',
};

export const TRANSLATIONS: Record<Locale, TranslationDictionary> = {
  en,
  sw,
  ha,
  fr,
};

export const STORAGE_KEY = 'farm-credit:language';

export interface LanguageContextValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  supportedLocales: LocaleMeta[];
  localeMeta: LocaleMeta;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

function isSupportedLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as LocaleMeta[]).some((l) => l.code === value);
}

function getLocaleMeta(locale: Locale): LocaleMeta {
  return SUPPORTED_LOCALES.find((l) => l.code === locale) ?? SUPPORTED_LOCALES[0];
}

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') {
    return 'en';
  }

  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) {
      if (isSupportedLocale(stored)) {
        return stored;
      }
      console.warn(`[LanguageContext] ${TRANSLATIONS.en['a11y.unsupportedLocale'].replace('{locale}', stored)}`);
    }
  } catch (error) {
    console.warn('[LanguageContext] Unable to read language preference from localStorage.', error);
  }

  const browserLocale = window.navigator?.language?.split('-')[0]?.toLowerCase();
  if (browserLocale && isSupportedLocale(browserLocale)) {
    return browserLocale;
  }

  return 'en';
}

export interface LanguageProviderProps {
  children: React.ReactNode;
  initialLocale?: Locale;
}

export function LanguageProvider({ children, initialLocale }: LanguageProviderProps) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? detectInitialLocale());

  const localeMeta = useMemo(() => getLocaleMeta(locale), [locale]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    document.documentElement.lang = locale;
    document.documentElement.dir = localeMeta.dir;
  }, [locale, localeMeta.dir]);

  const setLocale = useCallback((nextLocale: Locale) => {
    if (!isSupportedLocale(nextLocale)) {
      console.warn(`[LanguageContext] ${TRANSLATIONS.en['a11y.unsupportedLocale'].replace('{locale}', String(nextLocale))}`);
      return;
    }

    setLocaleState(nextLocale);

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, nextLocale);
      } catch (error) {
        console.warn(`[LanguageContext] ${TRANSLATIONS[nextLocale]['a11y.languageChangeFailed']}`, error);
      }
    }

    const meta = getLocaleMeta(nextLocale);
    console.info(
      `[LanguageContext] ${TRANSLATIONS[nextLocale]['a11y.languageChanged'].replace('{language}', meta.nativeLabel)}`,
    );
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>): string => {
      const dictionary = TRANSLATIONS[locale] ?? TRANSLATIONS.en;
      let template = dictionary[key] ?? TRANSLATIONS.en[key] ?? key;

      if (vars) {
        template = template.replace(/\{(\w+)\}/g, (match, name: string) => {
          const value = vars[name];
          return value === undefined ? match : String(value);
        });
      }

      return template;
    },
    [locale],
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      locale,
      dir: localeMeta.dir,
      setLocale,
      t,
      supportedLocales: SUPPORTED_LOCALES,
      localeMeta,
    }),
    [locale, localeMeta, setLocale, t],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
}

export interface LanguageSelectorProps {
  className?: string;
  id?: string;
  'aria-label'?: string;
}

export function LanguageSelector({
  className,
  id = 'language-selector',
  'aria-label': ariaLabel,
}: LanguageSelectorProps) {
  const { locale, setLocale, t, supportedLocales } = useLanguage();

  const handleChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value;
    if (isSupportedLocale(next)) {
      setLocale(next);
    } else {
      console.warn(`[LanguageSelector] ${t('a11y.unsupportedLocale', { locale: next })}`);
    }
  };

  return (
    <div className={className} data-testid="language-selector">
      <label htmlFor={id} className="sr-only">
        {t('common.selectLanguage')}
      </label>
      <select
        id={id}
        value={locale}
        onChange={handleChange}
        aria-label={ariaLabel ?? t('common.selectLanguage')}
        className="language-selector__select"
      >
        {supportedLocales.map((meta) => (
          <option key={meta.code} value={meta.code} lang={meta.code}>
            {meta.nativeLabel}
          </option>
        ))}
      </select>
    </div>
  );
}

export default LanguageContext;