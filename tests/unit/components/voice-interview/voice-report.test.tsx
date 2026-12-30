import { Suspense } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const { mockUseQuery, mockUser } = vi.hoisted(() => ({
  mockUseQuery: vi.fn(),
  mockUser: { _id: 'user_1' },
}));

// Echo keys like the global mock, plus interpolated values so they are visible.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${Object.values(values).join(',')})` : key,
  useLocale: () => 'es',
  useFormatter: () => ({
    dateTime: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('es', options).format(value),
  }),
}));
vi.mock('convex/react', () => ({ useQuery: mockUseQuery, useMutation: () => vi.fn(() => Promise.resolve()) }));
vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    mockInterviews: { getById: 'getById', getByQuestion: 'getByQuestion' },
    voiceInterviews: { getMyQuota: 'getMyQuota' },
    jobSearchEvents: { track: 'track' },
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => ({ isLoading: false, isAuthenticated: true, user: mockUser }),
}));
// Both read Convex on their own; here we only check what the report hands them.
vi.mock('@/components/shared/next-steps-banner', () => ({
  NextStepsBanner: ({ jobId }: { jobId: string | null }) => (
    <div data-testid="next-steps-banner">{jobId ?? 'none'}</div>
  ),
}));
vi.mock('@/components/job-search/link-run-prompt', () => ({
  LinkRunPrompt: ({ resultId }: { resultId: string }) => <div data-testid="link-run-prompt">{resultId}</div>,
}));
vi.mock('@/app/[locale]/(app)/mock-interview/_components/tabbed-results', () => ({
  TabbedResults: () => <div data-testid="tabbed-results" />,
}));

import { VoiceInterviewReport } from '@/components/voice-interview/voice-report';
import { normalizeVoiceAnalysis } from '@/components/voice-interview/types';
import type { VoiceInterviewRow } from '@/components/voice-interview/types';
import MockInterviewDetailClient from '@/app/[locale]/(app)/mock-interview/_components/mock-interview-detail-client';

const analysis = {
  overallScore: 64,
  verdict: 'Buena base, pero te faltan resultados medibles.',
  questions: [
    {
      question: 'Háblame de un conflicto con tu equipo',
      score: 72,
      summary: 'Contexto claro y acción concreta.',
      missing: ['El resultado final', 'Qué aprendiste'],
    },
    { question: '¿Por qué Amazon?', score: 41, summary: 'Respuesta genérica.', missing: [] },
  ],
  strengths: ['Hablas con calma y orden'],
  gaps: [{ point: 'No cuantificas el impacto', quote: 'mejoramos bastante las ventas' }],
  weakestAnswer: {
    question: '¿Por qué Amazon?',
    original: 'Porque es una gran empresa.',
    improved: 'Me atrae Customer Obsession porque en mi último puesto…',
    why: 'Conecta un principio con un hecho tuyo.',
  },
  nextSteps: [
    { action: 'Añade métricas a tu CV', tool: 'resume' },
    { action: 'Prepara la carta para este puesto', tool: 'coverLetter' },
    { action: 'Repite la entrevista técnica', tool: 'practice' },
    { action: 'Lee los Leadership Principles', tool: 'none' },
  ],
  deliveryNotes: 'Ritmo bueno; algunas muletillas al empezar.',
};

function row(overrides: Partial<VoiceInterviewRow> = {}): VoiceInterviewRow {
  return {
    _id: 'mi_1',
    format: 'voice',
    company: 'amazon',
    role: 'Product Manager',
    interviewType: 'behavioral',
    language: 'es',
    durationSeconds: 754,
    createdAt: Date.UTC(2026, 9, 8, 10),
    transcript: [
      { speaker: 'interviewer', text: 'Hola, soy Marina. ¿Empezamos?' },
      { speaker: 'candidate', text: 'Sí, cuando quieras.' },
      { speaker: 'candidate', text: 'Lo escribí yo.', typed: true },
    ],
    analysis,
    ...overrides,
  };
}

