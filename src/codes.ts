import type {Order} from '../api/_lib/orders.ts';

/** A code to show: a parcel to collect, or a sale to drop off. */
export type ToShow = {order: Order; what: 'collect' | 'drop-off'};

/**
 * What you need at a counter now: the parcels waiting at a pick-up point whose code (or picture to scan) a mail gave,
 * then the sales to drop off with a QR code. Orders you ignored count too: the parcel still waits for you.
 */
export const codesToShow = (orders: Order[]): ToShow[] => {
  const collect = orders.filter(
    order => 'purchase' === order.side && 'pickup' === order.stage && (order.pickupCode || order.codePicture),
  );
  const dropOff = orders.filter(
    order => 'sale' === order.side && ['ongoing', 'paid'].includes(order.stage ?? '') && order.codePicture,
  );

  return [
    ...collect.map((order): ToShow => ({order, what: 'collect'})),
    ...dropOff.map((order): ToShow => ({order, what: 'drop-off'})),
  ];
};

/** Whether you folded all of these away: a code that came since opens them again. */
export const isAllFolded = (codes: ToShow[], folded: string[]): boolean =>
  codes.every(({order}) => folded.includes(order.key));
