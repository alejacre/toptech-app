import { resolveLocale, type Locale } from '@/i18n/locales';

/**
 * Localized copy for downloadable resources.
 *
 * Resource records live in the Convex `resourceFiles` table and are authored
 * in Spanish through the admin (the default locale). This map overrides the
 * user-facing copy for the other locales, keyed by slug. A resource without
 * an entry here, or a missing field, falls back to the Convex value, so new
 * resources keep rendering (in Spanish) until their translation is added.
 */
export type ResourceCopy = {
  title: string;
  description: string;
  longDescription?: string;
  features?: string[];
};

type TranslatedLocale = Exclude<Locale, 'es'>;

export const RESOURCE_TRANSLATIONS: Record<TranslatedLocale, Record<string, ResourceCopy>> = {
  en: {
    'cv-ats-friendly': {
      title: 'ATS-Friendly CV',
      description: 'CV template built to get past ATS filters',
      longDescription:
        'A CV template designed specifically to get through the ATS filters used by big tech companies. Clean formatting, a clear structure, and sections tuned to showcase your technical experience.',
      features: [
        'Proven ATS-friendly format',
        'Clear structure for recruiters',
        'Sections tailored for tech roles',
        'Clean, professional design',
      ],
    },
    'cv-career-changer': {
      title: 'Career Changer CV',
      description: 'For professionals moving into tech',
      longDescription:
        'A specialized template for professionals making the move into tech. It puts your transferable skills front and center and frames your experience strategically.',
      features: [
        'Focus on transferable skills',
        'A clear career-change narrative',
        'Personal projects section',
        'Examples from different industries',
      ],
    },
    'cover-letter': {
      title: 'Cover Letter',
      description: 'A cover letter template that opens doors',
      longDescription:
        'A cover letter template with a persuasive structure proven in real hiring processes. It connects your experience to what the company is looking for in a compelling way.',
      features: [
        'Proven persuasive structure',
        'Customizable examples',
        'Storytelling tips',
        'Guide to tailoring it for each company',
      ],
    },
    'linkedin-optimizado': {
      title: 'Optimized LinkedIn Profile',
      description: 'Guide to building a profile that attracts recruiters',
      longDescription:
        'A step-by-step guide to turning your LinkedIn into a recruiter magnet. From your headline to your recommendations, every section is optimized for maximum visibility.',
      features: [
        'Headline formulas that work',
        'Keywords by role and industry',
        'Content strategy',
        'Effective networking',
      ],
    },
    'negociacion-salarial': {
      title: 'Salary Negotiation',
      description: 'How to ask for more (and get it)',
      longDescription:
        'Everything you need to negotiate your salary with confidence. From researching the market to conversation scripts and tactics that work.',
      features: [
        'Real negotiation scripts',
        'Up-to-date market data',
        'Tactics for every scenario',
        'Pre-negotiation checklist',
      ],
    },
    'networking-outreaching': {
      title: 'Networking and Outreach',
      description: 'How to build connections that open doors',
      longDescription:
        'A complete guide to professional networking and cold outreach. Message templates, follow-up strategies, and techniques for building valuable professional relationships.',
      features: ['First-contact templates', 'Follow-up strategies', 'LinkedIn messages', 'Coffee chat techniques'],
    },
    'metodo-star-behavioral': {
      title: 'The STAR Method (Behavioral)',
      description: 'Master behavioral questions with the STAR method',
      longDescription:
        'The most common behavioral questions in tech interviews, with sample answers using the STAR method. Structured preparation to stand out in any interview.',
      features: [
        'Real interview questions',
        'Sample STAR answers',
        'Tips for each question type',
        'Preparation framework',
      ],
    },
    'tracker-aplicaciones': {
      title: 'Job Application Tracker',
      description: 'Spreadsheet to organize your job search',
      longDescription:
        'A complete spreadsheet to track all your applications, follow-ups, and outcomes. Keep your job search organized and never miss an opportunity.',
      features: ['Visual progress dashboard', 'Follow-up system', 'Conversion metrics', 'Organized by status'],
    },
    feedback: {
      title: 'How to Give Good Feedback',
      description:
        'Learn to give feedback that actually helps: the mistakes that ruin it, the key mindset shift, the 3 golden rules, the SBI framework with examples, how to avoid recency bias, and a ready-to-use checklist.',
    },
    framework: {
      title: 'Framework: Market Positioning',
      description:
        'A practical guide to spotting the gap between what the market asks for and what your profile shows. Close it by taking stock of your skills and turning them into evidence (case studies, metrics, and work samples) ready for your CV, LinkedIn, and interviews.',
    },
    'ugc-linkedin': {
      title: 'UGC for Your Personal Brand',
      description: 'Guide to building your own multi-agent system for creating LinkedIn content',
    },
  },
  fr: {
    'cv-ats-friendly': {
      title: 'CV compatible ATS',
      description: 'Modèle de CV optimisé pour passer les filtres ATS',
      longDescription:
        'Un modèle de CV conçu spécialement pour passer les filtres ATS des grandes entreprises tech. Une mise en page épurée, une structure claire et des sections pensées pour mettre en valeur ton expérience technique.',
      features: [
        'Format compatible ATS éprouvé',
        'Structure claire pour les recruteurs',
        'Sections adaptées aux métiers de la tech',
        'Design professionnel et épuré',
      ],
    },
    'cv-career-changer': {
      title: 'CV de reconversion',
      description: 'Pour les professionnels qui se reconvertissent dans la tech',
      longDescription:
        'Un modèle pensé pour les professionnels en reconversion vers la tech. Il met en avant tes compétences transférables et présente ton parcours de façon stratégique.',
      features: [
        'Accent sur les compétences transférables',
        'Un récit de reconversion cohérent',
        'Section projets personnels',
        'Exemples issus de différents secteurs',
      ],
    },
    'cover-letter': {
      title: 'Lettre de motivation',
      description: 'Un modèle de lettre de motivation qui ouvre des portes',
      longDescription:
        "Un modèle de lettre de motivation à la structure persuasive, éprouvée dans de vrais processus de recrutement. Il relie de façon convaincante ton expérience à ce que recherche l'entreprise.",
      features: [
        'Structure persuasive éprouvée',
        'Exemples personnalisables',
        'Conseils de storytelling',
        "Guide pour l'adapter à chaque entreprise",
      ],
    },
    'linkedin-optimizado': {
      title: 'Profil LinkedIn optimisé',
      description: 'Guide pour créer un profil qui attire les recruteurs',
      longDescription:
        'Un guide pas à pas pour faire de ton LinkedIn un véritable aimant à recruteurs. Du titre aux recommandations, chaque section est optimisée pour une visibilité maximale.',
      features: [
        'Des formules de titre qui fonctionnent',
        'Mots-clés par poste et par secteur',
        'Stratégie de contenu',
        'Networking efficace',
      ],
    },
    'negociacion-salarial': {
      title: 'Négociation salariale',
      description: "Comment demander plus (et l'obtenir)",
      longDescription:
        "Tout ce qu'il faut savoir pour négocier ton salaire en toute confiance. De l'étude du marché aux scripts de conversation, en passant par des tactiques qui fonctionnent.",
      features: [
        'De vrais scripts de négociation',
        'Données de marché à jour',
        'Tactiques pour chaque scénario',
        'Checklist avant la négociation',
      ],
    },
    'networking-outreaching': {
      title: 'Networking et prospection',
      description: 'Comment créer des contacts qui ouvrent des portes',
      longDescription:
        'Un guide complet du networking professionnel et de la prise de contact à froid. Modèles de messages, stratégies de relance et techniques pour bâtir des relations professionnelles solides.',
      features: [
        'Modèles de premier contact',
        'Stratégies de relance',
        'Messages pour LinkedIn',
        'Techniques de « coffee chat »',
      ],
    },
    'metodo-star-behavioral': {
      title: 'La méthode STAR (questions comportementales)',
      description: 'Maîtrise les questions comportementales grâce à la méthode STAR',
      longDescription:
        "Les questions comportementales les plus fréquentes en entretien tech, avec des exemples de réponses selon la méthode STAR. Une préparation structurée pour te démarquer dans n'importe quel entretien.",
      features: [
        "De vraies questions d'entretien",
        'Exemples de réponses STAR',
        'Conseils par type de question',
        'Méthode de préparation',
      ],
    },
    'tracker-aplicaciones': {
      title: 'Suivi des candidatures',
      description: "Tableur pour organiser ta recherche d'emploi",
      longDescription:
        "Un tableur complet pour suivre toutes tes candidatures, tes relances et leurs résultats. Garde une recherche d'emploi bien organisée et ne laisse passer aucune opportunité.",
      features: [
        'Tableau de bord visuel de progression',
        'Système de relance',
        'Indicateurs de conversion',
        'Classement par statut',
      ],
    },
    feedback: {
      title: 'Bien donner du feedback',
      description:
        "Apprends à donner un feedback vraiment utile : les erreurs qui le gâchent, le changement d'état d'esprit essentiel, les 3 règles d'or, le modèle SBI avec des exemples, comment éviter le biais de récence et une checklist prête à l'emploi.",
    },
    framework: {
      title: 'Framework : se positionner sur le marché',
      description:
        "Un guide pratique pour repérer l'écart entre ce que demande le marché et ce que montre ton profil. Comble-le en faisant l'inventaire de tes compétences et en les transformant en preuves (cas concrets, indicateurs et livrables) prêtes pour ton CV, LinkedIn et tes entretiens.",
    },
    'ugc-linkedin': {
      title: 'UGC et marque personnelle',
      description: 'Guide pour créer ton système multi-agents de création de contenu sur LinkedIn',
    },
  },
  it: {
    'cv-ats-friendly': {
      title: 'CV ATS-friendly',
      description: 'Modello di CV ottimizzato per superare i filtri ATS',
      longDescription:
        'Un modello di CV pensato apposta per superare i filtri ATS delle grandi aziende tech. Formato pulito, struttura chiara e sezioni ottimizzate per mettere in risalto la tua esperienza tecnica.',
      features: [
        'Formato ATS-friendly collaudato',
        'Struttura chiara per i recruiter',
        'Sezioni ottimizzate per il settore tech',
        'Design professionale e pulito',
      ],
    },
    'cv-career-changer': {
      title: 'CV per chi cambia carriera',
      description: 'Per professionisti che passano al settore tech',
      longDescription:
        'Un modello specifico per i professionisti che stanno passando al settore tech. Mette in evidenza le tue competenze trasferibili e presenta la tua esperienza in modo strategico.',
      features: [
        'Focus sulle competenze trasferibili',
        'Racconto efficace del cambio di carriera',
        'Sezione dedicata ai progetti personali',
        'Esempi da settori diversi',
      ],
    },
    'cover-letter': {
      title: 'Lettera di presentazione',
      description: 'Un modello di lettera di presentazione che apre porte',
      longDescription:
        "Un modello di lettera di presentazione con una struttura persuasiva collaudata nei processi di selezione. Collega in modo convincente la tua esperienza a ciò che cerca l'azienda.",
      features: [
        'Struttura persuasiva collaudata',
        'Esempi personalizzabili',
        'Consigli di storytelling',
        'Guida per adattarla a ogni azienda',
      ],
    },
    'linkedin-optimizado': {
      title: 'Profilo LinkedIn ottimizzato',
      description: 'Guida per creare un profilo che attira i recruiter',
      longDescription:
        'Una guida passo passo per trasformare il tuo LinkedIn in una calamita per recruiter. Dal titolo alle raccomandazioni, ogni sezione è ottimizzata per la massima visibilità.',
      features: [
        'Formule per il titolo che funzionano',
        'Parole chiave per ruolo e settore',
        'Strategia di contenuti',
        'Networking efficace',
      ],
    },
    'negociacion-salarial': {
      title: 'Negoziazione dello stipendio',
      description: 'Come chiedere di più (e ottenerlo)',
      longDescription:
        'Tutto ciò che ti serve per negoziare il tuo stipendio con sicurezza. Dalla ricerca di mercato agli script di conversazione, fino alle tattiche che funzionano.',
      features: [
        'Script di negoziazione reali',
        'Dati di mercato aggiornati',
        'Tattiche per ogni scenario',
        'Checklist pre-negoziazione',
      ],
    },
    'networking-outreaching': {
      title: 'Networking e outreach',
      description: 'Come creare contatti che aprono porte',
      longDescription:
        'Una guida completa al networking professionale e al cold outreach. Modelli di messaggi, strategie di follow-up e tecniche per costruire relazioni professionali di valore.',
      features: [
        'Modelli per il primo contatto',
        'Strategie di follow-up',
        'Messaggi per LinkedIn',
        'Tecniche per i coffee chat',
      ],
    },
    'metodo-star-behavioral': {
      title: 'Metodo STAR (domande comportamentali)',
      description: 'Padroneggia le domande comportamentali con il metodo STAR',
      longDescription:
        'Le domande comportamentali più frequenti nei colloqui tech, con esempi di risposta basati sul metodo STAR. Una preparazione strutturata per distinguerti in qualsiasi colloquio.',
      features: [
        'Domande reali dai colloqui',
        'Risposte di esempio con il metodo STAR',
        'Consigli per ogni tipo di domanda',
        'Metodo di preparazione',
      ],
    },
    'tracker-aplicaciones': {
      title: 'Tracker delle candidature',
      description: 'Foglio di calcolo per organizzare la tua ricerca di lavoro',
      longDescription:
        "Un foglio di calcolo completo per tenere traccia di tutte le tue candidature, dei follow-up e dei risultati. Mantieni organizzata la tua ricerca di lavoro e non perdere mai un'opportunità.",
      features: [
        'Dashboard visiva dei progressi',
        'Sistema di follow-up',
        'Metriche di conversione',
        'Organizzazione per stato',
      ],
    },
    feedback: {
      title: 'Come dare un buon feedback',
      description:
        "Impara a dare un feedback davvero utile: gli errori che lo rovinano, il cambio di mentalità decisivo, le 3 regole d'oro, il framework SBI con esempi, come evitare il bias di recenza e una checklist pronta all'uso.",
    },
    framework: {
      title: 'Framework: posizionamento sul mercato',
      description:
        'Una guida pratica per individuare il divario tra ciò che chiede il mercato e ciò che il tuo profilo dimostra. Colmalo facendo un inventario delle tue competenze e trasformandole in prove concrete (casi, metriche e materiali) pronte per CV, LinkedIn e colloqui.',
    },
    'ugc-linkedin': {
      title: 'UGC e personal brand',
      description: 'Guida per creare il tuo sistema multi-agente per la creazione di contenuti su LinkedIn',
    },
  },
};

type LocalizableResource = {
  slug: string;
  title: string;
  description: string;
  longDescription?: string;
  features?: string[];
};

/**
 * Overlay the locale's copy on a Convex resource. Spanish, and any slug
 * without a translation, keeps the stored value; titles are trimmed because
 * admin-entered titles can carry trailing whitespace.
 */
export function localizeResource<T extends LocalizableResource>(resource: T, rawLocale: string): T {
  const locale = resolveLocale(rawLocale);
  const title = resource.title.trim();
  if (locale === 'es') return title === resource.title ? resource : { ...resource, title };

  const copy = RESOURCE_TRANSLATIONS[locale][resource.slug];
  if (!copy) return { ...resource, title };

  return {
    ...resource,
    title: copy.title,
    description: copy.description,
    // The translated short description is a better fallback than Spanish long copy.
    longDescription: copy.longDescription,
    features: copy.features ?? resource.features,
  };
}
