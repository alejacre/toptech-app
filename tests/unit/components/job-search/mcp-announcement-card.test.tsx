import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../messages/es.json';
import en from '../../../../messages/en.json';
import fr from '../../../../messages/fr.json';
import it_ from '../../../../messages/it.json';

const mocks = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));

import { McpAnnouncementCard } from '@/components/job-search/mcp-announcement-card';
import { MCP_URL } from '@/components/shell/mcp-connect';

beforeEach(() => {
  mocks.track.mockClear();
  localStorage.clear();
});

function card() {
  return screen.getByRole('region', { name: 'title' });
}

describe('McpAnnouncementCard', () => {
  it('announces the assistant connection and records the impression', () => {
    render(<McpAnnouncementCard userId="u1" />);

    expect(card()).toHaveTextContent('text');
    expect(within(card()).getByRole('button', { name: 'connect' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(MCP_URL)).not.toBeInTheDocument();
    expect(mocks.track).toHaveBeenCalledWith('mcp_announcement_shown');
  });

  it('opens the guide on Claude with the server URL and switches client', async () => {
    const user = userEvent.setup();
    render(<McpAnnouncementCard userId="u1" />);

    await user.click(screen.getByRole('button', { name: 'connect' }));

    expect(screen.getByRole('button', { name: 'connect' })).toHaveAttribute('aria-expanded', 'true');
    expect(mocks.track).toHaveBeenCalledWith('mcp_announcement_clicked', { kind: 'open' });
    expect(screen.getByRole('tab', { name: 'guide.clients.claude' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('guide.steps.claude')).toBeInTheDocument();
    expect(screen.getByText(MCP_URL)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'copy' })).toBeInTheDocument();
    expect(screen.getByText('guide.footnote')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'guide.clients.claudeCode' }));
    expect(screen.getByText(`claude mcp add --transport http toptech ${MCP_URL}`)).toBeInTheDocument();
    expect(mocks.track).toHaveBeenCalledWith('mcp_announcement_clicked', { kind: 'client', feature: 'claudeCode' });

    await user.click(screen.getByRole('tab', { name: 'guide.clients.chatgpt' }));
    expect(screen.getByText('guide.steps.chatgpt')).toBeInTheDocument();
    expect(screen.getByText(MCP_URL)).toBeInTheDocument();

    // Cursor and VS Code share a tab: one snippet each.
    await user.click(screen.getByRole('tab', { name: 'guide.clients.cursorVscode' }));
    expect(screen.getAllByRole('button', { name: 'copy' })).toHaveLength(2);
    expect(
      screen.getByText((_, el) => el?.tagName === 'PRE' && !!el.textContent?.includes('"mcpServers"')),
    ).toBeInTheDocument();
    expect(
      screen.getByText((_, el) => el?.tagName === 'PRE' && !!el.textContent?.includes('"servers"')),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'connect' }));
    expect(screen.queryByText('guide.footnote')).not.toBeInTheDocument();
  });

  it('hides on dismiss, says where to find it again, and undo brings it back', async () => {
    const user = userEvent.setup();
    render(<McpAnnouncementCard userId="u1" />);

    await user.click(screen.getByRole('button', { name: 'hide' }));

    expect(screen.queryByRole('region', { name: 'title' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('dismissed');
    expect(mocks.track).toHaveBeenCalledWith('mcp_announcement_dismissed');

    await user.click(screen.getByRole('button', { name: 'undo' }));
    expect(card()).toBeInTheDocument();
    expect(mocks.track).toHaveBeenCalledWith('mcp_announcement_restored');
  });

  it('records the impression once per visit, not again after undo', async () => {
    const user = userEvent.setup();
    render(<McpAnnouncementCard userId="u1" />);

    await user.click(screen.getByRole('button', { name: 'hide' }));
    await user.click(screen.getByRole('button', { name: 'undo' }));

    expect(card()).toBeInTheDocument();
    expect(mocks.track.mock.calls.filter(([event]) => event === 'mcp_announcement_shown')).toHaveLength(1);
  });

  it('remembers the dismissal for that user only, across reloads', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<McpAnnouncementCard userId="u1" />);
    await user.click(screen.getByRole('button', { name: 'hide' }));
    unmount();
    mocks.track.mockClear();

    // A fresh page load: nothing kept in memory, only what the browser stored.
    vi.resetModules();
    const { McpAnnouncementCard: Reloaded } = await import('@/components/job-search/mcp-announcement-card');
    const reload = render(<Reloaded userId="u1" />);
    expect(reload.container).toBeEmptyDOMElement();
    expect(mocks.track).not.toHaveBeenCalled();
    reload.unmount();

    render(<McpAnnouncementCard userId="u2" />);
    expect(card()).toBeInTheDocument();
  });

  it('still shows, and hides for the visit, when storage is unavailable', async () => {
    const user = userEvent.setup();
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      render(<McpAnnouncementCard userId="u3" />);
      expect(card()).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'hide' }));
      expect(screen.queryByRole('region', { name: 'title' })).not.toBeInTheDocument();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it('has the same copy keys in every locale', () => {
    const keys = (value: unknown, prefix = ''): string[] =>
      typeof value === 'object' && value !== null
        ? Object.entries(value).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key))
        : [prefix];
    const expected = keys(es.jobSearch.mcpAnnouncement).sort();
    expect(expected).toEqual(
      expect.arrayContaining([
        'title',
        'text',
        'connect',
        'hide',
        'dismissed',
        'undo',
        'guide.footnote',
        'guide.clients.chatgpt',
      ]),
    );
    for (const messages of [en, fr, it_]) expect(keys(messages.jobSearch.mcpAnnouncement).sort()).toEqual(expected);
    for (const messages of [es, en, fr, it_]) expect(messages.shell.mcp.clients.chatgpt.name).toBe('ChatGPT');
  });
});
