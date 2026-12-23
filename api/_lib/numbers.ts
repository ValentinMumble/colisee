// A tracking number you type or paste on an order: the number in it, its carrier and that carrier's Track page. Used by
// the server to save it and by the app to show what it will save.

/** The carriers you can pick, by the name an order shows. */
export const NUMBER_CARRIERS = [
  'La Poste',
  'Colissimo',
  'Chronopost',
  'Mondial Relay',
  'Vinted Go',
  'GLS',
  'DPD',
  'UPS',
  'DHL',
  'FedEx',
  'Relais Colis',
] as const;
export type NumberCarrier = (typeof NUMBER_CARRIERS)[number];

export const isNumberCarrier = (name: unknown): name is NumberCarrier =>
  NUMBER_CARRIERS.some(carrier => carrier === name);

const LA_POSTE = (code: string) => `https://www.laposte.fr/outils/suivre-vos-envois?code=${code}`;

/** Each carrier's Track page for a number. Relais Colis has none that opens on a parcel. */
const PAGES: Partial<Record<NumberCarrier, (code: string, postcode?: string) => string>> = {
  'La Poste': LA_POSTE,
  Colissimo: LA_POSTE,
  Chronopost: code => `https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=${code}`,
  // No codeMarque (the brand that sent the parcel): with a wrong one the page finds nothing, without it finds them all.
  'Mondial Relay': (code, postcode) =>
    `https://www.mondialrelay.fr/suivi-de-colis?numeroExpedition=${code}&language=FR${postcode ? `&CodePostal=${encodeURIComponent(postcode)}` : ''}`,
  'Vinted Go': code => `https://vintedgo.com/fr/tracking/${code}`,
  GLS: code => `https://moncolis.gls-france.com/fr/${code}`,
  DPD: code => `https://trace.dpd.fr/fr/trace/${code}`,
  UPS: code => `https://www.ups.com/track?loc=fr_FR&tracknum=${code}`,
  DHL: code => `https://www.dhl.com/fr-fr/home/suivi.html?tracking-id=${code}`,
  FedEx: code => `https://www.fedex.com/fedextrack/?trknbr=${code}`,
};

export const pageOfNumber = (carrier: NumberCarrier, number: string, postcode?: string): string | undefined =>
  PAGES[carrier]?.(encodeURIComponent(number), postcode);

/** The postcode a Track link holds (Mondial Relay's). */
export const postcodeIn = (link: string | undefined): string | undefined =>
  link && URL.canParse(link) ? (new URL(link).searchParams.get('CodePostal') ?? undefined) : undefined;

/** The carrier a number's shape tells. One from a foreign post (UA000000000NL) is La Poste's once in France. */
const SHAPES: [RegExp, NumberCarrier][] = [
  [/^1Z[A-Z0-9]{16}$/, 'UPS'],
  [/^X[A-Z]\d{9}[A-Z]{2}$/, 'Chronopost'],
  [/^[A-Z]{2}\d{9}[A-Z]{2}$/, 'La Poste'],
  [/^\d[A-Z]\d{11}$/, 'Colissimo'],
  [/^179\d{13}$/, 'Vinted Go'],
  // Tracked letters: 14 digits, sometimes with a check letter.
  [/^87\d{12}[A-Z]?$/, 'La Poste'],
  [/^\d{14}$/, 'DPD'],
  [/^\d{8}$/, 'Mondial Relay'],
  [/^(?=.*[A-Z])[A-Z0-9]{8}$/, 'GLS'],
];

/** The carrier of a number a shop's mail gives without naming who carries it. */
export const carrierOfNumber = (number: string): NumberCarrier | undefined =>
  SHAPES.find(([shape]) => shape.test(number))?.[1];

const HOSTS: [RegExp, NumberCarrier][] = [
  [/(^|\.)laposte\.fr$/, 'La Poste'],
  [/(^|\.)(chronopost|chronoshop2shop)\.fr$/, 'Chronopost'],
  [/(^|\.)mondialrelay\.(com|fr)$/, 'Mondial Relay'],
  [/(^|\.)vintedgo\.com$/, 'Vinted Go'],
  [/(^|\.)(gls-france\.com|gls-group\.(com|eu))$/, 'GLS'],
  [/(^|\.)dpd\.(fr|com|de)$/, 'DPD'],
  [/(^|\.)ups\.com$/, 'UPS'],
  [/(^|\.)dhl\.(com|de|fr)$/, 'DHL'],
  [/(^|\.)fedex\.com$/, 'FedEx'],
  [/(^|\.)relaiscolis\.com$/, 'Relais Colis'],
];

/** The names links give the number under. */
const NUMBER_FIELDS =
  /^(tn|trk|match|code|exp|shipment|barcode|lt|num\w*|numero\w*|n?colis|track\w*|trknbr|parcel\w*|liste\w*|tracking-id)$/i;

/** Letters and digits, 8 to 35 of them, at least 5 of them digits. */
const asNumber = (text: string): string | undefined => {
  const number = text.replace(/[\s.-]+/g, '').toUpperCase();

  return /^[A-Z0-9]{8,35}$/.test(number) && 5 <= number.replace(/\D/g, '').length ? number : undefined;
};

const linkIn = (text: string): URL | undefined => {
  const link = /^https?:\/\//i.test(text) ? text : /^[\w-]+(\.[\w-]+)+\/\S/.test(text) ? `https://${text}` : '';

  return link && URL.canParse(link) ? new URL(link) : undefined;
};

export type TypedNumber = {number: string; carrier?: NumberCarrier; link?: string};

/** What you typed or pasted: the number (from a link, the one it names), its carrier when known, and the link. */
export const readTypedNumber = (typed: string): TypedNumber | undefined => {
  const text = typed.trim();
  const url = linkIn(text);
  const fields = [...(url?.searchParams ?? [])];
  const named = fields.filter(([name]) => NUMBER_FIELDS.test(name));
  const places = url
    ? [...named.map(([, value]) => value), ...url.pathname.split('/').reverse(), ...fields.map(([, value]) => value)]
    : [text];
  const number = places.map(asNumber).find(found => undefined !== found);
  if (!number) return undefined;
  const carrier = HOSTS.find(([host]) => url && host.test(url.hostname))?.[1] ?? carrierOfNumber(number);

  return {number, ...(carrier ? {carrier} : {}), ...(url ? {link: url.href} : {})};
};

/**
 * What is saved on the order for it. A carrier's own link is kept as it is (it can hold the postcode); a link of anyone
 * else's (a seller's mailing firm) only when the carrier has no page for the number.
 */
export const trackingOf = (
  typed: TypedNumber,
  carrier: NumberCarrier | undefined,
  postcode?: string,
): {trackingNumber: string; carrier?: string; trackingUrl?: string} => {
  const {number, link} = typed;
  const host = link ? new URL(link).hostname : '';
  const isOwnLink = HOSTS.some(([pattern, name]) => name === carrier && pattern.test(host));
  const page = isOwnLink ? link : ((carrier && pageOfNumber(carrier, number, postcode)) ?? link);

  return {trackingNumber: number, ...(carrier ? {carrier} : {}), ...(page ? {trackingUrl: page} : {})};
};
