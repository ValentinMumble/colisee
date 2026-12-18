import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {pageOf} from './sites.ts';

const order = (key: string, more: Partial<Order> = {}): Order => ({
  key,
  site: key.split(':')[0] as Order['site'],
  title: 'Example Album',
  side: 'purchase',
  stage: 'shipped',
  timeline: [],
  ...more,
});

describe('pageOf', () => {
  it("opens the order's own page when there is one", () => {
    expect(pageOf(order('shop:example.com/1', {url: 'https://example.com/orders/1'}))).toBe(
      'https://example.com/orders/1',
    );
  });

  it("opens a mail-only shop's order list, or else its home page", () => {
    expect(pageOf(order('shop:momox-shop.fr/900800700'))).toBe('https://www.momox-shop.fr/index.php?cl=account_order');
    expect(pageOf(order('shop:example-books.fr/12345'))).toBe('https://example-books.fr/');
  });

  it('opens nothing for a site order without a page', () => {
    expect(pageOf(order('amazon:000-0000000-0000000'))).toBeUndefined();
  });
});
