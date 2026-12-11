import type {Ad} from '../api/_lib/ads.ts';
import type {Item as OrderItem, Order, Step} from '../api/_lib/orders.ts';

const WORDS = new Map<string, ReadonlySet<string>>();

/**
 * A title's words: no accents, no case, no punctuation. Kept once read: pairing sales with purchases compares every
 * title with hundreds of others.
 */
export const wordsOf = (title: string): ReadonlySet<string> => {
  let words = WORDS.get(title);
  if (!words) {
    words = new Set(
      title
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean),
    );
    WORDS.set(title, words);
  }

  return words;
};

/**
 * Two titles name the same item when nearly all the words of the shorter one are in the longer one, and they share
 * most of their words ("verre miroir" and "verre Clarity miroir"), at least `least` of them. Accents and case do not
 * count.
 */
export const sameTitle = (one: string, other: string, least = 1) => {
  const first = wordsOf(one);
  const second = wordsOf(other);
  const shared = [...first].filter(word => second.has(word)).length;

  return (
    least <= shared &&
    shared >= 0.9 * Math.min(first.size, second.size) &&
    shared >= 0.6 * Math.max(first.size, second.size)
  );
};

/** The same item, as one ad on each site that lists it. */
export type Item = {key: string; ads: Ad[]};

/** Ads by item: an ad joins the first item that names the same thing and has no ad on its site yet. */
export const itemsOf = (ads: Ad[]): Item[] => {
  const items: Item[] = [];
  for (const ad of ads) {
    const item = items.find(
      entry =>
        entry.ads.every(other => other.site !== ad.site) && entry.ads.some(other => sameTitle(other.title, ad.title)),
    );
    if (item) item.ads.push(ad);
    else items.push({key: ad.key, ads: [ad]});
  }

  return items;
};

export const isOpen = (item: Item) => item.ads.some(ad => ad.open);
/** Sold on one site and still on sale on the other: a reminder to take that ad down before someone else buys it. */
export const isSoldStillUp = (item: Item) => isOpen(item) && item.ads.some(ad => ad.sold);

/** Vinted's name for a bundle ("Lot 2 articles"): it says nothing of what is in it, so it pairs with nothing. */
const BUNDLE = /^lot (de )?\d+ articles?$/i;

/** Colisée's own note on an order of several items ("Pneu + 2 more"): no part of the item's name. */
const itemName = (title: string) => title.replace(/\s+\+\s+\d+ more$/, '');

/** Short words that a number follows without naming a model ("lot de 20", "Star Wars TM - 9496"). */
const NOT_MODELS = new Set([
  'a',
  'au',
  'de',
  'des',
  'du',
  'en',
  'et',
  'la',
  'le',
  'les',
  'of',
  'the',
  'tm',
  'to',
  'un',
  'x',
]);

/**
 * Something worked out from a title, kept once worked out: pairing compares every sale with every item of every
 * purchase, a thousand of them, so each title is read once instead of a hundred times.
 */
const byTitle = <Value>(work: (title: string) => Value): ((title: string) => Value) => {
  const kept = new Map<string, Value>();

  return title => {
    let value = kept.get(title);
    if (undefined === value) {
      value = work(title);
      kept.set(title, value);
    }

    return value;
  };
};

/** A title's words with a model code written apart put together ("Bf 109", "XT-1100": "bf109", "xt1100"). */
const joinedWordsOf = byTitle((title): ReadonlySet<string> =>
  wordsOf(
    title.replace(/\b([a-z]{1,3})[\s-]+(\d{2,})\b/gi, (whole, letters: string, digits: string) =>
      NOT_MODELS.has(letters.toLowerCase()) ? whole : letters + digits,
    ),
  ),
);

/** A title's model codes: letters then two digits or more (bf109, tx16s). Sizes and units start with their digits. */
export const codesOf = byTitle(
  (title): ReadonlySet<string> =>
    new Set([...joinedWordsOf(title)].filter(word => 4 <= word.length && /^[a-z]+\d{2,}[a-z]*$/.test(word))),
);

