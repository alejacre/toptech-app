import { AuthGate } from '@/components/auth/auth-gate';
import { SelfMappingHome } from '@/components/self-mapping/self-mapping-home';

/** Self Mapping: the roles to target, from Mi CV and four preference questions. */
export default function SelfMappingPage() {
  return (
    <div className="container mx-auto max-w-6xl px-4 py-6 md:py-10">
      <AuthGate>
        <SelfMappingHome />
      </AuthGate>
    </div>
  );
}
