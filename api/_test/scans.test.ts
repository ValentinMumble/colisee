import {describe, expect, it} from 'vitest';
import {mergeScans} from '../_lib/store.ts';

// Made-up scans: a Shop2Shop parcel told by Chronopost's page (the extension) and by 17TRACK asking DPD Germany.
const page = [
  {at: '2026-11-02T13:40:00.000Z', label: 'Collected from the drop-off point'},
  {at: '2026-11-02T22:13:00.000Z', label: 'Arrived at a depot'},
  {at: '2026-11-03T00:47:00.000Z', label: 'On its way', detail: 'Somewhere - DE'},
];

describe('mergeScans', () => {
  it('adds a sparse source’s newer scan without wiping the fuller one, and drops its copy of a moment', () => {
    const fromPage = mergeScans([], page, 'extension', 'extension');
    const merged = mergeScans(
      fromPage,
      [
        {at: '2026-11-03T01:47:00+01:00', label: 'Parcel on its way'},
        {at: '2026-11-03T09:00:00+01:00', label: 'Out for delivery'},
      ],
      '17track',
      'extension',
    );

    expect(merged.map(step => [step.label, step.from])).toEqual([
      ['Collected from the drop-off point', 'extension'],
      ['Arrived at a depot', 'extension'],
      ['On its way', 'extension'],
      ['Out for delivery', '17track'],
    ]);
  });

  it('keeps a source’s steps when its new read knows less, and counts unmarked steps as the order’s source', () => {
    const merged = mergeScans(page, [page[0]], 'extension', 'extension');

    expect(merged).toHaveLength(3);
    expect(merged.every(step => 'extension' === step.from)).toBe(true);
  });
});
