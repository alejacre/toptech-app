import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NewsletterPreviewModal } from '@/components/admin/newsletter/newsletter-preview-modal';
import { NewsletterPreviewCopyProvider } from '@/components/admin/newsletter/newsletter-preview-copy';
import type { EditionFormData } from '@/components/admin/newsletter/edition-form';

// The global next-intl mock has no createTranslator; keep the real one and only
// stub the hooks so the chrome renders raw keys.
vi.mock('next-intl', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next-intl')>()),
  useTranslations: () => (key: string) => key,
  useLocale: () => 'en',
}));

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
      const domProps = Object.fromEntries(
        Object.entries(props).filter(([k]) => !['initial', 'animate', 'exit', 'transition'].includes(k)),
      );
      return <div {...domProps}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

const edition = {
  title: 'Edición de prueba',
  tipOfTheWeek: { title: 'Tip', content: 'Contenido' },
  featuredResource: { title: 'Recurso', description: 'Desc', type: 'guide', url: 'https://example.com' },
  motivationalQuote: { text: 'Cita', author: 'Autor' },
  communityHighlight: { content: '' },
} as unknown as EditionFormData;

const spanishPreview = {
  editionLabel: 'Career Drop #{number}',
  sections: {
    tip: 'Tip de la semana',
    resource: 'Recurso destacado',
    quote: 'Frase',
    community: 'Comunidad',
  },
  viewResource: { template: 'Descargar', guide: 'Leer la guía', tool: 'Abrir' },
  footer: { share: 'Comparte', reason: 'Recibes este email porque te suscribiste.', unsubscribe: 'Darme de baja' },
};

describe('NewsletterPreviewModal', () => {
  it('renders the email body in the sent-email language while the chrome follows the admin locale', () => {
    render(
      <NewsletterPreviewCopyProvider messages={spanishPreview}>
        <NewsletterPreviewModal isOpen onClose={vi.fn()} edition={edition} editionNumber={7} />
      </NewsletterPreviewCopyProvider>,
    );

    // Body: real Spanish copy with the ICU argument applied.
    expect(screen.getByText('Career Drop #7')).toBeInTheDocument();
    expect(screen.getByText('Tip de la semana')).toBeInTheDocument();
    expect(screen.getByText('Leer la guía')).toBeInTheDocument();
    expect(screen.getByText('Darme de baja')).toBeInTheDocument();
    // Chrome: the mocked admin-locale translator returns raw keys.
    expect(screen.getByText('title')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'close' }).length).toBeGreaterThan(0);
  });

  it('falls back to the admin locale translator without a provider', () => {
    render(<NewsletterPreviewModal isOpen onClose={vi.fn()} edition={edition} editionNumber={7} />);
    expect(screen.getByText('editionLabel')).toBeInTheDocument();
    expect(screen.getByText('sections.tip')).toBeInTheDocument();
  });

  it('is a modal dialog that traps focus and closes with Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<NewsletterPreviewModal isOpen onClose={onClose} edition={edition} editionNumber={7} />);

    const dialog = screen.getByRole('dialog', { name: 'title' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));

    await user.tab();
    await user.tab();
    await user.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    render(<NewsletterPreviewModal isOpen={false} onClose={vi.fn()} edition={edition} editionNumber={7} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
