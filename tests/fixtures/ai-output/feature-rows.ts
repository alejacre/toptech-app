/** Valid `analysis` objects for `cvRoasts` and `salaryAnalyses` rows: every required field, empty lists. */
export const cvAnalysis = {
  atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
  overallScore: 70,
  percentile: 'top 30%',
  sixSecondVerdict: 'Clear',
  sections: [],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'Solid',
};

export const salaryAnalysis = {
  baseRange: { low: 50_000, median: 60_000, high: 70_000 },
  totalCompRange: { low: 55_000, high: 80_000 },
  byCompanyType: [],
  negotiationTips: [],
  marketContext: 'Stable market',
};
