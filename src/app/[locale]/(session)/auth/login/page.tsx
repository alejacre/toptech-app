import { Suspense } from 'react';
import { AuthPageShell } from '@/components/auth/auth-page-shell';

export default function LoginPage() {
  return (
    <Suspense>
      <AuthPageShell mode="login" />
    </Suspense>
  );
}
