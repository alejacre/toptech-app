'use client';

import { Bot, User as UserIcon } from 'lucide-react';
import { m } from 'framer-motion';
import { bubbleVariants } from '@/lib/constants/animations';
import type { OnboardingState } from './use-onboarding-wizard';

export function ConversationHistory({ responses }: { responses: OnboardingState['allResponses'] }) {
  if (responses.length === 0) return null;

  return (
    <div className="space-y-3">
      {responses.map((r, i) => (
        <m.div key={`${i}-${r.question.slice(0, 20)}`} {...bubbleVariants}>
          {/* AI bubble */}
          <div className="flex gap-2.5 mb-2">
            <div className="size-7 rounded-full bg-accent/10 flex items-center justify-center flex-shrink-0 mt-0.5">
              <Bot className="size-3.5 text-accent-link" />
            </div>
            <div className="bg-muted/60 rounded-lg rounded-tl-lg px-4 py-2.5 max-w-[85%]">
              <p className="text-sm text-foreground">{r.question}</p>
            </div>
          </div>
          {/* User bubble */}
          <div className="flex gap-2.5 justify-end">
            <div className="bg-accent/10 rounded-lg rounded-tr-lg px-4 py-2.5 max-w-[85%]">
              <p className="text-sm text-foreground">{r.response}</p>
            </div>
            <div className="size-7 rounded-full bg-foreground/10 flex items-center justify-center flex-shrink-0 mt-0.5">
              <UserIcon className="size-3.5 text-foreground/60" />
            </div>
          </div>
        </m.div>
      ))}
    </div>
  );
}

export function ProgressBar({ current, total }: { current: number; total: number }) {
  const progress = total > 0 ? (current / total) * 100 : 0;

  return (
    <div className="space-y-1.5">
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <m.div
          className="h-full w-full origin-left bg-accent rounded-full"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: progress / 100 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
        />
      </div>
    </div>
  );
}

export function LoadingSpinner() {
  return <div className="size-10 rounded-full border-2 border-accent/20 border-t-accent animate-spin" />;
}
