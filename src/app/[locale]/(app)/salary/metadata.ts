import type { Metadata } from 'next';
import type { SalaryLocale } from '@/lib/salary/config';
import { buildLocalizedMetadata, resolveLocale } from '@/lib/seo/localized-metadata';

type SalaryMetadataContent = {
  title: string;
  description: string;
  keywords: string[];
  socialDescription: string;
};

const CONTENT: Record<SalaryLocale, SalaryMetadataContent> = {
  es: {
    title: 'Salary Radar - Calculadora de salarios tech',
    description:
      'Calculadora de salarios tech: compara salario base y compensación total por rol, experiencia, mercado, moneda y periodo de pago antes de negociar.',
    keywords: [
      'salarios tech',
      'calculadora salarial internacional',
      'sueldo programador',
      'compensación total',
      'cuánto gana un desarrollador',
      'salarios software engineer',
    ],
    socialDescription: 'Compara salario base y compensación total para el mercado, moneda y periodo que elijas.',
  },
  en: {
    title: 'Salary Radar - Tech salary calculator',
    description:
      'Tech salary calculator: compare base salary and total compensation by role, experience, market, currency, and pay period before you negotiate.',
    keywords: [
      'tech salaries',
      'international salary calculator',
      'developer salary',
      'total compensation',
      'software engineer salaries',
    ],
    socialDescription:
      'Compare base salary and total compensation for the market, currency, and pay period you choose.',
  },
  fr: {
    title: 'Salary Radar - Calculateur de salaires tech',
    description:
      "Calculateur de salaires tech : compare le salaire de base et la rémunération totale selon le rôle, l'expérience, le marché, la devise et la période.",
    keywords: [
      'salaires tech',
      'calculateur de salaire international',
      'salaire développeur',
      'rémunération totale',
      'salaires software engineer',
    ],
    socialDescription:
      'Compare le salaire de base et la rémunération totale pour le marché, la devise et la période de ton choix.',
  },
  it: {
    title: 'Salary Radar - Calcolatore di stipendi tech',
    description:
      'Calcolatore di stipendi tech: confronta stipendio base e retribuzione totale per ruolo, esperienza, mercato, valuta e periodo prima di negoziare.',
    keywords: [
      'stipendi tech',
      'calcolatore stipendio internazionale',
      'stipendio sviluppatore',
      'retribuzione totale',
      'stipendi software engineer',
    ],
    socialDescription:
      'Confronta stipendio base e retribuzione totale per il mercato, la valuta e il periodo che scegli.',
  },
};

export function getSalaryMetadata(locale: string): Metadata {
  const resolvedLocale = Object.hasOwn(CONTENT, locale) ? (locale as SalaryLocale) : 'en';
  const content = CONTENT[resolvedLocale];
  // The shared builder carries the social card (image, locale, type, siteName);
  // only the social copy is salary-specific.
  const shared = buildLocalizedMetadata(resolveLocale(resolvedLocale), content, '/salary');

  return {
    ...shared,
    keywords: content.keywords,
    openGraph: { ...shared.openGraph, description: content.socialDescription },
    twitter: { ...shared.twitter, description: content.socialDescription },
  };
}

/** The metadata of the tool's page and of a saved analysis's page (`[id]`). */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return getSalaryMetadata(locale);
}
