import BrandBoostSavedResult from './saved-result-client';

export { generateMetadata } from '../metadata';

export default function BrandBoostDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <BrandBoostSavedResult params={params} />;
}
