import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '../../../utils/render';
import { launcherPositionClass } from '@/components/assistant/assistant-panel';
import {
  AssistantLauncherSlot,
  contentBottomPadding,
  useOccupiedFloatingSlots,
} from '@/components/shared/floating-slots';
import { HistorySheetButton } from '@/components/shared/history-sheet-button';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';

function Probe() {
  return <output>{launcherPositionClass(useOccupiedFloatingSlots())}</output>;
}

describe('assistant launcher position', () => {
  it('sits in the corner when nothing else floats there', () => {
    render(<Probe />);
    expect(screen.getByRole('status')).toHaveTextContent('bottom-4 md:bottom-6');
  });

  it('stays in the corner next to the tool history button, which sits under the title', () => {
    render(
      <>
        <HistorySheetButton featureKey="cv" />
        <Probe />
      </>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('bottom-4 md:bottom-6');
  });

  it('clears the mobile sticky action bar', () => {
    render(
      <>
        <StickyBottomBar>
          <button type="button">Save</button>
        </StickyBottomBar>
        <Probe />
      </>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('bottom-20 md:bottom-6');
  });
});

// The audit: the launcher covered the last row's actions ("…" on Candidaturas,
// "Descartar" on the offers, the end of Mi CV) on desktop and on the phone.
describe('room for the assistant launcher at the end of the page', () => {
  function LauncherProbe({ shown }: { shown: boolean }) {
    return (
      <>
        {shown && <AssistantLauncherSlot />}
        <output>{String(useOccupiedFloatingSlots().launcher)}</output>
      </>
    );
  }

  it('is claimed only while the launcher shows', () => {
    const { rerender } = render(<LauncherProbe shown />);
    expect(screen.getByRole('status')).toHaveTextContent('true');
    rerender(<LauncherProbe shown={false} />);
    expect(screen.getByRole('status')).toHaveTextContent('false');
  });

  it('pads the content past the launcher on desktop and only the tab bar on phones', () => {
    // Launcher: 48px at 24px from the edge on desktop; below lg it lives in the top bar.
    expect(contentBottomPadding({ launcher: true, bottomNav: true })).toBe(
      'pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-20',
    );
    expect(contentBottomPadding({ launcher: true, bottomNav: false })).toBe('pb-20');
  });

  it('keeps the tab bar room alone when there is no launcher', () => {
    expect(contentBottomPadding({ launcher: false, bottomNav: true })).toBe(
      'pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-0',
    );
    expect(contentBottomPadding({ launcher: false, bottomNav: false })).toBe('');
  });
});
