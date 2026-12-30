import type { PdfRenderKind, PdfRenderRequest } from '@/lib/pdf/types';

type PdfRequestsByKind = {
  [Kind in PdfRenderKind]: Extract<PdfRenderRequest, { kind: Kind }>;
};

export const PDF_REQUESTS: PdfRequestsByKind = {
  cvRoast: {
    kind: 'cvRoast',
    filename: 'cv-roast-80',
    payload: {
      targetRole: 'Staff Engineer',
      result: {
        atsScore: { score: 82, keywordsFound: ['TypeScript'], keywordsMissing: ['Kubernetes'], formatIssues: [] },
        overallScore: 80,
        sixSecondVerdict: 'Strong profile with a clearer impact story needed.',
        sections: [{ name: 'Experience', score: 78, verdict: 'Good evidence.', rewrite: 'Improved evidence.' }],
        hardTruths: ['The opening is generic.'],
        quickWins: [
          {
            title: 'Lead with impact',
            action: 'Move the strongest metric to the first bullet.',
            after: 'Improved the platform and reduced latency by 20%.',
            impact: 'high',
          },
        ],
        recruiterPerspective: 'The candidate has relevant experience.',
        methodologyScores: {
          atsCompatibility: 82,
          firstImpression: 76,
          contentAchievements: 79,
          professionalism: 85,
        },
      },
    },
  },
  resumeDocument: {
    kind: 'resumeDocument',
    filename: 'cv-ada-lovelace',
    payload: {
      title: 'CV general',
      locale: 'en',
      result: {
        header: { name: 'Ada Lovelace', headline: 'Analyst', email: 'ada@example.com', location: 'London' },
        summary: 'Analyst and engineer with a decade of work on mechanical computation.',
        experiences: [
          {
            company: 'Babbage & Co',
            role: 'Engineer',
            startDate: '1842',
            bullets: ['Wrote the first published algorithm for a machine.'],
          },
        ],
        education: [{ school: 'Private tutors', degree: 'Mathematics', endDate: '1840' }],
        skills: ['Mathematics', 'Logic'],
        languages: ['English (native)', 'French (C1)'],
        certifications: [],
        customSections: [{ title: 'Publications', items: ['Notes on the Analytical Engine, 1843'] }],
      },
    },
  },
  salary: {
    kind: 'salary',
    filename: 'salary-radar-staff-engineer',
    payload: {
      targetRole: 'Staff Engineer',
      countryCode: 'US',
      currencyCode: 'USD',
      payPeriod: 'annual',
      currentSalary: 150_000,
      locale: 'en',
      result: {
        baseRange: { low: 160_000, median: 180_000, high: 205_000 },
        totalCompRange: { low: 190_000, high: 260_000 },
        byCompanyType: [
          {
            type: 'Product company',
            baseRange: { low: 170_000, high: 205_000 },
            notes: 'Equity and bonus are additional.',
          },
        ],
        negotiationTips: ['Anchor the discussion on scope and level.'],
        marketContext: 'Demand remains healthy for this profile.',
        narrative: 'The profile fits the middle of the range.',
        equityContext: 'Equity varies materially by company stage.',
        disclaimer: 'Estimate only.',
      },
    },
  },
  brandBoost: {
    kind: 'brandBoost',
    filename: 'brand-boost-75',
    payload: {
      locale: 'en',
      result: {
        overallScore: 75,
        sevenSecondVerdict: 'Clear expertise, but the headline can be more specific.',
        subscores: { firstImpression: 72, recruiterAppeal: 76, keywordOptimization: 77 },
        sections: [
          {
            name: 'Headline',
            score: 70,
            goods: ['Clear role.'],
            issues: ['Missing domain keywords.'],
            suggestions: ['Add the target domain.'],
          },
        ],
        keywordAnalysis: { found: ['Analytics'], missing: ['Strategy'], tip: 'Use keywords naturally.' },
        quickWins: [{ action: 'Rewrite the headline.', time: '10 min', impact: 'High' }],
        visualAnalysis: {
          bannerScore: 70,
          bannerFeedback: 'Relevant but generic.',
          photoScore: 85,
          photoFeedback: 'Professional and clear.',
          visualCoherence: 78,
          visualTip: 'Align the banner with the target role.',
        },
        benchmarks: {
          vsIndustryAverage: 'above',
          vsTopPerformers: 'competitive',
          strengths: ['Clear role positioning.'],
          gaps: ['Fewer proof points.'],
        },
        rewrites: {
          headlines: [{ text: 'Analytics leader | Marketplace strategy', focus: 'search' }],
          about: 'I build practical analytics systems.',
          experience: [{ role: 'Lead', company: 'Example', rewrite: 'Led a measurable transformation.' }],
        },
        networkingTips: ['Comment on relevant industry work.'],
      },
    },
  },
  coverLetter: {
    kind: 'coverLetter',
    filename: 'cover-letter-example',
    payload: {
      company: 'Example Co',
      role: 'Staff Engineer',
      result: {
        letter: 'Dear hiring team,\n\nI am interested in the Staff Engineer role.',
        keyMatches: ['Platform leadership'],
        suggestions: ['Add a named company initiative if verified.'],
      },
    },
  },
  mockInterview: {
    kind: 'mockInterview',
    filename: 'mock-interview-84',
    payload: {
      question: 'Tell me about a difficult decision.',
      company: 'Example Co',
      result: {
        overallScore: 84,
        verdict: 'Strong and credible answer.',
        contentAnalysis: {
          score: 85,
          relevance: 'Directly answers the question.',
          depth: 'Includes the main trade-off.',
          examples: 'Uses one concrete example.',
          feedback: ['Name the decision criteria earlier.'],
        },
        structureAnalysis: {
          score: 82,
          starMethod: 'Mostly complete.',
          clarity: 'Clear sequence.',
          flow: 'Easy to follow.',
          feedback: ['Shorten the setup.'],
        },
        impactAnalysis: {
          score: 84,
          metrics: 'Includes a 20% improvement.',
          results: 'Connects the result to customers.',
          learnings: 'Explains what changed afterward.',
          feedback: ['State the baseline for the metric.'],
        },
        companyFitAnalysis: {
          score: 80,
          alignment: 'Shows ownership.',
          values: ['Ownership'],
          feedback: ['Connect the choice to the company context.'],
        },
        improvements: [
          {
            category: 'Structure',
            original: 'There was a difficult situation.',
            improved: 'I had to choose between reliability and launch timing.',
            tip: 'Open with the decision.',
          },
        ],
        improvedResponse: 'I had to choose between reliability and launch timing...',
        actionItems: ['Practice a 90-second version.'],
        deliveryTips: 'Pause after stating the decision.',
      },
    },
  },
};

export const ALL_PDF_REQUESTS = Object.values(PDF_REQUESTS) as PdfRenderRequest[];
