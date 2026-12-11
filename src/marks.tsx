import {carrierMark} from './carriers.ts';
import {figureOf} from './format.ts';

type AmountProps = {cents: number; currency?: string; sign?: string; whole?: boolean};

/** An amount, the currency sign after the figure, at its size: "+15 €". `whole` rounds to the euro (the totals). */
export const Amount = ({cents, currency = 'EUR', sign = '', whole = false}: AmountProps) => {
  const {figure, symbol} = figureOf(cents, currency, whole);

  return (
    <span className="amount">
      {sign}
      {figure}
      <span className="currency">{symbol}</span>
    </span>
  );
};

/** A carrier's initial on a small disc of its own colour; `alone`, with no name beside it, it names the carrier. */
export const CarrierBadge = ({carrier, alone = false}: {carrier: string; alone?: boolean}) => {
  const mark = carrierMark(carrier);
  const named = alone ? {role: 'img', 'aria-label': carrier, title: carrier} : {'aria-hidden': true};

  return (
    <span className="carrier-badge" style={{color: mark.ink ?? '#fff', background: mark.color}} {...named}>
      {mark.initial}
    </span>
  );
};

/** The arrow that ends a link to another site, which opens in a new tab: drawn, as heavy as the bold label. */
export const Away = () => (
  <svg className="away" viewBox="0 0 12 12" role="img" aria-label="(opens another site)">
    <path d="M2.5 9.5 9 3M3.5 3H9v5.5" />
  </svg>
);
