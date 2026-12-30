import { Suspense } from 'react';
import { AuthPageShell } from '@/components/auth/auth-page-shell';

export default function SignupPage() {
  return (
    <Suspense>
      <AuthPageShell mode="signup" />
    </Suspense>
  );
}
