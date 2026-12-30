/**
 * Visitor-facing copy of the career diagnostic, in Laura's voice (tú). One
 * module feeds the page and the report email (Convex imports it, so keep it
 * free of `@/` aliases). Only Spanish is written: every locale gets it until
 * the other translations exist.
 */
import { LONG_FORM, type DiagnosticAnswer, type DiagnosticTool, type SecondBrake, type Segment } from './engine';

/**
 * Version of the privacy notice under the submit button (the report is sent
 * to the email given). Bump whenever the notice or the marketing sentence
 * changes: each lead stores the version it saw, and the server rejects any other.
 */
export const CONSENT_VERSION = 'diag-consent-2026-10-21';

/**
 * Version of the optional marketing opt-in sentence; stored only on leads who
 * tick it, and as the newsletter row's `consentVersion`.
 */
export const MARKETING_CONSENT_VERSION = 'diag-marketing-2026-10-21';

/**
 * YouTube ids of Laura's ~2 min video per segment (public, embeddable; the cut
 * versions without the closing session offer). Empty hides the player.
 */
export const SEGMENT_VIDEO_IDS: Record<Segment, string> = {
  A: 'dn0GBXYdUdw',
  B: 'B072zjA3U5g',
  C: 'My_U2ND-CVo',
  D: '81_wRxNHZEs',
  E: '7uoyUJ-GwB8',
  M: '2JoMHYh07ew',
};

type ExperienceOptionId = 'y0to2' | 'y3to5' | 'y6to9' | 'y10plus' | 'y10to15' | 'y15plus';

/** What a result body can quote back; the short form only knows `years`. */
export interface BodyContext {
  years: string;
  area?: string;
  channel?: string;
  applications?: string;
  interviews?: string;
  brake?: string;
  /** Already formatted, e.g. "unos 17.500 €". */
  gap?: string;
}

interface SegmentCopy {
  name: string;
  /** The sentence the visitor recognises themselves in, shown above the root cause. */
  hook: string;
  rootCause: string;
  body: (context: BodyContext) => string;
  actions: readonly [string, string, string];
}

const SALARY_BAND_LABELS: Record<string, string> = {
  lt25: 'Menos de 25.000 €',
  s25to40: '25-40.000 €',
  s40to60: '40-60.000 €',
  s60to80: '60-80.000 €',
  gt80: 'Más de 80.000 €',
};

const BREAKPOINT_TITLE = '¿Qué frase se parece más a lo que te pasa?';

/** Both forms ask the timeline the same way. */
const TIMELINE_TITLE = '¿Cuándo quieres estar en otro sitio?';
const TIMELINE_LABELS: Record<string, string> = {
  lt3m: 'Cuanto antes (menos de 3 meses)',
  m3to6: 'En unos meses (3-6)',
  m6to12: 'Antes de un año (6-12)',
  noDate: 'Cuando salga algo que merezca la pena',
};

