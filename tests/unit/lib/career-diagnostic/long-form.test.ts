// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  LONG_FORM,
  breakStage,
  ctaRouting,
  toWireCta,
  salaryGap,
  scoreDiagnostic,
  visibleScreens,
  type DiagnosticAnswer,
} from '@/lib/career-diagnostic/engine';

type Picks = Record<string, string | string[] | undefined>;

/** An active search that breaks at "no me llaman" through the company site: segment A, no brakes. */
const BASE: Picks = {
  area: 'product',
  experience: 'y6to9',
  motivation: ['earnMore'],
  stage: 'active',
  applications: 'a11to30',
  interviews: 'i1to2',
  channel: 'companySite',
  breakpoint: 'notCalled',
  brakes: ['none'],
  timeline: 'm3to6',
  ai: 'unaffected',
  budget: 'b200to600',
};

function answers(overrides: Picks = {}): DiagnosticAnswer[] {
  const picks = { ...BASE, ...overrides };
  return Object.entries(picks).flatMap(([questionId, value]) =>
    value === undefined ? [] : [value].flat().map((optionId) => ({ questionId, optionId })),
  );
}

const NOT_SEARCHING: Picks = {
  stage: 'notStarted',
  applications: undefined,
  interviews: undefined,
  channel: undefined,
  breakpoint: undefined,
};

function score(overrides: Picks = {}) {
  return scoreDiagnostic(LONG_FORM, answers(overrides));
}

describe('long form segment rules (first match wins)', () => {
  it('1 · E when the visitor has not started, even with a breakpoint-free path', () => {
    expect(score(NOT_SEARCHING)?.segment).toBe('E');
  });

  it('1 · E when layoffs or seniority hold them back and there is no near date, before every other rule', () => {
    expect(score({ brakes: ['layoffs'], timeline: 'm6to12', breakpoint: 'noDirection' })?.segment).toBe('E');
    expect(score({ brakes: ['seniority'], timeline: 'noDate', channel: 'portals' })?.segment).toBe('E');
    // With a date under 6 months the same brake does not make them E.
    expect(score({ brakes: ['layoffs'], timeline: 'm3to6' })?.segment).toBe('A');
  });

  it('2 · C when they do not know what to apply for, from the breakpoint or from the brakes', () => {
    expect(score({ breakpoint: 'noDirection' })?.segment).toBe('C');
    expect(score({ brakes: ['noDirection'], channel: 'portals' })?.segment).toBe('C');
  });

  it('3 · B when Easy Apply or portals go unanswered, by breakpoint or by zero interviews over 10 applications', () => {
    expect(score({ channel: 'portals' })?.segment).toBe('B');
    expect(
      score({ channel: 'portals', breakpoint: 'finals', interviews: 'i0', applications: 'a31to60' })?.segment,
    ).toBe('B');
    // 1-10 applications with no interview is not enough evidence: the breakpoint decides.
    expect(score({ channel: 'portals', breakpoint: 'finals', interviews: 'i0', applications: 'a1to10' })?.segment).toBe(
      'D',
    );
  });

  it('4 · A when they are not called through any other channel', () => {
    for (const channel of ['companySite', 'referral', 'outreach', 'inbound']) {
      expect(score({ channel })?.segment).toBe('A');
    }
  });

  it('5 · D when they fall in the first interview or the finals', () => {
    expect(score({ breakpoint: 'firstInterview' })?.segment).toBe('D');
    expect(score({ breakpoint: 'finals' })?.segment).toBe('D');
  });

  it('6 · M when the offer pays no more than today (Laura, 6/11/2026), never with money again as second brake', () => {
    const m = score({ breakpoint: 'offerNotWorth' });
    expect(m?.segment).toBe('M');
    expect(m?.secondBrake).toBeUndefined();
    // Another brake still shows: English in interviews.
    expect(score({ breakpoint: 'offerNotWorth', brakes: ['englishInterviews'] })).toMatchObject({
      segment: 'M',
      secondBrake: 'english',
    });
    // The lead keeps the temperature it had as D: M weighs the same.
    expect(score({ breakpoint: 'offerNotWorth' })?.score).toBe(score({ breakpoint: 'finals' })?.score);
  });
});

