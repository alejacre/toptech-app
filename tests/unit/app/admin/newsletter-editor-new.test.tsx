import { screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';

// Keys stand in for the copy; values are appended so the edition number can be read.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
  useLocale: () => 'es',
}));

import NewsletterEditorPage from '@/app/[locale]/admin/(protected)/newsletter/editor/page';

beforeEach(() => {
  mockUseMutation.mockImplementation((() => vi.fn()) as never);
  mockUseQuery.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'newsletterEditions:getNextEditionNumber'
      ? 7
      : { recipients: 10, bySegment: {} }) as never);
});

describe('NewsletterEditorPage', () => {
  it('names the edition being created with its number', () => {
    render(<NewsletterEditorPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'newNumberedTitle:7' })).toBeInTheDocument();
  });
});
