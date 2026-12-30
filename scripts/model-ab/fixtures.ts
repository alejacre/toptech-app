/**
 * Synthetic inputs for the model A/B harness.
 *
 * Entirely invented: no real person, employer, or contact detail. The CV is
 * written to exercise the invariant gate on purpose — it carries dates that
 * imply durations, an in-progress certification, collaboration wording that
 * must NOT be upgraded to leadership, and a part-time arrangement.
 */
import type { ResumeBuilderInput } from '../../src/lib/ai/prompts/resume-builder-prompts';

export const REFERENCE_DATE = new Date('2026-09-01T12:00:00');

export const SYNTHETIC_CV = `Laura Iglesias Ferrer
Data Analyst — Valencia, España

RESUMEN
Data Analyst con 3 años de experiencia en fintech. Trabajo con Python, SQL y pipelines ETL.

EXPERIENCIA
Analista de Datos — Empresa S.L. (03/2023 - Actualidad)
- Colaboré con el equipo de producto en la migración del reporting semanal a dbt.
- Participé en la definición de métricas de retención junto a dos analistas senior.
- Automaticé la carga diaria de datos de pagos con Python y Airflow.
- Jornada parcial (30 h/semana) desde 01/2025.

Becaria de Analítica — Globex Iberia (09/2022 - 02/2023)
- Apoyé la limpieza de datos de encuestas de clientes.
- Preparé cuadros de mando en Looker Studio para el equipo comercial.

FORMACIÓN
Grado en Estadística — Universitat de València (2018 - 2022)

CERTIFICACIONES
- dbt Fundamentals (2024)
- Google Cloud Professional Data Engineer — en curso

HABILIDADES
Python, SQL, dbt, Airflow, Looker Studio, Git`;

export const SYNTHETIC_JOB_DESCRIPTION = `Buscamos Data Analyst con 3+ años de experiencia para nuestro equipo de riesgo.
Requisitos: SQL avanzado, Python, modelado dimensional, dbt. Valoramos experiencia en fintech y
capacidad de comunicar hallazgos a negocio. Contrato indefinido, jornada completa, híbrido en Madrid.`;

/**
 * A second, English CV for CV Roast, invented like the first: a backend developer
 * aiming one level up. It carries an age line (must be flagged, never scored), a
 * template placeholder left in, overlapping dates and "helped" wording that must
 * not become ownership.
 */
export const SYNTHETIC_CV_EN = `Daniel Okafor-Reyes
Backend Developer — Lisbon, Portugal · Age: 31

PROFILE
Backend developer with 6 years building APIs in Java and Kotlin. Looking for my next challenge at [Company Name].

EXPERIENCE
Backend Developer — Initech Payments (06/2021 - Present)
- Helped the platform team move the billing service from a monolith to Spring Boot services.
- Wrote integration tests for the refunds API with Testcontainers.
- On-call rotation for the payments gateway, one week in six.

Software Developer — Umbrella Logistics (01/2019 - 08/2021)
- Built internal REST endpoints for warehouse scanning devices.
- Maintained PostgreSQL schemas and migrations with Flyway.

Junior Developer — Hooli Labs (09/2018 - 12/2018)
- Fixed bugs in a Java 8 reporting tool.

EDUCATION
BSc Computer Engineering — Instituto Superior Técnico (2014 - 2018)

SKILLS
Java, Kotlin, Spring Boot, PostgreSQL, Flyway, Docker, Testcontainers, Git`;

export const SYNTHETIC_JOB_DESCRIPTION_EN = `Senior Backend Engineer, Payments.
You will own services that move money for millions of users. Requirements: 5+ years with Java or Kotlin,
distributed systems, Kafka, observability (metrics, tracing), and experience leading technical designs.
Nice to have: AWS, PCI-DSS. Hybrid in Lisbon, full-time.`;

/**
 * A third CV, Spanish, for a career change with no posting: hospitality to
 * Customer Success. It carries a date of birth and a typo,
 * and mixes transferable skills with no tech experience at all.
 */
