import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MCP_URL, McpConnectButton, McpConnectSheet } from '@/components/shell/mcp-connect';

function renderGuide(onOpen?: () => void) {
  render(
    <>
      <McpConnectButton onOpen={onOpen} />
      <McpConnectSheet />
    </>,
  );
}

describe('McpConnectButton', () => {
  it('opens the connector guide with the server URL, a snippet per client and a test question', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderGuide(onOpen);

    await user.click(screen.getByRole('button', { name: 'button' }));

    expect(onOpen).toHaveBeenCalledOnce();
    expect(MCP_URL).toBe('https://www.toptech.es/api/mcp');
    expect(screen.getByRole('dialog', { name: 'title' })).toHaveTextContent(MCP_URL);
    expect(screen.getByText(`claude mcp add --transport http toptech ${MCP_URL}`)).toBeInTheDocument();
    expect(
      screen.getByText((_, element) =>
        element?.tagName === 'PRE'
          ? element.textContent === `codex mcp add toptech --url ${MCP_URL}\ncodex mcp login toptech`
          : false,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('testPrompt')).toBeInTheDocument();
    // Web apps (Claude, ChatGPT) take the URL above; they get steps, not a snippet.
    expect(screen.getByRole('heading', { name: 'clients.web.name' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'clients.chatgpt.name' })).toBeInTheDocument();
    // URL, four clients and the test question.
    expect(screen.getAllByRole('button', { name: 'copy' })).toHaveLength(6);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('copies the setup prompt for the agent', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderGuide();

    await user.click(screen.getByRole('button', { name: 'button' }));
    await user.click(screen.getByRole('button', { name: 'copyPrompt' }));

    expect(writeText).toHaveBeenCalledWith('prompt');
    expect(screen.getByRole('button', { name: 'copied' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
  });

  it('shows only the icon, with an accessible name, when the sidebar is collapsed', () => {
    render(<McpConnectButton collapsed />);

    expect(screen.getByRole('button', { name: 'button' })).not.toHaveTextContent('button');
  });

  it('returns focus to the menu button when the drawer that held the button has closed', async () => {
    function DrawerHarness() {
      const [drawerOpen, setDrawerOpen] = useState(true);
      return (
        <>
          <button type="button" data-tour="menu">
            menu
          </button>
          {drawerOpen && <McpConnectButton onOpen={() => setDrawerOpen(false)} />}
          <McpConnectSheet />
        </>
      );
    }
    const user = userEvent.setup();
    render(<DrawerHarness />);

    await user.click(screen.getByRole('button', { name: 'button' }));
    expect(await screen.findByRole('dialog', { name: 'title' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'menu' })).toHaveFocus();
  });
});
