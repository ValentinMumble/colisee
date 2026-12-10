// An order page's first item picture, which the page does not show; null when there is no item or no answer. On
// WooCommerce, the item links to its product page, whose og:image is its picture. On PrestaShop, the shop's own search,
// asked from the order's page (it answers in JSON, each product with its cover picture), and the first result's
// picture. Used by the popup's "Save this order" (run in the page it saves) and by page-hook.js on the shops it knows
// (Matériel Vélo, Helidigital, Origin Hobbies), each defining it where it runs.

globalThis.coliseeShopPhoto = async () => {
  const product = document.querySelector('.woocommerce-table--order-details .product-name a[href]');
  if (product) {
    try {
      const response = await fetch(product.href, {signal: AbortSignal.timeout(8000)});
      const page = await response.text();
      const image = page.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/)?.[1];

      return image ? image.replace(/&amp;/g, '&') : null;
    } catch {
      return null;
    }
  }
  const cells = [...(document.querySelector('#order-products tbody tr')?.querySelectorAll('td') ?? [])];
  const cell =
    cells.find(one => /^(produit|product)$/i.test(one.dataset.label ?? '')) ??
    cells.find(one => one.querySelector('strong'));
  const name = (cell?.querySelector('strong') ?? cell)?.textContent
    ?.replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+-\s+[^-:]+:\s*.+$/, '');
  if (!name) return null;
  const search = new URL('/index.php', location.origin);
  const query = {controller: 'search', s: name, ajax: '1', 'from-xhr': '1', resultsPerPage: '1'};
  for (const [key, value] of Object.entries(query)) search.searchParams.set(key, value);
  try {
    const response = await fetch(search, {
      headers: {accept: 'application/json', 'x-requested-with': 'XMLHttpRequest'},
      signal: AbortSignal.timeout(8000),
    });
    const text = await response.text();
    try {
      const cover = JSON.parse(text).products?.[0]?.cover;
      const url = cover?.bySize?.home_default?.url ?? cover?.medium?.url ?? cover?.large?.url ?? cover?.small?.url;
      if (url) return url;
    } catch {
      // A search page in HTML: its first product picture.
    }

    return text.match(/https?:[^"'\s]+-(home|medium|large)_default\/[^"'\s]+\.(jpe?g|png|webp)/)?.[0] ?? null;
  } catch {
    return null;
  }
};

/** The copied page with the picture found for it, in a meta tag the reader looks for. */
globalThis.coliseeWithPhoto = (html, photo) => {
  const meta = `<meta name="colisee:photo" content="${photo.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;

  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, head => head + meta) : meta + html;
};
