// What Colisée does with a mail the Pi's watcher sends (scripts/mail-watch.py): its orders and scans join the stored ones,
// and the answer tells the watcher whether to move the mail to the Trash and which reminder to have made.

import {isKept, isNotice, readByNumber, readMailDriver, readMailPickup, readMailToSend} from './mail.js';
import type {Fact} from './orders.js';
import type {Read} from './readers.js';
import {
  allOrders,
  noteRead,
  orderOfParcel,
  queueReminder,
  remindersMade,
  saleToDo,
  saveDropOffCode,
  saveFacts,
  savePickupCode,
  saveScans,
  tieSoldParcel,
  tieToStored,
} from './store.js';

/**
 * The watcher's words that are no mail, one of: `{remind}`, a reminder the Pi asks for, which the Mac makes; `{reminded:
 * [of, ...]}`, the ones the Mac made; `{checked: true}`, a run finished (the app shows when). Says whether it was one.
 */
export async function takeWatcherNote({remind, reminded, checked}: Record<string, unknown>): Promise<boolean> {
  if (remind) await queueReminder(remind);
  else if (reminded) await remindersMade(reminded);
  else if (true === checked) await noteRead('mail', true);
  else return false;

  return true;
}

/**
 * What the mail of a sale leaves you to do, for a reminder. Leboncoin's name no order: one Colisée does not know yet
 * makes a reminder all the same while there is time for it; `settles` is what the reminders to confirm that item are
 * kept under, done with once its drop-off code is there.
 */
const toSendOf = async (mail: URL, body: unknown, told: Fact | undefined, tied: Fact | undefined) => {
  const toSend = told && readMailToSend(mail, body);
  if (!toSend) return undefined;
  const {step, until, hour} = toSend;
  const now = new Date().toLocaleString('sv-SE', {timeZone: 'Europe/Paris'});
  const isLate = Boolean(until) && `${until} ${hour}` < now;
  if (isLate && (!tied || 'confirm' === step)) return undefined;
  const sale = tied ? await saleToDo(`${tied.site}:${tied.id}`, step) : undefined;
  if (tied && !sale) return undefined;
  const {title, person, url} = {...told, ...sale};
  const confirms = `${told.site}:confirm:${told.title}:`;
  const key = 'confirm' === step ? `${confirms}${mail.pathname.slice(1)}` : told.id ? sale?.key : `${mail}`;

  return {...toSend, key, title, person, url, ...(toSend.keep || toSend.qrCode ? {settles: confirms} : {})};
};

/**
 * Saves what a mail tells: the orders a shop's mail names, or the scans a carrier's mail gives, which join the order with
 * that tracking number. `read` counts what Colisée took from it: the watcher may move such a mail to the Trash. A notice
 * (your ad is online) holds nothing to keep or do, so it counts as read.
 */
export async function takeMail(url: URL, body: unknown, read: Pick<Read, 'facts' | 'scans'>) {
  if (isNotice(url, body)) return {read: 1, orders: 0, added: 0, notice: true};
  // A mail no reader got anything from (a shop's new words): the order or parcel it names by a number Colisée has.
  const unknown =
    0 === read.facts.length + read.scans.length
      ? await readByNumber(url, body, async () => Object.values(await allOrders()))
      : undefined;
  const {facts, scans} = unknown ?? read;
  const tied = (await tieToStored(facts)).map(fact => ({...fact, fill: true}));
  const saved = await saveFacts(tied);
  for (const scan of scans) await tieSoldParcel(scan);
  const scanned = await saveScans(scans, 'mail');

  // What you need to collect its parcel, while you have not: the Mac's watcher makes a reminder of it.
  const [parcel] = scans;
  const pickup = parcel && readMailPickup(url, body);
  const {order: parcelOrder, over} = pickup ? await orderOfParcel(parcel.trackingNumber) : {over: true};
  const collect = over
    ? undefined
    : {
        ...pickup,
        number: parcel.trackingNumber,
        title: parcelOrder?.title,
        place: parcel.point?.name ?? parcelOrder?.point?.name,
        address: parcel.point?.address ?? parcelOrder?.point?.address,
      };
  if (collect) await savePickupCode(parcel.trackingNumber, {code: collect.code, barcode: collect.barcode});
  // The code for the driver, while the parcel is not delivered: a reminder for the day it comes.
  const driver = parcel && readMailDriver(url, body);
  const {order: driverOrder, over: delivered} = driver ? await orderOfParcel(parcel.trackingNumber) : {over: true};
  const remind =
    driver && !delivered
      ? {
          // The code may change from one day to the next.
          of: `${parcel.trackingNumber}:${driver.code}`,
          name: `Code for the Colissimo driver: ${driver.code}`,
          notes: [...(driverOrder ? [driverOrder.title] : []), `Parcel ${parcel.trackingNumber}`],
          ...(driver.day ? {until: driver.day} : {}),
        }
      : undefined;
  // What you sold, while you have not confirmed or sent it: it makes a reminder of that too.
  const send = await toSendOf(url, body, facts[0], tied[0]);
  if (send?.qrCode && tied[0]) await saveDropOffCode(`${tied[0].site}:${tied[0].id}`, send.qrCode);
  // Waiting: it speaks of an order Colisée does not have yet, or of something you have to collect, confirm or send, so the
  // watcher leaves it in your inbox and sends it again later.
  const waiting =
    tied.length < facts.length || (0 < scans.length && 0 === scanned.orders) || Boolean(collect ?? send ?? remind);

  return {
    read: tied.length + scanned.orders,
    orders: saved.orders + scanned.orders,
    added: saved.added,
    waiting,
    collect,
    send,
    remind,
    // Where the mail puts its order: the watcher keeps Amazon's order mails, and trashes those of its parcels.
    stage: facts[0]?.stage ?? scans[0]?.stage,
    // A refund, kept on its order: the watcher trashes its mail too.
    ...(facts.some(fact => fact.refunds?.length) ? {refunded: true} : {}),
    // It may still hold something for you (a code for the driver, or words no reader knows): the watcher leaves it.
    ...((unknown?.keep ?? isKept(url, body)) ? {keep: true} : {}),
  };
}
