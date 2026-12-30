import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '../../../utils/render';
import { AssistantLauncher } from '@/components/assistant/assistant-launcher';

const user = vi.hoisted(() => ({ current: null as { isTester?: boolean } | null }));
const panelLoaded = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => ({ user: user.current }) }));
vi.mock('@/components/assistant/assistant-panel', () => {
  panelLoaded();
  return { AssistantPanel: () => <div>assistant panel</div> };
});

describe('AssistantLauncher', () => {
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_ASSISTANT_ENABLED', 'true'));
  afterEach(() => {
    vi.unstubAllEnvs();
    panelLoaded.mockClear();
  });

  it('never loads the panel bundle for a user outside the beta', async () => {
    user.current = { isTester: false };
    render(<AssistantLauncher />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('assistant panel')).not.toBeInTheDocument();
    expect(panelLoaded).not.toHaveBeenCalled();
  });

  it('loads and shows the panel for a beta tester', async () => {
    user.current = { isTester: true };
    render(<AssistantLauncher />);
    expect(await screen.findByText('assistant panel')).toBeInTheDocument();
    expect(panelLoaded).toHaveBeenCalledTimes(1);
  });
});
