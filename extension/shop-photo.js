// A PrestaShop order page's first item picture, which the page does not show: the shop's own search, asked from the
// order's page (PrestaShop answers in JSON, each product with its cover picture), and the first result's picture; null
// when there is no item or no answer. Used by the popup's "Save this order" (run in the page it saves) and by
// page-hook.js on the PrestaShop shops it knows (Matériel Vélo), each defining it where it runs.

globalThis.coliseeShopPhoto = async () => {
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
