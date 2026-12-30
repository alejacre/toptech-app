import { http, HttpResponse, delay } from 'msw';

// Mock CV Roast response
const mockCvRoastResponse = {
  success: true,
  data: {
    atsScore: {
      score: 75,
      keywordsFound: ['React', 'TypeScript', 'Node.js'],
      keywordsMissing: ['AWS', 'Docker'],
      formatIssues: ['Missing contact section'],
    },
    overallScore: 72,
    percentile: 'Top 30%',
    sixSecondVerdict: 'CV decente pero necesita trabajo en keywords',
    sections: [
      {
        name: 'Experiencia',
        score: 80,
        current: 'Desarrollador en Startup X',
        verdict: 'Buena experiencia pero falta cuantificar logros',
        rewrite: 'Senior Developer | Led 5-person team | 40% performance improvement',
      },
    ],
    hardTruths: ['Tu summary es genérico', 'Faltan métricas de impacto'],
    quickWins: [
      {
        action: 'Añade métricas a tus logros',
        after: 'Incrementé ventas en 25%',
        impact: 'high' as const,
      },
    ],
    recruiterPerspective: 'Pasaría el filtro inicial pero necesita destacar más',
  },
};

// Mock Salary analysis response
const mockSalaryResponse = {
  success: true,
  data: {
    baseRange: { low: 45000, median: 55000, high: 70000 },
    totalCompRange: { low: 50000, high: 85000 },
    byCompanyType: [
      { type: 'Startup', baseRange: { low: 45000, high: 60000 }, notes: 'Mayor equity' },
      { type: 'BigTech', baseRange: { low: 60000, high: 80000 }, notes: 'Más beneficios' },
    ],
    negotiationTips: ['Negocia el equity', 'Pide revisión a los 6 meses'],
    marketContext: 'Mercado competitivo en Madrid para este rol',
  },
};

// Mock LinkedIn analysis response
const mockLinkedInResponse = {
  success: true,
  data: {
    overallScore: 78,
    sevenSecondVerdict: 'Perfil sólido pero puede mejorar',
    subscores: {
      firstImpression: 80,
      recruiterAppeal: 75,
      keywordOptimization: 78,
    },
    sections: [],
    keywordAnalysis: { found: ['React'], missing: ['AWS'], tip: 'Añade más keywords' },
    quickWins: [],
  },
};

export const handlers = [
  // CV Roast API
  http.post('/api/roast-cv', async () => {
    await delay(100);
    return HttpResponse.json(mockCvRoastResponse);
  }),

  // Salary Insights API
  http.post('/api/salary-insights', async () => {
    await delay(100);
    return HttpResponse.json(mockSalaryResponse);
  }),

  // LinkedIn Analysis API
  http.post('/api/analyze-linkedin', async () => {
    await delay(100);
    return HttpResponse.json(mockLinkedInResponse);
  }),
];
