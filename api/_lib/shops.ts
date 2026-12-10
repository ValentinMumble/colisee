// The shops you buy from: Amazon, Cdiscount, AliExpress, Banggood, Decathlon, Darty, Fnac, IKEA, Materiel.net and
// Matériel Vélo. Each one's saved
// order pages read into facts, like the sites' readers in orders.ts: purchases only, in English, keyed by the shop's
// order number. Pure: no DOM, no Node.

import type {Capture, Fact, Site, Stage, Step} from './orders.js';

type Json = Record<string, any>;

const ONE_DAY = 24 * 60 * 60 * 1000;

/**
 * Shops leave orders open long after they are over (a 2022 parcel still "shipped"): a delivered order counts as done a
 * week on, anything else not cancelled two months on.
 */
const settle = (stage: Stage, at: string | undefined): Stage => {
  const age = at ? Date.now() - Date.parse(at) : 0;
  if ('delivered' === stage && age > 7 * ONE_DAY) return 'done';
  if ('done' !== stage && 'cancelled' !== stage && age > 60 * ONE_DAY) return 'done';

  return stage;
};

const cents = (amount: unknown): number | undefined => {
  const value = 'string' === typeof amount ? Number(amount) : amount;

  return 'number' === typeof value && Number.isFinite(value) ? Math.round(value * 100) : undefined;
};

/** A price as a shop prints it, "40,70€", "€16.24", "US$1.79" or "1 234,56 €": in cents, with its currency. */
const moneyOf = (text: string | undefined): {price?: number; currency?: string} => {
  const number = text?.replace(/[\s\u00a0\u202f]/g, '').match(/\d[\d.,]*/)?.[0];
  if (!text || !number) return {};
  const decimals = number.match(/[.,](\d{1,2})$/);
  const whole = (decimals ? number.slice(0, -decimals[0].length) : number).replace(/\D/g, '');
  const currency = text.includes('$') ? 'USD' : text.includes('£') ? 'GBP' : 'EUR';

  return {price: Number(whole) * 100 + Number((decimals?.[1] ?? '0').padEnd(2, '0')), currency};
};

/** A price with its cents in a superscript, "522€ TTC<sup>90</sup>" (Materiel.net): in cents. */
const supPrice = (html: string | undefined): number | undefined => {
  const euros = html?.match(/(\d[\d\s\u00a0\u202f.]*)€/)?.[1];
  if (!euros) return undefined;

  return Number(euros.replace(/\D/g, '')) * 100 + Number(html?.match(/<sup[^>]*>\s*(\d{1,2})\s*<\/sup>/)?.[1] ?? 0);
};

/** "11/25/2025 12:14:24", month first, as "2025-11-25T12:14:24". */
const monthFirst = (text: string | null | undefined): string | undefined => {
  const match = text?.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/);
  const two = (part: string) => part.padStart(2, '0');

  return match ? `${match[3]}-${two(match[1])}-${two(match[2])}T${two(match[4])}:${match[5]}:${match[6]}` : undefined;
};

/** "18/11/2026" as "2026-11-18". */
const slashDate = (text: string | undefined): string | undefined => {
  const match = text?.match(/(\d{2})\/(\d{2})\/(\d{4})/);

  return match ? `${match[3]}-${match[2]}-${match[1]}` : undefined;
};

const FRENCH_MONTHS = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];

/** "2 mars 2026" or "12 déc. 2025" as "2026-03-02". */
const frenchDate = (text: string | undefined): string | undefined => {
  const match = text?.toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)\.?\s+(\d{4})/);
  const month = match ? FRENCH_MONTHS.findIndex(name => match[2].startsWith(name)) : -1;

  return match && 0 <= month
    ? `${match[3]}-${String(month + 1).padStart(2, '0')}-${match[1].padStart(2, '0')}`
    : undefined;
};

/** "18 Nov", for a step's note. */
const shortDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'Europe/Paris'});

/** The first item's name, and how many more the order holds. */
const titleOf = (names: string[], count = names.length): string | undefined =>
  names[0] && (1 < count ? `${names[0]} + ${count - 1} more` : names[0]);

const decode = (text: string): string =>
  text
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');

