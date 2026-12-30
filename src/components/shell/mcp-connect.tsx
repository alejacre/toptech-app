'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy, Plug } from 'lucide-react';
import { CopyButton } from '@/components/shared/copy-button';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useCopyFeedback } from '@/hooks/use-copy-feedback';
import { SITE_URL } from '@/lib/seo/localized-metadata';
import { cn } from '@/lib/utils';
import { TOUR_ANCHOR } from './tour/tour-steps';

/** The account's own MCP server (`user` scope, src/lib/mcp/roles.ts). */
export const MCP_URL = `${SITE_URL}/api/mcp`;

/** Clients set up from a terminal or a config file, with the snippet each needs; the home announcement reuses them. */
const MCP_CLIENTS = [
  { id: 'claudeCode', snippet: `claude mcp add --transport http toptech ${MCP_URL}` },
  { id: 'codex', snippet: `codex mcp add toptech --url ${MCP_URL}\ncodex mcp login toptech` },
  { id: 'cursor', snippet: JSON.stringify({ mcpServers: { toptech: { url: MCP_URL } } }, null, 2) },
  { id: 'vscode', snippet: JSON.stringify({ servers: { toptech: { type: 'http', url: MCP_URL } } }, null, 2) },
] as const;

export type McpClientId = (typeof MCP_CLIENTS)[number]['id'];

export function mcpClientSnippet(id: McpClientId): string {
  return MCP_CLIENTS.find((client) => client.id === id)!.snippet;
}

// Whether the guide is open lives outside React: the button sits in the mobile drawer,
// which unmounts as it closes, while the shell renders the guide once.
let guideOpen = false;
const listeners = new Set<() => void>();

function setGuideOpen(open: boolean) {
  guideOpen = open;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Opens the guide to connecting an AI assistant to TOPTECH over MCP; `onOpen` lets a drawer close first. */
export function McpConnectButton({
  collapsed = false,
  onOpen,
  className,
}: {
  collapsed?: boolean;
  onOpen?: () => void;
  className?: string;
}) {
  const t = useTranslations('shell.mcp');

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        onOpen?.();
        setGuideOpen(true);
      }}
      className={cn(
        'w-full justify-start gap-3 text-muted-foreground hover:text-foreground',
        collapsed && 'justify-center',
        className,
      )}
      aria-label={collapsed ? t('button') : undefined}
      title={collapsed ? t('button') : undefined}
    >
      <Plug aria-hidden="true" />
      {!collapsed && <span className="text-sm">{t('button')}</span>}
    </Button>
  );
}

// Opened from the mobile drawer, the button that opened the guide is gone once the
// drawer closes; focus goes back to the menu button that opened the drawer.
function menuButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-tour="${TOUR_ANCHOR.menu}"]`);
}

/** The guide itself, rendered once by the shell. */
export function McpConnectSheet() {
  const t = useTranslations('shell.mcp');
  const open = useSyncExternalStore(
    subscribe,
    () => guideOpen,
    () => false,
  );

  return (
    <Sheet open={open} onOpenChange={setGuideOpen}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-md"
        aria-describedby={undefined}
        returnFocusFallback={menuButton}
      >
        <SheetHeader className="text-left">
          <SheetTitle className="font-display text-lg font-bold">{t('title')}</SheetTitle>
          <p className="text-sm text-muted-foreground">{t('intro')}</p>
        </SheetHeader>

        <div className="mt-6 space-y-6 pb-6">
          {/* The quickest path: the user's own agent sets the connector up. */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-foreground">{t('quickTitle')}</h3>
            <p className="text-sm text-muted-foreground">{t('quickBody')}</p>
            <CopyPromptButton text={t('prompt', { url: MCP_URL })} />
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-bold text-foreground">{t('urlLabel')}</h3>
            <Snippet text={MCP_URL} />
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-bold text-foreground">{t('manualTitle')}</h3>
            <ol className="list-decimal space-y-1 ps-5 text-sm text-muted-foreground">
              <li>{t('how.add')}</li>
              <li>{t('how.signIn')}</li>
              <li>{t('how.done')}</li>
            </ol>
          </section>

          {MCP_CLIENTS.map((client) => (
            <section key={client.id} className="space-y-2">
              <h3 className="text-sm font-bold text-foreground">{t(`clients.${client.id}.name`)}</h3>
              <p className="text-xs text-muted-foreground">{t(`clients.${client.id}.hint`)}</p>
              <Snippet text={client.snippet} />
            </section>
          ))}

          {/* Web and desktop apps take the server URL above: steps only, no snippet. */}
          {(['web', 'chatgpt'] as const).map((app) => (
            <section key={app} className="space-y-2">
              <h3 className="text-sm font-bold text-foreground">{t(`clients.${app}.name`)}</h3>
              <p className="text-xs text-muted-foreground">{t(`clients.${app}.hint`)}</p>
            </section>
          ))}

          <section className="space-y-2">
            <h3 className="text-sm font-bold text-foreground">{t('testTitle')}</h3>
            <p className="text-xs text-muted-foreground">{t('testBody')}</p>
            <Snippet text={t('testPrompt')} />
          </section>

          <p className="text-xs text-muted-foreground">{t('note')}</p>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** A command, config or URL with its copy button. */
export function Snippet({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-1 rounded-lg border border-border bg-secondary/50 ps-3">
      <pre className="min-w-0 flex-1 whitespace-pre-wrap wrap-break-word py-2.5 font-mono text-xs leading-relaxed text-foreground">
        {text}
      </pre>
      <CopyButton text={text} />
    </div>
  );
}

function CopyPromptButton({ text }: { text: string }) {
  const t = useTranslations('shell.mcp');
  const { copied, copy } = useCopyFeedback<true>();

  return (
    // Clipboard unavailable: the manual steps below still work.
    <Button className="w-full" onClick={() => void copy(text, true)}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? t('copied') : t('copyPrompt')}</span>
    </Button>
  );
}
