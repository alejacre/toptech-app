// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { importGeneratedResume } from '@/lib/resume/import-generated-resume';

describe('importGeneratedResume', () => {
  it('maps a structured legacy row field for field and prefers improved bullets', () => {
    const doc = importGeneratedResume({
      personalInfo: { name: 'Ada', email: 'ada@example.com', location: 'London' },
      experiences: [{ company: 'B', role: 'Engineer', startDate: '1842', bullets: ['old bullet'] }],
      improvedBullets: [['better bullet']],
      education: [{ school: 'Home', degree: 'Maths' }],
      skills: ['Maths'],
      extras: { languages: ['English'], certifications: [], targetRole: 'Analyst', other: 'Chess club' },
      generatedSummary: 'Analyst.',
      atsKeywords: ['Logic'],
    });
    expect(doc.header).toMatchObject({ name: 'Ada', email: 'ada@example.com', headline: 'Analyst' });
    expect(doc.summary).toBe('Analyst.');
    expect(doc.experiences[0].bullets).toEqual(['better bullet']);
    expect(doc.education[0]).toMatchObject({ school: 'Home', degree: 'Maths' });
    expect(doc.skills).toEqual(['Maths']);
    expect(doc.languages).toEqual(['English']);
    expect(doc.customSections).toEqual([{ title: 'Other', items: ['Chess club'] }]);
  });

  it('routes free-text sections by name and keeps the rest verbatim as custom sections', () => {
    const doc = importGeneratedResume({
      sections: [
        { sectionName: 'Resumen profesional', originalText: '', improvedText: 'Ingeniera de datos.', tips: [] },
        { sectionName: 'Habilidades', originalText: '', improvedText: 'Python, SQL, Airflow', tips: [] },
        { sectionName: 'Idiomas', originalText: '', improvedText: '• Inglés C1\n• Francés B2', tips: [] },
        { sectionName: 'Experiencia', originalText: '', improvedText: '- Lideré X\n- Construí Y', tips: [] },
        { sectionName: 'Vacío', originalText: '', improvedText: '   ', tips: [] },
      ],
      atsKeywords: ['dbt'],
    });
    expect(doc.summary).toBe('Ingeniera de datos.');
    expect(doc.skills).toEqual(['Python', 'SQL', 'Airflow']);
    expect(doc.languages).toEqual(['Inglés C1', 'Francés B2']);
    expect(doc.customSections).toEqual([{ title: 'Experiencia', items: ['Lideré X', 'Construí Y'] }]);
    expect(doc.experiences).toEqual([]);
  });

  it('parses experience and education headings into structured entries', () => {
    // The roast-driven builder wrote experience as
    // "Puesto — Empresa" headings followed by achievement lines, and education
    // as "Título — Centro (año)". Left as free text, the ATS exports had no
    // experience section and chronology tips had no entry to land on.
    const doc = importGeneratedResume({
      sections: [
        {
          sectionName: 'Experiencia',
          originalText: '',
          improvedText: [
            'Lead Engineer — TechNova Solutions (2022 - Actualidad)',
            'Lideré un equipo de 8 ingenieros repartidos en 3 países.',
            'Trabajé en la mejora del rendimiento de la API principal.',
            'Senior Backend Developer — DataCorp Ibérica',
            'Backend Developer — Empresa S.L.',
            'Desarrollé microservicios en Java y Kotlin.',
          ].join('\n'),
          tips: [],
        },
        {
          sectionName: 'Formación',
          originalText: '',
          improvedText: 'Grado en Ingeniería Informática — Universidad Politécnica (2014)',
          tips: [],
        },
      ],
      atsKeywords: [],
    });
    expect(doc.experiences).toEqual([
      {
        role: 'Lead Engineer',
        company: 'TechNova Solutions',
        startDate: '2022',
        endDate: 'Actualidad',
        bullets: [
          'Lideré un equipo de 8 ingenieros repartidos en 3 países.',
          'Trabajé en la mejora del rendimiento de la API principal.',
        ],
      },
      {
        role: 'Senior Backend Developer',
        company: 'DataCorp Ibérica',
        startDate: undefined,
        endDate: undefined,
        bullets: [],
      },
      {
        role: 'Backend Developer',
        company: 'Empresa S.L.',
        startDate: undefined,
        endDate: undefined,
        bullets: ['Desarrollé microservicios en Java y Kotlin.'],
      },
    ]);
    expect(doc.education).toEqual([
      {
        degree: 'Grado en Ingeniería Informática',
        school: 'Universidad Politécnica',
        startDate: '2014',
        endDate: '2014',
      },
    ]);
    // Everything was structured: no leftover custom sections.
    expect(doc.customSections).toEqual([]);
  });

  it('keeps lines that precede the first heading so nothing the model wrote is lost', () => {
    const doc = importGeneratedResume({
      sections: [
        {
          sectionName: 'Experiencia',
          originalText: '',
          improvedText: 'Más de 10 años en backend.\nLead Engineer — TechNova\nLideré X.',
          tips: [],
        },
      ],
      atsKeywords: [],
    });
    expect(doc.experiences).toHaveLength(1);
    expect(doc.customSections).toEqual([{ title: 'Experiencia', items: ['Más de 10 años en backend.'] }]);
  });

  it('falls back to ATS keywords as skills for section-only rows', () => {
    const doc = importGeneratedResume({ sections: [], atsKeywords: ['TypeScript', 'Next.js'] });
    expect(doc.skills).toEqual(['TypeScript', 'Next.js']);
    expect(doc.header.name).toBeUndefined();
  });
});