const ES = {
  intro: {
    title: '«Recibo rechazos, pero nunca el motivo»',
    body: 'Si te suena, responde 3 preguntas y en 1 minuto te digo por qué te pasa y qué haría yo en tu lugar. Es gratis.',
    /** Search result and link preview: the quote above means nothing out of context. */
    metaTitle: '¿Por qué no te contratan?',
    metaDescription: 'Recibes rechazos, pero nunca el motivo real. Yo te lo digo.',
    pick: BREAKPOINT_TITLE,
    signature: 'Laura Pérez, exreclutadora de Amazon',
    photoAlt: 'Laura Pérez, ex-recruiter de Amazon',
  },
  questions: {
    breakpoint: {
      title: BREAKPOINT_TITLE,
      options: {
        notCalled: '«Envío CVs y no me contesta nadie»',
        failInterviews: '«Me llaman, hago la entrevista y luego nada»',
        underpaid: '«Cobro lo mismo que hace 3 años y todo cuesta más»',
        noDirection: '«Quiero cambiar, pero no sé a qué»',
      },
    },
    timeline: {
      title: TIMELINE_TITLE,
      options: TIMELINE_LABELS,
    },
    experience: {
      title: '¿Cuántos años llevas trabajando?',
      options: { y0to2: '0-2 años', y3to5: '3-5 años', y6to9: '6-9 años', y10plus: '10 años o más' },
    },
  } as Record<string, { title: string; options: Record<string, string> }>,
  progress: (current: number, total: number) => `Pregunta ${current} de ${total}`,
  back: 'Atrás',
  capture: {
    /** Optional card under the result: the result never waits for the email. */
    title: '¿Te lo mando por email?',
    name: 'Nombre',
    email: 'Email',
    linkedin: 'URL de tu perfil de LinkedIn',
    notice: 'Te enviaré tu informe a este email. Tratamos tus datos según la',
    privacyLink: 'Política de privacidad',
    marketingOptIn: 'Quiero recibir recursos y ofertas de TŌPTĒCH por email. Puedo darme de baja cuando quiera.',
    submit: 'Enviar a mi email',
    submitting: 'Enviando…',
    /** The server sends at most one report per address a day; it never says which, so no address can be probed. */
    sent: (email: string) => `Hecho. Te llega a ${email} en unos minutos; si no lo ves, mira en promociones o spam.`,
    errors: {
      generic: 'No he podido guardar tus respuestas. Inténtalo de nuevo.',
      rateLimited: 'Demasiados intentos seguidos. Prueba de nuevo en un rato.',
      name: 'Escribe tu nombre.',
      email: 'Revisa tu email: no parece válido.',
      linkedinUrl: 'Pega la URL de tu perfil de linkedin.com o deja el campo vacío.',
    },
  },
  result: {
    funnelLabel: 'Dónde se rompe tu búsqueda',
    funnelBreak: 'Aquí',
    stages: {
      decision: 'Decisión',
      direction: 'Rumbo',
      application: 'Candidatura',
      interview: 'Entrevista',
      offer: 'Oferta',
    },
    rootCauseLabel: 'Tu causa raíz',
    actionsTitle: 'Tus 3 próximos pasos',
    videoTitle: 'Te lo explico en 2 minutos',
    videoPlayLabel: 'Reproducir vídeo',
    ctaTitle: 'Arréglalo con TŌPTĒCH Pro',
    ctaBody: 'Con TŌPTĒCH Pro atacas tu causa raíz con las 6 herramientas durante 3 meses. Pago único, sin renovación.',
    cta: 'Quiero TŌPTĒCH Pro',
    secondary: (tool: string) => `Empezar gratis con ${tool}`,
    toolCta: (tool: string) => `Empieza gratis con ${tool}`,
    quote: (text: string) => `Me dijiste: «${text}». Esto es lo que yo haría en tu lugar.`,
  },
  secondBrakes: {
    money: {
      text: (gap: string | undefined) =>
        gap
          ? `Tu objetivo está ${gap} por encima de lo que cobras. Salary Radar te dice si es realista para tu rol y cómo pedirlo.`
          : 'Estás dejando dinero sobre la mesa. Salary Radar te dice cuánto pedir y cómo.',
    },
    english: {
      text: () => 'Te bloqueas en entrevistas en inglés. Practica tus 6 historias en inglés con Mock Interview.',
    },
  } satisfies Record<SecondBrake, { text: (gap: string | undefined) => string }>,
  tools: {
    cvRoast: { name: 'CV Roast', href: '/cv-roast' },
    mockInterview: { name: 'Mock Interview', href: '/mock-interview' },
    salaryRadar: { name: 'Salary Radar', href: '/salary' },
    resources: { name: 'Resources', href: '/resources' },
  } satisfies Record<DiagnosticTool, { name: string; href: string }>,
  years: {
    y0to2: 'poco tiempo trabajando',
    y3to5: 'entre 3 y 5 años trabajando',
    y6to9: 'entre 6 y 9 años trabajando',
    y10plus: 'más de 10 años trabajando',
    y10to15: 'entre 10 y 15 años trabajando',
    y15plus: 'más de 15 años trabajando',
  } satisfies Record<ExperienceOptionId, string>,
  segments: {
    A: {
      name: 'Invisible',
      hook: '«Mi CV dice lo que he hecho, no lo que valgo»',
      rootCause: 'tu CV no está pasando el primer filtro.',
      body: ({ channel, applications, interviews }) =>
        `${channel && applications && interviews ? `Aplicas por ${channel} y aun así, de ${applications} candidaturas, solo has tenido ${interviews} entrevistas. Cuando el canal es bueno y no te llaman, el` : 'Cuando no te llaman, el'} fallo está en lo que lee el filtro: tu CV y tu LinkedIn cuentan lo que has hecho, no lo que vales.`,
      actions: [
        'Reescribe las 3 primeras líneas de tu CV con un resultado medible.',
        'Cambia el titular de LinkedIn al rol al que quieres llegar, no al que tienes.',
        'Antes de tu próxima candidatura, pasa el CV por CV Roast.',
      ],
    },
    B: {
      name: 'Puerta equivocada',
      hook: '«Envío CVs y no me contesta nadie»',
      rootCause: 'no es tu perfil, es la puerta por la que entras.',
      body: () =>
        'Casi todas tus candidaturas van por Easy Apply o portales. Ahí compites con cientos de CVs por la misma vacante, y muchas ofertas ni se publican: se cubren por referidos. Entrar por un referido es la puerta que mejor funciona.',
      actions: [
        'Pausa el Easy Apply una semana.',
        'Elige 10 empresas y encuentra a una persona dentro de cada una.',
        'Pide un café de 15 minutos, no un trabajo (plantilla en Resources).',
      ],
    },
    C: {
      name: 'Sin dirección',
      hook: '«Quiero cambiar, pero no sé a qué»',
      rootCause: 'tu problema no es encontrar trabajo, es saber cuál buscar.',
      body: ({ years, area }) =>
        `Llevas ${years}${area ? ` en ${area}` : ''} y no tienes claro hacia qué rol ir. Sin un rol objetivo, tu CV intenta gustar a todos y no convence a nadie.`,
      actions: [
        'Apunta 3 roles posibles y lee 5 ofertas de cada uno.',
        'Marca lo que ya sabes hacer: esas son tus habilidades transferibles.',
        'Compara en Salary Radar cuánto se paga cada rol.',
      ],
    },
    D: {
      name: 'Se cae al final',
      hook: '«Me llaman, pero nunca me eligen»',
      rootCause: 'tu perfil interesa, pero no cierras.',
      body: ({ interviews }) =>
        `${interviews && interviews !== '0' ? `Has tenido ${interviews} entrevistas en 3 meses, así que el CV funciona` : 'El CV funciona'}; el fallo está en cómo cuentas tu historia: ejemplos sin resultados, sin estructura o sin preparar el formato de cada empresa.`,
      actions: [
        'Prepara 6 historias con estructura STAR y un número en cada una.',
        'Ensáyalas en voz alta (y en inglés, si es tu caso).',
        'Haz un Mock Interview del rol al que aplicas.',
      ],
    },
    E: {
      name: 'Cómodo pero estancado',
      hook: '«Quiero cambiar, pero me da miedo perder lo que tengo»',
      rootCause: 'tu problema no es el CV; es que cambiar te parece una apuesta.',
      body: ({ brake, gap }) =>
        `Quieres cambiar, pero ${brake ?? 'todavía no te has lanzado'}. Es lógico: tienes algo que perder. Pero quedarte también tiene un precio${gap ? `: ${gap} al año` : ''}.`,
      actions: [
        'Calcula en Salary Radar lo que te cuesta quedarte.',
        'Mira el mercado sin riesgo: activa «Open to work» visible solo para recruiters.',
        'Ten 2 conversaciones exploratorias este mes, sin compromiso.',
      ],
    },
    M: {
      name: 'Dinero sobre la mesa',
      hook: '«Cobro lo mismo que hace 3 años y todo cuesta más»',
      rootCause: 'consigues la oferta, pero no negocias lo que vales.',
      body: () =>
        'Si no sabes tu rango de mercado, la empresa decide por ti. Entre dos personas en el mismo puesto, suele cobrar más la que preguntó.',
      actions: [
        'Antes de hablar de dinero, mira en Salary Radar el rango de tu rol, nivel y ciudad.',
        'Cuando te pregunten tu expectativa, da un rango cuyo mínimo sea tu objetivo, no tu sueldo actual.',
        'Ante una oferta, pide 24 horas y negocia el paquete completo: fijo, variable y teletrabajo.',
      ],
    },
  } satisfies Record<Segment, SegmentCopy>,
  long: {
    intro: {
      title: 'Tu diagnóstico de carrera completo',
      body: '12 preguntas para encontrar dónde se rompe tu búsqueda y qué haría yo en tu lugar. Son 4 minutos y es gratis.',
      start: 'Empezar',
    },
    upTo: (max: number) => `Elige hasta ${max}`,
    upToFull: (max: number) => `Ya tienes ${max}`,
    picked: (count: number, max: number) => `${count} de ${max}`,
    continue: 'Continuar',
    skip: 'Prefiero no decirlo',
    areaPlaceholder: 'Elige tu área',
    freeTextLabel: 'Tu respuesta (opcional)',
    freeTextPlaceholder: 'Ej.: Llevo 8 años en el mismo sitio y mi CV dice lo que he hecho, no lo que valgo',
    freeTextCount: (count: number, max: number) => `${count}/${max}`,
    screens: {
      p1: {
        title: '¿A qué te dedicas y cuántos años llevas?',
        why: 'No se bloquea igual alguien con 3 años que alguien con 12.',
      },
      p2: {
        title: '¿Qué frases te suenan?',
        why: 'Lo que te mueve a cambiar decide qué empresas y qué rol te convienen.',
      },
      p3: { title: '¿En qué punto estás?' },
      p4: {
        title: 'En los últimos 3 meses, ¿cuántos CVs has enviado y cuántas entrevistas has conseguido?',
        why: 'Tu ratio dice más que cualquier CV.',
      },
      p5: { title: '¿Cómo te presentas a las ofertas casi siempre?' },
      p6: { title: '¿Qué frase describe mejor tu búsqueda?', why: 'Es la pregunta clave de tu diagnóstico.' },
      p7: { title: '¿Qué te frena para cambiar ya?', why: 'A veces el bloqueo no está en el proceso, sino antes.' },
      p8: { title: TIMELINE_TITLE },
      p9: { title: '¿Cómo te está afectando la IA en el trabajo?' },
      p10: {
        title: '¿Cuánto cobras y cuánto crees que deberías cobrar? (bruto anual)',
        why: 'Para calcular cuánto dinero estás dejando sobre la mesa.',
        note: 'Es opcional y confidencial.',
      },
      p11: {
        title: 'Si alguien te acompañara hasta firmar el nuevo contrato, ¿cuánto invertirías?',
        why: 'Para recomendarte el siguiente paso que encaja contigo, no uno que no necesitas.',
      },
      p12: { title: 'Si se lo contaras a un amigo, ¿qué le dirías que te está fallando?' },
    } as Record<
      string,
      { title: string; /** Why it is asked, in a tooltip. */ why?: string; /** Stays on the page. */ note?: string }
    >,
    questions: {
      area: {
        label: 'Área',
        options: {
          operations: 'Operaciones y logística',
          product: 'Producto',
          engineering: 'Ingeniería',
          data: 'Datos',
          marketingSales: 'Marketing y ventas',
          financeConsulting: 'Finanzas y consultoría',
          hr: 'RR. HH.',
          legal: 'Legal',
          other: 'Otra',
        },
      },
      experience: {
        label: 'Años',
        options: { y0to2: '0-2', y3to5: '3-5', y6to9: '6-9', y10to15: '10-15', y15plus: 'Más de 15' },
      },
      motivation: {
        options: {
          earnMore: '«Cobro lo mismo que hace 3 años y la compra me cuesta un 20% más»',
          remote: '«Quiero trabajar desde casa o con horario flexible»',
          undervalued: '«Hago más que nadie y no se nota ni en la nómina ni en el cargo»',
          grow: '«Llevo años en el mismo puesto y ya no aprendo nada»',
          changeSector: '«Mi sector se me ha quedado pequeño»',
          roleChangeFear: '«Veo que mi puesto está cambiando y no sé si tendré sitio»',
          layoff: '«Me han despedido o hay un ERE en camino»',
        },
      },
      stage: {
        options: {
          notStarted: '«Lo pienso cada lunes, pero todavía no he movido ficha»',
          casual: '«Miro ofertas de vez en cuando, sin plan»',
          active: '«Busco en serio: aplico cada semana»',
          unemployed: '«Estoy sin trabajo y buscar es ahora mi trabajo»',
        },
      },
      applications: {
        label: 'Candidaturas',
        options: { a0: '0', a1to10: '1-10', a11to30: '11-30', a31to60: '31-60', a60plus: 'Más de 60' },
      },
      interviews: {
        label: 'Entrevistas',
        options: { i0: '0', i1to2: '1-2', i3to5: '3-5', i6plus: '6 o más' },
      },
      channel: {
        options: {
          portals: '«Le doy a Easy Apply o me apunto en portales»',
          companySite: '«Entro en la web de la empresa»',
          referral: '«Alguien de dentro me recomienda»',
          outreach: '«Escribo yo al recruiter o al manager»',
          inbound: '«No aplico: me escriben a mí»',
        },
      },
      breakpoint: {
        options: {
          notCalled: '«Envío CVs y solo recibo silencio o un correo automático»',
          firstInterview: '«Me llaman, pero no paso de la primera entrevista»',
          finals: '«Llego a la final y se lo dan a otro»',
          offerNotWorth: '«Me ofrecen lo mismo que ya cobro, o menos»',
          noDirection: '«Aplico a todo porque no sé qué buscar»',
        },
      },
      brakes: {
        options: {
          layoffs: '«Con la que está cayendo, mejor no moverme»',
          seniority: '«Llevo años aquí: si me voy, pierdo antigüedad, indemnización o conciliación»',
          slowProcesses: '«Los procesos duran meses y al final no compensa»',
          noDirection: '«Quiero cambiar, pero no sé a qué»',
          englishInterviews: '«En inglés me bloqueo y no sé venderme»',
          none: '«Nada: quiero cambiar ya»',
        },
      },
      timeline: {
        options: TIMELINE_LABELS,
      },
      ai: {
        options: {
          unrecognized: '«Con la IA hago el trabajo de dos y cobro lo de uno»',
          fearReplaced: '«Me da miedo que una IA haga mi trabajo en 2 años»',
          empowered: '«La uso y rindo más, pero mi CV no lo cuenta»',
          unaffected: '«Apenas me afecta»',
        },
      },
      currentSalary: { label: 'Cobro ahora', options: SALARY_BAND_LABELS },
      targetSalary: { label: 'Debería cobrar', options: SALARY_BAND_LABELS },
      budget: {
        options: {
          free: '«Por ahora, prefiero recursos gratis»',
          lt200: 'Menos de 200 €',
          b200to600: '200-600 €',
          b600to1500: '600-1.500 €',
          b1500to3000: '1.500-3.000 €',
          gt3000: 'Más de 3.000 €',
        },
      },
    } as Record<string, { label?: string; options: Record<string, string> }>,
    /** How a result body names each answer ("Aplicas por …", "Llevas … en …"). */
    phrases: {
      area: {
        operations: 'operaciones y logística',
        product: 'producto',
        engineering: 'ingeniería',
        data: 'datos',
        marketingSales: 'marketing y ventas',
        financeConsulting: 'finanzas y consultoría',
        hr: 'RR. HH.',
        legal: 'legal',
      },
      channel: {
        portals: 'Easy Apply o portales de empleo',
        companySite: 'la web de la empresa',
        referral: 'referidos',
        outreach: 'mensajes directos a recruiters o managers',
        inbound: 'recruiters que te escriben',
      },
      applications: { a0: '0', a1to10: '1-10', a11to30: '11-30', a31to60: '31-60', a60plus: 'más de 60' },
      interviews: { i0: '0', i1to2: '1-2', i3to5: '3-5', i6plus: '6 o más' },
      /** "Quieres cambiar, pero …": the P7 brake in second person. */
      brakes: {
        layoffs: 'con la que está cayendo, prefieres no moverte',
        seniority: 'te da miedo perder la antigüedad, la indemnización o la conciliación',
        slowProcesses: 'los procesos duran meses y no te compensa',
        noDirection: 'no sabes hacia dónde ir',
        englishInterviews: 'en inglés te bloqueas y no sabes venderte',
      },
    } as Record<string, Record<string, string>>,
  },
  email: {
    subject: (segmentName: string) => `Tu diagnóstico de carrera: ${segmentName}`,
    greeting: 'Hola:',
    intro: 'Aquí tienes tu diagnóstico, para que lo tengas a mano.',
    toolCta: (tool: string) => `Empezar gratis con ${tool}`,
    footer: 'Recibes este email porque pediste tu diagnóstico de carrera en TŌPTĒCH.',
  },
};

