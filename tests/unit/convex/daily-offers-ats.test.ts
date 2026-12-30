// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { feedUrl, parseFeed } from '../../../convex/lib/dailyOffers/ats';

const source = (provider: 'greenhouse' | 'lever' | 'ashby', board: string) => ({
  provider,
  board,
  company: 'Acme',
});

describe('feedUrl', () => {
  it('builds the public board endpoint on the provider host only', () => {
    expect(feedUrl(source('greenhouse', 'cabify'))).toBe(
      'https://boards-api.greenhouse.io/v1/boards/cabify/jobs?content=true',
    );
    expect(feedUrl(source('lever', 'jobandtalent'))).toBe('https://api.lever.co/v0/postings/jobandtalent?mode=json');
    expect(feedUrl(source('ashby', 'docplanner'))).toBe('https://api.ashbyhq.com/posting-api/job-board/docplanner');
  });

  it('refuses a board slug that could change the path or host', () => {
    expect(() => feedUrl(source('lever', '../admin'))).toThrow();
    expect(() => feedUrl(source('ashby', 'evil.com/x'))).toThrow();
  });
});

describe('parseFeed', () => {
  it('reads Greenhouse jobs, unescaping and stripping the HTML description', () => {
    const postings = parseFeed(source('greenhouse', 'cabify'), {
      jobs: [
        {
          id: 8895021002,
          title: 'Backend Engineer',
          absolute_url: 'https://job-boards.greenhouse.io/cabify/jobs/8895021002',
          location: { name: 'Madrid, Spain' },
          first_published: '2026-10-16T12:55:14-04:00',
          content: '&lt;p&gt;Build &lt;strong&gt;Go&lt;/strong&gt; services &amp;amp; APIs&lt;/p&gt;',
        },
      ],
    });
    expect(postings).toEqual([
      {
        externalId: '8895021002',
        title: 'Backend Engineer',
        location: 'Madrid, Spain',
        workMode: undefined,
        applyUrl: 'https://job-boards.greenhouse.io/cabify/jobs/8895021002',
        postedAt: Date.parse('2026-10-16T12:55:14-04:00'),
        description: 'Build Go services & APIs',
      },
    ]);
  });

  it('reads Lever postings with their workplace type', () => {
    const [posting] = parseFeed(source('lever', 'jobandtalent'), [
      {
        id: 'efcb',
        text: 'Data Analyst',
        hostedUrl: 'https://jobs.lever.co/jobandtalent/efcb',
        categories: { location: 'Madrid', allLocations: ['Madrid', 'Barcelona'] },
        workplaceType: 'hybrid',
        createdAt: 1792166157979,
        descriptionPlain: 'Analyse data.',
        additionalPlain: 'About us.',
      },
    ]);
    expect(posting).toMatchObject({
      externalId: 'efcb',
      title: 'Data Analyst',
      location: 'Madrid · Barcelona',
      workMode: 'hybrid',
      applyUrl: 'https://jobs.lever.co/jobandtalent/efcb',
      postedAt: 1792166157979,
      description: 'Analyse data.\n\nAbout us.',
    });
  });

  it('reads Ashby jobs and skips unlisted ones', () => {
    const postings = parseFeed(source('ashby', 'docplanner'), {
      jobs: [
        {
          id: 'dc5f',
          title: 'CRM Expert',
          location: 'Barcelona',
          isRemote: true,
          workplaceType: 'Remote',
          isListed: true,
          jobUrl: 'https://jobs.ashbyhq.com/docplanner/dc5f',
          publishedAt: '2026-08-13T07:03:08.460+00:00',
          descriptionPlain: 'Own the CRM.',
        },
        { id: 'hidden', title: 'Secret', isListed: false, jobUrl: 'https://jobs.ashbyhq.com/docplanner/hidden' },
      ],
    });
    expect(postings).toHaveLength(1);
    expect(postings[0]).toMatchObject({ externalId: 'dc5f', workMode: 'remote', location: 'Barcelona' });
  });

  it('drops entries without an id, a title or a link the tracker accepts', () => {
    expect(
      parseFeed(source('greenhouse', 'x'), {
        jobs: [
          { id: 1, title: '', absolute_url: 'https://a.b/1' },
          { id: 2, title: 'Ok', absolute_url: 'http://insecure/2' },
          { title: 'No id', absolute_url: 'https://a.b/3' },
          { id: 4, title: 'Creds', absolute_url: 'https://user:pw@a.b/4' },
          { id: 5, title: 'Long', absolute_url: `https://a.b/${'x'.repeat(2100)}` },
        ],
      }),
    ).toEqual([]);
  });

  it('treats an unexpected feed shape as a failure, but an empty board as empty', () => {
    expect(() => parseFeed(source('lever', 'x'), { ok: false, error: 'not found' })).toThrow();
    expect(() => parseFeed(source('ashby', 'x'), null)).toThrow();
    expect(parseFeed(source('greenhouse', 'x'), { jobs: [] })).toEqual([]);
    expect(parseFeed(source('lever', 'x'), [])).toEqual([]);
  });

  it('removes email addresses and phone numbers from the description', () => {
    const [posting] = parseFeed(source('lever', 'x'), [
      {
        id: 'a',
        text: 'Role',
        hostedUrl: 'https://jobs.lever.co/x/a',
        descriptionPlain: 'Write to ana.lopez@acme.com or call +34 612 345 678. Team of 12, since 2015.',
      },
    ]);
    expect(posting.description).not.toMatch(/ana\.lopez|612/);
    expect(posting.description).toContain('Team of 12, since 2015.');
  });

  it('caps the description length', () => {
    const [posting] = parseFeed(source('lever', 'x'), [
      { id: 'a', text: 'Role', hostedUrl: 'https://jobs.lever.co/x/a', descriptionPlain: 'w '.repeat(20_000) },
    ]);
    expect(posting.description.length).toBeLessThanOrEqual(12_000);
  });
});
