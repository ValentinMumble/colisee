import {describe, expect, it} from 'vitest';
import {applyFact} from '../_lib/orders.js';
import {linkNames, mergeScans} from '../_lib/store.js';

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

describe('a tracking number in a link', () => {
  it('counts only as a whole number, not inside a longer one', () => {
    expect(linkNames('https://carrier.example/track?numero=12345678', '12345678')).toBe(true);
    expect(linkNames('https://carrier.example/track/12345678/fr', '12345678')).toBe(true);
    expect(linkNames('https://carrier.example/track?numero=9912345678', '12345678')).toBe(false);
    expect(linkNames(undefined, '12345678')).toBe(false);
  });
});

describe('a carrier named before', () => {
  it('stays when Fnac only says the parcel is tracked', () => {
    const order = applyFact(undefined, 'fnac:1', {
      site: 'fnac',
      id: '1',
      title: 'Made-up item',
      carrier: 'Tracked post',
    });
    const named = applyFact(order, 'fnac:1', {site: 'fnac', id: '1', carrier: 'GLS'});

    expect(order.carrier).toBe('Tracked post');
    expect(applyFact(named, 'fnac:1', {site: 'fnac', id: '1', carrier: 'Tracked post'}).carrier).toBe('GLS');
  });
});