/**
 * A purchase's title opens on the sale's model code, after nothing but words of the sale (its brand), and goes on with
 * figures ("2.4GHz", "400mm") or the sale's own words: the same item named in another language ("Avion RC Marque Bf
 * 109" and "Marque BF109 2.4GHz ... RC Airplane"). A part or an accessory for that model names something else after
 * the code ("Marque BF109 folding handle"), or before it ("Hélice pour Marque BF109").
 */
const sameModel = (sold: string, bought: string) => {
  const codes = codesOf(sold);
  const words = joinedWordsOf(sold);
  const opening = [...joinedWordsOf(bought)];
  const at = opening.findIndex(word => codes.has(word));
  if (at < 0 || 3 < at) return false;
  const next = opening[at + 1];
  const before = opening.slice(0, at);

  return (
    before.every(word => words.has(word)) &&
    (undefined === next || /^\d/.test(next) || words.has(next)) &&
    opening.slice(0, words.size + 3).some(word => 4 <= word.length && /^[a-z]+$/.test(word) && words.has(word))
  );
};

/**
 * A sale resells a purchase's item when their titles name the same item (`sameTitle`, two words or more), or when nearly
 * all the sale's words, three or more, open the purchase's: a shop names the item first and describes it at length
 * after ("Lampe Marque Modèle, LED, 3 intensités, compatible..."), a resale ad in a few words ("Lampe Marque Modèle").
 * Only the purchase's first words count, as many as the sale's and three more: further on, a description names other
 * things ("Support de lampe de bureau pour Marque" is no "Lampe de bureau Marque"). Or when both name the same model
 * (`sameModel`).
 */
const resells = (sale: Order, purchase: Order) => {
  const [sold, bought] = [itemName(sale.title), itemName(purchase.title)];
  if (sameTitle(sold, bought, 2)) return true;
  const words = wordsOf(sold);
  const opening = new Set([...wordsOf(bought)].slice(0, words.size + 3));
  const shared = [...words].filter(word => opening.has(word)).length;

  return (3 <= shared && shared >= 0.9 * words.size) || sameModel(sold, bought);
};

/** Two letters apart at most: the edits (a letter added, removed or changed) that turn one word into the other. */
const nearlySpelled = (one: string, other: string): boolean => {
  if (2 < Math.abs(one.length - other.length)) return false;
  let previous = Array.from({length: other.length + 1}, (_, index) => index);
  for (let index = 1; index <= one.length; index++) {
    const row = [index];
    for (let column = 1; column <= other.length; column++) {
      const changed = one[index - 1] === other[column - 1] ? 0 : 1;
      row[column] = Math.min(previous[column] + 1, row[column - 1] + 1, previous[column - 1] + changed);
    }
    previous = row;
  }

  return previous[other.length] <= 2;
};

/**
 * One word in two spellings ("Adaptive" and "Adaptative", "Carbon" and "Carbone"): long ones, the same start. Or a
 * word and its plural ("pneu" and "pneus", "chapeau" and "chapeaux"). Both start alike, which settles most pairs of
 * words at their first letter: pairing compares millions of them.
 */
const alike = (one: string, other: string) => {
  if (one === other) return true;
  if (one[0] !== other[0] || one[1] !== other[1] || one[2] !== other[2]) return false;
  const [shorter, longer] = one.length <= other.length ? [one, other] : [other, one];
  if (shorter.length < 3 || !/^[a-z]+$/.test(one) || !/^[a-z]+$/.test(other)) return false;
  if (longer === `${shorter}s` || longer === `${shorter}x`) return true;

  return 6 <= shorter.length && nearlySpelled(one, other);
};

