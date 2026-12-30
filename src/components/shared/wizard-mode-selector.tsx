'use client';

import { m } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getStaggerProps } from '@/lib/constants/animations';

interface WizardMode {
  key: string;
  label: string;
  icon: LucideIcon;
}

interface WizardModeSelectorProps {
  modes: WizardMode[];
  selected: string | null;
  onSelect: (key: string) => void;
}

export function WizardModeSelector({ modes, selected, onSelect }: WizardModeSelectorProps) {
  return (
    <div className="flex gap-3">
      {modes.map((mode, i) => {
        const isSelected = selected === mode.key;
        const Icon = mode.icon;
        return (
          <m.div key={mode.key} className="flex-1" {...getStaggerProps(i)}>
            <Button
              type="button"
              variant={isSelected ? 'default' : 'outline'}
              size="lg"
              onClick={() => onSelect(mode.key)}
              className="w-full gap-2"
            >
              <Icon className="size-4" />
              {mode.label}
            </Button>
          </m.div>
        );
      })}
    </div>
  );
}
