// Whether an ad you opened on Vinted or Leboncoin (copy.js) is something on your wishlist, told on this Mac from the
// ad's title and text, so no ad leaves the page unless it is. "sure": its price goes on the list by itself. "likely": you are
// asked. Anything else: nothing. The app tells your purchases the same way (src/bought.ts), so this file goes to Vercel.
//
// Tested in api/_test/wish-match.test.ts.
globalThis.coliseeWishMatch = (() => {
  const listOf = words => new Set(words.split(' '));
  /** Words that say nothing of what a thing is. */
  const EMPTY = listOf('a an and au aux avec by da de del des di du en et for la le les of ou par sur the un une with');
  /** What kind of thing it is: sellers often leave these out, so one missing leaves a doubt, no more. */
  const KINDS = listOf(
    'amp ampli amplifier bike cadre cafetiere casque chair chaise deco decoration enceinte frame front helmet jersey ' +
      'lamp lampe maillot mini puzzle rack rear roue roues set speaker suit table tee tshirt velo wheel wheels wheelset',
  );
  /** Sizes and colours: may be told by the ad's text or its size and colour fields, in French or English. */
  const SIZES = listOf('xxs xs s m l xl xxl xxxl 2xl 3xl');
  const COLOURS = [
    'black noir noire',
    'white blanc blanche',
    'blue bleu bleue',
    'navy marine',
    'red rouge',
    'green vert verte',
    'yellow jaune',
    'grey gray gris grise',
    'pink rose',
    'brown marron brun',
    'beige',
    'orange',
    'purple violet violette',
    'silver argent argente',
    'gold dore doree or',
  ].map(line => line.split(' '));
  /** In an ad's title but not in yours: a part for it, a broken one, a copy, or someone looking for one. */
  const DOUBTS = listOf(
    'adaptateur affiche ampoule batterie boite boitier box bulb cable carton casse cassee chargeur cherche compatible ' +
      'coque coussinet coussinets couvercle coussin cover earpads echange etui filtre filtres filter filters for housse hs ' +
      'imitation joint joints manual manuel notice pads panne parts piece pieces pour poster recherche replica reparer ' +
      'replacement spare sticker stickers style support type verre visiere visor',
  );
  /** Under this share of the price you expect, it is rather a part, or a doubt. */
  const TOO_CHEAP = 0.25;

  const plain = text =>
    String(text ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/\u00ad/g, '')
      .replace(/œ/g, 'oe')
      // A puzzle's size, not spare parts.
      .replace(/\b\d+ ?(pieces?|pcs)\b/g, ' ')
      .replace(/\b\p{L}['’]|['’]s\b/gu, ' ')
      // "K.O." is one word, "EP-35" too; "42|49" is two.
      .replace(/\b(\p{L})\.(?=\p{L}\b)/gu, '$1')
      .replace(/(\p{L})-(?=\d)/gu, '$1');
  const wordsOf = text => plain(text).match(/[\p{L}\d]+/gu) ?? [];

  /** Whether a word is there, also written apart ("XLS 300" for "XLS300"), but never inside a longer number. */
  const holds = words => {
    const each = new Set(words);
    const together = words.join('');

    return word => {
      if (each.has(word)) return true;
      if (word.length < 4 || !/\d/.test(word)) return false;

      return new RegExp(`${/^\d/.test(word) ? '(?<!\\d)' : ''}${word}(?!\\d)`).test(together);
    };
  };

  const isVariant = word => SIZES.has(word) || COLOURS.some(names => names.includes(word));
  const alike = word => COLOURS.find(names => names.includes(word)) ?? [word];

  /** This many words more may stand between those of the name, and before it for the text to open with it. */
  const APART = 2;
  /** A doubt this close before the name is about it: "housse pour ...". */
  const JUST_BEFORE = 4;

  /**
   * A title can be as plain as "Headphones", and the text name the thing: the words of the wish all together there. Sure
   * when the text opens with them; further down, it may be about something else the seller has.
   */
  const judgeText = (wish, words, text, isDoubt) => {
    if (words.length < 2) return null;
    for (let start = 0; start < text.length; start++) {
      const holdsWord = holds(text.slice(start, start + words.length + APART));
      if (!words.every(word => (isVariant(word) ? alike(word) : [word]).some(holdsWord))) continue;
      // The last start that still holds them all is where the name begins.
      const next = holds(text.slice(start + 1, start + 1 + words.length + APART));
      if (words.every(word => (isVariant(word) ? alike(word) : [word]).some(next))) continue;
      if (text.slice(Math.max(0, start - JUST_BEFORE), start).some(isDoubt)) return null;

      return {wish, sure: start <= APART, found: words.length};
    }

    return null;
  };

  /** One wish ({title, near: the price expected, in cents}) against an ad ({title, details, price}). */
  const judge = (wish, ad) => {
    const words = [...new Set(wordsOf(wish.title))].filter(word => !EMPTY.has(word));
    const titleWords = wordsOf(ad.title);
    const inTitle = holds(titleWords);
    const inDetails = holds(wordsOf(ad.details));
    const isThere = word =>
      inTitle(word) || (isVariant(word) && alike(word).some(name => inTitle(name) || inDetails(name)));
    const found = words.filter(isThere);
    // The words that make it that thing and no other: neither its kind, its size or colour, nor two letters alone.
    const telling = words.filter(word => !KINDS.has(word) && !isVariant(word) && (3 <= word.length || /\d/.test(word)));
    const told = telling.filter(isThere);
    const numbers = telling.filter(word => /\d/.test(word));
    const isIt =
      0 < telling.length &&
      (told.length === telling.length ||
        (0 < numbers.length && numbers.every(isThere) && 0.6 <= told.length / telling.length));
    const isDoubt = word => DOUBTS.has(word) && !words.includes(word);
    const doubtful = titleWords.some(isDoubt);
    const cheap = undefined !== wish.near && ad.price < wish.near * TOO_CHEAP;
    const inText = doubtful || cheap ? null : judgeText(wish, words, wordsOf(ad.details), isDoubt);
    if (inText?.sure || !isIt || found.length < Math.min(2, words.length)) return inText;

    if (doubtful && cheap) return null;
    const isSure = found.length === words.length && 2 <= words.length && !doubtful && !cheap;

    return {wish, sure: isSure, found: found.length};
  };

  /** The wish an ad is for, if any: {wish, sure}. With two that fit as well, neither is sure. */
  return (wishes, ad) => {
    const fits = wishes
      .map(wish => judge(wish, ad))
      .filter(Boolean)
      .sort((one, other) => Number(other.sure) - Number(one.sure) || other.found - one.found);
    const [best, next] = fits;
    if (!best) return null;

    return {wish: best.wish, sure: best.sure && !(next?.sure && next.found === best.found)};
  };
})();
