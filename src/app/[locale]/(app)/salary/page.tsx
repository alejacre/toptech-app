import { Suspense } from 'react';
import SalaryLoading from './loading';
import SalaryPageClient from './salary-page-client';

export { generateMetadata } from './metadata';

export default function SalaryPage() {
  return (
    <Suspense fallback={<SalaryLoading />}>
      <SalaryPageClient />
    </Suspense>
  );
}
