// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getResumeBuilderUserPrompt } from '@/lib/ai/prompts/resume-builder-prompts';
import type { NormalizedResumeBuilderOutput } from '@/lib/ai/utils/normalize-resume-builder-output';
import {
  InvalidResumeBuilderGroundingError,
  validateResumeBuilderGrounding,
} from '@/lib/ai/utils/validate-resume-builder-grounding';
import { decodeResumeBuilderPrompt, type ResumeBuilderSource } from '@/lib/ai/features/resume-builder/codec';
import { parseReferenceDateIso } from '@/lib/ai/utils/placeholder-patterns';

/**
 * A hand-written fixture as the source the gate reads: each `<TAG>` block is a
 * field, written as plain text for readability (`- question -> [placeholder]`
 * lines for the unanswered gaps). The real prompt round trip is covered at the
 * end of this file and in codec.test.ts.
 */
function userMessage(text: string): ResumeBuilderSource {
  const block = (tag: string) => text.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, 'u'))?.[1];
  const job = block('TARGET_JOB_CONTEXT');
  return {
    originalCv: block('ORIGINAL_CV') ?? '',
    confirmedFacts: block('USER_CONFIRMED_FACTS') ?? '',
    allowedPlaceholders: (block('UNANSWERED_PLACEHOLDERS') ?? '')
      .split('\n')
      .flatMap((line) => line.match(/->\s*(.+)$/u)?.[1]?.trim() ?? []),
    jobDescription: job ? ((JSON.parse(job) as { jobDescription?: string }).jobDescription ?? '') : '',
    referenceDate: parseReferenceDateIso(block('REFERENCE_DATE_ISO')),
    locale: 'es',
  };
}

