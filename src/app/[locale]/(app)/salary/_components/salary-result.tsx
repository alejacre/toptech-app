'use client';

import type { FunctionReturnType } from 'convex/server';
import type { api } from '../../../../../../convex/_generated/api';
import type { SalaryFormData, SalaryInsightsResponse } from '@/lib/types';
import { SalaryReport } from './salary-report';

type SalaryAnalysisRow = NonNullable<FunctionReturnType<typeof api.salaryAnalyses.getById>>;

interface SalaryResultProps {
  analysis: SalaryAnalysisRow;
  onReset: () => void;
  isHistoryView?: boolean;
}

/** A saved salary analysis with the form it was run for, the same live and from the history. */
export function SalaryResult({ analysis, onReset, isHistoryView = false }: SalaryResultProps) {
  return (
    <SalaryReport
      result={analysis.analysis as SalaryInsightsResponse}
      formData={analysis.formData as SalaryFormData}
      onReset={onReset}
      analysisId={analysis._id}
      isHistoryView={isHistoryView}
    />
  );
}