const textOf = (html: string | undefined): string =>
  decode((html ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** An order's stage from a shop's own words (French or English). */
const stageOf = (status: string): Stage => {
  if (/annul|cancel|refund|rembours|suspend/i.test(status)) return 'cancelled';
  if (/termin|complet|finish|clos/i.test(status)) return 'done';
  if (/r[ée]cup[ée]r|re[çc]u|livr[ée]|deliver|receiv/i.test(status)) return 'delivered';
  if (/retrait|pick.?up|disponible/i.test(status)) return 'pickup';
  if (/exp[ée]di[ée]|shipped|transit|en route|attente de r[ée]ception/i.test(status)) return 'shipped';

  return 'paid';
};

const purchase = (site: Site, fact: Omit<Fact, 'site' | 'side'> & {stage: Stage}): Fact => ({
  site,
  side: 'purchase',
  currency: 'EUR',
  ...fact,
  stage: settle(fact.stage, fact.updatedAt ?? fact.createdAt),
});

/** Cdiscount: a year of orders, as its history page's year filter loads them. */
const readCdiscount = (body: Json): Fact[] =>
  (body.SaleFolders ?? []).map((folder: Json) => {
    const createdAt: string = folder.CreationDate;
    const stage =
      'DLV' === folder.Status
        ? 'delivered'
        : 'SHI' === folder.Status
          ? 'shipped'
          : stageOf(folder.OrderStatusDisplay ?? '');
    const timeline: Step[] = [{at: createdAt, label: 'Paid'}];
    if (('shipped' === stage || 'delivered' === stage) && folder.ShippingDate) {
      const expected = folder.DeliveryDateBegin && folder.DeliveryDateEnd;
      timeline.push({
        at: folder.ShippingDate,
        label: 'Shipped',
        ...(expected && 'shipped' === stage
          ? {detail: `Expected ${shortDay(folder.DeliveryDateBegin)} to ${shortDay(folder.DeliveryDateEnd)}`}
          : {}),
      });
    }
    const deliveredAt = 'delivered' === stage ? (folder.LastDeliveryDate ?? folder.DeliveryDateEnd) : undefined;
    if (deliveredAt) timeline.push({at: deliveredAt, label: 'Delivered'});

    return purchase('cdiscount', {
      id: folder.OrderNumber,
      title: titleOf([folder.ProductName], 1 + (folder.OtherProductsCount ?? 0)),
      photo: folder.ProductImageUrl,
      price: cents(folder.ProductAmount),
      createdAt,
      updatedAt: deliveredAt,
      stage,
      timeline,
      url: `https://clients.cdiscount.com/DisplayOrderTrackingByScopusId/${folder.OrderNumber}.html`,
    });
  });

/** AliExpress: ten orders per load of its orders page (`pc_om_list_order_<id>` blocks). */
const readAliexpress = (body: Json): Fact[] =>
  Object.entries((body.data?.data ?? {}) as Json)
    .filter(([key]) => key.startsWith('pc_om_list_order_'))
    .map(([, block]) => {
      const order: Json = block.fields ?? {};
      const lines: Json[] = order.orderLines ?? [];
      // "42,14€|42|14": the order's total. Orders before 2019 give none, only each line's price, in US dollars.
      const amountOf = (info: unknown): number | undefined => {
        const [, whole, fraction] = String(info ?? '').split('|');

        return whole ? Number(whole.replace(/\D/g, '')) * 100 + Number(fraction || 0) : undefined;
      };
      const linesTotal = lines.reduce(
        (sum, line) => sum + (amountOf(line.formatPriceInfo) ?? 0) * (line.quantity ?? 1),
        0,
      );
      const createdAt = frenchDate(order.orderDateText);
      const stage = stageOf(order.statusText ?? '');

      return purchase('aliexpress', {
        id: order.orderId,
        title: titleOf(
          lines.map(line => line.itemTitle),
          order.orderLineSize ?? lines.length,
        ),
        photo: lines[0]?.itemImgUrl,
        price: amountOf(order.formatPriceInfo) ?? (linesTotal || undefined),
        currency: order.currencyCode ?? lines[0]?.currencyCode ?? 'EUR',
        person: order.storeName,
        createdAt,
        stage,
        timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
        url: order.orderDetailUrl,
      });
    })
    .filter(fact => fact.id);

/** Decathlon: nine purchases a page, online orders and receipts from its stores alike. */
const DECATHLON_STAGES: Record<string, Stage> = {
  Finished: 'done',
  Delivered: 'delivered',
  Shipped: 'shipped',
  Canceled: 'cancelled',
  Cancelled: 'cancelled',
  Suspended: 'cancelled',
};

const readDecathlon = (body: Json): Fact[] =>
  (body.items ?? []).map((item: Json) => {
    const products: Json[] = item.orderProducts ?? [];
    const createdAt = String(item.orderDate ?? '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2') || undefined;

    return purchase('decathlon', {
      id: item.orderNumber,
      // A store receipt can list a returned item with no name.
      title: titleOf(products.map(product => product.productName).filter(Boolean), products.length),
      photo: products[0]?.productMedia,
      price: cents(item.orderTotalPrice),
      currency: item.orderCurrencyCode ?? 'EUR',
      person: item.isStoreOrder ? 'a Decathlon store' : undefined,
      createdAt,
      stage: DECATHLON_STAGES[item.orderStatus] ?? stageOf(item.orderStatus ?? ''),
      timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
      url: 'https://www.decathlon.fr/account/myPurchase',
    });
  });

/** Darty: its orders, each in groups by seller (Darty itself, or marketplace sellers). */
const readDarty = (body: Json): Fact[] =>
  (body.orders ?? []).map((order: Json) => {
    const groups: Json[] = order.orderLinesGrouped ?? [];
    const lines = groups.flatMap(group => group.orderLines ?? []);
    const names = lines.map(line => [line.product?.brand, line.product?.productRef].filter(Boolean).join(' '));
    const state = groups[0]?.groupState?.label ?? lines[0]?.orderState?.label ?? '';
    const createdAt = slashDate(order.date);
    const shippedAt = slashDate(lines[0]?.shippedDate);
    const timeline: Step[] = createdAt ? [{at: createdAt, label: 'Paid'}] : [];
    if (shippedAt) timeline.push({at: shippedAt, label: 'Shipped'});
    const deliveredAt = slashDate(groups[0]?.groupState?.additionalLabel ?? lines[0]?.orderState?.additionalLabel);
    if (deliveredAt) timeline.push({at: deliveredAt, label: 'Delivered'});
    const sellers = [...new Set(groups.map(group => group.sellerName).filter(Boolean))];

    return purchase('darty', {
      id: order.orderNumber,
      title: titleOf(names),
      photo: lines.find(line => line.product?.pictures?.length)?.product.pictures.at(-1)?.imagePath,
      price: cents((order.totalProductsPrice ?? 0) + (order.totalShippingCosts ?? 0)),
      person: order.marketPlace ? sellers.join(', ') : 'Darty',
      createdAt,
      updatedAt: deliveredAt,
      stage: order.cancelled ? 'cancelled' : stageOf(state),
      timeline,
      url: 'https://www.darty.com/espace_client/mes-commandes',
    });
  });

/** Fnac's statuses (an order's, a parcel's) as stages; one not listed is read from its words. */
const FNAC_STAGES: Record<string, Stage> = {
  ORDER_RECEIVED: 'paid',
  SHIPPED: 'shipped',
  DELIVERED: 'delivered',
  RECEIVED_BY_CUSTOMER: 'delivered',
  COLLECTED_IN_STORE: 'delivered',
  ORDER_COLLECTED_IN_STORE: 'delivered',
  COLLECTED_IN_DELIVERY_POINT: 'delivered',
  CANCELLED: 'cancelled',
  REFUNDED: 'cancelled',
  ORDER_REFUNDED: 'cancelled',
  TOTALLY_PROCESSED_IN_RETURN_INCIDENT: 'cancelled',
};

/** How far each stage goes, to find an order's least advanced parcel. */
const REACH: Stage[] = ['ongoing', 'paid', 'shipped', 'pickup', 'delivered', 'done'];

const fnacStage = (status: unknown): Stage => {
  const code = String(status ?? '');
  if (FNAC_STAGES[code]) return FNAC_STAGES[code];
  if (/AVAILABLE|READY|TO_COLLECT|WAITING_FOR_(PICKUP|COLLECT)/.test(code)) return 'pickup';

  return stageOf(code.toLowerCase().replace(/_/g, ' '));
};

/** Fnac's ways to send a parcel, by name; the store pick-ups have none. */
const FNAC_CARRIERS: Record<string, string> = {
  COLISSIMO_FRANCE: 'Colissimo',
  CHRONOPOST: 'Chronopost',
  RELAIS_COLIS: 'Relais Colis',
  LIVRAISON_SUIVI: 'Tracked post',
  LIVRAISON_RECOMMANDEE: 'Registered post',
};

/**
 * Fnac: your orders as its "Mes commandes" page loads them (`/customercareapi/fr-fr/accounts/<you>/orders?page=1`, 25
 * a page): each with its parcels, their status and dates, and their articles with pictures. An order stands where its
 * least advanced parcel does (all of them cancelled or refunded: cancelled). Totals are in euros.
 */
const readFnac = (body: Json): Fact[] =>
  (body.items ?? []).map((order: Json) => {
    const parcels: Json[] = order.parcels ?? [];
    const articles: Json[] = parcels.flatMap(parcel => parcel.articles ?? []);
    const stages = parcels.map(parcel => fnacStage(parcel.status));
    const live = stages.filter(stage => 'cancelled' !== stage);
    const stage =
      0 === stages.length
        ? fnacStage(order.status)
        : 0 === live.length
          ? 'cancelled'
          : live.reduce((least, next) => (REACH.indexOf(next) < REACH.indexOf(least) ? next : least));
    const shippedAt = parcels
      .map(parcel => parcel.effectiveShippingDate)
      .filter(Boolean)
      .sort()[0];
    const deliveredAt = parcels
      .map(parcel => parcel.deliveryDate)
      .filter(Boolean)
      .sort()
      .at(-1);
    const timeline: Step[] = order.orderDate ? [{at: order.orderDate, label: 'Paid'}] : [];
    if (shippedAt) timeline.push({at: shippedAt, label: 'Shipped'});
    if (deliveredAt && 'delivered' === stage) timeline.push({at: deliveredAt, label: 'Delivered'});
    const carrier = parcels.map(parcel => FNAC_CARRIERS[parcel.shippingMethod]).find(Boolean);

    return purchase('fnac', {
      id: String(order.reference),
      // Fnac writes "An album --  A band" (and "A mouse -- " with no maker): "An album, A band".
      title: titleOf(
        articles
          .map(article =>
            String(article.label ?? '')
              .replace(/\s*--\s*$/, '')
              .replace(/\s*--\s*/g, ', ')
              .replace(/\s+/g, ' ')
              .trim(),
          )
          .filter(Boolean),
      ),
      photo: articles.find(article => article.largePictureUrl ?? article.smallPictureUrl)?.largePictureUrl,
      price: cents(order.amounts?.orderTotal),
      person: order.sellerName ?? 'Fnac',
      createdAt: order.orderDate,
      updatedAt: deliveredAt ?? shippedAt,
      stage,
      carrier,
      timeline,
      url: 'https://secure.fnac.com/account/order',
    });
  });

/**
 * IKEA: its purchases page lists each one as a link whose label says it all: "Date d’achat- 18/11/2026 mercredi,
 * Commande récupérée, 94,93 €, Cliquez & emportez, HELMER, caisson… . IKEA 365+, poêle…".
 */
const readIkea = (html: string): Fact[] =>
  html
    .split('<li id="purchase-')
    .slice(1)
    .map(chunk => {
      const id = chunk.match(/^(\d+)/)?.[1];
      const label = decode(chunk.match(/aria-label="([^"]*)"/)?.[1] ?? '');
      const status = textOf(chunk.match(/historyitem-description-0"[^>]*>([\s\S]*?)<\/p>/)?.[1]);
      const priceText = textOf(chunk.match(/historyitem-description-1"[^>]*>([\s\S]*?)<\/p>/)?.[1]);
      const kind = textOf(chunk.match(/badge__label">([\s\S]*?)<\/span>/)?.[1]);
      const items =
        kind && label.includes(`${kind}, `) ? label.slice(label.indexOf(`${kind}, `) + kind.length + 2) : '';
      const names = items
        .split(/\.\s+/)
        .map(item => item.replace(/\.$/, '').trim())
        .filter(Boolean);
      const createdAt = slashDate(label);

      return purchase('ikea', {
        id,
        title: titleOf(names),
        photo: chunk.match(/<img[^>]+src="([^"]+)"/)?.[1],
        price: moneyOf(priceText).price,
        createdAt,
        stage: stageOf(status),
        timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
        url: `https://www.ikea.com/fr/fr/purchases/${id}/`,
      });
    })
    .filter(fact => fact.id && fact.title);

/** Banggood: its orders page, one block per order; the payment column says where it stands ("Refunded"). */
const readBanggood = (html: string): Fact[] =>
  html
    .split('<li id="order-list')
    .slice(1)
    // An order Banggood split in two is listed too, holding both halves' items: skip it, its halves are counted.
    .filter(chunk => !chunk.includes('has been split'))
    .map(chunk => {
      const id = chunk.match(/^(\d+)/)?.[1];
      const createdAt = chunk
        .match(/class="date">[\s\S]*?<em>\s*([\d-]+)\s+([\d:]+)/)
        ?.slice(1)
        .join('T');
      const names = [...chunk.matchAll(/<span class="img"[\s\S]*?<a[^>]+title="([^"]+)"/g)].map(match =>
        decode(match[1]),
      );
      const image = chunk.match(/<img[^>]+(?:data-src|src)="([^"]+)"/)?.[1];
      const status = textOf(chunk.match(/class="payment-text[^"]*">\s*<em>([\s\S]*?)<\/em>/)?.[1]);

      return purchase('banggood', {
        id,
        title: titleOf(names),
        photo: image,
        ...moneyOf(textOf(chunk.match(/<li class="amount">([\s\S]*?)<\/li>/)?.[1])),
        createdAt,
        stage: stageOf(status),
        timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
        url: `https://www.banggood.com/index.php?com=account&t=ordersDetail&ordersId=${id}`,
      });
    })
    .filter(fact => fact.id && fact.title);

const ENGLISH_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * "22 December 2025" or "22 décembre 2025" as "2025-12-22". A day with no year ("Delivered 5 December") takes `year`,
 * or the next one when it would come before `after`.
 */
const dayOf = (text: string | undefined, after?: string): string | undefined => {
  const match = text?.toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)\.?(?:\s+(\d{4}))?/);
  if (!match) return undefined;
  let month = ENGLISH_MONTHS.findIndex(name => match[2].startsWith(name));
  if (month < 0) month = FRENCH_MONTHS.findIndex(name => match[2].startsWith(name));
  if (month < 0) return undefined;
  const pad = (value: number | string) => String(value).padStart(2, '0');
  let year = Number(match[3] ?? after?.slice(0, 4));
  if (!year) return undefined;
  let day = `${year}-${pad(month + 1)}-${pad(match[1])}`;
  if (!match[3] && after && day < after.slice(0, 10)) day = `${++year}-${pad(month + 1)}-${pad(match[1])}`;

  return day;
};

/**
 * Amazon: a year of orders, ten a page, one card each. A card has a status line per parcel ("Delivered 5 December",
 * "Cancelled", "Return complete", "Return received" for a parcel sent back and refunded); none on an order long over.
 */
const readAmazon = (host: string, html: string): Fact[] =>
  html
    .split('class="order-card js-order-card"')
    .slice(1)
    .map(chunk => {
      const card = chunk.replace(/<script[\s\S]*?<\/script>/g, '');
      const header = (label: string) =>
        textOf(
          card.match(
            new RegExp(
              `a-text-caps">\\s*(?:${label})\\s*</span>\\s*</div>\\s*<div class="a-row">\\s*<span[^>]*>([^<]+)<`,
            ),
          )?.[1],
        );
      const id = textOf(card.match(/yohtmlc-order-id">[\s\S]*?<span[^>]*dir="ltr"[^>]*>([^<]+)</)?.[1]);
      const createdAt = dayOf(header('Order placed|Commande effectuée'));
      const statuses = [...card.matchAll(/delivery-box__primary-text[^"]*">([\s\S]*?)<\/span>/g)]
        .map(match => textOf(match[1]))
        .filter(Boolean);
      const names = [...card.matchAll(/yohtmlc-product-title">\s*<a[^>]*>([\s\S]*?)<\/a>/g)].map(match =>
        textOf(match[1]),
      );
      const tracking = card.match(/href="([^"]*(?:ship-track|progress-tracker)[^"]*)"/)?.[1];

      let stage: Stage = 'done';
      let deliveredAt: string | undefined;
      if (
        0 < statuses.length &&
        statuses.every(status =>
          /cancel|annul|return (complete|received)|retour (termin|reçu)|refund|rembours/i.test(status),
        )
      ) {
        stage = 'cancelled';
      } else if (
        statuses.some(status =>
          /arriving|dispatched|shipped|on the way|out for delivery|expédi|en cours|arrivée/i.test(status),
        )
      ) {
        stage = 'shipped';
      } else if (statuses.some(status => /delivered|livré/i.test(status))) {
        stage = 'delivered';
        deliveredAt = dayOf(
          statuses.find(status => /delivered|livré/i.test(status)),
          createdAt,
        );
      } else if (statuses.some(status => /ordered|preparing|not yet|préparation|commandé/i.test(status))) {
        stage = 'paid';
      }
      const timeline: Step[] = createdAt ? [{at: createdAt, label: 'Paid'}] : [];
      if (deliveredAt) timeline.push({at: deliveredAt, label: 'Delivered'});
      else if ('cancelled' === stage && createdAt) timeline.push({at: createdAt, label: statuses[0]});

      return purchase('amazon', {
        id,
        title: titleOf(names),
        photo: card.match(/class="product-image">[\s\S]*?<img[^>]+src="([^"]+)"/)?.[1],
        ...moneyOf(header('Total')),
        createdAt,
        updatedAt: deliveredAt,
        stage,
        trackingUrl: tracking ? new URL(decode(tracking), `https://${host}`).href : undefined,
        timeline,
        url: `https://${host}/your-orders/order-details?orderID=${id}`,
      });
    })
    .filter(fact => fact.id && fact.title);

const isObject = (value: unknown): value is Json => 'object' === typeof value && null !== value;

/** A table's body rows, each as its cells: their attributes (a theme's `data-label`) and inner HTML. */
const rowsOf = (table: string): {attributes: string; html: string}[][] =>
  [...(table.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1] ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(row =>
    [...row[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map(cell => ({attributes: cell[1], html: cell[2]})),
  );

/** The table that starts at an element's id (`id="order-history"`), or holds it. */
const tableAt = (html: string, id: string): string => {
  const at = html.indexOf(`id="${id}"`);
  if (0 > at) return '';
  const start = html.lastIndexOf('<table', at) > html.lastIndexOf('</table>', at) ? html.lastIndexOf('<table', at) : at;

  return html.slice(start).match(/^[\s\S]*?<\/table>/)?.[0] ?? '';
};

const MATERIEL_NET_ORDERS = 'https://secure.materiel.net/Account';

/** A Materiel.net order row's cell, by its name (`historic-cell--price`). */
const historicCell = (row: string, name: string): string | undefined =>
  row.match(new RegExp(`historic-cell--${name}[^"]*"[^>]*>([\\s\\S]*?)</div>`))?.[1];

/**
 * Materiel.net's order rows (its "Mes commandes" page, and the rows it loads for a year): number, seller, price, date
 * and status, but not the items, which load with each order's details. Keyed by the inner order id its "Détails" link
 * carries, which the details are asked with.
 */
const readMaterielNetRows = (html: string): Fact[] =>
  html
    .split('historic__head')
    .slice(1)
    .map(row => {
      const link = decode(row.match(/href="([^"]*orderId=[^"]*)"/)?.[1] ?? '');
      const query = new URLSearchParams(link.split('?')[1] ?? '');
      const number = textOf(historicCell(row, 'ref')).replace(/^N[º°o]\s*/i, '');
      const seller = textOf(historicCell(row, 'seller'))
        .replace(/vendue? par\s*:?/i, '')
        .trim();
      const [status, tracking] = (historicCell(row, 'track') ?? '').split(/<div[^>]+class="tracking/);
      const trackingUrl = tracking?.match(/href="(https?:[^"]+)"/)?.[1];

      return purchase('materielnet', {
        id: query.get('orderId') ?? (number || undefined),
        untitled: number && `Order ${number}`,
        person: seller || 'Materiel.net',
        price: supPrice(historicCell(row, 'price')),
        createdAt: monthFirst(query.get('orderDate')) ?? slashDate(textOf(historicCell(row, 'date'))),
        stage: stageOf(textOf(status)),
        trackingUrl: trackingUrl && decode(trackingUrl),
        url: MATERIEL_NET_ORDERS,
      });
    })
    .filter(fact => fact.id);

/**
 * One Materiel.net order's details, loaded when its "Détails" opens: the items (name, picture, "Produit retourné" under
 * one sent back) and the total. An order whose items all went back counts as cancelled.
 */
const readMaterielNetOrder = (url: URL, html: string): Fact[] => {
  const id = url.searchParams.get('orderId');
  const names = [...html.matchAll(/order-cell--designation[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/g)]
    .map(match => textOf(match[1]))
    .filter(Boolean);
  if (!id || 0 === names.length) return [];
  const picture = html.match(/order-cell--pic[^>]*>[\s\S]*?<img[^>]+?(?:data-src|src)="(https?:[^"]+)"/)?.[1];
  const returned = (html.match(/Produit retourn/gi) ?? []).length;

  return [
    purchase('materielnet', {
      id,
      title: titleOf(names),
      // The list's 80px picture; the shop's image server has the same at 300px.
      photo: picture && decode(picture).replace(/\/r\d+\//, '/r300/'),
      price: supPrice(html.match(/order-cell--total[^>]*>([\s\S]*?)<\/div>/)?.[1]),
      createdAt: monthFirst(url.searchParams.get('orderDate')),
      stage: returned >= names.length ? 'cancelled' : 'paid',
      url: MATERIEL_NET_ORDERS,
    }),
  ];
};

/** A PrestaShop order status, in English (its default French and English names). */
const PRESTASHOP_STATUSES: [RegExp, string][] = [
  [/paiement accept|payment accept/i, 'Payment accepted'],
  [/attente|awaiting/i, 'Awaiting payment'],
  [/pr[ée]paration|processing/i, 'Being prepared'],
  [/exp[ée]di[ée]|shipped/i, 'Shipped'],
  [/livr[ée]|delivered/i, 'Delivered'],
  [/rembours|refund/i, 'Refunded'],
  [/annul|cancel/i, 'Cancelled'],
];

/**
 * A PrestaShop shop's order page (`?controller=order-detail&id_order=<n>`), whatever its theme: the steps in its
 * `#order-history` table (newest first), the items in `#order-products`, the total on its `line-total` row, and the
 * carrier and tracking number in the table headed "Numéro de suivi". The shop's name is its `og:site_name`.
 */
const readPrestaShop = (url: URL, html: string, site: Site): Fact[] => {
  const orderId = url.searchParams.get('id_order');
  if (!orderId) return [];
  const host = url.hostname.replace(/^www\./, '');
  const name = decode(html.match(/<meta[^>]+property="og:site_name"[^>]+content="([^"]+)"/)?.[1] ?? '') || host;
  const timeline: Step[] = rowsOf(tableAt(html, 'order-history'))
    .reverse()
    .flatMap(([date, status]) => {
      const at = slashDate(textOf(date?.html));
      const said = textOf(status?.html).replace(/^-\s*/, '');

      return at && said ? [{at, label: PRESTASHOP_STATUSES.find(([pattern]) => pattern.test(said))?.[1] ?? said}] : [];
    })
    .sort((one, other) => one.at.localeCompare(other.at));
  const products = tableAt(html, 'order-products');
  const names = rowsOf(products).flatMap(cells => {
    const named = cells.find(cell => /data-label="(produit|product)"/i.test(cell.attributes));
    const text = textOf(
      named?.html ?? cells.map(cell => cell.html.match(/<strong[^>]*>([\s\S]*?)<\/strong>/)?.[1]).find(Boolean),
    );

    // "Mug - Couleur : Bleu": the item, without its options.
    return text ? [text.replace(/\s+-\s+[^-:]+:\s*.+$/, '')] : [];
  });
  const totalRow = products.match(/<tr[^>]*line-total[^>]*>([\s\S]*?)<\/tr>/)?.[1] ?? '';
  const total = [...totalRow.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].at(-1)?.[1];
  const shipping = (html.match(/<table[\s\S]*?<\/table>/g) ?? []).find(table =>
    /num[ée]ro de suivi|tracking/i.test(textOf(table.match(/<thead[\s\S]*?<\/thead>/)?.[0])),
  );
  const [shipped] = shipping ? rowsOf(shipping) : [];
  const tracking = shipped?.at(-1)?.html;
  const trackingLink = tracking?.match(/href="([^"]+)"/)?.[1];
  const trackingNumber = textOf(tracking).replace(/^-$/, '');
  const carrier = textOf(shipped?.[1]?.html).replace(/\.$/, '');
  const latest = timeline.at(-1);
  const stage = latest ? stageOf(latest.label) : 'paid';
  const due = slashDate(html.match(/Livraison pr[ée]vue le\s*(\d{2}\/\d{2}\/\d{4})/)?.[1]);
  if (latest && due && 'shipped' === stage) latest.detail = `Due ${shortDay(due)}`;
  return [
    purchase(site, {
      id: prestaShopId(site, url, orderId),
      shop: 'shop' === site ? name : undefined,
      title: titleOf(names),
      // The first item's picture, which the extension looks up on the shop when it saves the page (none on it).
      photo: decode(html.match(/<meta name="colisee:photo" content="([^"]+)"/)?.[1] ?? '') || undefined,
      ...moneyOf(textOf(total)),
      createdAt: slashDate(textOf(html.slice(html.indexOf('id="order-infos"')).slice(0, 2000))) ?? timeline[0]?.at,
      updatedAt: latest?.at,
      stage,
      carrier: carrier || undefined,
      trackingNumber: trackingNumber || undefined,
      trackingUrl: trackingLink && decode(trackingLink),
      timeline,
      url: prestaShopPage(url),
    }),
  ].filter(fact => fact.title);
};

/** A PrestaShop order's id: its number, with the shop's address for one under "Other shops". */
const prestaShopId = (site: Site, url: URL, orderId: string): string =>
  'shop' === site ? `${url.hostname.replace(/^www\./, '')}/${orderId}` : orderId;

/** A PrestaShop order page's own address: its controller and order number, nothing else from the query. */
const prestaShopPage = (link: URL): string => {
  const page = new URL(link.origin + link.pathname);
  for (const key of ['controller', 'id_order']) {
    const value = link.searchParams.get(key);
    if (value) page.searchParams.set(key, value);
  }

  return page.href;
};

/** A PrestaShop status as English, and the stage it means. */
const prestaShopStatus = (said: string): {label: string; stage: Stage} => {
  const label = PRESTASHOP_STATUSES.find(([pattern]) => pattern.test(said))?.[1] ?? said;

  return {label, stage: label ? stageOf(label) : 'paid'};
};

/**
 * An order card in a PrestaShop theme that draws your orders as cards (`c-history__item`, Matériel Vélo's): reference,
 * date, total and status, each item's picture with its full name in the alt text ("+2" on the last one for the items
 * not pictured), and "Suivre la commande", the carrier's tracking page.
 */
const readPrestaShopCard = (url: URL, card: string, site: Site): Fact | undefined => {
  const link = decode(card.match(/href="([^"]*controller=order-detail[^"]*)"/)?.[1] ?? '');
  const orderLink = link ? new URL(link, url) : undefined;
  const orderId = orderLink?.searchParams.get('id_order');
  if (!orderLink || !orderId) return undefined;
  const after = (label: string) =>
    textOf(card.match(new RegExp(`${label}\\s*</span>\\s*<span[^>]*>([\\s\\S]*?)</span>`, 'i'))?.[1]);
  // Only the card's own picture boxes: the last card runs on to the end of the page, footer pictures included.
  const pictures = [
    ...card.matchAll(/class="c-history__img"[^>]*>\s*<a[^>]*>\s*<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/g),
  ];
  // "Pneu vélo course Continental Grand Prix 5000 (Coloris : noir - Dimension : 700x30)": the item, without its options.
  const names = pictures.map(match => decode(match[2]).replace(/\s*\([^()]*:[^()]*\)\s*$/, '')).filter(Boolean);
  const more = Number(card.match(/c-history__img--watermark[^>]*>\s*\+(\d+)/)?.[1] ?? 0);
  const tracking = card.match(/<a[^>]+href="(https?:[^"]+)"[^>]*>\s*Suivre la commande/i)?.[1];
  const trackingUrl = tracking && decode(tracking);
  const reference = after('Référence commande');

  return purchase(site, {
    id: prestaShopId(site, url, orderId),
    title: titleOf(names, names.length + more),
    untitled: reference && `Order ${reference}`,
    photo: pictures[0] && decode(pictures[0][1]),
    ...moneyOf(after('Montant total')),
    createdAt: slashDate(after('Date')),
    stage: prestaShopStatus(textOf(card.match(/c-history__data-status[^>]*>([\s\S]*?)<\/span>/)?.[1])).stage,
    trackingUrl,
    trackingNumber: trackingUrl?.match(/(\d{10,})(?!.*\d{10,})/)?.[1],
    url: prestaShopPage(orderLink),
  });
};

/**
 * A PrestaShop shop's order list (`historique-des-commandes`, `?controller=history`): one table row per order (or one
 * card, in a theme that draws them so), with its reference, date, total, status and a link to the order's page, which
 * names the items.
 */
const readPrestaShopHistory = (url: URL, html: string, site: Site): Fact[] => {
  if (html.includes('c-history__item')) {
    return html
      .split(/<div[^>]+class="c-history__item"/)
      .slice(1)
      .flatMap(card => readPrestaShopCard(url, card, site) ?? []);
  }
  const seen = new Set<string>();

  return (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).flatMap(row => {
    const link = decode(row.match(/href="([^"]*[?&](?:amp;)?id_order=\d+[^"]*)"/)?.[1] ?? '');
    const orderLink = link ? new URL(link, url) : undefined;
    const orderId = orderLink?.searchParams.get('id_order');
    if (!orderLink || !orderId || seen.has(orderId)) return [];
    seen.add(orderId);
    const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(match => match[1]);
    const reference = textOf(cells[0]);
    const said = textOf(row.match(/<span[^>]+class="[^"]*label[^"]*"[^>]*>([\s\S]*?)<\/span>/)?.[1]);

    return [
      purchase(site, {
        id: prestaShopId(site, url, orderId),
        untitled: reference && `Order ${reference}`,
        ...moneyOf(cells.map(textOf).find(text => /\d\s*€|€\s*\d/.test(text))),
        createdAt: slashDate(textOf(row)),
        stage: prestaShopStatus(said).stage,
        url: prestaShopPage(orderLink),
      }),
    ];
  });
};

/** Any page of a PrestaShop shop: an order's page, or the list of your orders. */
const readPrestaShopPage = (url: URL, html: string, site: Site): Fact[] => {
  if (!/var prestashop\s*=/.test(html)) return [];
  if (url.searchParams.has('id_order')) return readPrestaShop(url, html, site);

  return readPrestaShopHistory(url, html, site);
};

/**
 * An order page from a shop Colisée has no site for, saved with the extension's "Save this order". Read by the shop
 * software it runs on (PrestaShop so far); a page none of them reads gives nothing, and stays in captures/shop/ for a
 * reader.
 */
const readAnyShop = (url: URL, html: string): Fact[] => readPrestaShopPage(url, html, 'shop');

/** What one saved shop page says about orders; undefined for a page that is not a shop's. */
export function readShop(capture: Capture): Fact[] | undefined {
  const url = new URL(capture.url);
  const path = url.pathname;
  const {body} = capture;
  switch (capture.site) {
    case 'cdiscount':
      return isObject(body) && path.startsWith('/order/history/filter/') ? readCdiscount(body) : [];
    case 'aliexpress':
      return isObject(body) && path.includes('mtop.aliexpress.trade.buyer.order.list') ? readAliexpress(body) : [];
    case 'decathlon':
      return isObject(body) && path.endsWith('/web-engage/ajax/myPurchase') ? readDecathlon(body) : [];
    case 'darty':
      return isObject(body) && path.endsWith('/care/api/orders/v1/orders') ? readDarty(body) : [];
    case 'ikea':
      return 'string' === typeof body && /\/purchases\/?$/.test(path) ? readIkea(body) : [];
    case 'banggood':
      return 'string' === typeof body && 'ordersList' === url.searchParams.get('t') ? readBanggood(body) : [];
    case 'amazon':
      return 'string' === typeof body && /your-orders\/orders|order-history/.test(path)
        ? readAmazon(url.hostname, body)
        : [];
    case 'fnac':
      return isObject(body) && /\/customercareapi\/[^/]+\/accounts\/[^/]+\/orders$/.test(path) ? readFnac(body) : [];
    case 'materielnet':
      if ('string' !== typeof body) return [];
      return path.endsWith('/PartialCompletedOrderContent')
        ? readMaterielNetOrder(url, body)
        : readMaterielNetRows(body);
    case 'materielvelo':
      return 'string' === typeof body ? readPrestaShopPage(url, body, 'materielvelo') : [];
    case 'shop':
      return 'string' === typeof body ? readAnyShop(url, body) : [];
    default:
      return undefined;
  }
}