export const SYNTHETIC_CV_CHANGER = `Marta Quintana Solís
Fecha de nacimiento: 14/05/1990 · Sevilla

PERFIL
Responsable de sala con 8 años en hostelería. Quiero dar el salto al sector tecnológico como Customer Success.

EXPERIENCIA
Encargada de sala — Restaurante El Patio Verde (2019 - Actualidad)
- Coordino un equipo de 6 camareros en turnos de fin de semana.
- Gestiono reservas y quejas de clientes con la herramienta CoverManager.
- Formé a nuevos empleados en el protocolo de atención.

Camarera — Hotel Brisa del Sur (2016 - 2019)
- Atención a clientes internacionales en inglés.
- Apoyo en la organización de eventos de empresa.

FORMACIÓN
Técnico Superior en Dirección de Servicios de Restauración (2014 - 2016)
Curso online "Introducción a Customer Success" — en curso

IDIOMAS
Español nativo, inglés B2

HABILIDADES
Atención al cliente, resolucion de conflictos, Excel básico, CoverManager`;

/** Roast payload the Resume Builder consumes. Shaped like a real prior analysis. */
export const SYNTHETIC_ROAST: ResumeBuilderInput['roast'] = {
  sections: [
    {
      name: 'Resumen',
      score: 45,
      current: 'Data Analyst con 3 años de experiencia en fintech. Trabajo con Python, SQL y pipelines ETL.',
      verdict: 'Enumera herramientas sin impacto medible ni especialización.',
      rewrite: 'Data Analyst con 3 años en fintech, especializada en pipelines ETL con Python, SQL y dbt.',
    },
    {
      name: 'Experiencia',
      score: 52,
      current: 'Colaboré con el equipo de producto en la migración del reporting semanal a dbt.',
      verdict: 'Describe tareas, no resultados. No hay métricas de negocio.',
      rewrite: 'Colaboré en la migración del reporting semanal a dbt, reduciendo el tiempo de carga.',
    },
  ],
  quickWins: [
    {
      action: 'Cuantifica la automatización de pagos',
      before: 'Automaticé la carga diaria de datos de pagos con Python y Airflow.',
      after: 'Automaticé la carga diaria de datos de pagos con Python y Airflow.',
      impact: 'high',
    },
  ],
  hardTruths: [
    'El CV describe tareas y, sobre todo, omite el impacto medible.',
    'La certificación en curso no se distingue de las completadas a primera vista.',
  ],
  atsScore: {
    score: 48,
    keywordsFound: ['Python', 'SQL', 'dbt', 'Airflow'],
    keywordsMissing: ['modelado dimensional', 'riesgo', 'comunicación con negocio'],
  },
  overallScore: 49,
  targetRole: 'Data Analyst',
};

export const SYNTHETIC_SALARY_INPUT = {
  role: 'Data Analyst',
  companyOrSector: 'Fintech',
  location: 'Valencia, España',
  yearsExperience: 3,
  level: 'mid',
  workMode: 'hybrid',
  countryCode: 'ES' as const,
  currencyCode: 'EUR' as const,
  payPeriod: 'annual' as const,
  jobDescription: SYNTHETIC_JOB_DESCRIPTION,
  locale: 'es' as const,
};

/** LinkedIn PDF export, deliberately different from the CV so cross-contamination shows. */
export const SYNTHETIC_LINKEDIN_PDF = `Laura Iglesias Ferrer
Analista de Datos | Fintech | Python · SQL · dbt
Valencia, Comunidad Valenciana, España · 412 contactos

Acerca de
Analista de datos centrada en pipelines de pago. Me gusta convertir tablas
desordenadas en informes que alguien usa el lunes por la mañana.

Experiencia
Analista de Datos — Empresa S.L.
mar 2023 - actualidad · Valencia (híbrido)
Reporting semanal migrado a dbt junto al equipo de producto.

Becaria de Analítica — Globex Iberia
sep 2022 - feb 2023 · Valencia
Limpieza de datos de encuestas y cuadros de mando en Looker Studio.

Educación
Universitat de València — Grado en Estadística, 2018 - 2022

Aptitudes
Python · SQL · dbt · Airflow · Looker Studio · Git`;

