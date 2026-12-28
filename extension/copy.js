// Two things on an ad's page: the price of an ad on your wishlist, or of one that is something you want
// (wish-match.js), goes to Colisée (at the end), and one of your own ads can be copied to the other site.
//
// Copies one of your ads to the other site. On your own ad on Vinted or Leboncoin (the page shows "Modifier
// l'annonce"), a button opens the other site's new ad form in a new tab, and this script there fills in the title,
// description, price and photos as each field appears (Leboncoin asks for them over several steps). You pick the
// category, condition and the rest, and publish it yourself: nothing is ever sent or published from here.
//
// The ad is read from the page itself: Leboncoin's page data (__NEXT_DATA__), Vinted's structured data (JSON-LD) and
// its page payload for the photos. After moving between pages without a reload, the page's own copy is of the first
// page, so the ad's page is fetched once more. background.js downloads the photos (as JPEG) and keeps the ad for the
// form's tab.
(() => {
  const connected = () => {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  };
  if (!connected() || window !== window.top) return;

  const SITE = location.hostname.endsWith('vinted.fr') ? 'vinted' : 'leboncoin';
  const OTHER = {
    vinted: {name: 'Leboncoin', form: 'https://www.leboncoin.fr/deposer-une-annonce'},
    leboncoin: {name: 'Vinted', form: 'https://www.vinted.fr/items/new'},
  }[SITE];
  const NAMES = {vinted: 'Vinted', leboncoin: 'Leboncoin'};
  const AD_PATH = {vinted: /^\/items\/(\d+)/, leboncoin: /^\/ad\/[^/]+\/(\d+)/}[SITE];
  const FORM_PATH = {vinted: /^\/items\/new/, leboncoin: /^\/deposer-une-annonce/}[SITE];
  /** How many photos each site takes. */
  const MAX_PHOTOS = {vinted: 20, leboncoin: 10}[SITE];
  /** How long the form keeps being filled as its steps appear. */
  const FILL_FOR_MS = 20 * 60 * 1000;

  const ask = async message => {
    if (!connected()) return null;
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      return null;
    }
  };

  // A small panel in the page's corner, out of the page's styles.
  const panel = (() => {
    let host = null;
    let box = null;
    const STYLE = `
      .box { font: 13px/1.4 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; color: #f4f4f2;
        background: #0b0b0b; border-left: 4px solid #f4f4f2; padding: 10px 12px; max-width: 300px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3); }
      .title { font-weight: 800; letter-spacing: -0.01em; }
      .text { margin-top: 4px; color: #c9c9c5; }
      button { margin-top: 8px; font: inherit; font-weight: 700; color: #0b0b0b; background: #f4f4f2; border: 0;
        border-radius: 0; padding: 7px 12px; cursor: pointer; }
      button:disabled { opacity: 0.6; cursor: default; }
      .close { position: absolute; top: 4px; right: 8px; margin: 0; padding: 0 4px; color: #8c8c88;
        background: none; font-weight: 400; }`;

    const ensure = () => {
      if (host?.isConnected) return;
      host = document.createElement('div');
      host.style.cssText = 'position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;';
      const shadow = host.attachShadow({mode: 'closed'});
      const style = document.createElement('style');
      style.textContent = STYLE;
      box = document.createElement('div');
      box.className = 'box';
      box.style.position = 'relative';
      shadow.append(style, box);
      (document.body ?? document.documentElement).append(host);
    };

    const element = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;

      return node;
    };

    return {
      show({title, text, action, onAction, onClose, closable = true}) {
        ensure();
        const parts = [element('div', 'title', title)];
        if (text) parts.push(element('div', 'text', text));
        if (action) {
          const button = element('button', '', action);
          button.type = 'button';
          button.addEventListener('click', () => onAction(button));
          parts.push(button);
        }
        if (closable) {
          const close = element('button', 'close', '×');
          close.type = 'button';
          close.title = 'Hide';
          close.addEventListener('click', () => {
            panel.hide();
            onClose?.();
          });
          parts.push(close);
        }
        box.replaceChildren(...parts);
      },
      hide() {
        host?.remove();
        host = null;
      },
    };
  })();

  // ---- Reading the ad --------------------------------------------------------------------------------------------

  const isOwnAd = () =>
    [...document.querySelectorAll('button, a')].some(element => /modifier l[’']annonce/i.test(element.textContent));

  const fetchPage = async () => (await fetch(location.href, {credentials: 'include'})).text();

  /** Leboncoin: the ad from the page data (`props.pageProps.ad`). */
  const leboncoinAdOf = html => {
    const text =
      html === null
        ? document.getElementById('__NEXT_DATA__')?.textContent
        : html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    try {
      return JSON.parse(text ?? 'null')?.props?.pageProps?.ad ?? null;
    } catch {
      return null;
    }
  };

  const readLeboncoin = async id => {
    let ad = leboncoinAdOf(null);
    if (String(ad?.list_id) !== id) ad = leboncoinAdOf(await fetchPage());
    if (!ad) return null;
    const attribute = key => ad.attributes?.find(entry => entry.key === key)?.value_label;

    return {
      title: ad.subject,
      description: ad.body,
      price: ad.price_cents ?? (Array.isArray(ad.price) ? ad.price[0] * 100 : undefined),
      photos: ad.images?.urls_large ?? ad.images?.urls ?? [],
      condition: attribute('condition'),
      details: [ad.body, ...(ad.attributes ?? []).map(entry => entry.value_label)].join(' '),
      gone: 'string' === typeof ad.status && 'active' !== ad.status,
    };
  };

  /** Vinted: the page payload (`self.__next_f.push([1, "..."])` scripts), as one text. */
  const flightOf = scripts =>
    scripts
      .filter(text => text.startsWith('self.__next_f.push('))
      .map(text => {
        try {
          const value = JSON.parse(text.slice('self.__next_f.push('.length, text.lastIndexOf(')')));

          return 'string' === typeof value[1] ? value[1] : '';
        } catch {
          return '';
        }
      })
      .join('');

  /** The JSON object or array starting at `start` in `text`. */
  const balancedAt = (text, start) => {
    let depth = 0;
    for (let index = start; index < text.length; index++) {
      const char = text[index];
      if ('"' === char) {
        index++;
        while (index < text.length && '"' !== text[index]) index += '\\' === text[index] ? 2 : 1;
        continue;
      }
      if ('[' === char || '{' === char) depth++;
      else if (']' === char || '}' === char) {
        depth--;
        if (0 === depth) return text.slice(start, index + 1);
      }
    }

    return null;
  };

  /** Vinted's item object (title and photos), found by its id followed by its seller. */
  const vintedItemOf = (payload, id) => {
    const at = payload.indexOf(`"id":${id},"seller_id"`);
    if (at < 0) return null;
    try {
      return JSON.parse(balancedAt(payload, payload.lastIndexOf('{', at)) ?? 'null');
    } catch {
      return null;
    }
  };

  const productOf = jsonTexts =>
    jsonTexts
      .map(text => {
        try {
          return JSON.parse(text);
        } catch {
          return null;
        }
      })
      .find(entry => 'Product' === entry?.['@type']) ?? null;

  const readVinted = async id => {
    let scripts = [...document.scripts].map(script => script.textContent);
    let item = vintedItemOf(flightOf(scripts), id);
    let product = productOf(
      [...document.querySelectorAll('script[type="application/ld+json"]')].map(script => script.textContent),
    );
    if (!item || !String(product?.offers?.url ?? '').includes(id)) {
      const html = await fetchPage();
      scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
      item = vintedItemOf(flightOf(scripts), id) ?? item;
      product =
        productOf(
          [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]),
        ) ?? product;
    }
    if (!item && !product) return null;
    const image = product?.image;

    return {
      title: item?.title ?? product?.name,
      description: product?.description,
      brand: product?.brand?.name,
      details: [product?.description, product?.color, document.querySelector('[itemprop="size"]')?.textContent].join(
        ' ',
      ),
      price: undefined !== product?.offers?.price ? Math.round(Number(product.offers.price) * 100) : undefined,
      photos:
        item?.photos?.map(photo => photo.full_size_url ?? photo.url).filter(Boolean) ?? (image ? [image].flat() : []),
      gone: true === item?.is_closed || /(OutOfStock|SoldOut)$/.test(String(product?.offers?.availability ?? '')),
    };
  };

  const copy = async button => {
    const id = location.pathname.match(AD_PATH)?.[1];
    button.disabled = true;
    button.textContent = 'Reading the ad…';
    try {
      const ad = await ('vinted' === SITE ? readVinted(id) : readLeboncoin(id));
      if (!ad?.title) throw new Error('No ad found');
      button.textContent = 'Opening…';
      const answer = await ask({type: 'copy-ad', ad: {...ad, from: SITE, url: location.href}, form: OTHER.form});
      if (!answer?.ok) throw new Error('Not opened');
      panel.show({
        title: `Copied to ${OTHER.name}`,
        text: `${OTHER.name}'s new ad form opened in a new tab, filled in from this ad.`,
      });
    } catch {
      panel.show({
        title: "Couldn't copy this ad",
        text: 'Reload the page and try again.',
        action: `Copy to ${OTHER.name}`,
        onAction: copy,
      });
    }
  };

  // ---- Filling the form ------------------------------------------------------------------------------------------

  /** Sets a field's value so the page's own code (React) sees it as typed. */
  const setValue = (field, value) => {
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', {bubbles: true}));
    field.dispatchEvent(new Event('change', {bubbles: true}));
  };

  /** A price in cents as the forms take it: "20", or "20,50". */
  const priceText = cents => (0 === cents % 100 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ','));

  const FIELDS = {
    vinted: {
      title: '#title, input[name="title"]',
      description: '#description, textarea[name="description"]',
      price: '#price, input[name="price"]',
      photos: 'input[data-testid="add-photos-input"], input[type="file"][name="photos"]',
    },
    leboncoin: {
      title: 'input[name="subject"]',
      description: 'textarea[name="body"]',
      price: 'input[name="price"]',
      photos: 'input[type="file"]',
    },
  }[SITE];

  const fileOf = (dataUrl, name) => {
    const [head, base64] = dataUrl.split(',');
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));

    return new File([bytes], name, {type: head.match(/data:([^;]+)/)?.[1] ?? 'image/jpeg'});
  };

  const fill = async ad => {
    const filled = new WeakSet();
    const done = new Set();
    let photos = null;
    let photosAdded = false;
    const started = Date.now();
    const summary = () => {
      const parts = ['title', 'description', 'price'].filter(key => done.has(key));
      if (photosAdded) parts.push(`${photos.length} ${1 === photos.length ? 'photo' : 'photos'}`);

      return parts;
    };
    const report = () =>
      panel.show({
        title: `Colisée: from your ${NAMES[ad.from]} ad`,
        text: `${summary().length ? `Filled: ${summary().join(', ')}.` : 'Filling as the form asks.'} Pick the category${ad.condition ? ` (it was "${ad.condition}")` : ''} and the rest, check everything, then publish.`,
      });
    report();

    const fillText = (key, value) => {
      if (undefined === value || null === value || '' === value) return;
      const field = document.querySelector(FIELDS[key]);
      if (!field || filled.has(field) || field.value) return;
      filled.add(field);
      setValue(field, String(value));
      done.add(key);
      report();
    };

    const tick = async () => {
      fillText('title', ad.title);
      fillText('description', ad.description);
      if (undefined !== ad.price) fillText('price', priceText(ad.price));
      const input = document.querySelector(FIELDS.photos);
      if (input && !photosAdded && ad.photos?.length) {
        photosAdded = true;
        photos ??= (await ask({type: 'copy-photos', urls: ad.photos.slice(0, MAX_PHOTOS)}))?.photos ?? [];
        if (0 < photos.length) {
          const transfer = new DataTransfer();
          photos.forEach((photo, index) => transfer.items.add(fileOf(photo, `photo-${index + 1}.jpg`)));
          input.files = transfer.files;
          input.dispatchEvent(new Event('input', {bubbles: true}));
          input.dispatchEvent(new Event('change', {bubbles: true}));
        }
        report();
      }
      if (Date.now() - started < FILL_FOR_MS) setTimeout(tick, 700);
    };
    void tick();
  };

  // ---- Which page this is ----------------------------------------------------------------------------------------

  if (FORM_PATH.test(location.pathname)) {
    void (async () => {
      const answer = await ask({type: 'copy-take'});
      if (answer?.ad) await fill(answer.ad);
    })();

    return;
  }

  /** The page's own parts are drawn by then: its title, and the button that tells one of your own ads. */
  const DRAWN_AFTER_MS = 1500;
  /** The ad the panel about your wishlist is shown for. */
  let foundFor = null;

  const adIdNow = () => location.pathname.match(AD_PATH)?.[1] ?? null;

  /**
   * Whether an ad is something you want (wish-match.js). Sure: it goes on the list with its price, and a panel says so,
   * with Undo. Likely: the panel asks. Otherwise nothing of the ad leaves the page. Its title and text as shown are tried first,
   * so only an ad that may be one is read whole.
   */
  const findWish = async (id, wishes) => {
    const ad = `${SITE}:${id}`;
    const wanted = wishes.filter(wish => !wish.refused?.includes(ad));
    if (0 === wanted.length) return;
    await new Promise(resolve => setTimeout(resolve, DRAWN_AFTER_MS));
    if (adIdNow() !== id || isOwnAd()) return;
    const brand = document.querySelector('[data-testid="item-attributes-brand"]')?.textContent ?? '';
    const shown = document.querySelector('h1')?.textContent || document.title;
    const text = document.querySelector('[itemprop="description"], [data-qa-id*="description"]')?.textContent;
    if (!coliseeWishMatch(wanted, {title: `${shown} ${brand}`, details: text})) return;
    const read = await ('vinted' === SITE ? readVinted(id) : readLeboncoin(id)).catch(() => null);
    if (!read?.price || read.gone || adIdNow() !== id) return;
    const match = coliseeWishMatch(wanted, {...read, title: `${read.title} ${read.brand ?? ''}`});
    if (!match) return;

    const {wish} = match;
    const url = location.origin + location.pathname;
    const tell = async change =>
      true ===
      (await ask({type: 'wish-found', url, wish: {price: read.price, photo: read.photos?.[0], ...change}}))?.ok;
    const refuse = () => tell({not: wish.id});
    const price = `${priceText(read.price)} €`;
    const say = message => {
      if (adIdNow() !== id) return;
      foundFor = id;
      panel.show(message);
    };
    const added = () =>
      say({
        title: 'Added to your wishlist',
        text: `${wish.title}: ${price} here.`,
        action: 'Undo',
        onAction: async button => {
          button.disabled = true;
          if (await refuse()) panel.hide();
          else button.disabled = false;
        },
      });
    if (match.sure) {
      if (await tell({found: wish.id})) added();
      return;
    }
    say({
      title: 'Is this on your wishlist?',
      text: `It looks like ${wish.title}. Add this ad to it, at ${price}?`,
      action: 'Add it',
      onAction: async button => {
        button.disabled = true;
        if (await tell({found: wish.id})) added();
        else say({title: "Couldn't add it", text: 'Colisée did not answer, or this item has too many links.'});
      },
      onClose: () => void refuse(),
    });
  };

  /**
   * An ad on your wishlist: its price, its first photo and whether it is sold go to Colisée. Colisée is asked first
   * whether it is on the list (background.js). Another ad is compared, here in the page, with what you want.
   */
  const noteWished = async id => {
    const answer = await ask({type: 'wish-ask', ad: `${SITE}:${id}`});
    if (true !== answer?.wanted) return findWish(id, answer?.wishes ?? []);
    try {
      const ad = await ('vinted' === SITE ? readVinted(id) : readLeboncoin(id));
      if (!ad || (undefined === ad.price && !ad.gone)) return;
      await ask({type: 'wish-seen', id, wish: {price: ad.price, photo: ad.photos?.[0], gone: ad.gone}});
    } catch {
      // The page could not be read: its price stays as it was.
    }
  };

  // The sites move between pages without reloading: look again whenever the address or the page changes.
  let shownFor = null;
  let notedFor = null;
  const check = () => {
    const id = adIdNow();
    if (foundFor && foundFor !== id) {
      panel.hide();
      foundFor = null;
    }
    if (id && notedFor !== id) void noteWished(id);
    notedFor = id;
    if (!id) {
      if (shownFor) panel.hide();
      shownFor = null;
      return;
    }
    if (shownFor === id || !isOwnAd()) return;
    shownFor = id;
    panel.show({
      title: 'Colisée',
      text: `Copy this ad to ${OTHER.name}: its new ad form opens filled in, and you publish it yourself.`,
      action: `Copy to ${OTHER.name}`,
      onAction: copy,
    });
  };
  setInterval(check, 1000);
  check();
})();
