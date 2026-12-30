import { saveBlob } from '@/lib/utils/save-blob';

export type StudentProgressReportRow = {
  email: string | null;
  accountCreatedAt: number | null;
  activationStatus: 'activated' | 'not_started';
  activatedAt: number | null;
  lastActivityAt: number | null;
  onboardingStatus: 'completed' | 'skipped' | 'not_started';
  cv: {
    count: number;
    latestAt: number | null;
  };
  linkedin: {
    count: number;
    latestAt: number | null;
  };
  applications: {
    total: number;
    active: number;
    applied: number;
    interviewing: number;
    offers: number;
    closed: number;
  };
  preparation: {
    jobsWithPreparation: number;
    fullyPreparedJobs: number;
    maxCompletedSteps: number;
  };
  dataCompleteness: 'complete' | 'truncated';
  nextStep:
    | 'complete_onboarding'
    | 'review_cv'
    | 'review_linkedin'
    | 'add_job_application'
    | 'prepare_application'
    | 'continue_applications';
};

const ONBOARDING_LABELS: Record<StudentProgressReportRow['onboardingStatus'], string> = {
  completed: 'Completado',
  skipped: 'Omitido',
  not_started: 'No iniciado',
};

const NEXT_STEP_LABELS: Record<StudentProgressReportRow['nextStep'], string> = {
  complete_onboarding: 'Completar onboarding',
  review_cv: 'Revisar CV',
  review_linkedin: 'Revisar LinkedIn',
  add_job_application: 'Añadir candidatura',
  prepare_application: 'Preparar candidatura',
  continue_applications: 'Continuar candidaturas',
};

function formatTimestamp(timestamp: number | null): string {
  return timestamp === null ? 'Desconocido' : new Date(timestamp).toISOString();
}

function escapeCsv(value: string | number): string {
  const raw = String(value);
  const text = /^[\t\r\n=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${text.replaceAll('"', '""')}"`;
}

export function buildStudentProgressCsv(rows: StudentProgressReportRow[]): string {
  const headers = [
    'Email',
    'Cuenta creada',
    'Activación',
    'Activado el',
    'Última actividad',
    'Onboarding',
    'CV realizados',
    'Último CV',
    'LinkedIn realizados',
    'Último LinkedIn',
    'Candidaturas',
    'Candidaturas activas',
    'Aplicadas',
    'En entrevista',
    'Ofertas',
    'Cerradas',
    'Con preparación',
    'Preparadas 5/5',
    'Máximo pasos preparados',
    'Datos',
    'Siguiente paso',
  ];

  const body = rows.map((row) => [
    row.email ?? 'Desconocido',
    formatTimestamp(row.accountCreatedAt),
    row.activationStatus === 'activated' ? 'Activado' : 'No iniciado',
    formatTimestamp(row.activatedAt),
    formatTimestamp(row.lastActivityAt),
    ONBOARDING_LABELS[row.onboardingStatus],
    row.cv.count,
    formatTimestamp(row.cv.latestAt),
    row.linkedin.count,
    formatTimestamp(row.linkedin.latestAt),
    row.applications.total,
    row.applications.active,
    row.applications.applied,
    row.applications.interviewing,
    row.applications.offers,
    row.applications.closed,
    row.preparation.jobsWithPreparation,
    row.preparation.fullyPreparedJobs,
    `${row.preparation.maxCompletedSteps}/5`,
    row.dataCompleteness === 'complete' ? 'Completos' : 'Parciales (límite alcanzado)',
    NEXT_STEP_LABELS[row.nextStep],
  ]);

  return [headers, ...body].map((columns) => columns.map(escapeCsv).join(',')).join('\n');
}

export function downloadStudentProgressCsv(rows: StudentProgressReportRow[]): void {
  const csv = buildStudentProgressCsv(rows);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  saveBlob(blob, `progreso-alumnos-${new Date().toISOString().slice(0, 10)}.csv`);
}
