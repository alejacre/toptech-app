import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { AdminResourcesManager } from '@/components/admin/resources-manager';

// Keys stand in for the copy; a `name` value is appended so row labels can be told apart.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values?.name === undefined ? key : `${key}:${String(values.name)}`,
  useLocale: () => 'es',
  useFormatter: () => ({
    dateTime: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('es', options).format(value),
  }),
}));

const mutations = {
  'resourceFiles:updateDownloads': vi.fn(),
  'resourceFiles:updateFile': vi.fn(),
  'resourceFiles:generateUploadUrl': vi.fn(),
  'resourceFiles:createResource': vi.fn(),
  'resourceFiles:deleteResource': vi.fn(),
  'resourceFiles:toggleVisibility': vi.fn(),
};

const RESOURCES = [
  {
    _id: 'res_1',
    slug: 'guia-lead-magnet',
    title: 'Guía lead magnet',
    category: 'guide',
    fileName: 'guia.pdf',
    fileUrl: 'https://files.example/guia.pdf',
    downloads: 12345,
    hidden: false,
  },
  {
    _id: 'res_2',
    slug: 'plantilla-cv',
    title: 'Plantilla CV',
    category: 'cv',
    fileName: 'cv.docx',
    fileUrl: null,
    downloads: 7,
    hidden: true,
  },
];

beforeEach(() => {
  for (const mutation of Object.values(mutations)) mutation.mockReset().mockResolvedValue(undefined);
  // Route each Convex mutation reference to its own spy so the contract of every call can be asserted.
  const resolveMutation = (ref: unknown) =>
    mutations[getFunctionName(ref as never) as keyof typeof mutations] ?? vi.fn();
  mockUseMutation.mockImplementation(
    resolveMutation as unknown as Parameters<typeof mockUseMutation.mockImplementation>[0],
  );
  mockUseQuery.mockReturnValue(RESOURCES);
});

it('names each row menu after its resource', () => {
  render(<AdminResourcesManager />);
  expect(screen.getByRole('button', { name: 'actions.more:Guía lead magnet' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'actions.more:Plantilla CV' })).toBeInTheDocument();
});

async function openMenu(user: ReturnType<typeof userEvent.setup>, row: number) {
  await user.click(screen.getAllByRole('button', { name: /^actions\.more/ })[row]);
}