describe('long form skip logic', () => {
  it('hides the search block only when they have not started', () => {
    expect(visibleScreens(LONG_FORM, 'notStarted').map((screen) => screen.id)).toEqual([
      'p1',
      'p2',
      'p3',
      'p7',
      'p8',
      'p9',
      'p10',
      'p11',
      'p12',
    ]);
    expect(visibleScreens(LONG_FORM, 'active')).toHaveLength(12);
  });

  it('rejects search answers when they have not started, and missing ones when they search', () => {
    expect(score({ ...NOT_SEARCHING, breakpoint: 'notCalled' })).toBeNull();
    expect(score({ breakpoint: undefined })).toBeNull();
    expect(score({ channel: undefined })).toBeNull();
  });

  it('requires every non-optional question and accepts the salary pair only complete', () => {
    expect(score({ area: undefined })).toBeNull();
    expect(score({ motivation: undefined })).toBeNull();
    expect(score({ budget: undefined })).toBeNull();
    expect(score({ currentSalary: 's25to40' })).toBeNull();
    expect(score({ currentSalary: 's25to40', targetSalary: 's40to60' })).not.toBeNull();
  });

  it('rejects unknown questions or options and repeated single answers', () => {
    expect(score({ area: 'astronaut' })).toBeNull();
    expect(score({ salaryWish: 'x' })).toBeNull();
    expect(score({ stage: ['active', 'casual'] })).toBeNull();
  });
});

describe('long form multi-select', () => {
  it('caps motivations and brakes at two distinct options', () => {
    expect(score({ motivation: ['earnMore', 'remote'] })).not.toBeNull();
    expect(score({ motivation: ['earnMore', 'remote', 'grow'] })).toBeNull();
    expect(score({ motivation: ['earnMore', 'earnMore'] })).toBeNull();
    expect(score({ brakes: ['layoffs', 'slowProcesses', 'noDirection'] })).toBeNull();
  });

  it('keeps "Nada, quiero cambiar ya" exclusive', () => {
    expect(score({ brakes: ['none', 'slowProcesses'] })).toBeNull();
    expect(score({ brakes: ['slowProcesses', 'englishInterviews'] })).not.toBeNull();
  });
});

describe('long form second brake', () => {
  it('flags money for a target above the current band or unrecognised AI work', () => {
    expect(score({ currentSalary: 's25to40', targetSalary: 's40to60' })?.secondBrake).toBe('money');
    expect(score({ ai: 'unrecognized' })?.secondBrake).toBe('money');
    expect(score({ currentSalary: 's40to60', targetSalary: 's40to60' })?.secondBrake).toBeUndefined();
  });

  it('flags english for interview blocks, and money wins when both apply', () => {
    expect(score({ brakes: ['englishInterviews'] })?.secondBrake).toBe('english');
    expect(score({ brakes: ['englishInterviews'], ai: 'unrecognized' })?.secondBrake).toBe('money');
  });

  it('has none by default', () => {
    expect(score()?.secondBrake).toBeUndefined();
  });
});

