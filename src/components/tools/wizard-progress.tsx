'use client';

import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { StepProgressBar } from '@/components/shared/progress-bar';

/** Where a tool page shows its wizard's step progress (between the header and the form). */
export const WizardProgressSlot = createContext<HTMLElement | null>(null);

interface WizardProgressProps {
  steps: ReadonlyArray<{ id: string; title: string }>;
  currentStep: number;
}

/**
 * A wizard's step bar. The wizard owns its steps and renders this; on a tool
 * page it appears in the page's progress slot, alone (e.g. in a test) in place.
 */
export function WizardProgress({ steps, currentStep }: WizardProgressProps) {
  const slot = useContext(WizardProgressSlot);
  const bar = (
    <div className="mb-4 md:mb-6">
      <StepProgressBar steps={steps} currentStep={currentStep} />
    </div>
  );
  return slot ? createPortal(bar, slot) : bar;
}
