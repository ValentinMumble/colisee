// Order mails (scripts/mail-watch.py sends them, api/capture.ts hands them here): the readers of each shop's mails and
// of the shop software's own layouts, and which one reads a mail.

import type {Scans} from './carriers.js';
import {isObject} from './parse.js';
import type {Fact, Order} from './orders.js';
import type {DriverCode, Mail, MailReader, Pickup, ToSend} from './mail/common.js';
import {LAYOUTS} from './mail/layouts.js';
import {SHOPIFY} from './mail/shopify.js';
import {SITES_BIKES} from './mail/sites-bikes.js';
import {SITES_MARKETPLACES} from './mail/sites-marketplaces.js';
import {SITES_STORES} from './mail/sites-stores.js';
import {SHOPS_A_F} from './mail/shops-a-f.js';
import {SHOPS_G_Z} from './mail/shops-g-z.js';
import {TRACKING} from './mail/tracking.js';
import {plainStage, readUnknownMail, type Unknown} from './mail/unknown.js';

/** Bills and subscriptions (phone, energy, tax): no purchases, left out. */
const BILLS =
  /(^|\.)(sosh\.fr|sfr\.fr|free\.fr|freetelecom\.fr|bouygues-telecom\.fr|orange\.(fr|com)|enercoop\.(org|fr)|ekwateur\.fr|a2m-energies\.fr|alterna-energie\.fr|gouv\.fr)$/;

/** Shops whose orders you chose to leave out, by the shop's domain in the order's id. */
const LEFT_OUT = /^(cyclepunks\.cc)\//;

/**
 * Vinted's, Leboncoin's and the carriers' first, then the shops Colisée also reads on their sites, then the other
 * shops' own, then the layouts many shops share.
 */
const READERS: MailReader[] = [
  ...TRACKING,
  ...SITES_MARKETPLACES,
  ...SITES_STORES,
  ...SITES_BIKES,
  ...SHOPS_A_F,
  ...SHOPS_G_Z,
  ...SHOPIFY,
  ...LAYOUTS,
];

/** The reader of a mail: the first that fits it; none for a bill or a mail none knows. */
const readerOf = (url: URL, body: unknown): {reader: MailReader; mail: Mail} | undefined => {
  if (!isObject(body) || 'string' !== typeof body.subject || BILLS.test(url.hostname)) return undefined;
  const mail = body as Mail;
  const reader = READERS.find(one => (one.from ? one.from.test(url.hostname) : true) && (!one.test || one.test(mail)));

  return reader ? {reader, mail} : undefined;
};

/** The orders one mail tells of. */
export const readMail = (url: URL, body: unknown): Fact[] => {
  const found = readerOf(url, body);

  return found ? found.reader.read(found.mail, url).filter(fact => !LEFT_OUT.test(fact.id ?? '')) : [];
};

/** The parcel scans one carrier's mail tells of. */
export const readMailScans = (url: URL, body: unknown): Scans[] => {
  const found = readerOf(url, body);

  return found?.reader.scans?.(found.mail, url) ?? [];
};

/** What a mail none of the readers got anything from tells of one of your orders, by the number it names. */
export const readByNumber = async (
  url: URL,
  body: unknown,
  orders: () => Promise<Order[]>,
): Promise<Unknown | undefined> => {
  if (!isObject(body) || 'string' !== typeof body.subject || BILLS.test(url.hostname)) return undefined;
  // The orders are read only for a mail that can tell a step.
  if (!plainStage(body.subject)) return undefined;

  return readUnknownMail(body as Mail, url.hostname, await orders());
};

/** What a mail says you need to collect its parcel. */
export const readMailPickup = (url: URL, body: unknown): Pickup | undefined => {
  const found = readerOf(url, body);

  return found?.reader.pickup?.(found.mail);
};

/** The code a mail says to give the driver. */
export const readMailDriver = (url: URL, body: unknown): DriverCode | undefined => {
  const found = readerOf(url, body);

  return found?.reader.driver?.(found.mail);
};

/** What a mail says of something you sold and have to send. */
export const readMailToSend = (url: URL, body: unknown): ToSend | undefined => {
  const found = readerOf(url, body);

  return found?.reader.toSend?.(found.mail);
};

/** Whether a mail should stay in your inbox although Colisée took its step. */
export const isKept = (url: URL, body: unknown): boolean => {
  const found = readerOf(url, body);

  return found?.reader.keep?.(found.mail) ?? false;
};

/** Whether a mail tells no step and asks nothing of you, so there is nothing left to do with it. */
export const isNotice = (url: URL, body: unknown): boolean => {
  const found = readerOf(url, body);

  return found?.reader.notice?.(found.mail) ?? false;
};
