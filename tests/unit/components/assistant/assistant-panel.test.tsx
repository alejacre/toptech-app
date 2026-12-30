import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '../../../utils/render';
import { mockUseQuery } from '../../../mocks/convex';
import { AssistantPanel } from '@/components/assistant/assistant-panel';
import { HeaderActionsSlot } from '@/components/shared/header-actions';
import { HistorySheetButton } from '@/components/shared/history-sheet-button';

vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => ({ user: { isTester: true } }),
}));
vi.mock('convex/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('convex/react')>()),
  useQuery: () => undefined,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

function reply(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function ask(question: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'open' }));
  const input = await screen.findByRole('textbox', { name: 'input.placeholder' });
  fireEvent.change(input, { target: { value: question } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

describe('assistant panel', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_ASSISTANT_ENABLED', 'true');
    vi.stubGlobal('fetch', fetchMock);
    Element.prototype.scrollTo = vi.fn();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    mockUseQuery.mockReset();
  });

  it('asks the same question again from the error after a failed answer', async () => {
    fetchMock.mockResolvedValueOnce(reply(500)).mockResolvedValueOnce(reply(200, { reply: 'Hola', proposals: [] }));
    render(<AssistantPanel userId="u1" />);
    await ask('¿Cómo voy?');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('error');
    fireEvent.click(screen.getByRole('button', { name: /actions.retry/ }));

    expect(await screen.findByText('Hola')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).messages);
    expect(bodies).toEqual([[{ role: 'user', content: '¿Cómo voy?' }], [{ role: 'user', content: '¿Cómo voy?' }]]);
  });

  it('explains the hourly limit instead of offering a retry that would fail again', async () => {
    fetchMock.mockResolvedValueOnce(reply(429));
    render(<AssistantPanel userId="u1" />);
    await ask('¿Cómo voy?');

    expect(await screen.findByRole('alert')).toHaveTextContent('limit');
    expect(screen.queryByRole('button', { name: /actions.retry/ })).not.toBeInTheDocument();
  });

  it('says the assistant is paused when the AI kill switch is on, without a retry', async () => {
    fetchMock.mockResolvedValueOnce(reply(503, { success: false, code: 'AI_DISABLED', error: 'x' }));
    render(<AssistantPanel userId="u1" />);
    await ask('¿Cómo voy?');

    expect(await screen.findByRole('alert')).toHaveTextContent('paused');
    expect(screen.queryByRole('button', { name: /actions.retry/ })).not.toBeInTheDocument();
  });

  it('shows a reply that is only buttons without an empty bubble', async () => {
    fetchMock.mockResolvedValueOnce(
      reply(200, {
        reply: '',
        proposals: [{ id: 'p1', kind: 'open_page', label: 'Abrir Mi CV', href: '/resume-builder' }],
      }),
    );
    render(<AssistantPanel userId="u1" />);
    await ask('¿Qué hago?');

    expect(await screen.findByRole('link', { name: 'Abrir Mi CV' })).toBeInTheDocument();
    expect(screen.queryByText('…')).not.toBeInTheDocument();
  });

  it('closes with Escape and brings the launcher back', async () => {
    render(<AssistantPanel userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const panel = await screen.findByRole('complementary', { name: 'title' });

    fireEvent.keyDown(panel, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'open' })).toBeInTheDocument();
  });

  it('shows contact placeholders the model echoed as a privacy note, and keeps them as-is for the model', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { reply: 'Email: [email] / Teléfono: [phone]', proposals: [] }))
      .mockResolvedValueOnce(reply(200, { reply: 'Vale', proposals: [] }));
    render(<AssistantPanel userId="u1" />);
    await ask('¿Qué datos tengo?');

    expect(await screen.findByText('Email: hiddenContact / Teléfono: hiddenContact')).toBeInTheDocument();
    expect(screen.queryByText(/\[email\]/)).not.toBeInTheDocument();

    const input = screen.getByRole('textbox', { name: 'input.placeholder' });
    fireEvent.change(input, { target: { value: 'Gracias' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Vale');
    const history = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).messages;
    expect(history[1]).toEqual({ role: 'assistant', content: 'Email: [email] / Teléfono: [phone]' });
  });

  it('moves focus into the panel on open, so Escape works at once, and back to the launcher on close', async () => {
    render(<AssistantPanel userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const input = await screen.findByRole('textbox', { name: 'input.placeholder' });
    await waitFor(() => expect(input).toHaveFocus());

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'open' })).toHaveFocus();
  });

  it('keeps focus in the panel when the pressed button disappears', async () => {
    sessionStorage.setItem('toptech.assistant.v1:u1', JSON.stringify([{ role: 'user', content: 'hola' }]));
    render(<AssistantPanel userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const clear = await screen.findByRole('button', { name: 'clear' });
    clear.focus();

    fireEvent.click(clear);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'clear' })).not.toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: 'input.placeholder' })).toHaveFocus();
  });

  it('keeps focus in the panel when a clicked action turns into its result', async () => {
    fetchMock
      .mockResolvedValueOnce(
        reply(200, {
          reply: 'Te la marco',
          proposals: [
            { id: 'p1', kind: 'run_tool', label: 'Marcar', tool: 'update_job_application_status', input: {} },
          ],
        }),
      )
      .mockResolvedValueOnce(reply(200, { ok: true, text: '{}' }));
    render(<AssistantPanel userId="u1" />);
    await ask('Márcala como aplicada');
    const run = await screen.findByRole('button', { name: 'actions.run' });
    run.focus();

    fireEvent.click(run);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'actions.run' })).not.toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: 'input.placeholder' })).toHaveFocus();
  });

  it('keeps a started job and its disabled button across a reload', async () => {
    fetchMock
      .mockResolvedValueOnce(
        reply(200, {
          reply: 'Lo analizo',
          proposals: [{ id: 'p1', kind: 'run_tool', label: 'Analizar', tool: 'analyze_cv', input: {} }],
        }),
      )
      .mockResolvedValueOnce(
        reply(200, { ok: true, text: '{}', meta: { nextTool: 'get_ai_job_result', jobId: 'job_1' } }),
      );
    const first = render(<AssistantPanel userId="u1" />);
    await ask('Analiza mi CV');
    fireEvent.click(await screen.findByRole('button', { name: 'actions.run' }));
    await screen.findByText('actions.started: Analizar');
    first.unmount();

    render(<AssistantPanel userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));

    expect(await screen.findByRole('button', { name: 'actions.running' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'actions.run' })).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem('toptech.assistant.v1.actions:u1')!).watching).toEqual([
      { key: '1-p1', label: 'Analizar', tool: 'analyze_cv', jobId: 'job_1' },
    ]);
  });

  it('restores a run cut off by the reload as failed, never as running or ready', async () => {
    sessionStorage.setItem(
      'toptech.assistant.v1:u1',
      JSON.stringify([
        {
          role: 'assistant',
          content: 'ok',
          proposals: [
            { id: 'p1', kind: 'run_tool', label: 'Marcar', tool: 'update_job_application_status', input: {} },
          ],
        },
      ]),
    );
    fetchMock.mockReturnValueOnce(new Promise(() => undefined));
    const first = render(<AssistantPanel userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    fireEvent.click(await screen.findByRole('button', { name: 'actions.run' }));
    await screen.findByRole('button', { name: 'actions.running' });
    first.unmount();

    render(<AssistantPanel userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    expect(await screen.findByRole('button', { name: 'actions.retry' })).toBeEnabled();
  });

  it('drops a restored job the server no longer has', async () => {
    sessionStorage.setItem(
      'toptech.assistant.v1.actions:u1',
      JSON.stringify({
        actionStates: {},
        watching: [{ key: '0-p1', label: 'Analizar', tool: 'analyze_cv', jobId: 'gone' }],
      }),
    );
    // The render wrapper's Convex mock wins: the watched job's status query answers null.
    mockUseQuery.mockImplementation(((_ref: unknown, args: unknown) =>
      args && typeof args === 'object' && 'jobId' in args ? null : undefined) as never);
    render(<AssistantPanel userId="u1" />);

    await waitFor(() =>
      expect(JSON.parse(sessionStorage.getItem('toptech.assistant.v1.actions:u1')!)).toEqual({
        actionStates: { '0-p1': 'failed' },
        watching: [],
      }),
    );
  });

  describe('after the conversation is cleared', () => {
    const proposal = { id: 'p1', kind: 'run_tool', label: 'Analizar', tool: 'analyze_cv', input: {} };
    const started = { ok: true, text: '{}', meta: { nextTool: 'get_ai_job_result', jobId: 'job_1' } };

    /** Answers held back until the test sends them, one per request in order. */
    function holdAnswers(): Array<(response: Response) => void> {
      const answers: Array<(response: Response) => void> = [];
      fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
      return answers;
    }

    async function send(question: string): Promise<void> {
      const input = await screen.findByRole('textbox', { name: 'input.placeholder' });
      fireEvent.change(input, { target: { value: question } });
      fireEvent.keyDown(input, { key: 'Enter' });
    }

    async function clear(): Promise<void> {
      fireEvent.click(screen.getByRole('button', { name: 'clear' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'clear' })).not.toBeInTheDocument());
    }

    it('finishes the old job without marking the new button that took its place', async () => {
      let job: unknown = { status: 'processing' };
      mockUseQuery.mockImplementation(((_ref: unknown, args: unknown) =>
        args && typeof args === 'object' && 'jobId' in args ? job : undefined) as never);
      fetchMock
        .mockResolvedValueOnce(reply(200, { reply: 'Lo analizo', proposals: [proposal] }))
        .mockResolvedValueOnce(reply(200, started))
        .mockResolvedValueOnce(reply(200, { reply: 'Otra vez', proposals: [proposal] }))
        .mockResolvedValueOnce(reply(200, { ok: true, text: '{}', meta: { id: 'roast_1' } }));
      const view = render(<AssistantPanel userId="u1" />);
      await ask('Analiza mi CV');
      fireEvent.click(await screen.findByRole('button', { name: 'actions.run' }));
      await screen.findByText('actions.started: Analizar');
      await clear();
      await send('Analiza mi CV');
      await screen.findByText('Otra vez');

      job = { status: 'completed', result: {} };
      view.rerender(<AssistantPanel userId="u1" />);

      // Settling saves what the job produced (a Mi CV document), so it still runs and says so.
      expect(await screen.findByText('actions.done: Analizar')).toBeInTheDocument();
      expect(JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body))).toEqual({
        tool: 'get_ai_job_result',
        input: { jobId: 'job_1' },
      });
      expect(screen.getByRole('button', { name: 'actions.run' })).toBeEnabled();
    });

    it('does not mark the new button when an action pressed before the clear answers after it', async () => {
      const answers = holdAnswers();
      render(<AssistantPanel userId="u1" />);
      await ask('Analiza mi CV');
      answers[0](reply(200, { reply: 'Lo analizo', proposals: [proposal] }));
      fireEvent.click(await screen.findByRole('button', { name: 'actions.run' }));
      await clear();
      await send('Analiza mi CV');
      answers[2](reply(200, { reply: 'Otra vez', proposals: [proposal] }));
      await screen.findByText('Otra vez');

      answers[1](reply(200, { ok: true, text: '{}' }));

      expect(await screen.findByText('actions.done: Analizar')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'actions.run' })).toBeEnabled();
    });

    it('drops a reply still in flight, and leaves the next question its own wait', async () => {
      const answers = holdAnswers();
      render(<AssistantPanel userId="u1" />);
      await ask('Vieja');
      await clear();
      expect(screen.queryByText('thinking')).not.toBeInTheDocument();
      await send('Nueva');

      answers[0](reply(200, { reply: 'Respuesta vieja', proposals: [] }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(screen.queryByText('Respuesta vieja')).not.toBeInTheDocument();
      expect(screen.getByText('thinking')).toBeInTheDocument();

      answers[1](reply(200, { reply: 'Respuesta nueva', proposals: [] }));
      expect(await screen.findByText('Respuesta nueva')).toBeInTheDocument();
      expect(screen.queryByText('Respuesta vieja')).not.toBeInTheDocument();
    });
  });

  it('never shows one account the assistant state of another in the same tab', async () => {
    sessionStorage.setItem('toptech.assistant.v1:u1', JSON.stringify([{ role: 'user', content: 'secreto de u1' }]));
    render(<AssistantPanel userId="u2" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    await screen.findByRole('textbox', { name: 'input.placeholder' });

    expect(screen.queryByText('secreto de u1')).not.toBeInTheDocument();
  });

  it('shifts saved button states with the history it keeps', async () => {
    const history = Array.from({ length: 21 }, (_, i) => ({ role: 'user' as const, content: `m${i}` }));
    history[20] = {
      role: 'assistant',
      content: 'ok',
      proposals: [{ id: 'p1', kind: 'run_tool', label: 'Hecho', tool: 'update_job_application_status', input: {} }],
    } as never;
    sessionStorage.setItem('toptech.assistant.v1:u1', JSON.stringify(history));
    sessionStorage.setItem(
      'toptech.assistant.v1.actions:u1',
      JSON.stringify({ actionStates: { '20-p1': 'done', '0-p9': 'done' }, watching: [] }),
    );
    render(<AssistantPanel userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'input.placeholder' }), { target: { value: 'x' } });
    fetchMock.mockResolvedValueOnce(reply(200, { reply: 'y' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'input.placeholder' }), { key: 'Enter' });

    await screen.findByText('y');
    // 23 messages, the last 20 stored: index 20 becomes 17 and index 0 is gone.
    // An effect stores them after the reply is on screen, so wait for the write.
    await waitFor(() => {
      expect(JSON.parse(sessionStorage.getItem('toptech.assistant.v1:u1')!)).toHaveLength(20);
      expect(JSON.parse(sessionStorage.getItem('toptech.assistant.v1.actions:u1')!).actionStates).toEqual({
        '17-p1': 'done',
      });
    });
  });

  it('lives in the mobile top bar instead of floating over the page; the tool history stays under the title', () => {
    render(
      <>
        <header data-testid="bar">
          <HeaderActionsSlot />
        </header>
        <HistorySheetButton featureKey="cv" />
        <AssistantPanel userId="u1" />
      </>,
    );
    const bar = screen.getByTestId('bar');
    const [inBar, floating] = screen.getAllByRole('button', { name: 'open' });
    expect(bar).toContainElement(inBar!);
    // The floating launcher only shows from lg up, where there is no top bar.
    expect(floating!.parentElement).toHaveClass('hidden', 'lg:block');
    // The history button sits in the page under the tool title, never in the bar.
    expect(bar).not.toContainElement(screen.getByRole('button', { name: /button/ }));
  });
});