describe('VoiceInterviewReport', () => {
  it('leads with the role, the score and the verdict', () => {
    render(<VoiceInterviewReport interview={row()} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Product Manager' })).toBeInTheDocument();
    expect(screen.getByText('Amazon')).toBeInTheDocument();
    expect(screen.getByText('types.behavioral')).toBeInTheDocument();
    expect(screen.getByText('durationMinutes(13)')).toBeInTheDocument();
    expect(screen.getByText('scoreSr(64)')).toBeInTheDocument();
    expect(screen.getByText(analysis.verdict)).toBeInTheDocument();
  });

  it('names the score band in words next to the score, so colour is not the only cue', () => {
    const { rerender } = render(<VoiceInterviewReport interview={row()} />);
    expect(screen.getByText('scoreBand.warning')).toBeInTheDocument();

    rerender(<VoiceInterviewReport interview={row({ analysis: { ...analysis, overallScore: 12 } })} />);
    expect(screen.getByText('scoreBand.danger')).toBeInTheDocument();

    rerender(<VoiceInterviewReport interview={row({ analysis: { ...analysis, overallScore: 82 } })} />);
    expect(screen.getByText('scoreBand.success')).toBeInTheDocument();
  });

  it('lists every question with its score and what was missing', () => {
    render(<VoiceInterviewReport interview={row()} />);

    const section = screen.getByRole('region', { name: 'questionsTitle' });
    const items = within(section)
      .getAllByRole('listitem')
      .filter((li) => li.parentElement?.tagName === 'OL');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByRole('heading', { name: analysis.questions[0].question })).toBeInTheDocument();
    expect(items[0]).toHaveTextContent('72/100');
    expect(items[0]).toHaveTextContent('El resultado final');
    expect(items[1]).toHaveTextContent('41/100');
    expect(within(items[1]).queryByText('missingLabel')).not.toBeInTheDocument();
  });

  it('quotes the candidate’s own words under each gap', () => {
    render(<VoiceInterviewReport interview={row()} />);

    const gaps = screen.getByRole('region', { name: 'gapsTitle' });
    expect(within(gaps).getByText('No cuantificas el impacto')).toBeInTheDocument();
    const quote = within(gaps).getByText('mejoramos bastante las ventas');
    expect(quote.tagName).toBe('Q');
    expect(quote.closest('blockquote')).not.toBeNull();
  });

  it('shows the weakest answer next to its improved version and why', () => {
    render(<VoiceInterviewReport interview={row()} />);

    const weakest = screen.getByRole('region', { name: 'weakestTitle' });
    expect(within(weakest).getByText(analysis.weakestAnswer.original)).toBeInTheDocument();
    expect(within(weakest).getByText(analysis.weakestAnswer.improved)).toBeInTheDocument();
    expect(within(weakest).getByText(analysis.weakestAnswer.why)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'deliveryTitle' })).toHaveTextContent(analysis.deliveryNotes);
  });

  it('links each next step to its tool, and leaves "none" as plain text', () => {
    render(<VoiceInterviewReport interview={row()} />);

    const next = screen.getByRole('region', { name: 'nextStepsTitle' });
    expect(within(next).getByRole('link', { name: 'nextStepLinks.resume' })).toHaveAttribute('href', '/resume-builder');
    expect(within(next).getByRole('link', { name: 'nextStepLinks.coverLetter' })).toHaveAttribute(
      'href',
      '/cover-letter',
    );
    expect(within(next).getByRole('link', { name: 'nextStepLinks.practice' })).toHaveAttribute(
      'href',
      '/mock-interview',
    );
    expect(within(next).getAllByRole('link')).toHaveLength(3);
    expect(within(next).getByText('Lee los Leadership Principles')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'practiceAgain' })).toHaveAttribute('href', '/mock-interview');
  });

  it('folds the transcript and labels each speaker when opened', () => {
    render(<VoiceInterviewReport interview={row()} />);

    const details = screen.getByText('transcriptToggle').closest('details')!;
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(screen.getByText('transcriptToggle'));
    expect(details).toHaveAttribute('open');
    expect(within(details).getAllByText('speakerInterviewer')).toHaveLength(1);
    expect(within(details).getAllByText(/speakerCandidate/)).toHaveLength(2);
    expect(within(details).getByText('(typedMarker)')).toBeInTheDocument();
    expect(within(details).getByText('Sí, cuando quieras.')).toBeInTheDocument();
  });

  it('folds the live coach tips in call order, each with the question it was about', () => {
    const coachTips = [
      { turnIndex: 5, question: '¿Por qué Amazon?', text: 'Conecta con un Leadership Principle.' },
      { turnIndex: 1, question: 'Háblame de un conflicto con tu equipo', text: 'Cuenta el resultado.' },
    ];
    render(<VoiceInterviewReport interview={row({ coachTips })} />);

    const section = screen.getByRole('region', { name: 'coachTipsTitle' });
    const details = section.querySelector('details')!;
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(within(section).getByText('coachTipsTitle'));
    expect(details).toHaveAttribute('open');
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('coachTipsQuestionLabel Háblame de un conflicto con tu equipo');
    expect(items[0]).toHaveTextContent('Cuenta el resultado.');
    expect(items[1]).toHaveTextContent('¿Por qué Amazon?');
    expect(items[1]).toHaveTextContent('Conecta con un Leadership Principle.');

    // Between the next steps and the full transcript.
    const next = screen.getByRole('region', { name: 'nextStepsTitle' });
    const transcript = screen.getByText('transcriptToggle');
    expect(next.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section.compareDocumentPosition(transcript) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('hides the live feedback section when the call had no coach tips', () => {
    const { unmount } = render(<VoiceInterviewReport interview={row()} />);
    expect(screen.queryByText('coachTipsTitle')).not.toBeInTheDocument();
    unmount();

    render(<VoiceInterviewReport interview={row({ coachTips: [] })} />);
    expect(screen.queryByText('coachTipsTitle')).not.toBeInTheDocument();
  });

  it('drops malformed coach tips and trims the rest', () => {
    const coachTips = [
      null,
      { turnIndex: 2, question: 'Sin texto', text: '   ' },
      { turnIndex: 'tres', question: 'Turno inválido', text: 'No se muestra' },
      { question: 'Sin turno', text: 'Tampoco' },
      { turnIndex: 3, text: '  Respira antes de responder.  ' },
    ] as unknown as VoiceInterviewRow['coachTips'];
    render(<VoiceInterviewReport interview={row({ coachTips })} />);

    const section = screen.getByRole('region', { name: 'coachTipsTitle' });
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByText('Respira antes de responder.')).toBeInTheDocument();
    expect(within(items[0]).queryByText('coachTipsQuestionLabel')).not.toBeInTheDocument();
    expect(screen.queryByText('No se muestra')).not.toBeInTheDocument();
    expect(screen.queryByText('Tampoco')).not.toBeInTheDocument();
  });

  it('shows the coach tips even when there is no usable analysis', () => {
    render(
      <VoiceInterviewReport
        interview={row({ analysis: undefined, coachTips: [{ turnIndex: 0, question: '', text: 'Más despacio.' }] })}
      />,
    );
    expect(screen.getByRole('region', { name: 'coachTipsTitle' })).toHaveTextContent('Más despacio.');
  });

  it('offers to link the run only when it is not tied to an application', () => {
    const { unmount } = render(<VoiceInterviewReport interview={row()} />);
    expect(screen.getByTestId('link-run-prompt')).toHaveTextContent('mi_1');
    expect(screen.getByTestId('next-steps-banner')).toHaveTextContent('none');
    unmount();

    render(<VoiceInterviewReport interview={row({ jobApplicationId: 'job_1' as never })} />);
    expect(screen.queryByTestId('link-run-prompt')).not.toBeInTheDocument();
    expect(screen.getByTestId('next-steps-banner')).toHaveTextContent('job_1');
  });

  it('survives a malformed analysis and still shows the transcript', () => {
    const broken = {
      overallScore: 180,
      verdict: 42,
      questions: [null, { question: 'Sin nota' }, { question: 'Válida', score: 55, missing: 'no-array' }],
      strengths: 'not-a-list',
      gaps: [{ quote: 'sin punto' }],
      nextSteps: [{ action: 'Algo', tool: 'unknown' }],
    };
    render(<VoiceInterviewReport interview={row({ analysis: broken, company: 'acme', transcript: undefined })} />);

    expect(screen.getByText('scoreSr(100)')).toBeInTheDocument();
    expect(screen.getByText('generalCompany')).toBeInTheDocument();
    expect(screen.getByText('Válida')).toBeInTheDocument();
    expect(screen.queryByText('Sin nota')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'strengthsTitle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'gapsTitle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'weakestTitle' })).not.toBeInTheDocument();
    const next = screen.getByRole('region', { name: 'nextStepsTitle' });
    expect(within(next).queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('transcriptEmpty')).toBeInTheDocument();
  });

  it('explains when there is no usable analysis at all', () => {
    render(<VoiceInterviewReport interview={row({ analysis: undefined, role: '  ', durationSeconds: 42 })} />);

    expect(screen.getByRole('status')).toHaveTextContent('analysisUnavailable');
    expect(screen.getByRole('heading', { level: 1, name: 'defaultRole' })).toBeInTheDocument();
    expect(screen.getByText('durationSeconds(42)')).toBeInTheDocument();
    expect(screen.getByText('transcriptToggle')).toBeInTheDocument();
  });
});