/** Words that say nothing of the item ("de", "pour"), and Colisée's own "+ 2 more". */
const FILLERS = new Set(
  [
    'a',
    'and',
    'au',
    'aux',
    'avec',
    'de',
    'des',
    'du',
    'en',
    'et',
    'for',
    'la',
    'le',
    'les',
    'of',
    'pour',
    'sur',
    'the',
  ].concat(['un', 'une', 'with']),
);

/** What names an item in a title: its words, fillers and bare numbers (sizes, counts) left out. */
const namingWordsOf = byTitle((title): readonly string[] =>
  [...wordsOf(itemName(title))].filter(word => 2 <= word.length && !FILLERS.has(word) && !/^\d+$/.test(word)),
);

/**
 * A title's model marks: letters then digits (r1, m8100, tx16s, m6d) and numbers of three digits or more (a set:
 * 75094). Sizes and units start with their digits (700x28, 500w): no model.
 */
const marksOf = byTitle((title): readonly string[] =>
  [...joinedWordsOf(title)].filter(word => /^[a-z]+\d/.test(word) || /^\d{3,}$/.test(word)),
);

/**
 * A purchase that may be the sale's item, for you to say: two of the sale's naming words or more, a spelling or a
 * plural aside, among the purchase's first words, and at least 60% of the shorter title's ("Casquette Marque" and
 * "Gapette casquette cycling cap Marque"); the shop the purchase came from counts as one of its words ("Kettlebell
 * Decathlon 16 kg" bought at Decathlon). Or two words and the same model code (tx16s), or three and the same model
 * mark (m6d, set 9496), however long the purchase's title. Never when both name models and no model is the same (set
 * 75094 and set 75387, pedals M8100 and M520). How sure: the words shared, then their share of the shorter title, or 0
 * when not at all.
 */
const mayResell = (sale: Order, purchase: Order): number => {
  const words = namingWordsOf(sale.title);
  const opening = namingWordsOf(purchase.title).slice(0, words.length + 3);
  const named = words.filter(word => opening.some(other => alike(word, other))).length;
  const shop = wordsOf(purchase.shop ?? purchase.site);
  const shared = named + words.filter(word => shop.has(word) && !opening.some(other => alike(word, other))).length;
  const share = shared / Math.max(1, Math.min(words.length, opening.length));
  // Or the same model code (tx16s): one item named two ways ("MKII", "Mark 2 ... MK ii"), or in two languages.
  const sameCode = [...codesOf(sale.title)].some(code => codesOf(purchase.title).has(code));
  // Or the same model mark with no code's shape (m6d, 9496): the shop's long title says far more than the resale's.
  const [sold, bought] = [marksOf(sale.title), marksOf(purchase.title)];
  const sameMark = sold.some(mark => bought.includes(mark));
  if (!((2 <= shared && 0.6 <= share) || (2 <= named && sameCode) || (3 <= named && sameMark))) return 0;
  if (0 < sold.length && 0 < bought.length && !sameMark) return 0;

  return shared + share;
};

/**
 * A sale and the purchase it resells: the same item (by its title), bought before it was sold. In a purchase of several
 * items, `item` is the one it resells, and `cost` its price when the shop gave one (else the whole order's). Cost and
 * gain in euro cents. An unsure one (`sure` false) waits for you to say whether it is the same item, and counts nowhere
 * until you do.
 */
export type Flip = {sale: Order; purchase: Order; item?: OrderItem; cost: number; gain: number; sure: boolean};

/**
 * Your flips, by the key of each of their two orders. First the pairs you said are the same item (`order.pairs`), then
 * each sale (cancelled ones left out) takes the latest purchase of the same item before it that no earlier sale took
 * (`resells`): titles must share two words or more, so "Lampe" alone pairs with nothing, and neither does a bundle.
 * Then each sale still alone takes the likeliest purchase left that may be its item (`mayResell`), as an unsure flip.
 * A pair you said is not the same item never comes back. A purchase of several items stands as each of them, each
 * item resold once; one with no price of its own pairs only unsure (its cost would be the whole order's) unless the
 * order is named after it, and a sale
 * for under a fifth of an item's price is not offered as that item. The purchase's row shows its first flip. Prices
 * are in euros (`euros`); fees and postage are not in them.
 */
