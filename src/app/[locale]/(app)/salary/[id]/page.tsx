import SalarySavedResult from './saved-result-client';

export { generateMetadata } from '../metadata';

export default function SalaryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <SalarySavedResult params={params} />;
}
