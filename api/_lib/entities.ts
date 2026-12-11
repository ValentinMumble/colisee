// HTML entities the sites leave in their text: eBay's titles ("Her&#x27;s", "H&eacute;licopt&egrave;re"), Amazon's,
// the shops' pages. Its own module, so eBay's reader (orders/ebay.ts) and the shops' (shops/common.ts) both use it.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  euml: 'ë',
  agrave: 'à',
  acirc: 'â',
  ccedil: 'ç',
  icirc: 'î',
  iuml: 'ï',
  ocirc: 'ô',
  ucirc: 'û',
  ugrave: 'ù',
  deg: '°',
  reg: '®',
  copy: '©',
  trade: '™',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  euro: '€',
  pound: '£',
  dollar: '$',
  times: '×',
};

const decodeOnce = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if ('#x' === name.slice(0, 2).toLowerCase()) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if ('#' === name[0]) return String.fromCodePoint(Number(name.slice(1)));

    return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
  });

/**
 * Text with its entities decoded: numbered (`&#39;`, `&#x27;`) and the named ones above; others are left as they are.
 * Some titles come encoded twice (Amazon's "v&amp;eacute;lo"): decoded again while that changes them, three times at
 * most.
 */
export const decodeEntities = (text: string): string => {
  let decoded = text;
  for (let pass = 0; pass < 3; pass++) {
    const next = decodeOnce(decoded);
    if (next === decoded) break;
    decoded = next;
  }

  return decoded;
};
