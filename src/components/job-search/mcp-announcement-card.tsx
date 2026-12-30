'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FilterTabs } from '@/components/shared/filter-tabs';
import { MCP_URL, Snippet, mcpClientSnippet, type McpClientId } from '@/components/shell/mcp-connect';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';

/** Guide tabs: web apps take the server URL with their menu path; the rest a terminal command or config. */
const GUIDE = [
  { id: 'claude', steps: true, snippets: [MCP_URL] },
  { id: 'chatgpt', steps: true, snippets: [MCP_URL] },
  { id: 'claudeCode', clients: ['claudeCode'] },
  { id: 'codex', clients: ['codex'] },
  { id: 'cursorVscode', clients: ['cursor', 'vscode'] },
] as const satisfies readonly ({ id: string } & (
  { steps: true; snippets: readonly string[] } | { clients: readonly McpClientId[] }
))[];

type GuideId = (typeof GUIDE)[number]['id'];

// The dismissal lives in localStorage per user, like the tour's state: TOPTECH keeps no
// per-user store for UI hints. Storage can be unavailable (private mode, quota): the card
// then hides for this visit only.
const storageKey = (userId: string) => `toptech-mcp-announcement:${userId}`;
const hiddenThisVisit = new Set<string>();
const listeners = new Set<() => void>();

function readDismissed(userId: string): boolean {
  try {
    return localStorage.getItem(storageKey(userId)) === 'dismissed' || hiddenThisVisit.has(userId);
  } catch {
    return hiddenThisVisit.has(userId);
  }
}

function writeDismissed(userId: string, dismissed: boolean) {
  if (dismissed) hiddenThisVisit.add(userId);
  else hiddenThisVisit.delete(userId);
  try {
    if (dismissed) localStorage.setItem(storageKey(userId), 'dismissed');
    else localStorage.removeItem(storageKey(userId));
  } catch {
    /* storage unavailable: the in-memory flag covers this visit */
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab hid or restored the card.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/**
 * "TOPTECH dentro de tu asistente de IA": the home's announcement that the account works
 * from Claude, ChatGPT, Cursor or Codex over MCP, with the connection guide inline. Hidden
 * with ×, it stays reachable from the menu's own MCP entry.
 */
export function McpAnnouncementCard({ userId }: { userId: string }) {
  const t = useTranslations('jobSearch.mcpAnnouncement');
  const tMenu = useTranslations('shell.mcp');
  const track = useJobSearchEvents();
  const dismissed = useSyncExternalStore(
    subscribe,
    () => readDismissed(userId),
    () => true,
  );
  const [justDismissed, setJustDismissed] = useState(false);
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState<GuideId>('claude');
  const titleId = useId();
  const guideId = useId();

  // One impression per mount: "Deshacer" brings the card back without counting it again.
  const shownTracked = useRef(false);
  useEffect(() => {
    if (dismissed || shownTracked.current) return;
    shownTracked.current = true;
    track('mcp_announcement_shown');
  }, [dismissed, track]);

  if (dismissed) {
    if (!justDismissed) return null;
    return (
      <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        <span>{t('dismissed', { label: tMenu('button') })}</span>
        <Button
          type="button"
          variant="link"
          className="h-auto min-h-11 p-0 text-accent-link sm:min-h-0"
          onClick={() => {
            setJustDismissed(false);
            writeDismissed(userId, false);
            track('mcp_announcement_restored');
          }}
        >
          {t('undo')}
        </Button>
      </p>
    );
  }

  const tab = GUIDE.find((entry) => entry.id === client)!;

  return (
    // Phones: title and × on top, the text, then "Conectar" full width under them.
    // From sm: "Conectar" moves up next to ×. Two-column grid so the order stays in the DOM once.
    <section
      aria-labelledby={titleId}
      className="grid grid-cols-[1fr_auto] gap-x-2 rounded-lg border border-border bg-card p-4 sm:grid-cols-[1fr_auto_auto]"
    >
      <div className="min-w-0">
        <h2 id={titleId} className="text-sm font-bold text-balance text-foreground">
          {t('title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('text')}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="order-last col-span-2 mt-3 w-full sm:order-none sm:col-span-1 sm:mt-0 sm:w-auto"
        aria-expanded={open}
        aria-controls={guideId}
        onClick={() => toggleGuide()}
      >
        {t('connect')}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        aria-label={t('hide')}
        title={t('hide')}
        onClick={() => {
          setJustDismissed(true);
          writeDismissed(userId, true);
          track('mcp_announcement_dismissed');
        }}
      >
        <X aria-hidden="true" />
      </Button>

      <div id={guideId} hidden={!open} className="order-last col-span-2 sm:col-span-3">
        {open && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-bold text-foreground">{t('guide.title')}</h3>
            <FilterTabs
              size="sm"
              activeId={client}
              onChange={(id) => {
                setClient(id as GuideId);
                track('mcp_announcement_clicked', { kind: 'client', feature: id });
              }}
              items={GUIDE.map((entry) => ({ id: entry.id, label: t(`guide.clients.${entry.id}`) }))}
            />
            <div className="space-y-2">
              {'steps' in tab ? (
                <>
                  <p className="text-sm text-foreground">{t(`guide.steps.${tab.id}`)}</p>
                  {tab.snippets.map((snippet) => (
                    <Snippet key={snippet} text={snippet} />
                  ))}
                </>
              ) : (
                tab.clients.map((id) => (
                  <div key={id} className="space-y-1.5">
                    <p className="text-xs text-muted-foreground">
                      {tab.clients.length > 1 && (
                        <span className="font-bold text-foreground">{tMenu(`clients.${id}.name`)}: </span>
                      )}
                      {tMenu(`clients.${id}.hint`)}
                    </p>
                    <Snippet text={mcpClientSnippet(id)} />
                  </div>
                ))
              )}
            </div>
            <p className="text-xs text-muted-foreground">{t('guide.footnote')}</p>
          </div>
        )}
      </div>
    </section>
  );

  function toggleGuide() {
    if (!open) track('mcp_announcement_clicked', { kind: 'open' });
    setOpen(!open);
  }
}
