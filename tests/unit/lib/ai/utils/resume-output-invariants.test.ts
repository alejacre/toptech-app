// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  RESUME_OUTPUT_INVARIANTS,
  ResumeOutputInvariantError,
  assertResumeOutputInvariants,
  checkResumeOutputInvariants,
} from '@/lib/ai/utils/resume-output-invariants';
import { loadResumeOutputFixtures } from '../../../../utils/resume-output-fixtures';

const REFERENCE_DATE = new Date('2026-08-24T12:00:00');

function builderOutput(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    sections: [
      {
        sectionName: 'Experiencia',
        originalText: 'Desarrolladora backend en Empresa S.L.',
        improvedText: 'Desarrolladora backend en Empresa S.L. desde 2021.',
        tips: ['La sección debe contener solo información respaldada y sin datos pendientes.'],
      },
    ],
    atsKeywords: ['backend'],
    ...overrides,
  };
}

function builderSection(overrides: Partial<Record<string, unknown>>): Record<string, unknown> {
  return builderOutput({
    sections: [
      {
        sectionName: 'Experiencia',
        originalText: 'Desarrolladora backend en Empresa S.L.',
        improvedText: 'Desarrolladora backend en Empresa S.L. desde 2021.',
        tips: ['La sección debe contener solo información respaldada y sin datos pendientes.'],
        ...overrides,
      },
    ],
  });
}

function roastOutput(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    sixSecondVerdict: 'Un perfil sólido con formato mejorable.',
    sections: [{ name: 'Resumen', score: 60, verdict: 'Describe tareas en vez de logros.' }],
    hardTruths: ['El CV no cuantifica ningún logro.'],
    quickWins: [],
    recruiterPerspective: 'El recruiter necesita ver resultados medibles.',
    ...overrides,
  };
}

