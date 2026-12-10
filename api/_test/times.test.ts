import {describe, expect, it} from 'vitest';
import {fromParis} from '../_lib/carriers.js';
import {isoOf, mergeTimelines} from '../_lib/orders.js';

describe('Paris time', () => {
  it('reads winter and summer times', () => {
    expect(fromParis(2026, 12, 9, 1, 4)).toBe('2026-12-09T00:04:00.000Z');
    expect(fromParis(2026, 7, 14, 12, 0)).toBe('2026-07-14T10:00:00.000Z');
  });

  it('reads the hour before the clocks change, on both nights', () => {
    expect(fromParis(2026, 3, 29, 1, 30)).toBe('2026-03-29T00:30:00.000Z');
    expect(fromParis(2026, 10, 25, 1, 30)).toBe('2026-10-24T23:30:00.000Z');
  });
});

describe('times in mixed forms', () => {
  it('turns each into UTC, a time with no zone counting as UTC', () => {
    expect(isoOf('2026-12-09T18:00:00+01:00')).toBe('2026-12-09T17:00:00.000Z');
    expect(isoOf('2026-12-09T17:35Z')).toBe('2026-12-09T17:35:00.000Z');
    expect(isoOf('2026-12-09T17:35:00')).toBe('2026-12-09T17:35:00.000Z');
    expect(isoOf('2026-12-09')).toBe('2026-12-09T00:00:00.000Z');
    expect(isoOf('soon')).toBe('soon');
  });

  it('keeps one step said twice in two forms, in time order', () => {
    const steps = mergeTimelines(
      [{at: '2026-12-09T18:00:00+01:00', label: 'Shipped'}],
      [
        {at: '2026-12-09T17:00:00Z', label: 'Shipped'},
        {at: '2026-12-09T16:30:00Z', label: 'Paid'},
      ],
    );

    expect(steps.map(step => `${step.at} ${step.label}`)).toEqual([
      '2026-12-09T16:30:00.000Z Paid',
      '2026-12-09T17:00:00.000Z Shipped',
    ]);
  });
});
