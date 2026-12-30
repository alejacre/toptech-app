/**
 * Synthetic CVs, job postings and TOPTECH-internal insights for the context
 * scenarios. The interviewer gets only the CV and the posting; the insights
 * go only to the live-feedback coach (as in production).
 */

export const CV_ES_DATA_ANALYST = `Lucía Romero Gil
Data Analyst · Madrid · lucia.romero@example.com

EXPERIENCIA
Data Analyst  -  Bnext (fintech, tarjetas y pagos), Madrid · 03/2019  -  06/2022
- Dashboards en Looker de adquisición, activación y fraude para Marketing y Riesgos.
- Automaticé el reporting semanal con SQL y Python: de 2 días a 2 horas por semana.
- Modelo de propensión a la baja (churn) con regresión logística para campañas de retención.
- Análisis de cohortes de usuarios por canal de adquisición.

Junior BI Analyst  -  Mapfre, Madrid · 09/2017  -  02/2019
- Mantenimiento de informes de siniestralidad en Excel y Power BI.

PAUSA PROFESIONAL · 07/2022  -  06/2024
- Cuidado familiar. Certificado Google Data Analytics (2023).
- Proyecto personal: análisis de uso de BiciMAD con datos abiertos (Python, pandas), publicado en GitHub.

FORMACIÓN
Grado en Estadística  -  Universidad Complutense de Madrid (2017)

HABILIDADES
SQL, Python (pandas, scikit-learn), Looker, Power BI, Excel. Inglés B2.`;

export const JOB_ES_CABIFY_DATA_ANALYST = `Cabify  -  Data Analyst (Marketplace), Madrid, híbrido
Qué harás:
- Analizar la oferta y la demanda de viajes para mejorar tiempos de espera y conversión.
- Diseñar y analizar experimentos A/B de pricing e incentivos a conductores.
- Construir y mantener modelos de datos y dashboards (SQL, dbt, Looker).
- Comunicar insights y recomendaciones a equipos de negocio y producto.
Qué buscamos:
- 2+ años como Data Analyst o similar.
- SQL avanzado y Python.
- Experiencia con experimentación y estadística aplicada.
- Valorable: dbt, experiencia en marketplaces o movilidad.`;

export const INSIGHTS_ES = [
  'CV weakness: the Bnext role has almost no business metrics (only the reporting time saving).',
  'CV weakness: the 2022-2024 career break is not explained in the summary.',
  'Missing for this job: A/B testing / experimentation experience; dbt.',
  'CV Roast score 62/100; quick win: add impact numbers to the churn model.',
];

export const CV_EN_PM = `Daniel Okafor
London · daniel.okafor@example.com

EXPERIENCE
Product Manager (contract)  -  Monzo, London · 04/2023  -  05/2024
- Launched "Round-up Pots", an automatic savings feature, to 300k customers.
- Worked with 6 engineers, a designer and compliance on the launch.
- Wrote PRDs and ran weekly sprint reviews.

Engagement Manager  -  Bain & Company, London · 09/2018  -  03/2023
- Led 4-person teams on retail and fintech due diligence (12 projects).
- Pricing redesign for a European retail bank: +6% fee revenue in year one.
- Built the operating model for a digital bank launch in Poland.

EDUCATION
MBA  -  INSEAD (2018) · BSc Economics  -  London School of Economics (2013)

SKILLS
Product discovery, stakeholder management, financial modelling, Excel, basic SQL.`;

export const JOB_EN_REVOLUT_PM = `Revolut  -  Product Manager, Savings (London / remote EEA)
What you'll do:
- Own the roadmap for savings products (instant access, fixed term, round-ups) across the EEA.
- Run experiments and use data (SQL) to make decisions quickly.
- Work with engineering, design, compliance and treasury to ship fast.
What you'll need:
- 3+ years as a Product Manager, or in a similar high-ownership role.
- Strong analytical skills; hands-on SQL.
- Proven record of launching products and moving metrics.`;

export const INSIGHTS_EN = [
  'CV weakness: only one year of product experience; no outcome metric for the Monzo launch.',
  'Missing for this job: owning a roadmap end to end; hands-on SQL.',
  'Job Fit score 58/100; another application in progress: Wise, Senior PM.',
  'Expected salary in the application: £95k.',
];
