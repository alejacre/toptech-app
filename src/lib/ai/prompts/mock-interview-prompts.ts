/**
 * Mock interview prompt barrel. The interview itself runs as a realtime voice
 * call (`mock-interview/voice-interviewer.ts`) and is analysed as a whole
 * (`mock-interview/voice-analysis.ts`); what remains here is shared by the
 * legacy per-answer reports that history still opens.
 */
export type { QuestionType } from './mock-interview/types';
export { getScoreMaxes } from './mock-interview/rubric';
export { getQuestionsByCompany } from './mock-interview/questions';
