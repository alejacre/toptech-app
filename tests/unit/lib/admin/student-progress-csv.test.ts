// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildStudentProgressCsv, type StudentProgressReportRow } from '../../../../src/lib/admin/student-progress-csv';

const ROW: StudentProgressReportRow = {
  email: 'student@example.com',
  accountCreatedAt: 100,
  activationStatus: 'activated',
  activatedAt: 200,
  lastActivityAt: 300,
  onboardingStatus: 'completed',
  cv: { count: 1, latestAt: 200 },
  linkedin: { count: 0, latestAt: null },
  applications: {
    total: 2,
    active: 1,
    applied: 1,
    interviewing: 0,
    offers: 0,
    closed: 1,
  },
  preparation: {
    jobsWithPreparation: 1,
    fullyPreparedJobs: 0,
    maxCompletedSteps: 3,
  },
  dataCompleteness: 'complete',
  nextStep: 'review_linkedin',
};

describe('buildStudentProgressCsv', () => {
  it('exports explicit labels and unknown timestamps', () => {
    const csv = buildStudentProgressCsv([ROW]);

    expect(csv).toContain('"Email","Cuenta creada","Activación"');
    expect(csv).toContain('"student@example.com"');
    expect(csv).toContain('"Activado"');
    expect(csv).toContain('"Completado"');
    expect(csv).toContain('"Desconocido"');
    expect(csv).toContain('"3/5"');
    expect(csv).toContain('"Revisar LinkedIn"');
  });

  it('escapes quotes in exported values', () => {
    const csv = buildStudentProgressCsv([{ ...ROW, email: 'student"quoted@example.com' }]);

    expect(csv).toContain('"student""quoted@example.com"');
  });

  it.each(['=cmd()', '+SUM(1,1)', '-2+3', '@IMPORTXML()', '\t=cmd()', '\r=cmd()', '\n=cmd()'])(
    'neutralizes spreadsheet formulas beginning with %s',
    (email) => {
      const csv = buildStudentProgressCsv([{ ...ROW, email }]);

      expect(csv).toContain(`"'${email.replaceAll('"', '""')}"`);
    },
  );
});