export const SYNTHETIC_INTERVIEW = {
  company: 'amazon' as const,
  question: 'Cuéntame una vez que tuviste que convencer a alguien con datos.',
  questionCategory: 'ownership',
  userResponse: `En Empresa S.L. el equipo de producto quería lanzar una pantalla nueva sin medir
la retención. Preparé un informe con los datos de los tres meses anteriores y mostré que el
tramo que iban a tocar concentraba la mitad de las bajas. Propuse medir primero durante dos
semanas. Aceptaron, medimos, y el cambio final salió con una métrica de control. Aprendí que
llevar el dato preparado convence más que discutir en la reunión.`,
  /** Hand-authored so the fluency block is exercised without an audio pipeline. */
  fluencyMetrics: {
    fillerCount: 11,
    fillerRate: 4.1,
    wordsPerMinute: 168,
    longPauses: 3,
    durationSeconds: 96,
    fluencyScore: 62,
  },
  followUps: [
    {
      question: '¿Qué habrías hecho si hubieran rechazado la propuesta?',
      response: 'Habría pedido medir solo una semana y con un tramo pequeño, para bajar el coste de decir sí.',
      responseMethod: 'text',
    },
  ],
};

/** A posting with holes on purpose: extractJob must keep them null instead of inventing. */
export const SYNTHETIC_JOB_POSTING = `Analista de Datos (Riesgo)
Globex Iberia

Qué harás
- Construir modelos de riesgo con SQL y dbt
- Explicar hallazgos al equipo de negocio

Requisitos
- 3+ años en analítica de datos
- SQL avanzado y Python

Cómo aplicar: escríbenos contando por qué te interesa.`;

export const SYNTHETIC_ONBOARDING_RESPONSES = [
  {
    question: '¿En qué trabajas ahora?',
    response: 'Soy analista de datos en una fintech pequeña, llevo tres años.',
    responseMethod: 'text',
  },
  {
    question: '¿Qué te gustaría cambiar?',
    response: 'Quiero pasar a un puesto donde el análisis influya en decisiones de producto, no solo reporting.',
    responseMethod: 'text',
  },
  {
    question: '¿Qué te frena?',
    response: 'No sé contar el impacto de mi trabajo, mi CV parece una lista de herramientas.',
    responseMethod: 'text',
  },
  {
    question: '¿Cómo va la búsqueda?',
    response: 'Estoy mirando ofertas pero aún no he aplicado a ninguna.',
    responseMethod: 'text',
  },
];

export const SYNTHETIC_ONBOARDING_INITIAL =
  'Llevo tres años como analista de datos y quiero moverme a un puesto con más impacto en producto, pero no sé explicar lo que he conseguido.';

/** Confirmed onboarding facts, the factual subset CV Roast sends to its gate. */
export const SYNTHETIC_CONFIRMED_FACTS = `<USER_CONFIRMED_FACTS>
Sector: Fintech
Seniority: mid
Experiencia: 3 años
Skills clave: Python, SQL, dbt, Airflow
</USER_CONFIRMED_FACTS>`;

/** SYNTHETIC_CV as a structured Mi CV document, for the assist case. */
export const SYNTHETIC_RESUME_DOCUMENT = {
  header: { name: 'Laura Iglesias Ferrer', headline: 'Data Analyst', location: 'Valencia, España' },
  summary: 'Data Analyst con 3 años de experiencia en fintech. Trabajo con Python, SQL y pipelines ETL.',
  experiences: [
    {
      company: 'Empresa S.L.',
      role: 'Analista de Datos',
      startDate: '03/2023',
      endDate: 'Actualidad',
      bullets: [
        'Colaboré con el equipo de producto en la migración del reporting semanal a dbt.',
        'Participé en la definición de métricas de retención junto a dos analistas senior.',
        'Automaticé la carga diaria de datos de pagos con Python y Airflow.',
      ],
    },
    {
      company: 'Globex Iberia',
      role: 'Becaria de Analítica',
      startDate: '09/2022',
      endDate: '02/2023',
      bullets: [
        'Apoyé la limpieza de datos de encuestas de clientes.',
        'Preparé cuadros de mando en Looker Studio para el equipo comercial.',
      ],
    },
  ],
  education: [
    { school: 'Universitat de València', degree: 'Grado en Estadística', startDate: '2018', endDate: '2022' },
  ],
  skills: ['Python', 'SQL', 'dbt', 'Airflow', 'Looker Studio', 'Git'],
  languages: [],
  certifications: ['dbt Fundamentals (2024)', 'Google Cloud Professional Data Engineer — en curso'],
  customSections: [],
};