describe('long form score and classification', () => {
  it('adds urgency, seniority, root cause, target salary and budget out of 15', () => {
    // unemployed (3) + 10-15 years (3) + C (3) + 60-80k (3) + 1.500-3.000 € (3)
    expect(
      score({
        stage: 'unemployed',
        experience: 'y10to15',
        breakpoint: 'noDirection',
        currentSalary: 's40to60',
        targetSalary: 's60to80',
        budget: 'b1500to3000',
      }),
    ).toMatchObject({ segment: 'C', score: 15, maxScore: 15, classification: 'hot' });
    // 3-6 months (2) + 6-9 years (3) + A (1) + no salary (0) + 200-600 € (1)
    expect(score()).toMatchObject({ score: 7, maxScore: 15, classification: 'warm', nextStep: 'cvRoast' });
    // no date (0) + 0-2 years (1) + A (1) + no salary (0) + free (0)
    expect(score({ timeline: 'noDate', experience: 'y0to2', budget: 'free' })).toMatchObject({
      score: 2,
      classification: 'cold',
    });
  });

  it('classifies on the 11 and 7 boundaries', () => {
    // <3 months (3) + 6-9 (3) + D (2) + 40-60k (2) + 200-600 (1) = 11
    const hot = { timeline: 'lt3m', breakpoint: 'finals', currentSalary: 's40to60', targetSalary: 's40to60' };
    expect(score(hot)).toMatchObject({ score: 11, classification: 'hot' });
    expect(score({ ...hot, budget: 'lt200' })).toMatchObject({ score: 10, classification: 'warm' });
    // 6-12 (1) + 3-5 (2) + A (1) + 25-40k (1) + 600-1.500 (2) = 7
    const warm = { timeline: 'm6to12', experience: 'y3to5', currentSalary: 's25to40', targetSalary: 's25to40' };
    expect(score({ ...warm, budget: 'b600to1500' })).toMatchObject({ score: 7, classification: 'warm' });
    expect(score({ ...warm, budget: 'b200to600' })).toMatchObject({ score: 6, classification: 'cold' });
  });

  it('never makes E hot unless urgency is 3', () => {
    const e = {
      ...NOT_SEARCHING,
      experience: 'y15plus',
      currentSalary: 's60to80',
      targetSalary: 'gt80',
      budget: 'gt3000',
    };
    // 3-6 months (2) + 3 + E (1) + 3 + 3 = 12, capped at warm
    expect(score({ ...e, timeline: 'm3to6' })).toMatchObject({ segment: 'E', score: 12, classification: 'warm' });
    expect(score({ ...e, timeline: 'lt3m' })).toMatchObject({ segment: 'E', score: 13, classification: 'hot' });
  });

  it('never makes a "free resources first" lead hot', () => {
    const top = { stage: 'unemployed', breakpoint: 'noDirection', currentSalary: 's60to80', targetSalary: 'gt80' };
    expect(score({ ...top, budget: 'gt3000' })?.classification).toBe('hot');
    // 3 + 3 + 3 + 3 + 0 = 12, capped at warm
    expect(score({ ...top, budget: 'free' })).toMatchObject({ score: 12, classification: 'warm' });
  });

  it('sends each segment to its free tool', () => {
    expect(score({ channel: 'portals' })?.nextStep).toBe('resources');
    expect(score(NOT_SEARCHING)?.nextStep).toBe('salaryRadar');
    expect(score({ breakpoint: 'finals' })?.nextStep).toBe('mockInterview');
  });
});

describe('salaryGap (brecha)', () => {
  it('is the difference between band midpoints, with ">80k" counted as 90k', () => {
    expect(salaryGap('s25to40', 's40to60')).toBe(17_500);
    expect(salaryGap('lt25', 'gt80')).toBe(70_000);
    expect(score({ currentSalary: 's60to80', targetSalary: 'gt80' })?.salaryGap).toBe(20_000);
  });

  it('is absent when either band is missing or the target is not above the current one', () => {
    expect(salaryGap(undefined, 's40to60')).toBeUndefined();
    expect(salaryGap('s40to60', undefined)).toBeUndefined();
    expect(salaryGap('s40to60', 's40to60')).toBeUndefined();
    expect(salaryGap('s60to80', 's25to40')).toBeUndefined();
    expect(score()?.salaryGap).toBeUndefined();
  });
});

describe('breakStage', () => {
  it('maps each root cause to the five-stage funnel', () => {
    expect(breakStage('E')).toBe('decision');
    expect(breakStage('C')).toBe('direction');
    expect(breakStage('A')).toBe('application');
    expect(breakStage('B')).toBe('application');
    expect(breakStage('D')).toBe('interview');
    expect(breakStage('M')).toBe('offer');
  });
});

describe('ctaRouting', () => {
  it('sells the Pro plan to hot and warm leads', () => {
    expect(ctaRouting('hot')).toEqual({ primary: 'pro', secondary: 'tool' });
    expect(ctaRouting('warm')).toEqual({ primary: 'pro', secondary: 'tool' });
  });

  it('starts cold leads on the free tool, with Pro second', () => {
    expect(ctaRouting('cold')).toEqual({ primary: 'tool', secondary: 'pro' });
  });
});

describe('CTA wire value (#304, remove after 2026-12-31)', () => {
  it('sends pro as the legacy offer for tabs on the previous bundle', () => {
    expect(toWireCta({ primary: 'pro', secondary: 'tool' })).toEqual({ primary: 'offer', secondary: 'tool' });
    expect(toWireCta({ primary: 'tool', secondary: 'pro' })).toEqual({ primary: 'tool', secondary: 'offer' });
  });
});
