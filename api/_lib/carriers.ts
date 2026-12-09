import type {Stage, Step} from './orders.js';

/**
 * What a carrier's Track page says about one parcel: its scans, and how far it got. The extension copies the Track page
 * you open from an order (Mondial Relay, Vinted Go, La Poste and Colissimo, Chronopost and Shop2Shop, DPD, Relais Colis);
 * the scans join the timeline of the order with that tracking number (store.ts, saveScans).
 */
export type Scans = {trackingNumber: string; steps: Step[]; stage?: Extract<Stage, 'shipped' | 'pickup' | 'delivered'>};

/** The carriers whose Track pages the extension copies, by address. */
export const CARRIER_HOSTS =
  /(^|\.)(mondialrelay\.(com|fr)|vintedgo\.com|laposte\.fr|chronopost\.fr|chronoshop2shop\.fr|dpd\.de|relaiscolis\.com)$/;

/** A tracking number as carriers write it in links and pages: no spaces, capitals. */
export const sameNumber = (one: string | undefined, other: string | undefined): boolean =>
  Boolean(one && other && one.replace(/\s+/g, '').toUpperCase() === other.replace(/\s+/g, '').toUpperCase());

/** The scans one copied Track page holds (each carrier's reader comes from its saved pages, in captures/carrier/). */
export function readCarrier(url: string, body: unknown): Scans[] {
  const {hostname} = new URL(url);
  if (!CARRIER_HOSTS.test(hostname) || undefined === body) return [];

  return [];
}