export const flipsOf = (orders: Order[], euros: (order: Order) => number | undefined): Map<string, Flip> => {
  const counted = orders.filter(
    order =>
      'cancelled' !== order.stage && order.createdAt && undefined !== euros(order) && !BUNDLE.test(order.title.trim()),
  );
  const when = (order: Order) => order.createdAt ?? '';
  const purchases = counted
    .filter(order => 'purchase' === order.side)
    .sort((one, other) => when(one).localeCompare(when(other)));
  const sales = counted
    .filter(order => 'sale' === order.side)
    .sort((one, other) => when(one).localeCompare(when(other)));
  const flips = new Map<string, Flip>();
  // A purchase as each of its items (the rules read titles: the item's name stands as one), each taken by one sale.
  type Candidate = {purchase: Order; as: Order; item?: OrderItem; id: string};
  const candidatesOf = (purchase: Order): Candidate[] =>
    purchase.items
      ? purchase.items.map((item, index) => ({
          purchase,
          as: {...purchase, title: item.name},
          item,
          id: `${purchase.key}#${index}`,
        }))
      : [{purchase, as: purchase, id: purchase.key}];
  // Every item of every purchase, oldest purchase first, made once for all the sales.
  const everyItem = purchases.flatMap(candidatesOf);
  const taken = new Set<string>();
  // An item's own price, in euros as its order's, or the whole order's when the shop gave none.
  const ownPrice = ({purchase, item}: Candidate) => !item || (undefined !== item.price && Boolean(purchase.price));
  // The item the order is named after pairs as surely as the order did before it kept its items.
  const named = ({purchase, item}: Candidate) => item?.name === itemName(purchase.title);
  const costOf = (candidate: Candidate) => {
    const whole = euros(candidate.purchase) ?? 0;
    const {item, purchase} = candidate;

    return item && ownPrice(candidate) ? Math.round((whole * (item.price ?? 0)) / (purchase.price ?? 1)) : whole;
  };
  // `said`: you said they are the same item, so it is sure whatever its price.
  const pair = (sale: Order, candidate: Candidate, sure: boolean, said = false) => {
    const cost = costOf(candidate);
    const {purchase, item} = candidate;
    const flip = {
      sale,
      purchase,
      ...(item ? {item} : {}),
      cost,
      gain: (euros(sale) ?? 0) - cost,
      sure: said || (sure && (ownPrice(candidate) || named(candidate))),
    };
    taken.add(candidate.id);
    flips.set(sale.key, flip);
    if (!flips.has(purchase.key)) flips.set(purchase.key, flip);
  };
  const free = (sale: Order) => (candidate: Candidate) =>
    !taken.has(candidate.id) && when(candidate.purchase) < when(sale) && false !== sale.pairs?.[candidate.purchase.key];
  // In an order of several, a sale for under a fifth of an item's own price is another thing of it (its bag, a part).
  const plausible = (sale: Order) => (candidate: Candidate) =>
    !candidate.item || !ownPrice(candidate) || (euros(sale) ?? 0) >= 0.2 * costOf(candidate);
  // The item likeliest to be what a sale resells, by the share of its words the sale names.
  const likeliestOf = (sale: Order, candidates: Candidate[]) =>
    candidates
      .filter(plausible(sale))
      .map(candidate => ({candidate, share: mayResell(sale, candidate.as)}))
      .filter(({share}) => 0 < share)
      .reduce<{candidate: Candidate; share: number} | undefined>(
        (best, entry) => (!best || best.share <= entry.share ? entry : best),
        undefined,
      )?.candidate;
  for (const sale of sales) {
    const said = purchases.find(order => true === sale.pairs?.[order.key]);
    if (!said) continue;
    const candidates = candidatesOf(said).filter(candidate => !taken.has(candidate.id));
    // On the item it most likely is, or the whole order when none names it.
    const chosen = candidates.find(candidate => resells(sale, candidate.as)) ?? likeliestOf(sale, candidates);
    pair(sale, chosen ?? {purchase: said, as: said, id: said.key}, true, true);
  }
  for (const sale of sales.filter(order => !flips.has(order.key))) {
    const candidate = everyItem
      .filter(free(sale))
      .filter(({as}) => resells(sale, as))
      .at(-1);
    if (candidate) pair(sale, candidate, true);
  }
  for (const sale of sales.filter(order => !flips.has(order.key))) {
    const candidate = likeliestOf(sale, everyItem.filter(free(sale)));
    if (candidate) pair(sale, candidate, false);
  }

  return flips;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A day named with no year ("11 Dec") after a step, as a date: in the step's year, or the next one when it would fall
 * before the step (a step on 30 Dec that says "Send by 2 Jan").
 */
export const dayAfter = (named: string, step: string): string | undefined => {
  const match = named.match(/(\d{1,2}) ([A-Z][a-z]{2})/);
  const month = match ? MONTHS.indexOf(match[2]) : -1;
  if (!match || month < 0) return undefined;
  const from = new Date(step);
  let date = new Date(Date.UTC(from.getUTCFullYear(), month, Number(match[1]), 12));
  if (date.getTime() < from.getTime() - 24 * 3600 * 1000) {
    date = new Date(Date.UTC(from.getUTCFullYear() + 1, month, Number(match[1]), 12));
  }

  return date.toISOString();
};

/**
 * Steps in time order with a run of the same step at the same place told once: a carrier scans a parcel again and again
 * at one depot ("On its way, Aschaffenburg" four times in two hours). The run keeps its latest, when it was last seen.
 */
export const foldRepeats = <Kind extends Step>(steps: readonly Kind[]): Kind[] =>
  steps.filter((step, index) => {
    const next = steps[index + 1];

    return !next || next.label !== step.label || (next.detail ?? '') !== (step.detail ?? '');
  });

/** What an open order asks of you: a sale to send (by the day the site gives), or a purchase to collect (since when). */
export type Due = {order: Order; action: 'send' | 'collect'; by?: string; since?: string};

export const dueOf = (order: Order, steps: readonly Step[]): Due | undefined => {
  if ('sale' === order.side && 'paid' === order.stage) {
    const said = [...steps].reverse().find(step => step.detail?.startsWith('Send by '));

    return {order, action: 'send', by: said?.detail ? dayAfter(said.detail, said.at) : undefined};
  }
  if ('purchase' === order.side && 'pickup' === order.stage) {
    return {order, action: 'collect', since: steps.at(-1)?.at ?? order.updatedAt};
  }

  return undefined;
};

/** The orders that need you, the most pressing first: those with a day to send by, soonest first, then the rest. */
export const duesOf = (orders: Order[], stepsOf: (order: Order) => readonly Step[]): Due[] =>
  orders
    .flatMap(order => {
      const due = dueOf(order, stepsOf(order));

      return due ? [due] : [];
    })
    .sort(
      (one, other) =>
        (one.by ?? '9999').localeCompare(other.by ?? '9999') || (one.since ?? '').localeCompare(other.since ?? ''),
    );

/** Whether an order matches what you typed: every word in its title, person, tracking number, carrier, shop or id. */
export const matches = (order: Order, query: string): boolean => {
  const words = [...wordsOf(query)];
  if (0 === words.length) return true;
  const haystack = [...wordsOf([order.title, order.person, order.carrier, order.shop, order.key].join(' '))];
  const number = order.trackingNumber?.replace(/\s+/g, '').toLowerCase() ?? '';

  return words.every(word => number.includes(word) || haystack.some(entry => entry.startsWith(word)));
};
