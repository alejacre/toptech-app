import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';

// Opened from state, like the job detail and the MCP guide: there is no Radix Trigger.
function StateOpenedSheet() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open guide
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetTitle>Guide</SheetTitle>
          <button type="button">Copy</button>
        </SheetContent>
      </Sheet>
    </>
  );
}

describe('SheetContent', () => {
  it('returns focus to the button that opened it when Escape closes it', async () => {
    const user = userEvent.setup();
    render(<StateOpenedSheet />);
    const opener = screen.getByRole('button', { name: 'Open guide' });

    await user.click(opener);
    expect(await screen.findByRole('dialog', { name: 'Guide' })).toBeInTheDocument();
    expect(opener).not.toHaveFocus();

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });
});
