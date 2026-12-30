import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { track, minutesExhausted } = vi.hoisted(() => ({ track: vi.fn(), minutesExhausted: vi.fn() }));

vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => track }));
vi.mock('@/lib/analytics', () => ({ analytics: { voiceInterviewMinutesExhausted: minutesExhausted } }));
// next-intl is mocked globally to return keys; expose the ICU values too so counts are checkable.
vi.mock('next-intl', () => {
  const t = (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key);
  t.rich = (key: string) => key;
  return {
    useTranslations: () => t,
    useLocale: () => 'es',
    useFormatter: () => ({ dateTime: (value: number) => new Date(value).toISOString().slice(0, 10) }),
  };
});

import { VoiceInterviewSetup } from '@/components/voice-interview/voice-interview-setup';
import { deriveSetupDefaults, type VoiceQuota } from '@/components/voice-interview/lib/setup-defaults';

const quota = (remainingSeconds: number | null): VoiceQuota => ({
  unlimited: remainingSeconds === null,
  limitSeconds: remainingSeconds === null ? null : 300,
  usedSeconds: 0,
  remainingSeconds,
  window: remainingSeconds === null ? 'unlimited' : 'lifetime',
});

const jobDefaults = deriveSetupDefaults({
  locale: 'es',
  jobApplication: { _id: 'job1', company: 'Glovo', role: 'Backend Engineer' },
  prefill: { currentSeniority: 'Senior' },
});

function startButtons() {
  return screen.getAllByRole('button', { name: /^start$/ });
}

const openWho = () => fireEvent.click(screen.getByRole('button', { name: 'changeWho' }));
const openHow = () => fireEvent.click(screen.getByRole('button', { name: 'changeHow' }));
const done = () => fireEvent.click(screen.getByRole('button', { name: 'contextDone' }));

function acceptConsent() {
  fireEvent.click(screen.getByRole('checkbox'));
}

