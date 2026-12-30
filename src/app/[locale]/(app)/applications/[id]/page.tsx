'use client';

import { use } from 'react';
import { AuthGate } from '@/components/auth/auth-gate';
import { ApplicationWorkspace } from '@/components/applications/application-workspace';

/** "Modo candidatura" for one application; the server answers "not found" for ids that are not the user's. */
export default function ApplicationWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <div className="container mx-auto max-w-3xl px-4 py-6 md:py-10">
      <AuthGate>
        <ApplicationWorkspace id={id} />
      </AuthGate>
    </div>
  );
}