export type DiagnosticCopy = typeof ES;

/** TODO(i18n): add en/fr/it copy; every locale reads Spanish until then. */
export function getDiagnosticCopy(_locale: string): DiagnosticCopy {
  return ES;
}

function yearsPhrase(copy: DiagnosticCopy, experienceOptionId: string | undefined): string {
  return copy.years[experienceOptionId as ExperienceOptionId] ?? copy.years.y3to5;
}

/** "unos 17.500 €": dot thousands, without Intl so Convex renders it the same. */
export function formatSalaryGap(euros: number): string {
  return `unos ${String(Math.round(euros)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} €`;
}

/**
 * Everything a result body can quote back, from the stored answers: the
 * same call feeds the page and the report email for both forms.
 */
export function bodyContext(
  copy: DiagnosticCopy,
  answers: readonly DiagnosticAnswer[],
  salaryGap?: number,
): BodyContext {
  const pick = (questionId: string) => answers.find((answer) => answer.questionId === questionId)?.optionId;
  const phrase = (questionId: string) => copy.long.phrases[questionId]?.[pick(questionId) ?? ''];
  const brakeOptions = LONG_FORM.screens.flatMap((screen) => screen.questions).find((q) => q.id === 'brakes')?.options;
  const brake = brakeOptions?.find(
    (option) => option !== 'none' && answers.some((a) => a.questionId === 'brakes' && a.optionId === option),
  );
  return {
    years: yearsPhrase(copy, pick('experience')),
    area: phrase('area'),
    channel: phrase('channel'),
    applications: phrase('applications'),
    interviews: phrase('interviews'),
    brake: brake && copy.long.phrases.brakes[brake],
    gap: salaryGap ? formatSalaryGap(salaryGap) : undefined,
  };
}
