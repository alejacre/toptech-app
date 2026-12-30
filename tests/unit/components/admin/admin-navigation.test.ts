// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SECTIONS,
  findActiveAdminSection,
  formatAdminBadge,
  isAdminPathActive,
} from '@/components/admin/admin-navigation';

describe('admin navigation', () => {
  it('lists five sections, each linking to its first tab (no coaching since 24/11/2026)', () => {
    expect(ADMIN_SECTIONS.map((section) => [section.key, section.href])).toEqual([
      ['dashboard', '/admin'],
      ['leads', '/admin/leads'],
      ['users', '/admin/users'],
      ['content', '/admin/newsletter'],
      ['reports', '/admin/reports'],
    ]);
    const grouped = ADMIN_SECTIONS.filter((section) => section.tabs);
    expect(grouped.map((section) => section.tabs![0].href)).toEqual(grouped.map((section) => section.href));
  });

  it('groups related pages as tabs without moving any route', () => {
    const tabs = Object.fromEntries(
      ADMIN_SECTIONS.filter((section) => section.tabs).map((section) => [
        section.key,
        section.tabs!.map((tab) => [tab.labelKey, tab.href]),
      ]),
    );
    expect(tabs).toEqual({
      leads: [
        ['diagnostic', '/admin/leads'],
        ['enterprise', '/admin/enterprise'],
      ],
      users: [
        ['users', '/admin/users'],
        ['organizations', '/admin/organizations'],
        ['licenses', '/admin/licenses'],
      ],
      content: [
        ['newsletter', '/admin/newsletter'],
        ['resources', '/admin/resources'],
        ['testimonials', '/admin/staff'],
      ],
      reports: [
        ['feedback', '/admin/reports'],
        ['errors', '/admin/reports/errors'],
      ],
    });
  });

  it('gives every section its own icon', () => {
    expect(new Set(ADMIN_SECTIONS.map((section) => section.icon)).size).toBe(ADMIN_SECTIONS.length);
  });

  it('has no settings page: runtime settings are MCP-only since coaching ended', () => {
    expect(findActiveAdminSection('/admin/settings')).toBeUndefined();
  });

  it.each([
    ['/admin', 'dashboard'],
    ['/admin/leads', 'leads'],
    ['/admin/enterprise', 'leads'],
    ['/admin/users', 'users'],
    ['/admin/organizations', 'users'],
    ['/admin/licenses', 'users'],
    ['/admin/newsletter', 'content'],
    ['/admin/newsletter/editor', 'content'],
    ['/admin/newsletter/editor/abc123', 'content'],
    ['/admin/resources', 'content'],
    ['/admin/staff', 'content'],
    ['/admin/reports', 'reports'],
    ['/admin/reports/errors', 'reports'],
  ])('%s belongs to %s', (pathname, key) => {
    expect(findActiveAdminSection(pathname)?.key).toBe(key);
  });

  it('matches whole path segments only', () => {
    expect(isAdminPathActive('/admin/users', '/admin')).toBe(false);
    expect(isAdminPathActive('/admin/usersettings', '/admin/users')).toBe(false);
    expect(isAdminPathActive('/admin/newsletter/editor/1', '/admin/newsletter')).toBe(true);
  });

  it('formats badge counts: hidden at zero, capped at 99+', () => {
    expect(formatAdminBadge(undefined)).toBeNull();
    expect(formatAdminBadge(0)).toBeNull();
    expect(formatAdminBadge(3)).toBe('3');
    expect(formatAdminBadge(99)).toBe('99');
    expect(formatAdminBadge(100)).toBe('99+');
  });
});
