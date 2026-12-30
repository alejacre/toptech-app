// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), action: vi.fn() }));
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: vi.fn(() => client) }));
const executeUserTool = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mcp/user/tool-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp/user/tool-registry')>()),
  executeUserTool,
}));

import { runAssistantTool } from '@/lib/assistant/tools';
import { describePlaceholders, isStreetAddress, redactContactData } from '@/lib/assistant/contact-privacy';

const EMAIL = 'laura.perez@example.com';
const PHONE = '+34 600 123 456';
const LINKEDIN = 'https://www.linkedin.com/in/laura-perez';
const WEBSITE = 'https://lauraperez.dev';
const STREET = 'Calle Mayor 12, Madrid';

function document(header: Record<string, string> = {}) {
  return {
    _id: 'doc1',
    title: 'CV',
    header: {
      name: 'Laura Pérez',
      headline: 'Backend Engineer',
      email: EMAIL,
      phone: PHONE,
      linkedin: LINKEDIN,
      website: WEBSITE,
      location: STREET,
      ...header,
    },
    summary: `Backend engineer. Write to ${EMAIL}.`,
    experiences: [],
  };
}

const textOf = (result: { content: Array<{ type: string; text?: string }> }) =>
  result.content.map((part) => part.text ?? '').join('');

describe('contact details at the assistant tool boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.query.mockResolvedValue(document());
    executeUserTool.mockResolvedValue({ content: [{ type: 'text', text: '{"ok":true}' }] });
  });

  it('redacts a Mi CV document before the model reads it, keeping a city', async () => {
    executeUserTool.mockResolvedValueOnce({
      content: [{ type: 'text', text: JSON.stringify({ ...document({ location: 'Madrid' }), variants: [] }) }],
    });

    const text = textOf(await runAssistantTool('u1', 'get_resume_document', { id: 'doc1' }));

    for (const secret of [EMAIL, PHONE, LINKEDIN, WEBSITE]) expect(text).not.toContain(secret);
    const body = JSON.parse(text);
    expect(body.header).toMatchObject({
      name: 'Laura Pérez',
      email: '[email]',
      phone: '[phone]',
      linkedin: '[linkedin]',
      website: '[website]',
      location: 'Madrid',
    });
    expect(body.summary).toBe('Backend engineer. Write to [email].');
  });

  it('redacts a street address and contact data in free text of other results', () => {
    expect(JSON.parse(redactContactData(JSON.stringify(document()))).header.location).toBe('[address]');
    const roast = redactContactData(
      JSON.stringify([{ id: 'r1', cvContent: `Laura\n${EMAIL} · +34 611 22 33 44\n${LINKEDIN}` }]),
    );
    expect(roast).not.toContain(EMAIL);
    expect(roast).not.toContain('611 22 33 44');
    expect(roast).not.toContain('linkedin.com/in/laura-perez');
    // Dates, salaries and ids are not phone numbers.
    expect(
      redactContactData('{"note":"2026-10-06, 45.000-60.000 EUR, id w575cs9drg42wr06627akb4krn8fpbff"}'),
    ).toContain('2026-10-06, 45.000-60.000 EUR, id w575cs9drg42wr06627akb4krn8fpbff');
    expect(isStreetAddress('Lyon, France')).toBe(false);
  });

  it('redacts Spanish numbers written without spaces or with dashes, and keeps runs of years', () => {
    const text = redactContactData('{"cvContent":"Tel 612345678 o 612-345-678. Proyectos 2019 2020 2021 2022."}');
    expect(text).not.toContain('612345678');
    expect(text).not.toContain('612-345-678');
    expect(text).toContain('2019 2020 2021 2022');
  });

  it('restores the real values when the model writes placeholders back', async () => {
    await runAssistantTool('u1', 'update_resume_document', {
      id: 'doc1',
      patch: {
        header: {
          name: 'Laura Pérez',
          headline: 'Staff Engineer',
          email: '[email]',
          phone: '[phone]',
          linkedin: '[linkedin]',
          website: '[website]',
          location: '[address]',
        },
        summary: 'Staff engineer. Write to [email].',
      },
    });

    const [, , input] = executeUserTool.mock.calls[0];
    expect(input.patch.header).toEqual({ ...document().header, headline: 'Staff Engineer' });
    expect(input.patch.summary).toBe(`Staff engineer. Write to ${EMAIL}.`);
  });

  it('keeps email and phone when a header edit only changes the headline', async () => {
    await runAssistantTool('u1', 'update_resume_document', {
      id: 'doc1',
      patch: { header: { name: 'Laura Pérez', headline: 'Staff Engineer' } },
    });

    const [, , input] = executeUserTool.mock.calls[0];
    expect(input.patch.header).toMatchObject({
      headline: 'Staff Engineer',
      email: EMAIL,
      phone: PHONE,
      location: STREET,
    });
  });

  it('writes the real value for a single field placeholder', async () => {
    await runAssistantTool('u1', 'set_resume_document_field', {
      id: 'doc1',
      target: 'summary',
      text: 'Contact: [phone]',
    });
    expect(executeUserTool.mock.calls[0][2]).toMatchObject({ text: `Contact: ${PHONE}` });
  });

  it('never stores a placeholder it cannot resolve', async () => {
    const created = await runAssistantTool('u1', 'create_resume_document', {
      title: 'Copy',
      content: { header: { name: 'Laura', email: '[email]' } },
    });
    expect(created.isError).toBe(true);

    client.query.mockResolvedValueOnce(document({ phone: '' }));
    const unknown = await runAssistantTool('u1', 'set_resume_document_field', {
      id: 'doc1',
      target: 'header.phone',
      text: '[phone]',
    });
    expect(unknown.isError).toBe(true);

    client.query.mockRejectedValueOnce(new Error('not a resume document id'));
    const notADocument = await runAssistantTool('u1', 'run_cover_letter', { id: 'job1', cvContent: 'Me: [email]' });
    expect(notADocument.isError).toBe(true);

    expect(executeUserTool).not.toHaveBeenCalled();
  });
});

describe('describePlaceholders', () => {
  it('turns placeholders the model echoed into a note the person understands', () => {
    expect(describePlaceholders('Email: [email] / Teléfono: [phone-2]', '(oculto por privacidad)')).toBe(
      'Email: (oculto por privacidad) / Teléfono: (oculto por privacidad)',
    );
    expect(describePlaceholders('Sin datos [nota]', '(oculto)')).toBe('Sin datos [nota]');
  });
});
