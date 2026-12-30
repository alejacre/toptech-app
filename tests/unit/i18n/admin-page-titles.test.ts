// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import itMessages from '../../../messages/it.json';
import { ADMIN_SECTIONS } from '@/components/admin/admin-navigation';

type Messages = typeof es;

// The page you land on is called what you clicked: a section's menu label is
// its page title (grouped pages render `sections.<key>` as their heading), and
// each tab has its own label in every language.
describe.each([
  ['es', es],
  ['en', en],
  ['fr', fr],
  ['it', itMessages],
] as [string, Messages][])('admin page titles (%s)', (_locale, messages) => {
  const navigation = messages.adminNavigation;

  it.each(ADMIN_SECTIONS.map((section) => section.key))('%s has a menu and a tab-bar label', (key) => {
    expect(navigation.sections[key]).toBeTruthy();
    expect(navigation.tabBar[key]).toBeTruthy();
  });

  it.each(ADMIN_SECTIONS.flatMap((section) => section.tabs ?? []).map((tab) => tab.labelKey))(
    '%s tab has a label',
    (key) => {
      expect(navigation.tabs[key]).toBeTruthy();
    },
  );

  it('has no settings page or menu label: runtime settings are MCP-only', () => {
    expect(messages.admin).not.toHaveProperty('settings');
    expect(navigation).not.toHaveProperty('settings');
  });

  it('has no coaching section: coaching ended (24/11/2026)', () => {
    expect(navigation.sections).not.toHaveProperty('coaching');
    expect(messages.admin).not.toHaveProperty('sessions');
  });
});
