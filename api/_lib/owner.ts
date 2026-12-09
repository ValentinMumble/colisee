import {createHash, timingSafeEqual} from 'node:crypto';
import {bearerToken} from './http.js';

const sameSecret = (given: string | null, expected: string | undefined) => {
  if (!expected || !given) return false;
  // Hashing first gives both sides the same length, which timingSafeEqual needs.
  const digest = (value: string) => createHash('sha256').update(value).digest();

  return timingSafeEqual(digest(given), digest(expected));
};

/**
 * True when the request carries the owner's key (OWNER_KEY) as a bearer token: Colisée holds one person's orders. On
 * `npm run dev` (local-api.ts) the only visitor is this Mac, so every request is the owner's.
 */
export function isOwner(request: Request) {
  if (process.env.COLISEE_LOCAL) return true;

  return sameSecret(bearerToken(request), process.env.OWNER_KEY);
}
