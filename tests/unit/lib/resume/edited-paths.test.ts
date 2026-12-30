// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { markEdited, removeListPaths, swapListPaths, filledLeafPaths } from '@/lib/resume/edited-paths';

describe('edited paths', () => {
  it('marks a path once', () => {
    const paths = markEdited(markEdited([], 'experiences.1.bullets.0'), 'experiences.1.bullets.0');
    expect(paths).toEqual(['experiences.1.bullets.0']);
  });

  it('moves marks with the item when two items swap', () => {
    const paths = ['experiences.0.bullets.2', 'experiences.1.role', 'summary'];
    expect(swapListPaths(paths, 'experiences', 0, 1)).toEqual([
      'experiences.1.bullets.2',
      'experiences.0.role',
      'summary',
    ]);
    // Swapping bullets inside one experience leaves the other experience alone.
    expect(
      swapListPaths(['experiences.0.bullets.0', 'experiences.1.bullets.0'], 'experiences.0.bullets', 0, 1),
    ).toEqual(['experiences.0.bullets.1', 'experiences.1.bullets.0']);
  });

  it('drops the removed item’s marks and shifts the ones after it', () => {
    const paths = ['skills.0', 'skills.1', 'skills.2', 'languages.1'];
    expect(removeListPaths(paths, 'skills', 1)).toEqual(['skills.0', 'skills.1', 'languages.1']);
    // The surviving `skills.1` is the former `skills.2`, not a stale mark.
    expect(removeListPaths(['skills.2'], 'skills', 1)).toEqual(['skills.1']);
    expect(removeListPaths(['skills.1'], 'skills', 1)).toEqual([]);
  });

  it('lists the filled leaf fields of a body, so an accepted assist can clear just its own', () => {
    const paths = filledLeafPaths({
      header: { name: 'Ada', email: '' },
      summary: '',
      experiences: [{ company: 'B', role: '', startDate: '2020', bullets: ['one', ' '] }],
      education: [],
      skills: ['SQL'],
      languages: [],
      certifications: [],
      customSections: [{ title: 'Projects', items: ['p'] }],
    });
    expect(paths).toEqual([
      'header.name',
      'experiences.0.company',
      'experiences.0.startDate',
      'experiences.0.bullets.0',
      'skills.0',
      'customSections.0.title',
      'customSections.0.items.0',
    ]);
    expect(filledLeafPaths({ company: 'X', role: 'R', bullets: ['b'] }, 'experiences.3')).toEqual([
      'experiences.3.company',
      'experiences.3.role',
      'experiences.3.bullets.0',
    ]);
  });
});
