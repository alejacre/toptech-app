import { isRecord } from '@/lib/utils/type-guards';
import type { Id } from '../../../convex/_generated/dataModel';

import {
  VOICE_NEXT_STEP_TOOLS,
  type VoiceCoachTip,
  type VoiceInterviewAnalysis,
  type VoiceInterviewLanguage,
  type VoiceInterviewType,
  type VoiceNextStepTool,
  type VoiceTranscriptTurn,
} from '../../../convex/lib/voiceInterviewValidators';

export type { VoiceCoachTip, VoiceNextStepTool, VoiceTranscriptTurn };

export type VoiceQuestionScore = VoiceInterviewAnalysis['questions'][number];
type VoiceGap = VoiceInterviewAnalysis['gaps'][number];
type VoiceWeakestAnswer = VoiceInterviewAnalysis['weakestAnswer'];
type VoiceNextStep = VoiceInterviewAnalysis['nextSteps'][number];

/** The analysis as the report renders it: a partial one keeps its usable parts. */
export interface VoiceAnalysis extends Omit<VoiceInterviewAnalysis, 'weakestAnswer'> {
  /** Null when the stored answer had no improved version. */
  weakestAnswer: VoiceWeakestAnswer | null;
}

/**
 * Client-side view of a voice mock interview row (`format: 'voice'`).
 * Loose on purpose: the report must render whatever the analysis job managed
 * to persist, so every field past the identity is optional and the analysis
 * is normalised before use.
 */
export interface VoiceInterviewRow {
  _id: string;
  format: 'voice';
  company: string;
  companyName?: string;
  role?: string;
  interviewType?: VoiceInterviewType;
  language?: VoiceInterviewLanguage;
  durationSeconds?: number;
  transcript?: VoiceTranscriptTurn[];
  /** Live coach tips ("Feedback en directo"); read them through `normalizeCoachTips`. */
  coachTips?: VoiceCoachTip[];
  /** Raw persisted analysis; read it through `normalizeVoiceAnalysis`. */
  analysis?: unknown;
  jobApplicationId?: Id<'jobApplications'>;
  voiceSessionId?: string;
  createdAt: number;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function score(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(Math.min(100, Math.max(0, value)));
}

function list<T>(value: unknown, map: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.map(map).filter((item): item is T => item !== null);
}

function nonEmptyText(item: unknown): string | null {
  return text(item) || null;
}

/**
 * Turns whatever the analysis job stored into a renderable report, or `null`
 * when there is nothing usable (no score and no verdict). Drops malformed
 * entries instead of throwing, so a partial analysis still renders.
 */
export function normalizeVoiceAnalysis(raw: unknown): VoiceAnalysis | null {
  if (!isRecord(raw)) return null;

  const overallScore = score(raw.overallScore);
  const verdict = text(raw.verdict);
  if (overallScore === null && !verdict) return null;

  const questions = list<VoiceQuestionScore>(raw.questions, (item) => {
    if (!isRecord(item)) return null;
    const question = text(item.question);
    const value = score(item.score);
    if (!question || value === null) return null;
    return { question, score: value, summary: text(item.summary), missing: list(item.missing, nonEmptyText) };
  });

  const gaps = list<VoiceGap>(raw.gaps, (item) => {
    if (!isRecord(item)) return null;
    const point = text(item.point);
    return point ? { point, quote: text(item.quote) } : null;
  });

  const nextSteps = list<VoiceNextStep>(raw.nextSteps, (item) => {
    if (!isRecord(item)) return null;
    const action = text(item.action);
    if (!action) return null;
    const tool = VOICE_NEXT_STEP_TOOLS.find((candidate) => candidate === item.tool) ?? 'none';
    return { action, tool };
  });

  let weakestAnswer: VoiceWeakestAnswer | null = null;
  if (isRecord(raw.weakestAnswer)) {
    const candidate = {
      question: text(raw.weakestAnswer.question),
      original: text(raw.weakestAnswer.original),
      improved: text(raw.weakestAnswer.improved),
      why: text(raw.weakestAnswer.why),
    };
    // The improved answer is the point of the section; without it, skip it.
    if (candidate.improved) weakestAnswer = candidate;
  }

  const deliveryNotes = text(raw.deliveryNotes);

  return {
    overallScore: overallScore ?? 0,
    verdict,
    questions,
    strengths: list(raw.strengths, nonEmptyText),
    gaps,
    weakestAnswer,
    nextSteps,
    ...(deliveryNotes ? { deliveryNotes } : {}),
  };
}

/** Transcript turns with text, in order; malformed turns are dropped. */
export function normalizeTranscript(raw: unknown): VoiceTranscriptTurn[] {
  return list<VoiceTranscriptTurn>(raw, (item) => {
    if (!isRecord(item)) return null;
    const turnText = text(item.text);
    if (!turnText) return null;
    if (item.speaker !== 'interviewer' && item.speaker !== 'candidate') return null;
    return { speaker: item.speaker, text: turnText, ...(item.typed === true ? { typed: true } : {}) };
  });
}

/** Coach tips with text, sorted by the turn they refer to; malformed tips are dropped. */
export function normalizeCoachTips(raw: unknown): VoiceCoachTip[] {
  const tips = list<VoiceCoachTip>(raw, (item) => {
    if (!isRecord(item)) return null;
    const tipText = text(item.text);
    const { turnIndex } = item;
    if (!tipText || typeof turnIndex !== 'number' || !Number.isFinite(turnIndex) || turnIndex < 0) return null;
    return { turnIndex, question: text(item.question), text: tipText };
  });
  // Array.prototype.sort is stable, so tips on the same turn keep their order.
  return tips.sort((a, b) => a.turnIndex - b.turnIndex);
}
