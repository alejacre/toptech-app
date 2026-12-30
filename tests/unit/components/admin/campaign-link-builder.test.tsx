import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { render } from '../../../utils/render';
import { CampaignLinkBuilder } from '@/components/admin/campaign-link-builder';
import { CAMPAIGN_LINK_PATHS } from '@/lib/admin/campaign-link';

/** The link, as the Copy button describes it (the link itself is plain text, not a live region). */
const result = () => screen.getByRole('button', { name: /^(copy|copied)$/ });

describe('CampaignLinkBuilder', () => {
  it('builds the tagged link from a source chip, a campaign and a page, and copies it', async () => {
    const user = userEvent.setup();
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);

    await user.click(screen.getByRole('radio', { name: 'sources.instagram' }));
    await user.type(screen.getByRole('textbox', { name: 'campaign' }), 'Black Friday');
    await user.selectOptions(screen.getByRole('combobox', { name: 'page' }), '/pricing');

    // Instagram is a social post unless the medium says otherwise.
    const url = 'https://www.toptech.es/pricing?utm_source=instagram&utm_medium=social&utm_campaign=black-friday';
    expect(result()).toHaveAccessibleDescription(url);
    expect(screen.getByText(url)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'copy' }));
    expect(await navigator.clipboard.readText()).toBe(url);
    expect(screen.getByRole('button', { name: 'copied' })).toBeInTheDocument();
  });

  it('offers the four sources and "other" as chips, with translated labels', () => {
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);
    const sources = screen.getByRole('radiogroup', { name: 'source' });
    expect(
      within(sources)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['sources.linkedin', 'sources.instagram', 'sources.newsletter', 'sources.whatsapp', 'otherSource']);
    expect(screen.getByRole('radio', { name: 'sources.linkedin' })).toHaveAttribute('aria-checked', 'true');
  });

  it.each([
    ['sources.linkedin', 'linkedin', 'social'],
    ['sources.instagram', 'instagram', 'social'],
    ['sources.newsletter', 'newsletter', 'email'],
    ['sources.whatsapp', 'whatsapp', 'dm'],
  ])('preselects the medium of %s', async (chip, source, medium) => {
    const user = userEvent.setup();
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);
    await user.click(screen.getByRole('radio', { name: chip }));
    expect(screen.getByRole('combobox', { name: 'medium' })).toHaveValue(medium);
    await user.type(screen.getByRole('textbox', { name: 'campaign' }), 'post1');
    expect(result()).toHaveAccessibleDescription(
      `https://www.toptech.es/?utm_source=${source}&utm_medium=${medium}&utm_campaign=post1`,
    );
  });

  it('lets a chip source take another medium, such as an Instagram ad', async () => {
    const user = userEvent.setup();
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);
    await user.click(screen.getByRole('radio', { name: 'sources.instagram' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'medium' }), 'paid');
    await user.type(screen.getByRole('textbox', { name: 'campaign' }), 'reel');
    expect(result()).toHaveAccessibleDescription(
      'https://www.toptech.es/?utm_source=instagram&utm_medium=paid&utm_campaign=reel',
    );

    // Another chip brings back its own medium.
    await user.click(screen.getByRole('radio', { name: 'sources.whatsapp' }));
    expect(screen.getByRole('combobox', { name: 'medium' })).toHaveValue('dm');
  });

  it('keeps Copy disabled with a hint until a campaign is typed', async () => {
    const user = userEvent.setup();
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);
    expect(result()).toHaveAccessibleDescription('missing');
    expect(screen.getByRole('button', { name: 'copy' })).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: 'campaign' }), '   ');
    expect(screen.getByRole('button', { name: 'copy' })).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: 'campaign' }), 'x');
    expect(screen.getByRole('button', { name: 'copy' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'campaign' })).toHaveAttribute('maxlength', '100');
  });

  it('refuses an email address as a label, which the site would strip from the link', async () => {
    const user = userEvent.setup();
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);
    await user.type(screen.getByRole('textbox', { name: 'campaign' }), 'ana@example.com');
    expect(screen.getByRole('button', { name: 'copy' })).toBeDisabled();
    expect(result()).toHaveAccessibleDescription('emailLabel');
  });

  it('keeps the link out of live regions and announces only the copy', async () => {
    const user = userEvent.setup();
    const { container } = render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);
    await user.type(screen.getByRole('textbox', { name: 'campaign' }), 'post1');
    expect(container.querySelector('output')).toBeNull();
    const live = () => [...container.querySelectorAll('[role="status"], [aria-live]')].map((node) => node.textContent);
    expect(live()).toEqual(['']);

    await user.click(screen.getByRole('button', { name: 'copy' }));
    expect(live()).toEqual(['copied']);
  });

  it('shows "copied" only while the displayed link is the one copied', async () => {
    const user = userEvent.setup();
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);
    const campaign = screen.getByRole('textbox', { name: 'campaign' });
    await user.type(campaign, 'post1');

    await user.click(screen.getByRole('button', { name: 'copy' }));
    expect(screen.getByRole('button', { name: 'copied' })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'sources.whatsapp' }));
    expect(screen.getByRole('button', { name: 'copy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'copied' })).not.toBeInTheDocument();
  });

  it('offers only the pages it is given', () => {
    render(<CampaignLinkBuilder paths={['/', '/pricing']} />);
    const page = screen.getByRole('combobox', { name: 'page' }) as HTMLSelectElement;
    expect(Array.from(page.options).map((option) => [option.value, option.text])).toEqual([
      ['/', 'pages.home'],
      ['/pricing', 'pages.pricing'],
    ]);
  });

  it('asks for the source once "other" is picked, with the medium list', async () => {
    const user = userEvent.setup();
    render(<CampaignLinkBuilder paths={CAMPAIGN_LINK_PATHS} />);

    await user.click(screen.getByRole('radio', { name: 'otherSource' }));
    const medium = screen.getByRole('combobox', { name: 'medium' });
    expect(Array.from((medium as HTMLSelectElement).options).map((option) => [option.value, option.text])).toEqual([
      ['social', 'mediums.social'],
      ['dm', 'mediums.dm'],
      ['paid', 'mediums.paid'],
      ['email', 'mediums.email'],
    ]);
    await user.type(screen.getByRole('textbox', { name: 'campaign' }), 'post1');
    // No source typed yet: no link, and the hint asks for the source, not the campaign.
    expect(screen.getByRole('button', { name: 'copy' })).toBeDisabled();
    expect(result()).toHaveAccessibleDescription('missingSource');

    await user.type(screen.getByRole('textbox', { name: 'customSource' }), 'YouTube');
    await user.selectOptions(medium, 'paid');
    expect(result()).toHaveAccessibleDescription(
      'https://www.toptech.es/?utm_source=youtube&utm_medium=paid&utm_campaign=post1',
    );

    // Back to a named source: its medium is preselected again and the source field goes.
    await user.click(screen.getByRole('radio', { name: 'sources.linkedin' }));
    expect(screen.getByRole('combobox', { name: 'medium' })).toHaveValue('social');
    expect(screen.queryByRole('textbox', { name: 'customSource' })).not.toBeInTheDocument();
    expect(result()).toHaveAccessibleDescription(
      'https://www.toptech.es/?utm_source=linkedin&utm_medium=social&utm_campaign=post1',
    );
  });
});
