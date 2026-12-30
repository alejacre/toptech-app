import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl, type TestLocale } from '../landing/intl-harness';

// Real copy in every locale: the hints and errors must match the real 5 MB / 100-character rules.
vi.mock('next-intl', async (importOriginal) => importOriginal());
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

import { StartScreen } from '@/app/[locale]/(app)/resume-builder/_components/start/start-screen';
import { RESUME_EXTRACTS_PER_DAY } from '@/lib/constants/plan-limits';

function renderStart(locale: TestLocale = 'es', assistsRemaining: number | null = 3) {
  return renderWithIntl(
    <StartScreen
      isAuthenticated
      recentRoasts={[]}
      assistsRemaining={assistsRemaining}
      extracting={false}
      error={null}
      onDismissError={vi.fn()}
      onExtract={vi.fn()}
      onScratch={vi.fn()}
      onBlank={vi.fn()}
      creating={false}
    />,
    locale,
  );
}

function selectFile(file: File) {
  fireEvent.change(document.getElementById('resume-upload') as HTMLInputElement, { target: { files: [file] } });
}

function fileOfSize(name: string, bytes: number, type: string): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: bytes });
  return file;
}

describe('Mi CV start screen copy', () => {
  it.each<[TestLocale, string, string]>([
    ['es', 'PDF o DOCX, máximo 5 MB', 'El archivo debe pesar menos de 5 MB'],
    ['en', 'PDF or DOCX, up to 5 MB', 'The file must be smaller than 5 MB'],
    ['fr', 'PDF ou DOCX, 5 Mo maximum', 'Le fichier doit faire moins de 5 Mo'],
    ['it', 'PDF o DOCX, massimo 5 MB', 'Il file deve pesare meno di 5 MB'],
  ])('in %s states the real 5 MB limit and refuses a larger file with it', (locale, hint, tooLarge) => {
    renderStart(locale);
    expect(screen.getByText(hint)).toBeInTheDocument();

    selectFile(fileOfSize('cv.pdf', 6 * 1024 * 1024, 'application/pdf'));
    expect(screen.getByRole('alert')).toHaveTextContent(tooLarge);
  });

  it.each<[TestLocale, string]>([
    ['es', 'El archivo debe ser PDF o DOCX'],
    ['en', 'The file must be a PDF or DOCX'],
    ['fr', 'Le fichier doit être au format PDF ou DOCX'],
    ['it', 'Il file deve essere in formato PDF o DOCX'],
  ])('in %s refuses a file that is not PDF or DOCX in the page language', (locale, wrongType) => {
    renderStart(locale);
    selectFile(fileOfSize('cv.txt', 1024, 'text/plain'));
    expect(screen.getByRole('alert')).toHaveTextContent(wrongType);
  });

  it('explains the 100-character minimum next to the paste box and enables the button once reached', async () => {
    const user = userEvent.setup();
    renderStart('es');
    await user.click(screen.getByRole('tab', { name: 'Pegar texto' }));

    const textarea = screen.getByLabelText('Pega aquí el texto de tu CV');
    const button = screen.getByRole('button', { name: 'Leer mi CV con IA' });
    expect(textarea).toHaveAccessibleDescription('Mínimo 100 caracteres. Llevas 0.');
    expect(button).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'a'.repeat(40) } });
    expect(textarea).toHaveAccessibleDescription('Mínimo 100 caracteres. Llevas 40.');
    expect(button).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'a'.repeat(120) } });
    expect(textarea).toHaveAccessibleDescription('120 caracteres');
    expect(button).toBeEnabled();
  });

  // Regression: reading a CV stopped spending an assist (#274), so 0 assists must not block it.
  it.each<[TestLocale, RegExp]>([
    ['es', /No consume asistencias de IA \(hasta 10 al día\)/],
    ['en', /Does not use an AI assist \(up to 10 a day\)/],
    ['fr', /N'utilise pas d'assistance IA \(jusqu'à 10 par jour\)/],
    ['it', /Non usa assistenze IA \(fino a 10 al giorno\)/],
  ])('in %s lets an account with no assists left read its CV, at no assist', async (locale, costNote) => {
    expect(RESUME_EXTRACTS_PER_DAY).toBe(10);
    renderStart(locale, 0);
    expect(screen.getByText(costNote)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /plan|forfait|piani/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('tab')[1]);
    fireEvent.change(screen.getByRole('textbox', { name: /CV/ }), { target: { value: 'a'.repeat(120) } });
    expect(screen.getAllByRole('button').find((b) => b.textContent?.match(/CV/))).toBeEnabled();
  });
});
