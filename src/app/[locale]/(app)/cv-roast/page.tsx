import { Suspense } from 'react';
import CvRoastLoading from './loading';
import CVRoastPageClient from './cv-roast-page-client';

export { generateMetadata } from './metadata';

export default function CVRoastPage() {
  return (
    <Suspense fallback={<CvRoastLoading />}>
      <CVRoastPageClient />
    </Suspense>
  );
}
