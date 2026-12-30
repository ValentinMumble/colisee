// The shared Redis: its client, and the name of everything Colisée keeps there.

import {Redis} from '@upstash/redis';
import {HttpError} from '../http.js';
import {countTraffic} from '../traffic.js';

/** Every order, by key (`vinted:<conversation>`, `leboncoin:<purchase>`). */
export const ORDERS = 'colisee:orders';

/** Vinted order numbers, each to its conversation: ties an order's shipment page to the order. */
export const VINTED_ORDERS = 'colisee:vinted-orders';

/** Vinted shipment numbers, each to its order number: ties a sale's shipping label to the order. */
export const VINTED_SHIPMENTS = 'colisee:vinted-shipments';

/** Leboncoin conversations, by ad and person (`conversationKeys`): ties each order to its conversation. */
export const LEBONCOIN_CONVERSATIONS = 'colisee:leboncoin-conversations';

/** Your own ads, by key (`leboncoin:<ad id>`). */
export const ADS = 'colisee:ads';

/** What you want to buy, by its id, each with the shops you linked (wishlist.ts, wishes.ts). */
export const WISHLIST = 'colisee:wishlist';

/** Your own order of the wishlist: its ids, first to last. */
export const WISHLIST_ORDER = 'colisee:wishlist-order';

/** The purchases' tracking numbers you follow on 17TRACK, each with when you chose to (track17.ts). */
export const FOLLOWED = 'colisee:track17';

/** Which orders have each followed number (a list of their keys), so the hourly read takes those and not all 900. */
export const FOLLOWED_ORDERS = 'colisee:track17-orders';

/** The ads you marked sold in person, by key, each with the time you marked it: kept apart, so a new read keeps it. */
export const SOLD_IN_PERSON = 'colisee:ads-sold-in-person';

/** The orders you chose to leave out (bought for someone else), by key, each with when: kept apart from the orders. */
export const IGNORED = 'colisee:ignored';

/** The orders you marked done yourself, by key, each with when: kept apart, so a new read does not open them again. */
export const MARKED_DONE = 'colisee:marked-done';

/** Your answers on pairs Colisée was unsure of, by "<sale key> <purchase key>": "same" item or "different". */
export const PAIRS = 'colisee:pairs';

/** When each site's orders or ads were last read, by site. */
export const READ_AT = 'colisee:read-at';

/** When something changed with no page asking (the extension saved a page, a 17TRACK read found new scans). */
export const CHANGED_AT = 'colisee:changed-at';

/** A site whose order page gave nothing for an order Colisée knows (its reader no longer fits): when, and which page. */
export const MISSED = 'colisee:missed';

/** What your Vinted and Leboncoin wallets hold, by site, as their pages last loaded it (wallets.ts). */
export const WALLETS = 'colisee:wallets';

/**
 * How many times the orders (`orders`) and everything else the lists are made of (`others`: ads, conversations, your
 * answers) were changed. A page or a server holding a list asks for these two numbers rather than for the list: the
 * orders alone are 0.7 MB, and the shared Redis has 10 GB of reads a month for every app. `logged`: how many of the
 * changes to the orders CHANGES names. `packed`, `packedAt`: the version PACKED holds, and when it was read. `wishes`:
 * how many times the wishlist changed, which touches no other list.
 */
export const VERSIONS = 'colisee:versions';

/** The keys each change to the orders wrote or removed, the latest last: a server reads those, not all the orders. */
export const CHANGES = 'colisee:orders-changes';

/** All the orders compressed, as they were at some version: a server that starts reads this and the changes since. */
export const PACKED = 'colisee:orders-packed';

/** How often each watcher checks, in minutes (0: never), as chosen on Usage, which writes it. */
export const WATCH_EVERY = 'colisee:watch-every';

/**
 * The reminders the Pi's mail watcher asks for (a parcel to collect, a sale to confirm or send), by what each is of, until
 * the Mac has made them in Apple Reminders: the Pi then trashes the mail at once.
 */
export const REMINDERS = 'colisee:reminders';

let client: Redis | null = null;

/** The shared Upstash Redis, from the variables Vercel adds when the store is connected. */
export function redis() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new HttpError(503, 'The order store is not connected yet');
  countTraffic('colisee', url, token);
  // Plain answers: base64, this client's default, is up to a third bigger, and the month's bandwidth is capped.
  client ??= new Redis({url, token, responseEncoding: false});

  return client;
}
