import { AdminSectionHeader } from '@/components/admin/admin-section-tabs';
import { ErrorLogsDetail } from '@/components/admin/details/error-logs-detail';

/** Reportes > Errores. */
export default function AdminReportErrorsPage() {
  return (
    <>
      <AdminSectionHeader section="reports" />
      <ErrorLogsDetail />
    </>
  );
}
