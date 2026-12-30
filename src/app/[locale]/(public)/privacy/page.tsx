import { getDataControllerParams } from '@/lib/constants/legal';
import { PrivacyPolicyView } from './_components/privacy-policy-view';

export default function PrivacyPage() {
  return <PrivacyPolicyView controller={getDataControllerParams(process.env.VERCEL_ENV === 'production')} />;
}
