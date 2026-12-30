import type { Id } from '../../../../../../convex/_generated/dataModel';
import { OrganizationWorkspace } from '@/components/b2b/organization-workspace';

export default async function OrganizationPage({ params }: { params: Promise<{ organizationId: string }> }) {
  const { organizationId } = await params;
  return <OrganizationWorkspace organizationId={organizationId as Id<'organizations'>} />;
}
