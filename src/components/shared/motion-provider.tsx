'use client';

import { LazyMotion, MotionConfig } from 'framer-motion';

// Load the full feature bundle on demand so it is not part of the shell chunk
// shipped with every page (LazyMotion renders `m.*` once the import resolves).
const loadFeatures = () => import('./motion-features').then((mod) => mod.default);

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <LazyMotion features={loadFeatures}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