describe('normalizeVoiceAnalysis', () => {
  it('returns null when there is neither a score nor a verdict', () => {
    expect(normalizeVoiceAnalysis(null)).toBeNull();
    expect(normalizeVoiceAnalysis({ questions: [] })).toBeNull();
  });
});

describe('MockInterviewDetailClient', () => {
  beforeEach(() => mockUseQuery.mockReset());

  async function renderDetail(interview: Record<string, unknown>, quota: unknown = null) {
    mockUseQuery.mockImplementation((ref: string) =>
      ref === 'getById' ? interview : ref === 'getMyQuota' ? quota : [],
    );
    await act(async () => {
      render(
        <Suspense fallback={null}>
          <MockInterviewDetailClient params={Promise.resolve({ id: 'mi_1' })} />
        </Suspense>,
      );
    });
  }

  it('renders the voice report for voice rows and skips the previous-attempts query', async () => {
    await renderDetail({ ...row(), userId: 'user_1', question: '' });

    expect(await screen.findByRole('heading', { level: 1, name: 'Product Manager' })).toBeInTheDocument();
    expect(screen.queryByTestId('tabbed-results')).not.toBeInTheDocument();
    // Voice rows are one whole call, not attempts at a single question.
    const byQuestionCalls = mockUseQuery.mock.calls.filter(([ref, args]) => ref === 'getByQuestion' && args !== 'skip');
    expect(byQuestionCalls).toHaveLength(0);
  });

  it('says what Pro adds under a report once the free trial minutes are spent', async () => {
    await renderDetail({ ...row(), userId: 'user_1', question: '' }, { trial: true, remainingSeconds: 0 });
    expect(await screen.findByRole('heading', { name: 'trialTitle(3)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /trialCta/ })).toHaveAttribute('href', '/pricing');
  });

  it('shows no trial prompt to a paying account', async () => {
    await renderDetail({ ...row(), userId: 'user_1', question: '' }, { trial: false, remainingSeconds: 0 });
    expect(await screen.findByRole('heading', { level: 1, name: 'Product Manager' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^trialTitle/ })).not.toBeInTheDocument();
  });

  it('keeps the trial prompt back while free minutes are left', async () => {
    await renderDetail({ ...row(), userId: 'user_1', question: '' }, { trial: true, remainingSeconds: 140 });
    expect(await screen.findByRole('heading', { level: 1, name: 'Product Manager' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^trialTitle/ })).not.toBeInTheDocument();
  });

  it('keeps the legacy tabbed results for single-question rows', async () => {
    await renderDetail({
      _id: 'mi_1',
      userId: 'user_1',
      company: 'amazon',
      question: 'Tell me about yourself',
      analysis: { overallScore: 70 },
      createdAt: 1,
    });

    expect(await screen.findByTestId('tabbed-results')).toBeInTheDocument();
    expect(mockUseQuery).toHaveBeenCalledWith('getByQuestion', { question: 'Tell me about yourself' });
  });
});
