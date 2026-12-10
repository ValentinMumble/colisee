import {createHash, timingSafeEqual} from 'node:crypto';
import {bearerToken} from './http.js';

const sameSecret = (given: string | null, expected: string | undefined) => {
  if (!expected || !given) return false;
  // Hashing first gives both sides the same length, which timingSafeEqual needs.
  const digest = (value: string) => createHash('sha256').update(value).digest();

  return timingSafeEqual(digest(given), digest(expected));
};

/** Who may use `npm run dev` with no key: the app itself, the extension, and scripts on this Mac (they send no origin). */
const LOCAL_ORIGIN = /^(https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?|(chrome|safari-web)-extension:\/\/.+)$/;

/**
 * True when the request carries the owner's key (OWNER_KEY) as a bearer token: Colisée holds one person's orders. On
 * `npm run dev` (local-api.ts) the only visitor is this Mac, so a request needs no key there, unless a web page sent it
 * (any page open in a browser could post to it, and it writes to the live store).
 */
export function isOwner(request: Request) {
  if (process.env.COLISEE_LOCAL) {
    const origin = request.headers.get('origin');

    return !origin || LOCAL_ORIGIN.test(origin);
  }

  return sameSecret(bearerToken(request), process.env.OWNER_KEY);
}
