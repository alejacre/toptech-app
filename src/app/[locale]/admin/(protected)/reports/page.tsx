import { AdminSectionHeader } from '@/components/admin/admin-section-tabs';
import { FeedbackDetail } from '@/components/admin/details/feedback-detail';

/** Reportes > Feedback; errors are the sibling tab at /admin/reports/errors. */
export default function AdminReportsPage() {
  return (
    <>
      <AdminSectionHeader section="reports" />
      <FeedbackDetail />
    </>
  );
}