describe('VoiceInterviewSetup', () => {
  beforeEach(() => {
    track.mockClear();
    minutesExhausted.mockClear();
  });

  it('prefills company, name, role and seniority from the candidatura and starts with them', () => {
    const onStart = vi.fn();
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(3600)} onStart={onStart} />);

    // Ready to start: both lines are closed and say what the call will use.
    expect(screen.getByRole('heading', { name: 'Backend Engineer' })).toBeTruthy();
    expect(screen.getByText('Glovo')).toBeTruthy();
    expect(
      screen.getByText(/interviewTypes\.mixed\.label.*"minutes":15.*languages\.es.*seniority\.senior\.label/),
    ).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();

    // Consent is required before the call.
    expect(startButtons().every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    acceptConsent();
    fireEvent.click(startButtons()[0]);

    expect(onStart).toHaveBeenCalledWith({
      company: 'general',
      companyName: 'Glovo',
      role: 'Backend Engineer',
      seniority: 'senior',
      interviewType: 'mixed',
      durationMinutes: 15,
      language: 'es',
      jobApplicationId: 'job1',
      liveFeedback: false,
    });
  });

  it('lets the user change type, length and language', () => {
    const onStart = vi.fn();
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(null)} onStart={onStart} />);

    openHow();
    fireEvent.click(screen.getByLabelText(/interviewTypes\.technical\.label/));
    fireEvent.click(screen.getByLabelText(/"minutes":20/));
    fireEvent.click(screen.getByLabelText('languages.en'));
    acceptConsent();
    fireEvent.click(startButtons()[0]);

    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ interviewType: 'technical', durationMinutes: 20, language: 'en' }),
    );
    expect(screen.getByText('quotaUnlimited')).toBeTruthy();
  });

  it('needs a role to start', () => {
    const onStart = vi.fn();
    const defaults = deriveSetupDefaults({ locale: 'es', jobApplication: { _id: 'j', company: 'Google', role: '' } });
    render(<VoiceInterviewSetup defaults={defaults} quota={quota(3600)} onStart={onStart} />);
    acceptConsent();

    expect(screen.getByText('roleRequired')).toBeTruthy();
    expect(startButtons().every((button) => (button as HTMLButtonElement).disabled)).toBe(true);

    fireEvent.change(screen.getByPlaceholderText('rolePlaceholder'), { target: { value: 'SRE' } });
    fireEvent.click(startButtons()[0]);
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ company: 'google', role: 'SRE' }));
  });

  it('moves the focus into the fields it opens and back to "Cambiar" when it closes', () => {
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(3600)} onStart={vi.fn()} />);
    openHow();
    expect(screen.getByRole('group', { name: 'changeHow' })).toHaveFocus();
    done();
    expect(screen.getByRole('button', { name: 'changeHow' })).toHaveFocus();
  });

  it('says which of company and role is missing', () => {
    render(
      <VoiceInterviewSetup defaults={deriveSetupDefaults({ locale: 'es' })} quota={quota(3600)} onStart={vi.fn()} />,
    );
    expect(screen.getByText('companyRequired')).toBeTruthy();
    // It opened by itself, so the focus stays where it was.
    expect(document.body).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: /Google/ }));
    expect(screen.getByText('roleRequired')).toBeTruthy();
  });

  it('says when Marina has no CV while the fields are open too', () => {
    const context = { applications: [], defaultApplicationId: null, cvOptions: [], defaultCv: null };
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(3600)} context={context} onStart={vi.fn()} />);
    openWho();
    expect(screen.getByText('contextNoCv')).toBeTruthy();
  });

  it('stays open while the role is typed and closes only with "Listo"', () => {
    render(
      <VoiceInterviewSetup defaults={deriveSetupDefaults({ locale: 'es' })} quota={quota(3600)} onStart={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Google/ }));
    expect(screen.queryByRole('button', { name: 'contextDone' })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('rolePlaceholder'), { target: { value: 'SRE' } });
    expect(screen.getByDisplayValue('SRE')).toBeTruthy();

    done();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('heading', { name: 'SRE' })).toBeTruthy();
    expect(screen.getByText('Google')).toBeTruthy();
  });

  it('applies a prefill that arrives later without overwriting what the user typed', () => {
    const onStart = vi.fn();
    const empty = deriveSetupDefaults({ locale: 'es' });
    const { rerender } = render(<VoiceInterviewSetup defaults={empty} quota={quota(3600)} onStart={onStart} />);

    fireEvent.click(screen.getByRole('button', { name: /Amazon/ }));
    fireEvent.change(screen.getByPlaceholderText('rolePlaceholder'), { target: { value: 'Mi rol' } });

    rerender(
      <VoiceInterviewSetup
        defaults={deriveSetupDefaults({ locale: 'es', prefill: { targetRole: 'PM', currentSeniority: 'Junior' } })}
        quota={quota(3600)}
        onStart={onStart}
      />,
    );
    expect(screen.getByDisplayValue('Mi rol')).toBeTruthy();
    openHow();
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('junior');
  });

  it('says how long the call can last when fewer minutes are left than the chosen length', () => {
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(4 * 60 + 20)} onStart={vi.fn()} />);
    expect(screen.getByText('quotaRemaining:{"minutes":4}')).toBeTruthy();
    expect(screen.getByText('quotaCap:{"minutes":4}')).toBeTruthy();
  });

  it('replaces the start button with an upgrade link when there is less than a minute left', () => {
    const onStart = vi.fn();
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(30)} onStart={onStart} />);

    expect(screen.queryAllByRole('button', { name: /^start$/ })).toHaveLength(0);
    expect(screen.getByText('exhaustedTitle')).toBeTruthy();
    expect(screen.getByRole('link', { name: /exhaustedCta/ }).getAttribute('href')).toBe('/pricing');
    expect(minutesExhausted).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('paywall_viewed', { surface: 'tool', feature: 'interview' });
  });

  it('offers the free trial minutes with no length to pick', () => {
    render(
      <VoiceInterviewSetup
        defaults={jobDefaults}
        quota={{ ...quota(180), limitSeconds: 180, trial: true }}
        onStart={vi.fn()}
      />,
    );
    expect(screen.getByText('quotaTrial:{"total":3,"minutes":3}')).toBeTruthy();
    expect(screen.queryByText('quotaCap:{"minutes":3}')).toBeNull();
    expect(screen.queryByText(/lengthOption/)).toBeNull();
    openHow();
    expect(screen.getByRole('group', { name: 'languageLabel' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'lengthLabel' })).toBeNull();
  });

  it('says what is left of the trial after a short call', () => {
    render(
      <VoiceInterviewSetup
        defaults={jobDefaults}
        quota={{ ...quota(140), limitSeconds: 180, usedSeconds: 40, trial: true }}
        onStart={vi.fn()}
      />,
    );
    expect(screen.getByText('quotaTrial:{"total":3,"minutes":2}')).toBeTruthy();
    expect(screen.queryByText(/exhaustedTrialTitle/)).toBeNull();
  });

  it('says the trial minutes are spent once too little is left to start, and links to the plans', () => {
    render(
      <VoiceInterviewSetup
        defaults={jobDefaults}
        quota={{ ...quota(80), limitSeconds: 180, usedSeconds: 100, trial: true }}
        onStart={vi.fn()}
      />,
    );
    expect(screen.queryAllByRole('button', { name: /^start$/ })).toHaveLength(0);
    expect(screen.getByText('exhaustedTrialTitle:{"total":3}')).toBeTruthy();
    expect(screen.getByText('exhaustedTrialBody:{"minutes":120}')).toBeTruthy();
    expect(screen.getByRole('link', { name: /exhaustedCta/ }).getAttribute('href')).toBe('/pricing');
  });

  it('waits for the quota before allowing a start', () => {
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={undefined} onStart={vi.fn()} />);
    acceptConsent();
    expect(startButtons().every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it('starts with live feedback when the switch is on', () => {
    const onStart = vi.fn();
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(3600)} onStart={onStart} />);
    openHow();
    const toggle = screen.getByRole('switch', { name: 'liveFeedbackLabel' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    acceptConsent();
    fireEvent.click(startButtons()[0]);
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ liveFeedback: true }));
  });

  it('shows what Marina has read and lets the user pick another candidatura and CV', () => {
    const onStart = vi.fn();
    const context = {
      applications: [
        {
          id: 'job1',
          company: 'Glovo',
          role: 'Backend Engineer',
          status: 'applied',
          updatedAt: 1,
          hasDescription: true,
        },
        { id: 'job2', company: 'Google', role: 'SRE', status: 'applied', updatedAt: 2, hasDescription: false },
      ],
      defaultApplicationId: 'job1',
      cvOptions: [
        { kind: 'resume' as const, id: 'cv1', title: 'Mi CV', updatedAt: Date.UTC(2026, 9, 3) },
        { kind: 'roast' as const, id: 'r1', title: 'Roast', updatedAt: Date.UTC(2026, 8, 1) },
      ],
      defaultCv: { kind: 'resume' as const, id: 'cv1' },
    };
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(3600)} context={context} onStart={onStart} />);

    expect(screen.getByText(/contextCvAndOffer:.*"company":"Glovo"/)).toBeTruthy();

    openWho();
    // The candidatura gives the company, so it is not asked again.
    expect(screen.queryByText('companyTitle')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'applicationLabel' }), { target: { value: 'job2' } });
    expect(screen.getByDisplayValue('SRE')).toBeTruthy();
    done();
    expect(screen.getByText(/contextCvOnly/)).toBeTruthy();

    openWho();
    fireEvent.change(screen.getByRole('combobox', { name: 'cvLabel' }), { target: { value: 'none' } });
    done();
    expect(screen.getByText(/contextNoCv/)).toBeTruthy();

    acceptConsent();
    fireEvent.click(startButtons()[0]);
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ company: 'google', role: 'SRE', jobApplicationId: 'job2', cv: { kind: 'none' } }),
    );
  });

  it('sends the suggested CV when the user does not change it', () => {
    const onStart = vi.fn();
    const context = {
      applications: [],
      defaultApplicationId: null,
      cvOptions: [{ kind: 'resume' as const, id: 'cv1', title: 'Mi CV', updatedAt: 1 }],
      defaultCv: { kind: 'resume' as const, id: 'cv1' },
    };
    render(<VoiceInterviewSetup defaults={jobDefaults} quota={quota(3600)} context={context} onStart={onStart} />);
    acceptConsent();
    fireEvent.click(startButtons()[0]);
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ cv: { kind: 'resume', id: 'cv1' } }));
  });
});
