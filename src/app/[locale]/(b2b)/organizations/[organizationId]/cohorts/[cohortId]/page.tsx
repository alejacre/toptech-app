import type { Id } from '../../../../../../../../convex/_generated/dataModel';
import { CohortWorkspace } from '@/components/b2b/cohort-workspace';

export default async function CohortPage({
  params,
}: {
  params: Promise<{ organizationId: string; cohortId: string }>;
}) {
  const { organizationId, cohortId } = await params;
  return (
    <CohortWorkspace organizationId={organizationId as Id<'organizations'>} cohortId={cohortId as Id<'cohorts'>} />
  );
}