describe('resume output invariants', () => {
  it('documents every invariant id in the catalog', () => {
    expect(Object.keys(RESUME_OUTPUT_INVARIANTS).sort()).toEqual([
      'certification-status-upgrade',
      'control-text',
      'edit-claim',
      'editorial-directive',
      'empty-content',
      'future-date',
      'incoherent-text',
      'intent-join',
      'internal-process',
      'pending-certification',
      'placeholder-token',
      'protected-personal',
      'unsupported-source-claim',
    ]);
  });

  describe('resume builder', () => {
    it('accepts clean output', () => {
      expect(checkResumeOutputInvariants('resumeBuilder', builderOutput(), { referenceDate: REFERENCE_DATE })).toEqual(
        [],
      );
    });

    it('flags placeholder tokens in improved text', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Ingeniera con [X] años de experiencia.' }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([
        expect.objectContaining({ id: 'placeholder-token', path: 'sections[0].improvedText' }),
      ]);
    });

    it('exempts explicitly authorized placeholders', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Colaboración externa [freelance/part-time - especificar].' }),
        { referenceDate: REFERENCE_DATE, allowedPlaceholders: ['[freelance/part-time - especificar]'] },
      );
      expect(violations).toEqual([]);
    });

    it('does not confuse the Spanish word "todo" with the TODO token', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          tips: ['El alcance de gestión de personas debe ser coherente en todo el CV.'],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([]);
    });

    it('flags future dates in improved text without progress context', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Responsable de plataforma desde marzo de 2027.' }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'future-date' })]);
    });

    it('allows future dates with explicit progress or expiry context', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          improvedText: 'Máster en curso, finalización prevista en 2027. Certificación válida hasta 2028.',
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([]);
    });

    it('flags future dates in tips even with progress context', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ tips: ['La graduación del MBA está prevista para 2029.'] }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'future-date', path: 'sections[0].tips[0]' })]);
    });

    it('skips date checks without a reference date', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ tips: ['La graduación del MBA está prevista para 2029.'] }),
        {},
      );
      expect(violations).toEqual([]);
    });

    it('flags tips claiming edits already happened', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ tips: ['Se eliminó la fecha futura del encabezado.'] }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'edit-claim' })]);
    });

    it('flags internal-process language and editorial directives in tips', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ tips: ['Confirma con el usuario la fecha de salida antes de publicar.'] }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations.map((violation) => violation.id).sort()).toEqual(['editorial-directive', 'internal-process']);
    });

    it('flags pending-certification residue in any builder field', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Scrum Master (certificación pendiente).' }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'pending-certification' })]);
    });

    it('flags a certification upgraded to in-progress without source support', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Certificación de inglés C2 en curso.' }),
        { referenceDate: REFERENCE_DATE, sourceText: 'Inglés C2 certificado (certificación pendiente).' },
      );
      expect(violations).toEqual([
        expect.objectContaining({ id: 'certification-status-upgrade', path: 'sections[0].improvedText' }),
      ]);
    });

    it('allows an in-progress certification stated in the source', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Certificación de inglés C2 en curso.' }),
        { referenceDate: REFERENCE_DATE, sourceText: 'Certificación de inglés C2 en curso desde enero.' },
      );
      expect(violations).toEqual([]);
    });

    it('skips the certification status check without source text', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Certificación de inglés C2 en curso.' }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([]);
    });

    it('flags "En curso: <name>" inside a certifications-named section when the source says pending', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          sectionName: 'Certificaciones',
          improvedText: 'En curso: AWS Solutions Architect Professional\nEn curso: Inglés C2',
        }),
        {
          referenceDate: REFERENCE_DATE,
          sourceText:
            'AWS Solutions Architect Professional (certificación pendiente)\nInglés C2 (certificación pendiente)',
        },
      );
      expect(violations).toEqual([
        expect.objectContaining({ id: 'certification-status-upgrade', path: 'sections[0].improvedText' }),
      ]);
    });

    it('allows "En curso: <name>" when the source itself states the in-progress status', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          sectionName: 'Certificaciones',
          improvedText: 'En curso: AWS Solutions Architect Professional',
        }),
        { referenceDate: REFERENCE_DATE, sourceText: 'AWS Solutions Architect Professional (en curso)' },
      );
      expect(violations).toEqual([]);
    });

    it('does not let one in-progress certification back an upgrade of a different one', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ sectionName: 'Certificaciones', improvedText: 'En curso: Azure Administrator' }),
        {
          referenceDate: REFERENCE_DATE,
          sourceText:
            'AWS SysOps Administrator (certificación en curso)\nAzure Administrator (certificación pendiente)',
        },
      );
      expect(violations).toEqual([
        expect.objectContaining({ id: 'certification-status-upgrade', path: 'sections[0].improvedText' }),
      ]);
    });

    it('backs each certification independently within the same section', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          sectionName: 'Certificaciones',
          improvedText: 'AWS SysOps Administrator (en curso)\nEn curso: Azure Administrator',
        }),
        {
          referenceDate: REFERENCE_DATE,
          sourceText:
            'AWS SysOps Administrator (certificación en curso)\nAzure Administrator (certificación pendiente)',
        },
      );
      expect(violations).toEqual([
        expect.objectContaining({
          id: 'certification-status-upgrade',
          path: 'sections[0].improvedText',
          excerpt: expect.stringContaining('Azure Administrator'),
        }),
      ]);
    });

    it('backs a bare in-progress line only via an explicit certification-word marker in the source', () => {
      const backed = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ sectionName: 'Certificaciones', improvedText: 'En curso' }),
        { referenceDate: REFERENCE_DATE, sourceText: 'Certificación en curso desde enero.' },
      );
      expect(backed).toEqual([]);

      const unbacked = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ sectionName: 'Certificaciones', improvedText: 'En curso' }),
        { referenceDate: REFERENCE_DATE, sourceText: 'Certificación pendiente.\nProyecto interno en curso.' },
      );
      expect(unbacked).toEqual([expect.objectContaining({ id: 'certification-status-upgrade' })]);
    });

    it('keeps accepting the legitimate "X (en curso)" shape with source support', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          sectionName: 'Certificaciones',
          improvedText: 'AWS Solutions Architect Professional (en curso)',
        }),
        { referenceDate: REFERENCE_DATE, sourceText: 'AWS Solutions Architect Professional (en curso)' },
      );
      expect(violations).toEqual([]);
    });

    it('flags an in-progress marker next to a recognizable certification outside a certifications section', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ sectionName: 'Formación', improvedText: 'AWS Solutions Architect Professional en curso.' }),
        {
          referenceDate: REFERENCE_DATE,
          sourceText: 'AWS Solutions Architect Professional (certificación pendiente)',
        },
      );
      expect(violations).toEqual([
        expect.objectContaining({ id: 'certification-status-upgrade', path: 'sections[0].improvedText' }),
      ]);
    });

    it('ignores in-progress markers outside certification context', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          sectionName: 'Experiencia',
          improvedText: 'Proyecto de migración a microservicios en curso.',
        }),
        { referenceDate: REFERENCE_DATE, sourceText: 'Migración a microservicios.' },
      );
      expect(violations).toEqual([]);
    });

    it.each([
      {
        locale: 'en',
        sectionName: 'Certifications',
        improvedText: 'In progress: AWS Solutions Architect Professional',
        sourceText: 'AWS Solutions Architect Professional (certification pending)',
      },
      {
        locale: 'fr',
        sectionName: 'Certifications',
        improvedText: 'En cours : Anglais C2',
        sourceText: 'Anglais C2 (certification en attente)',
      },
      {
        locale: 'it',
        sectionName: 'Certificazioni',
        improvedText: 'In corso: Inglese C2',
        sourceText: 'Inglese C2 (certificazione in attesa)',
      },
    ])('flags the upgraded shape in $locale certification sections', ({ sectionName, improvedText, sourceText }) => {
      const violations = checkResumeOutputInvariants('resumeBuilder', builderSection({ sectionName, improvedText }), {
        referenceDate: REFERENCE_DATE,
        sourceText,
      });
      expect(violations).toEqual([
        expect.objectContaining({ id: 'certification-status-upgrade', path: 'sections[0].improvedText' }),
      ]);
    });

    it('flags tips opening with explica or revisa as editorial directives', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          tips: [
            'Explica el impacto de cada proyecto y considera añadir métricas.',
            'Revisa la coherencia de los niveles de idioma.',
          ],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations.map((violation) => violation.id)).toEqual(['editorial-directive', 'editorial-directive']);
    });

    it('flags tips deferring the work back to the user', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ tips: ['Necesito que aclares el estado de la certificación.'] }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'internal-process', path: 'sections[0].tips[0]' })]);
    });

    it('flags protected personal values', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Edad: 57 años. Backend.' }),
        {
          referenceDate: REFERENCE_DATE,
        },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'protected-personal' })]);
    });

    it('flags malformed career-intent joins', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: 'Desarrolladora backend en Empresa S.L. y busco un rol remoto.' }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'intent-join' })]);
    });

    it('flags prompt tag names and control instructions', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({
          improvedText: 'Contenido tomado de ORIGINAL_CV.',
          tips: ['Sustituye este ejemplo por tus datos reales.'],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations.map((violation) => violation.id).sort()).toEqual(['control-text', 'control-text']);
    });

    it('flags structurally empty output', () => {
      const violations = checkResumeOutputInvariants('resumeBuilder', { sections: [], atsKeywords: [] }, {});
      expect(violations.map((violation) => violation.path).sort()).toEqual(['atsKeywords', 'sections']);
      expect(violations.every((violation) => violation.id === 'empty-content')).toBe(true);
    });

    it('flags empty improved text and missing tips per section', () => {
      const violations = checkResumeOutputInvariants(
        'resumeBuilder',
        builderSection({ improvedText: '   ', tips: [] }),
        {},
      );
      expect(violations.map((violation) => violation.path).sort()).toEqual([
        'sections[0].improvedText',
        'sections[0].tips',
      ]);
    });
  });

  describe('cv roast', () => {
    it('accepts clean output', () => {
      expect(checkResumeOutputInvariants('cvRoast', roastOutput(), { referenceDate: REFERENCE_DATE })).toEqual([]);
    });

    it('flags token-salad rewrites with clauses glued onto sentence punctuation', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [
            {
              name: 'Resumen',
              score: 20,
              verdict: 'Objetivo incompatible con la oferta.',
              rewrite:
                'Deja claro con qué experiencia se cuenta.arraicesice el objetivo declarado.no vale para nadie.frase que lee.able si nadie corrige.,',
            },
          ],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'incoherent-text', path: 'sections[0].rewrite' })]);
    });

    it('flags glued punctuation combined with a glued clause join', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({ sixSecondVerdict: 'Un perfil con potencial.pero difícil de leer.,' }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'incoherent-text', path: 'sixSecondVerdict' })]);
    });

    it('accepts abbreviations followed by a comma', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          hardTruths: [
            'Trabajé en Empresa S.L., donde lideré la migración a la nube.',
            'Python, SQL, Docker, etc., además de herramientas de BI.',
            'Experiencia en EE.UU., Reino Unido y Alemania.',
          ],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([]);
    });

    it('accepts dotted technology, domain, and file terms', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [
            {
              name: 'Experiencia',
              score: 70,
              verdict: 'Buen detalle técnico.',
              rewrite:
                'Automaticé despliegues con Node.js y Vue.js, publicando la web en ejemplo.com y ajustando el .env por entorno.',
            },
          ],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([]);
    });

    it('tolerates a single missing space after a period', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          hardTruths: ['El resumen es genérico.necesita logros concretos con contexto.'],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([]);
    });

    it('flags placeholders anywhere in the output', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [{ name: 'Resumen', score: 40, verdict: 'Flojo.', rewrite: 'Ingeniera con [X] años.' }],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'placeholder-token', path: 'sections[0].rewrite' })]);
    });

    it('flags future dates in copy-ready rewrites and quick wins', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [{ name: 'Resumen', score: 40, verdict: 'Flojo.', rewrite: 'Líder de datos desde 2027.' }],
          quickWins: [{ action: 'Ajusta la cronología.', after: 'Responsable desde febrero de 2027.', impact: 'high' }],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations.map((violation) => violation.path).sort()).toEqual([
        'quickWins[0].after',
        'sections[0].rewrite',
      ]);
      expect(violations.every((violation) => violation.id === 'future-date')).toBe(true);
    });

    it('allows future dates inside analysis fields such as hard truths', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          hardTruths: [
            'El CV contiene fechas futuras (febrero de 2027) o cronologías invertidas; corrige cada periodo y deja claro qué está realmente en curso.',
          ],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([]);
    });

    it.each([
      ['date', 'Ingeniera en Acme desde abril de 2025.'],
      ['metric', 'Reduje los costes un 45 %.'],
      ['employer', 'Ingeniera de software en Globex.'],
      ['technology', 'Desarrollé servicios con Kubernetes.'],
      ['certification', 'PMP certificada.'],
      ['management', 'Gestioné un equipo de 12 ingenieros.'],
    ])('flags an unsupported %s claim in a copy-ready rewrite', (category, rewrite) => {
      const sourceText =
        'Ingeniera de software en Acme, enero 2021 - marzo 2024. Desarrollé APIs con Python. Reduje la latencia un 20 %. Contribuidora individual sin gestión de personas. AWS Cloud Practitioner.';
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [{ name: 'Experiencia', score: 50, verdict: 'Necesita más impacto.', rewrite }],
        }),
        { referenceDate: REFERENCE_DATE, sourceText },
      );

      expect(violations).toEqual([
        expect.objectContaining({
          id: 'unsupported-source-claim',
          path: 'sections[0].rewrite',
          excerpt: category,
        }),
      ]);
    });

    it('checks quick-win after text against the source but not analysis copy', () => {
      const sourceText = 'Ingeniera en Acme. Desarrollé APIs con Python.';
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          hardTruths: ['Kubernetes no aparece en el CV y no debe presentarse como experiencia.'],
          quickWins: [
            {
              action: 'Refuerza la experiencia técnica.',
              after: 'Desarrollé servicios con Kubernetes.',
              impact: 'high',
            },
          ],
        }),
        { referenceDate: REFERENCE_DATE, sourceText },
      );

      expect(violations).toEqual([
        expect.objectContaining({ id: 'unsupported-source-claim', path: 'quickWins[0].after' }),
      ]);
    });

    it('allows source-backed paraphrases and ordinary connective language', () => {
      const sourceText =
        'Senior Software Engineer at Acme, January 2021 - March 2024. Managed 6 engineers. Built services with Python and Kubernetes. Reduced costs by 30 %. AWS Certified Solutions Architect.';
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [
            {
              name: 'Experience',
              score: 78,
              verdict: 'Strong evidence.',
              rewrite:
                'At Acme, led a 6-person engineering team and built Kubernetes services with Python, cutting costs by 30 % between January 2021 and March 2024.',
            },
          ],
          quickWins: [
            { action: 'Surface the credential.', after: 'AWS Certified Solutions Architect.', impact: 'high' },
          ],
        }),
        { referenceDate: REFERENCE_DATE, sourceText },
      );

      expect(violations).toEqual([]);
    });

    it('skips source-aware checks when no source text is available', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [{ name: 'Experience', score: 50, verdict: 'Needs evidence.', rewrite: 'Engineer at Globex.' }],
        }),
        { referenceDate: REFERENCE_DATE },
      );

      expect(violations).toEqual([]);
    });

    it('flags editorial directives in copy-ready fields', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({
          sections: [{ name: 'Resumen', score: 40, verdict: 'Flojo.', rewrite: 'Confirmar: lideré la migración.' }],
        }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'editorial-directive' })]);
    });

    it('flags internal-process pairs in any field', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({ hardTruths: ['Debes confirmar la cronología con el usuario antes de enviar el CV.'] }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'internal-process', path: 'hardTruths[0]' })]);
    });

    it('flags first-person clarification requests aimed at the reader', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        roastOutput({ hardTruths: ['Necesito que aclares el estado real de la certificación de inglés.'] }),
        { referenceDate: REFERENCE_DATE },
      );
      expect(violations).toEqual([expect.objectContaining({ id: 'internal-process', path: 'hardTruths[0]' })]);
    });

    it('flags empty user-facing content', () => {
      const violations = checkResumeOutputInvariants(
        'cvRoast',
        { sections: [], sixSecondVerdict: '', recruiterPerspective: '  ' },
        {},
      );
      expect(violations.map((violation) => violation.path).sort()).toEqual([
        'recruiterPerspective',
        'sections',
        'sixSecondVerdict',
      ]);
    });
  });

  describe('assert helper', () => {
    it('throws a ResumeOutputInvariantError carrying every violation', () => {
      let caught: unknown;
      try {
        assertResumeOutputInvariants('resumeBuilder', builderSection({ improvedText: 'Ingeniera con [X] años.' }), {
          referenceDate: REFERENCE_DATE,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ResumeOutputInvariantError);
      const invariantError = caught as ResumeOutputInvariantError;
      expect(invariantError.feature).toBe('resumeBuilder');
      expect(invariantError.violations).toHaveLength(1);
      expect(invariantError.message).toContain('placeholder-token');
      expect(invariantError.message).toContain('sections[0].improvedText');
    });

    it('returns silently for clean output', () => {
      expect(() =>
        assertResumeOutputInvariants('cvRoast', roastOutput(), { referenceDate: REFERENCE_DATE }),
      ).not.toThrow();
    });
  });

  describe('fixture battery', () => {
    const fixtures = loadResumeOutputFixtures();

    it('loads a non-empty battery', () => {
      expect(fixtures.length).toBeGreaterThan(0);
    });

    for (const { file, fixture } of fixtures) {
      // A "pass" fixture expects no violations; a "violations" fixture expects exactly its listed ids.
      const expectedIds = fixture.expect === 'pass' ? [] : [...(fixture.expectedViolations ?? [])].sort();
      const allowedPlaceholders = fixture.allowedPlaceholders ?? [];
      const sourceText = fixture.sourceText ?? null;

      it(`${file}: ${fixture.name}`, () => {
        const violations = checkResumeOutputInvariants(fixture.feature, fixture.output, {
          referenceDate: new Date(`${fixture.referenceDate}T12:00:00`),
          allowedPlaceholders,
          sourceText,
        });
        const ids = [...new Set(violations.map((violation) => violation.id))].sort();
        expect(ids).toEqual(expectedIds);
      });
    }
  });
});
