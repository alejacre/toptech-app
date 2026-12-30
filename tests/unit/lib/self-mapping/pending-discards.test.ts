import { beforeEach, describe, expect, it } from 'vitest';
import { readPendingDiscards, writePendingDiscards } from '@/lib/self-mapping/pending-discards';

const roles = [{ title: 'CSM' }, { title: 'L&D' }];

describe('pending discards', () => {
  beforeEach(() => sessionStorage.clear());

  it('round-trips the discards of one map and keeps maps apart', () => {
    writePendingDiscards('map_1', [{ title: 'CSM', reason: 'pay' }]);
    expect(readPendingDiscards('map_1', roles)).toEqual([{ title: 'CSM', reason: 'pay' }]);
    expect(readPendingDiscards('map_2', roles)).toEqual([]);
  });

  it('drops discards that no longer name a role on the map, and duplicates', () => {
    writePendingDiscards('map_1', [
      { title: 'Gone', reason: 'x' },
      { title: 'csm', reason: 'a' },
      { title: 'CSM', reason: 'b' },
    ]);
    expect(readPendingDiscards('map_1', roles)).toEqual([{ title: 'csm', reason: 'a' }]);
  });

  it('clears the entry when nothing is pending and survives corrupt data', () => {
    writePendingDiscards('map_1', [{ title: 'CSM', reason: 'pay' }]);
    writePendingDiscards('map_1', []);
    expect(sessionStorage.length).toBe(0);
    sessionStorage.setItem('toptech:self-mapping:pending:map_1', '{not json');
    expect(readPendingDiscards('map_1', roles)).toEqual([]);
    sessionStorage.setItem('toptech:self-mapping:pending:map_1', JSON.stringify([{ title: 1 }, 'x']));
    expect(readPendingDiscards('map_1', roles)).toEqual([]);
  });
});
