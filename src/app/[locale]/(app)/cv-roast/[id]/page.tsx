import CVRoastSavedResult from './saved-result-client';

export { generateMetadata } from '../metadata';

export default function CVRoastDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <CVRoastSavedResult params={params} />;
}
