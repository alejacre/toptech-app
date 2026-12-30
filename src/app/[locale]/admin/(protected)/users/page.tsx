import { AdminSectionHeader } from '@/components/admin/admin-section-tabs';
import { UsersDetail } from '@/components/admin/details/users-detail';
import { VipQuickAdd } from '@/components/admin/vip-quick-add';

export default function AdminUsersPage() {
  return (
    <>
      <AdminSectionHeader section="users" actions={<VipQuickAdd />} />
      <UsersDetail />
    </>
  );
}
