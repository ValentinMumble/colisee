// The picture of a code to show at a counter (a pick-up pass, a drop-off QR code): the mail gives only its address.

/** They are under 1 KB; past this it is something else, and not worth keeping on an order. */
const MOST_BYTES = 30_000;
const PATIENCE_MS = 5000;

/**
 * The picture itself, as a `data:` address, so it shows at once on the phone, even with no signal at the locker; or, when
 * its server does not give it, the address as it came. `url` comes from a mail's reader, which only takes known hosts.
 */
export async function codePictureOf(url: string): Promise<string> {
  try {
    const response = await fetch(url, {signal: AbortSignal.timeout(PATIENCE_MS)});
    const type = response.headers.get('content-type')?.match(/^image\/(?:png|jpeg|gif)\b/)?.[0];
    if (!response.ok || !type) return url;
    const bytes = Buffer.from(await response.arrayBuffer());

    return 0 < bytes.length && bytes.length <= MOST_BYTES ? `data:${type};base64,${bytes.toString('base64')}` : url;
  } catch {
    return url;
  }
}