describe('AdminResourcesManager', () => {
  it('lists each resource as one compact row: name, identifier, file and locale-formatted downloads', () => {
    render(<AdminResourcesManager />);

    expect(screen.getByRole('heading', { level: 1, name: 'sections.content' })).toBeInTheDocument();
    // The section tabs are a list too; the resources are the list outside the tab navigation.
    const list = screen.getAllByRole('list').find((element) => !element.closest('nav'))!;
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Guía lead magnet')).toBeInTheDocument();
    expect(within(rows[0]).getByText(/guia\.pdf/)).toBeInTheDocument();
    // The identifier the public URL uses sits under the name.
    expect(within(rows[0]).getByText('guia-lead-magnet')).toBeInTheDocument();
    // es locale (mocked useLocale) groups thousands with a dot, so the raw JS number never leaks.
    expect(within(rows[0]).getByText('12.345')).toBeInTheDocument();
    // Hidden and file-less resources carry translated badges instead of Spanish literals.
    expect(within(rows[1]).getByText('badges.hidden')).toBeInTheDocument();
    expect(within(rows[1]).getByText('badges.noFile')).toBeInTheDocument();
    expect(screen.queryByText(/oculto|sin archivo|Recursos/)).not.toBeInTheDocument();
    // Rare actions live in the row menu, not as inline buttons.
    expect(screen.queryByRole('button', { name: 'actions.delete' })).toBeNull();
  });

  it('lets a long name and its identifier wrap on phones instead of cutting them', () => {
    render(<AdminResourcesManager />);
    const name = screen.getByText('Guía lead magnet');
    expect(name).toHaveClass('line-clamp-2');
    expect(name).not.toHaveClass('truncate');
    const meta = screen.getByText('guia-lead-magnet').parentElement;
    expect(meta).toHaveTextContent('guia.pdf');
    expect(meta).toHaveClass('flex-wrap');
    expect(screen.getByText('guia-lead-magnet')).toHaveClass('wrap-anywhere');
  });

  it('shows the empty and loading states from the catalog', () => {
    mockUseQuery.mockReturnValue([]);
    const { unmount } = render(<AdminResourcesManager />);
    expect(screen.getByText('empty')).toBeInTheDocument();
    unmount();

    mockUseQuery.mockReturnValue(undefined);
    render(<AdminResourcesManager />);
    expect(screen.getByRole('status', { name: 'loading' })).toBeInTheDocument();
  });

  it('opens "new resource" in a sheet with one-click categories, guide by default, gated on a complete form', async () => {
    const user = userEvent.setup();
    render(<AdminResourcesManager />);

    await user.click(screen.getByRole('button', { name: 'actions.new' }));
    const sheet = await screen.findByRole('dialog');

    const categories = within(sheet).getByRole('radiogroup', { name: 'form.categoryLabel' });
    const chips = within(categories).getAllByRole('radio');
    expect(chips.map((c) => c.textContent)).toEqual([
      'categories.cv',
      'categories.cover',
      'categories.guide',
      'categories.tool',
    ]);
    expect(within(categories).getByRole('radio', { name: 'categories.guide' })).toHaveAttribute('aria-checked', 'true');
    expect(within(sheet).getByRole('button', { name: 'actions.upload' })).toBeDisabled();
  });

  it('infers the title from the file and the slug from the title, then creates the resource', async () => {
    // The zone accepts any file (`*`), which user-event's accept filter does not understand.
    const user = userEvent.setup({ applyAccept: false });
    mutations['resourceFiles:generateUploadUrl'].mockResolvedValue('https://upload.example');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ storageId: 'storage_9' }), { status: 200 }));
    render(<AdminResourcesManager />);

    await user.click(screen.getByRole('button', { name: 'actions.new' }));
    const sheet = await screen.findByRole('dialog');
    await user.upload(
      within(sheet).getByLabelText('ariaUpload'),
      new File(['x'], 'Guía_de_Entrevista.pdf', { type: 'application/pdf' }),
    );
    expect(within(sheet).getByLabelText('form.titleLabel')).toHaveValue('Guía de Entrevista');
    // The slug is inferred, not asked for.
    expect(within(sheet).queryByLabelText('form.slugLabel')).toBeNull();
    await user.type(within(sheet).getByLabelText('form.descriptionLabel'), 'Preguntas y respuestas');
    await user.click(within(sheet).getByRole('radio', { name: 'categories.tool' }));
    await user.click(within(sheet).getByRole('button', { name: 'actions.upload' }));

    await waitFor(() =>
      expect(mutations['resourceFiles:createResource']).toHaveBeenCalledWith({
        slug: 'guia-de-entrevista',
        title: 'Guía de Entrevista',
        description: 'Preguntas y respuestas',
        category: 'tool',
        fileId: 'storage_9',
        fileName: 'Guía_de_Entrevista.pdf',
      }),
    );
    fetchSpy.mockRestore();
  });

  it('still lets the admin set the slug by hand', async () => {
    const user = userEvent.setup();
    render(<AdminResourcesManager />);

    await user.click(screen.getByRole('button', { name: 'actions.new' }));
    const sheet = await screen.findByRole('dialog');
    await user.type(within(sheet).getByLabelText('form.titleLabel'), 'Mi guía');
    await user.click(within(sheet).getByRole('button', { name: 'form.editSlug' }));
    expect(within(sheet).getByLabelText('form.slugLabel')).toHaveValue('mi-guia');
  });

  it('saves an edited download counter from the row menu through the mutation contract', async () => {
    const user = userEvent.setup();
    render(<AdminResourcesManager />);

    await openMenu(user, 0);
    await user.click(screen.getByRole('menuitem', { name: 'actions.editDownloads' }));
    const input = await screen.findByRole('spinbutton', { name: 'aria.downloadsInput' });
    expect(input).toHaveValue(12345);
    await user.clear(input);
    await user.type(input, '42');
    await user.click(screen.getByRole('button', { name: 'actions.save' }));

    await waitFor(() =>
      expect(mutations['resourceFiles:updateDownloads']).toHaveBeenCalledWith({
        slug: 'guia-lead-magnet',
        downloads: 42,
      }),
    );
  });

  it('toggles visibility per slug and surfaces a translated error when the server rejects', async () => {
    const user = userEvent.setup();
    mutations['resourceFiles:toggleVisibility'].mockRejectedValueOnce(new Error('boom'));
    render(<AdminResourcesManager />);

    // The hidden resource offers "show"; the visible one offers "hide".
    await openMenu(user, 1);
    await user.click(screen.getByRole('menuitem', { name: 'actions.show' }));

    await waitFor(() =>
      expect(mutations['resourceFiles:toggleVisibility']).toHaveBeenCalledWith({ slug: 'plantilla-cv' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('errors.toggle');
  });

  it('requires confirmation before deleting and passes the slug to the mutation', async () => {
    const user = userEvent.setup();
    render(<AdminResourcesManager />);

    await openMenu(user, 0);
    await user.click(screen.getByRole('menuitem', { name: 'actions.delete' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('confirmDelete.title')).toBeInTheDocument();
    // The dialog names the resource as the list does.
    expect(within(dialog).getByText('confirmDelete.description:Guía lead magnet')).toBeInTheDocument();
    expect(mutations['resourceFiles:deleteResource']).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));

    await waitFor(() =>
      expect(mutations['resourceFiles:deleteResource']).toHaveBeenCalledWith({ slug: 'guia-lead-magnet' }),
    );
  });

  it('saves a replaced file to the resource that started the upload and locks the other replace actions meanwhile', async () => {
    const user = userEvent.setup();
    mutations['resourceFiles:generateUploadUrl'].mockResolvedValue('https://upload.example');
    let finishUpload: (value: Response) => void = () => {};
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise<Response>((resolve) => (finishUpload = resolve)));
    render(<AdminResourcesManager />);

    await openMenu(user, 0);
    await user.click(screen.getByRole('menuitem', { name: 'actions.replace' }));
    await user.upload(
      screen.getByLabelText('aria.uploadFile'),
      new File(['x'], 'nueva.pdf', { type: 'application/pdf' }),
    );

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    // While the first upload runs, no other resource can retarget it.
    await openMenu(user, 1);
    expect(screen.getByRole('menuitem', { name: 'actions.replace' })).toHaveAttribute('data-disabled');
    await user.keyboard('{Escape}');

    finishUpload(new Response(JSON.stringify({ storageId: 'storage_1' }), { status: 200 }));
    await waitFor(() =>
      expect(mutations['resourceFiles:updateFile']).toHaveBeenCalledWith({
        slug: 'guia-lead-magnet',
        fileId: 'storage_1',
        fileName: 'nueva.pdf',
      }),
    );
    fetchSpy.mockRestore();
  });
});