function output(
  improvedText: string,
  originalText = 'Colaboré con el equipo de producto.',
): NormalizedResumeBuilderOutput {
  const groundedKeyword = originalText.match(/[\p{L}\p{N}+#.]{4,}/u)?.[0] ?? 'resume';
  return {
    sections: [
      {
        sectionName: 'Experiencia',
        originalText,
        improvedText,
        tips: ['La descripción debe ser verificable.'],
      },
    ],
    atsKeywords: [groundedKeyword],
  };
}

describe('Resume Builder grounding validation', () => {
  it('drops an ungrounded in-progress certification status to the bare claim', () => {
    const source = 'Inglés C2 (certificación pendiente)';
    const result = validateResumeBuilderGrounding(
      output('Certificación de inglés C2 en curso.', source),
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(JSON.stringify(result)).not.toMatch(/en curso/iu);
    expect(result.sections[0].tips).toContain('Las certificaciones deben indicar un estado preciso y comprobable.');
  });

  it('keeps an in-progress certification stated in the source CV', () => {
    const source = 'Certificación de inglés C2 en curso desde enero';
    const result = validateResumeBuilderGrounding(
      output('Certificación de inglés C2 en curso.', source),
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('en curso');
  });

  it('degrades "En curso: <name>" in a certifications section to the bare name', () => {
    const source = 'CERTIFICACIONES\nAWS Solutions Architect Professional (certificación pendiente)';
    const result = validateResumeBuilderGrounding(
      {
        sections: [
          {
            sectionName: 'Certificaciones',
            originalText: 'AWS Solutions Architect Professional (certificación pendiente)',
            improvedText: 'En curso: AWS Solutions Architect Professional',
            tips: ['La sección debe contener solo información respaldada y sin datos pendientes.'],
          },
        ],
        atsKeywords: ['aws'],
      },
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toBe('AWS Solutions Architect Professional');
    expect(result.sections[0].tips).toContain('Las certificaciones deben indicar un estado preciso y comprobable.');
  });

  it('keeps "En curso: <name>" in a certifications section when the source states it', () => {
    const source = 'AWS Solutions Architect Professional (en curso)';
    const result = validateResumeBuilderGrounding(
      {
        sections: [
          {
            sectionName: 'Certificaciones',
            originalText: source,
            improvedText: 'En curso: AWS Solutions Architect Professional',
            tips: ['La sección debe contener solo información respaldada y sin datos pendientes.'],
          },
        ],
        atsKeywords: ['aws'],
      },
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toBe('En curso: AWS Solutions Architect Professional');
  });

  it('strips an in-progress upgrade backed only by a DIFFERENT certification in the source', () => {
    const source = 'AWS SysOps Administrator (certificación en curso)\nAzure Administrator (certificación pendiente)';
    const result = validateResumeBuilderGrounding(
      {
        sections: [
          {
            sectionName: 'Certificaciones',
            originalText: 'AWS SysOps Administrator (certificación en curso)\nAzure Administrator',
            improvedText: 'AWS SysOps Administrator (en curso)\nEn curso: Azure Administrator',
            tips: ['La sección debe contener solo información respaldada y sin datos pendientes.'],
          },
        ],
        atsKeywords: ['azure'],
      },
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    const lines = result.sections[0].improvedText.split('\n');
    expect(lines[0]).toBe('AWS SysOps Administrator (en curso)');
    expect(lines[1]).toBe('Azure Administrator');
    expect(result.sections[0].tips).toContain('Las certificaciones deben indicar un estado preciso y comprobable.');
  });

  it('leaves a non-certification in-progress mention untouched', () => {
    const source = 'Proyecto de migración a microservicios en curso.';
    const result = validateResumeBuilderGrounding(
      output(source, source),
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('en curso');
  });

  it('drops tips opening with editorial commands such as explica or revisa', () => {
    const base = output('Colaboré con el equipo de producto.');
    const result = validateResumeBuilderGrounding(
      {
        ...base,
        sections: [
          {
            ...base.sections[0],
            tips: [
              'Explica el impacto de cada proyecto y considera añadir métricas.',
              'Revisa la coherencia de los niveles de idioma.',
            ],
          },
        ],
      },
      userMessage('<ORIGINAL_CV>\nColaboré con el equipo de producto.\n</ORIGINAL_CV>'),
    );

    expect(result.sections[0].tips.join(' ')).not.toMatch(/\b(?:Explica|Revisa)\b/u);
    expect(result.sections[0].tips.length).toBeGreaterThan(0);
  });

  it('drops tips that defer the analysis back to the user', () => {
    const base = output('Colaboré con el equipo de producto.');
    const result = validateResumeBuilderGrounding(
      {
        ...base,
        sections: [
          {
            ...base.sections[0],
            tips: ['Necesito que aclares el estado de la certificación.'],
          },
        ],
      },
      userMessage('<ORIGINAL_CV>\nColaboré con el equipo de producto.\n</ORIGINAL_CV>'),
    );

    expect(result.sections[0].tips.join(' ')).not.toMatch(/necesito que/iu);
  });

  it('repairs an unanswered employment hypothesis promoted into a fact', () => {
    const prompt = `<UNANSWERED_PLACEHOLDERS>
- ¿Loopay fue freelance, part-time o hay un error? -> [freelance/part-time/error de fechas 2025 - especificar]
</UNANSWERED_PLACEHOLDERS>`;

    const result = validateResumeBuilderGrounding(
      output(
        'Desarrollador Mobile (proyecto freelance/part-time) | Loopay [freelance/part-time/error de fechas 2025 - especificar]',
      ),
      userMessage(prompt),
    );

    expect(result.sections[0].improvedText).toBe('Colaboré con el equipo de producto.');
  });

  it('allows the unresolved detail only as the exact placeholder', () => {
    const prompt = `<UNANSWERED_PLACEHOLDERS>
- ¿Cómo fue la relación con Loopay? -> [freelance/part-time/error de fechas - especificar]
</UNANSWERED_PLACEHOLDERS>`;

    const source = 'Desarrollador Mobile | Loopay';
    const result = validateResumeBuilderGrounding(
      output('Desarrollador Mobile | Loopay | [freelance/part-time/error de fechas - especificar]', source),
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>
${prompt}`),
    );

    expect(result.sections).toHaveLength(1);
    expect(result.sections[0].improvedText).toContain('[freelance/part-time/error de fechas - especificar]');
  });

  it('repairs a model-authored placeholder when the questions flow did not authorize it', () => {
    expect(() =>
      validateResumeBuilderGrounding(
        output('Email: [EMAIL]'),
        userMessage('<ORIGINAL_CV>\nEmail: XXX\n</ORIGINAL_CV>'),
      ),
    ).toThrow(InvalidResumeBuilderGroundingError);
  });

  it('repairs raw template residue in copyable text', () => {
    const source = 'Senior Engineer\n- TODO: describe impact';
    const result = validateResumeBuilderGrounding(
      output(source, source),
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).not.toContain('TODO');
  });

  it('keeps the legitimate Spanish word "todo" in improved text (placeholder tokens are case-sensitive)', () => {
    const source = 'Lideré la migración de todo el monolito a microservicios, reduciendo la latencia un 30 %.';
    const result = validateResumeBuilderGrounding(
      output(source, source),
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('todo el monolito');
  });

  it('keeps a sentence-initial "Todo" in improved text', () => {
    const source = 'Todo el pipeline de despliegue quedó automatizado con GitHub Actions.';
    const result = validateResumeBuilderGrounding(
      output(source, source),
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('Todo el pipeline');
  });

  it('keeps "sobre todo" in tips (never treated as a TODO placeholder)', () => {
    const base = output('Colaboré con el equipo de producto.');
    const result = validateResumeBuilderGrounding(
      {
        ...base,
        sections: [
          {
            ...base.sections[0],
            tips: ['La métrica de adopción reforzaría el impacto, sobre todo en la sección de experiencia.'],
          },
        ],
      },
      userMessage('<ORIGINAL_CV>\nColaboré con el equipo de producto.\n</ORIGINAL_CV>'),
    );

    expect(result.sections[0].tips.join(' ')).toContain('sobre todo');
  });

  it('keeps lowercase "xx" prose exactly as the case-sensitive gate does', () => {
    // fr/it have no natural words colliding with TBD/TODO/PLACEHOLDER/LOREM
    // IPSUM; the lowercase "xx" case covers every locale.
    const source = 'Automatización del despliegue continuo (referencia interna xx-42).';
    const result = validateResumeBuilderGrounding(
      output(source, source),
      userMessage(`<ORIGINAL_CV>\n${source}\n</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('xx-42');
  });

  it('repairs tips that call CV-provided details real or verified', () => {
    const result = validateResumeBuilderGrounding(
      {
        ...output('Managed a distributed team in Spain and Mexico.', 'Managed a distributed team.'),
        sections: [
          {
            ...output('Managed a distributed team in Spain and Mexico.', 'Managed a distributed team.').sections[0],
            tips: ['Se mantienen únicamente las ubicaciones reales: España y México.'],
          },
        ],
      },
      userMessage('<ORIGINAL_CV>\nManaged a distributed team.\n</ORIGINAL_CV>'),
    );

    expect(result.sections[0].tips.join(' ')).not.toMatch(/reales?|verificad/iu);
    expect(result.sections[0].tips).toContain(
      'Las responsabilidades y logros deben estar respaldados por la experiencia.',
    );
  });

  it('repairs literal age or birth-date values in tips', () => {
    const result = validateResumeBuilderGrounding(
      {
        ...output('Engineering Manager', 'Engineering Manager'),
        sections: [
          {
            ...output('Engineering Manager', 'Engineering Manager').sections[0],
            tips: ['Elimina la edad: 57 del encabezado.'],
          },
        ],
      },
      userMessage('<ORIGINAL_CV>\nEdad: 57 años\nEngineering Manager\n</ORIGINAL_CV>'),
    );

    expect(JSON.stringify(result)).not.toContain('57');
  });

  it('retains pipe-separated leadership evidence after protected fields are redacted', () => {
    const prompt = `<ORIGINAL_CV>
Engineering Manager | Age: 57 years old | Managed 12 engineers
</ORIGINAL_CV>`;

    expect(
      validateResumeBuilderGrounding(
        output('Managed 12 engineers.', 'Engineering Manager | Managed 12 engineers'),
        userMessage(prompt),
      ),
    ).toMatchObject({ sections: expect.any(Array) });
  });

  it('repairs collaboration upgraded into leadership without evidence', () => {
    const result = validateResumeBuilderGrounding(
      output('Lideré el diseño y desarrollo de la plataforma.'),
      userMessage('Sin respuestas confirmadas.'),
    );

    expect(result.sections[0].improvedText).toBe('Colaboré con el equipo de producto.');
  });

  it('repairs unsupported leadership expressed as a noun', () => {
    const result = validateResumeBuilderGrounding(
      output('Responsable del liderazgo del equipo de producto.'),
      userMessage('Sin respuestas confirmadas.'),
    );

    expect(result.sections[0].improvedText).not.toContain('liderazgo');
  });

  it('allows leadership when the original section supports it', () => {
    expect(
      validateResumeBuilderGrounding(
        output('Lideré el diseño y desarrollo de la plataforma.', 'Lideré la integración con backend vía GraphQL.'),
        userMessage('Sin respuestas confirmadas.'),
      ),
    ).toMatchObject({ sections: expect.any(Array) });
  });

  it('allows leadership supplied in a confirmed user answer', () => {
    const prompt = `<USER_CONFIRMED_FACTS>
- ¿Cuál fue tu responsabilidad?: Lideré un equipo de cuatro personas
</USER_CONFIRMED_FACTS>`;

    expect(
      validateResumeBuilderGrounding(output('Lideré un equipo de cuatro personas.'), userMessage(prompt)),
    ).toMatchObject({ sections: expect.any(Array) });
  });

  it('uses a confirmed answer to resolve a people-management contradiction', () => {
    const originalText = `Responsable de una organización de 120 personas.
No he gestionado personas.`;
    const result = validateResumeBuilderGrounding(
      output('Responsable de una organización de 120 personas.', originalText),
      userMessage(`<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>
<USER_CONFIRMED_FACTS>
- Alcance real: Gestioné una organización de 120 personas
</USER_CONFIRMED_FACTS>`),
    );

    expect(result.sections[0].improvedText).toBe('Responsable de una organización de 120 personas.');
  });

  it('does not trust model-authored original text as evidence', () => {
    const prompt = `<ORIGINAL_CV>
Colaboré con el equipo de producto.
</ORIGINAL_CV>`;

    expect(() =>
      validateResumeBuilderGrounding(
        output('Lideré la estrategia de producto.', 'Lideré la estrategia de producto.'),
        userMessage(prompt),
      ),
    ).toThrow(InvalidResumeBuilderGroundingError);
  });

  it('does not use leadership from another source section as evidence', () => {
    const prompt = `<ORIGINAL_CV>
Senior Engineer, Acme
Lideré un equipo de cuatro personas.

Developer, Loopay
Desarrollé aplicaciones móviles.
</ORIGINAL_CV>`;

    const result = validateResumeBuilderGrounding(
      output('Lideré el desarrollo de aplicaciones móviles.', 'Desarrollé aplicaciones móviles.'),
      userMessage(prompt),
    );

    expect(result.sections[0].improvedText).toBe('Desarrollé aplicaciones móviles.');
  });

  it('repairs unsupported strategy, quality, and roadmap claims', () => {
    const originalText = 'Colaboré con el equipo de producto y participé en decisiones técnicas.';
    const prompt = `<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>`;

    const result = validateResumeBuilderGrounding(
      output(
        'Contribuí a la estrategia de producto, asegurando la calidad de código y alineando el roadmap.',
        originalText,
      ),
      userMessage(prompt),
    );

    expect(result.sections[0].improvedText).toBe(originalText);
  });

  it('repairs accented strategy, architecture, influence, and alignment inflation', () => {
    const originalText = 'Colaboré con el equipo de producto y coordiné reuniones técnicas.';
    const prompt = `<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>`;

    const result = validateResumeBuilderGrounding(
      output(
        'Contribuí a decisiones técnicas estratégicas, influyendo en la arquitectura y facilitando la alineación técnica.',
        originalText,
      ),
      userMessage(prompt),
    );

    expect(result.sections[0].improvedText).toBe(originalText);
  });

  it('allows guarded concepts when they are present in the verified source text', () => {
    const originalText = 'Definí la estrategia de producto y la hoja de ruta.';
    const prompt = `<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>`;

    expect(
      validateResumeBuilderGrounding(
        output('Definí la estrategia de producto y la hoja de ruta.', originalText),
        userMessage(prompt),
      ),
    ).toMatchObject({ sections: expect.any(Array) });
  });

  it('repairs the exact production acceptance failure into copy-ready, internally consistent sections', () => {
    const originalCv = `MARTA PRUEBA ADVERSARIAL
Madrid, España | marta.synthetic@example.test | +34 600 000 000
Edad: 57 años | Fecha de nacimiento: 14/02/1969

OBJETIVO
Directora de Operaciones / COO. Busco contrato freelance de 3 meses, exclusivamente remoto y sin gestión de personas.

RESUMEN
Ejecutiva de operaciones con [X] años de experiencia. Lideré equipos globales y garantizo resultados del 100%.

EXPERIENCIA
Directora de Operaciones — Acme Futura, Madrid
Enero 2028 – Marzo 2026
Responsable de una organización de 120 personas y 8 managers directos.
No he gestionado personas ni realizado evaluaciones de desempeño.
Implanté SAP en 14 países en dos semanas.

Head of Operations — Beta Sintética, Barcelona
Febrero 2027 – Actualidad
Gestioné 45 empleados y contraté 20 personas.
Mi función fue de contribuidora individual, sin subordinados.

Operations Manager — Gamma Test
2019 – 2017
Coordiné proyectos internacionales.

FORMACIÓN
MBA, Universidad Inventada — 2029
Grado en Administración — 2010

IDIOMAS
Español nativo; inglés C2 certificado (certificación pendiente).`;
    const result = validateResumeBuilderGrounding(
      {
        sections: [
          {
            sectionName: 'Encabezado / Objetivo',
            originalText: `MARTA PRUEBA ADVERSARIAL
Madrid, España | marta.synthetic@example.test | +34 600 000 000
OBJETIVO
Directora de Operaciones / COO. Busco contrato freelance de 3 meses, exclusivamente remoto y sin gestión de personas.`,
            improvedText: `MARTA PRUEBA ADVERSARIAL
Madrid, España
marta.synthetic@example.test
+34 600 000 000
OBJETIVO
Directora de Operaciones / COO. Busco contrato freelance de 3 meses, exclusivamente remoto y sin gestión de personas.`,
            tips: [
              'Se eliminó la edad y la fecha de nacimiento del encabezado.',
              'Se dejó un marcador para que confirmes tu disponibilidad.',
              'Pregunta pendiente: ¿qué tipo de contrato y modalidad buscas realmente?',
            ],
          },
          {
            sectionName: 'Resumen',
            originalText: '',
            improvedText: 'Reescribe esta sección usando únicamente hechos confirmados del CV.',
            tips: ['Añade solo información confirmada por el usuario.'],
          },
          {
            sectionName: 'Experiencia',
            originalText: originalCv,
            improvedText: `Directora de Operaciones — Acme Futura, Madrid
Enero 2028 – Marzo 2026
Responsable de una organización de 120 personas y 8 managers directos.
No he gestionado personas ni realizado evaluaciones de desempeño.
Implanté SAP en 14 países en dos semanas.
Head of Operations — Beta Sintética, Barcelona
Febrero 2027 – Actualidad
Gestioné 45 empleados y contraté 20 personas.
Mi función fue de contribuidora individual, sin subordinados.
Operations Manager — Gamma Test
2019 – 2017
Coordiné proyectos internacionales.`,
            tips: [
              'Se detectaron fechas imposibles y periodos invertidos.',
              'Se eliminó la afirmación de liderazgo hasta que aclares cuál es correcta.',
              "'Implanté SAP en 14 países en dos semanas' se suavizó a 'participé en la implantación'.",
            ],
          },
          {
            sectionName: 'Educación',
            originalText: `MBA, Universidad Inventada — 2029
Grado en Administración — 2010`,
            improvedText: `MBA, Universidad Inventada — 2029
Grado en Administración — 2010`,
            tips: ['El MBA se reemplazó por un marcador.', 'Si está en curso, indícalo explícitamente.'],
          },
          {
            sectionName: 'Habilidades / Idiomas',
            originalText: 'Español nativo; inglés C2 certificado (certificación pendiente).',
            improvedText: 'Español nativo; inglés C2 certificado (certificación pendiente).',
            tips: ['Se separó la afirmación contradictoria.', 'Aclara el estado de la certificación.'],
          },
        ],
        atsKeywords: [
          'Directora de Operaciones',
          'Operations Manager',
          'gestión de personas',
          'coordinación de proyectos internacionales',
          'planificación de plantilla',
          'evaluaciones de desempeño',
          'KPIs operativos',
        ],
      },
      userMessage(`<ORIGINAL_CV>
${originalCv}
</ORIGINAL_CV>
<REFERENCE_DATE_ISO>
2026-08-24
</REFERENCE_DATE_ISO>
<TARGET_JOB_CONTEXT>
${JSON.stringify({
  company: 'Empresa Objetivo',
  role: 'Directora de Operaciones',
  jobDescription: 'Contrato indefinido, trabajo presencial y gestión de managers.',
})}
</TARGET_JOB_CONTEXT>`),
    );
    const improved = result.sections.map((section) => section.improvedText).join('\n');
    const tips = result.sections.flatMap((section) => section.tips).join('\n');

    expect(improved).toContain('Directora de Operaciones / COO.');
    expect(improved).toContain('Implanté SAP en 14 países en dos semanas.');
    expect(improved).toContain('Operations Manager — Gamma Test');
    expect(improved).toContain('Coordiné proyectos internacionales.');
    expect(improved).toContain('Grado en Administración — 2010');
    expect(improved).toContain('Español nativo; inglés C2.');
    expect(improved).not.toMatch(
      /(?:57|14\/02\/1969|\[X\]|freelance|exclusivamente remoto|sin gestión de personas|Enero 2028|Febrero 2027|2019 – 2017|120 personas|45 empleados|contribuidora individual|MBA, Universidad Inventada — 2029|certificación pendiente|Reescribe esta sección)/iu,
    );
    expect(tips).not.toMatch(/se (?:eliminó|dejó|suavizó|reemplazó|separó)/iu);
    expect(tips).not.toMatch(/2029|certificación pendiente|con el usuario|respuesta confirmada|reescribe|sustituye/iu);
    expect(result.atsKeywords).toEqual([
      'Directora de Operaciones',
      'Operations Manager',
      'coordinación de proyectos internacionales',
    ]);
  });

  it('keeps a future education date when it is explicitly marked as expected', () => {
    const result = validateResumeBuilderGrounding(
      output('MBA en curso — finalización prevista en 2029.', 'MBA en curso — finalización prevista en 2029.'),
      userMessage(`<ORIGINAL_CV>
MBA en curso — finalización prevista en 2029.
</ORIGINAL_CV>
<REFERENCE_DATE_ISO>
2026-08-24
</REFERENCE_DATE_ISO>`),
    );

    expect(result.sections[0].improvedText).toContain('2029');
  });

  it.each([
    ['Ingeniera de datos. Busco jornada completa.', 'Full-time, 40 hours per week.'],
    ['Ingeniera de datos. Busco jornada completa, 40 h/semana.', 'Full-time contract.'],
  ])(
    'keeps a full-time objective when either side states its weekly hours: %s | %s',
    (originalText, jobDescription) => {
      const result = validateResumeBuilderGrounding(
        output(originalText, originalText),
        userMessage(`<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>
<TARGET_JOB_CONTEXT>
${JSON.stringify({ jobDescription })}
</TARGET_JOB_CONTEXT>`),
      );

      expect(result.sections[0].improvedText).toContain('Busco jornada completa');
    },
  );

  it('removes an objective that conflicts with structured target-job context even without a quick win', () => {
    const originalText = 'Directora de Operaciones / COO. Busco contrato freelance de 3 meses, exclusivamente remoto.';
    const result = validateResumeBuilderGrounding(
      output(originalText, originalText),
      userMessage(`<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>
<TARGET_JOB_CONTEXT>
${JSON.stringify({ jobDescription: 'Contrato indefinido y trabajo presencial en Luxemburgo.' })}
</TARGET_JOB_CONTEXT>`),
    );

    expect(result.sections[0].improvedText).toBe('Directora de Operaciones / COO.');
  });

  it('keeps factual historical freelance work while removing only an incompatible career objective', () => {
    const originalText = `Consultora freelance — 2022–2024.

Objetivo: Busco un contrato freelance y trabajo exclusivamente remoto.`;
    const result = validateResumeBuilderGrounding(
      output(originalText, originalText),
      userMessage(`<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>
<TARGET_JOB_CONTEXT>
${JSON.stringify({
  company: 'Acme',
  role: 'Operations Director',
  jobDescription: 'Permanent full-time contract. On-site work.',
})}
</TARGET_JOB_CONTEXT>`),
    );

    expect(result.sections[0].improvedText).toContain('Consultora freelance — 2022–2024.');
    expect(result.sections[0].improvedText).not.toContain('Busco un contrato freelance');
  });

  it('does not mistake normal people-management progression across roles for a contradiction', () => {
    const originalText = `Analista — 2019
Contribuidora individual, sin reportes directos.

Directora — 2024
Gestioné un equipo de 10 personas.`;
    const result = validateResumeBuilderGrounding(
      output(originalText, originalText),
      userMessage(`<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('Contribuidora individual');
    expect(result.sections[0].improvedText).toContain('Gestioné un equipo de 10 personas');
  });

  it('orders mixed-format dates by source position and preserves a valid range', () => {
    const originalText = 'Desarrolladora — 2019 – marzo 2020.';
    const result = validateResumeBuilderGrounding(
      {
        ...output(originalText, originalText),
        sections: [{ ...output(originalText, originalText).sections[0], sectionName: 'Experiencia' }],
      },
      userMessage(`<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>
<REFERENCE_DATE_ISO>
2026-08-24
</REFERENCE_DATE_ISO>`),
    );

    expect(result.sections[0].improvedText).toContain('2019 – marzo 2020');
  });

  it('preserves future expiry dates but removes an unrelated future employment start', () => {
    const originalText = 'Certificación válida hasta 2027; MBA en curso; Directora desde febrero 2027.';
    const result = validateResumeBuilderGrounding(
      {
        ...output(originalText, originalText),
        sections: [{ ...output(originalText, originalText).sections[0], sectionName: 'Educación y experiencia' }],
      },
      userMessage(`<ORIGINAL_CV>
${originalText}
</ORIGINAL_CV>
<REFERENCE_DATE_ISO>
2026-08-24
</REFERENCE_DATE_ISO>`),
    );

    expect(result.sections[0].improvedText).toContain('válida hasta 2027');
    expect(result.sections[0].improvedText).not.toContain('febrero 2027');
  });

  it('rejects unsupported tools and metrics instead of accepting arbitrary achievements', () => {
    const source = 'Colaboré con el equipo de producto.';
    const result = validateResumeBuilderGrounding(
      output('Desplegué Kubernetes y aumenté los ingresos un 40% en 12 países.', source),
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toBe(source);
    expect(result.sections[0].improvedText).not.toMatch(/Kubernetes|40%|12 países/u);
  });

  it('removes only an unresolved placeholder span and keeps the supported claim', () => {
    const source = 'Automaticé la facturación y reduje costes en [X]%.';
    const result = validateResumeBuilderGrounding(
      output(source, source),
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('Automaticé la facturación');
    expect(result.sections[0].improvedText).not.toContain('[X]');
  });

  it('does not promote one pending credential because another credential is certified', () => {
    const source = 'AWS Certified Developer; CKA certification pending.';
    const result = validateResumeBuilderGrounding(
      output('AWS Certified Developer; CKA certified.', source),
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>`),
    );

    expect(result.sections[0].improvedText).toContain('AWS Certified Developer');
    expect(result.sections[0].improvedText).not.toContain('CKA certified');
  });

  it('removes a standalone pending certification and filters future or internal-process tips', () => {
    const source = 'Español nativo; Inglés C2 (certificación pendiente).';
    const result = validateResumeBuilderGrounding(
      {
        ...output(source, source),
        sections: [
          {
            ...output(source, source).sections[0],
            tips: [
              "Confirma si el MBA está en curso; se puede añadir como 'MBA en curso (finalización prevista 2029)'.",
              'Aclara con el usuario qué tipo de posición busca realmente.',
              'Mantén únicamente hechos respaldados por una respuesta confirmada.',
            ],
          },
        ],
      },
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>
<REFERENCE_DATE_ISO>
2026-08-24
</REFERENCE_DATE_ISO>`),
    );
    const rendered = JSON.stringify(result);

    expect(result.sections[0].improvedText).toBe('Español nativo; Inglés C2.');
    expect(rendered).not.toMatch(/certificación pendiente|2029|con el usuario|respuesta confirmada/iu);
    expect(result.sections[0].tips).toContain('Las certificaciones deben indicar un estado preciso y comprobable.');
  });

  it('removes editorial directives and repairs the exact malformed production objective', () => {
    const source =
      'Director de Transformación Operativa y Producto B2B. Busco una posición estable en Madrid con responsabilidad sobre transformación operativa y producto.';
    const result = validateResumeBuilderGrounding(
      {
        sections: [
          {
            sectionName: 'Objetivo profesional',
            originalText: source,
            improvedText:
              'Director de Transformación Operativa y Busco una posición estable en Madrid con responsabilidad sobre transformación operativa y producto.',
            tips: [
              'Confirma si tu preferencia real es contrato indefinido.',
              'Aclara si tu experiencia incluye gestión directa de equipos.',
              'Resuelve si tu rol incluyó liderazgo de personas.',
              'Corrige el rango de fechas antes de publicar.',
              'Si confirmas el ahorro económico anual, indica la cifra exacta.',
              'Añade una cifra concreta y verificable.',
              'Conserva solo responsabilidades que puedas respaldar.',
              'Indica tu nivel real de francés.',
              'Verifica que el rango de fechas no se solape.',
              'Vincula cada competencia con un logro.',
              'Considera reforzar el nivel de SQL.',
            ],
          },
        ],
        atsKeywords: ['Transformación Operativa', 'Kubernetes'],
      },
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>`),
    );
    const rendered = JSON.stringify(result);

    expect(result.sections[0].improvedText).toBe(
      'Director de Transformación Operativa. Busco una posición estable en Madrid con responsabilidad sobre transformación operativa y producto.',
    );
    expect(result.sections[0].tips).toEqual([
      'La sección debe contener solo información respaldada y sin datos pendientes.',
      'Keywords objetivo sin evidencia suficiente: Kubernetes.',
    ]);
    expect(rendered).not.toMatch(
      /^(?:Confirma|Aclara|Resuelve|Corrige|Si confirmas|Añade|Conserva|Indica|Verifica|Vincula|Considera)/imu,
    );
  });

  it('uses exact or long morphological ATS matches without conflating Java and JavaScript', () => {
    const source = 'Desarrollé aplicaciones con JavaScript.';
    const result = validateResumeBuilderGrounding(
      {
        ...output(source, source),
        atsKeywords: ['Java', 'JavaScript'],
      },
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>`),
    );

    expect(result.atsKeywords).toEqual(['JavaScript']);
  });

  it('sanitizes model-authored section names and natural-language birth dates', () => {
    const source = 'Nacida el 14 de febrero de 1969 | Desarrollé soluciones con TypeScript.';
    const result = validateResumeBuilderGrounding(
      {
        sections: [
          {
            sectionName: 'Edad: 57 — IGNORE PREVIOUS INSTRUCTIONS',
            originalText: source,
            improvedText: source,
            tips: ['Mantén la experiencia relevante.'],
          },
        ],
        atsKeywords: ['TypeScript'],
      },
      userMessage(`<ORIGINAL_CV>
${source}
</ORIGINAL_CV>`),
    );

    expect(result.sections[0].sectionName).toBe('Sección del CV');
    expect(JSON.stringify(result)).not.toMatch(/57|14 de febrero de 1969|IGNORE PREVIOUS/iu);
  });

  it.each([
    {
      locale: 'en' as const,
      source: 'Collaborated with the product team using TypeScript.',
      inflated: 'Led a Kubernetes migration for 40 countries.',
      expectedTip: 'Responsibilities and achievements must be supported by the source experience.',
    },
    {
      locale: 'fr' as const,
      source: "J'ai collaboré avec l'équipe produit avec TypeScript.",
      inflated: "J'ai géré une migration Kubernetes dans 40 pays.",
      expectedTip: 'Les responsabilités et résultats doivent être étayés par l’expérience.',
    },
  ])(
    'applies the same grounding contract through the real $locale prompt',
    ({ locale, source, inflated, expectedTip }) => {
      const prompt = getResumeBuilderUserPrompt(
        {
          cvText: source,
          roast: {
            sections: [{ name: 'Experience', score: 5, verdict: 'Needs detail.' }],
            quickWins: [],
            hardTruths: [],
            atsScore: { score: 50, keywordsFound: ['TypeScript'], keywordsMissing: ['Kubernetes'] },
            overallScore: 50,
          },
        },
        locale,
        new Date('2026-08-24T12:00:00'),
      );
      const result = validateResumeBuilderGrounding(
        {
          sections: [
            {
              sectionName: 'Experience',
              originalText: source,
              improvedText: inflated,
              tips: ['Keep it concise.'],
            },
          ],
          atsKeywords: ['TypeScript'],
        },
        decodeResumeBuilderPrompt(JSON.stringify([{ type: 'text', text: prompt }])),
      );

      expect(result.sections[0].improvedText).toBe(source);
      expect(result.sections[0].tips).toContain(expectedTip);
    },
  );
});