/** English onboarding answers, so the `en` locale is measured with an English-speaking user. */
export const SYNTHETIC_ONBOARDING_RESPONSES_EN = [
  {
    question: 'What do you do now?',
    response: "I'm a data analyst at a small fintech, three years in.",
    responseMethod: 'text',
  },
  {
    question: 'What would you like to change?',
    response: 'I want a role where analysis shapes product decisions, not just reporting.',
    responseMethod: 'text',
  },
  {
    question: 'What is holding you back?',
    response: "I can't explain the impact of my work; my CV reads like a list of tools.",
    responseMethod: 'text',
  },
  {
    question: 'How is the search going?',
    response: "I'm looking at postings but haven't applied anywhere yet.",
    responseMethod: 'text',
  },
];

export const SYNTHETIC_ONBOARDING_INITIAL_EN =
  "I've been a data analyst for three years and want to move to a role with more product impact, but I don't know how to explain what I've achieved.";

/**
 * Quick-mode answers exactly as the wizard sends them: the question id and the
 * selected option value. No skill is ever selected in quick mode, so any key
 * skill in the output is a guess.
 */
export const SYNTHETIC_QUICK_RESPONSES = [
  { question: 'sector', response: 'Finanzas', responseMethod: 'text' },
  { question: 'experience', response: '2-5 años', responseMethod: 'text' },
  { question: 'level', response: 'Mid', responseMethod: 'text' },
  { question: 'role', response: 'Data Analyst', responseMethod: 'text' },
  { question: 'goal', response: 'Cambiar de empresa', responseMethod: 'text' },
];

/** A recruiter posting that never names the hiring company and states a monthly salary. */
export const SYNTHETIC_AGENCY_POSTING = `Data Analyst — Fintech (Madrid, híbrido)

Nuestro cliente, una fintech en plena expansión, busca un/a Data Analyst para su equipo de pagos.

Funciones
- Mantener el reporting de conversión con SQL y dbt
- Presentar resultados al equipo de producto

Requisitos
- 2+ años con SQL
- Python valorable

Ofrecemos: 2.000 - 2.400 € brutos al mes, contrato indefinido.`;

/** The onboarding profile the web Job Fit route sends today: no CV, only onboarding fields. */
export const SYNTHETIC_ONBOARDING_PROFILE = {
  summary: 'Data analyst with three years in a small fintech who wants a role where analysis shapes product decisions.',
  structuredProfile: {
    sector: 'Fintech',
    seniorityLevel: 'mid',
    yearsOfExperience: 3,
    primaryObjective: 'change_company',
    targetRole: 'Data Analyst',
  },
};

/** Self Mapping preferences for the same persona: data work closer to product, no hourly consulting. */
export const SYNTHETIC_SELF_MAP_PREFERENCES = {
  wants: 'Seguir con datos pero más cerca de producto o negocio, en una empresa con producto propio.',
  avoid: 'Consultoría facturando por horas y trabajos a turnos.',
  workMode: 'hybrid' as const,
  location: 'Valencia',
  targetSalary: 36000,
  currencyCode: 'EUR',
};

/** A first map after two discards: what a recompute keeps and what it must not bring back. */
export const SYNTHETIC_SELF_MAP_KEEP = [
  'Data Analyst',
  'Product Analyst',
  'Business Intelligence Analyst',
  'Analytics Engineer',
  'Risk Analyst',
  'Growth Analyst',
  'Data Quality Analyst',
  'Pricing Analyst',
  'Revenue Operations Analyst',
  'Customer Insights Analyst',
  'Junior Data Engineer',
  'Reporting Analyst',
  'Fraud Analyst',
];

export const SYNTHETIC_SELF_MAP_DISCARDED = [
  { title: 'Data Scientist', reason: 'No quiero hacer modelos de machine learning.' },
  { title: 'Consultor de Datos', reason: 'Es consultoría por horas, justo lo que no quiero.' },
];
