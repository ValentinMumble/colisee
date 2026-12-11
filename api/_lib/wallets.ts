// Your money waiting on Vinted and Leboncoin: what each site's wallet holds, as its own pages load it.
import {cents, isObject, type Json} from './parse.js';

/** One site's wallet, in euro cents: what you can withdraw now, what is still on its way to it, and when it was read. */
export type Wallet = {available: number; coming: number; at: string};

/** A wallet as a page gives it, before Colisée notes when. */
export type WalletRead = Omit<Wallet, 'at'>;

/**
 * Vinted (api.vinted.fr/ledger/wallet/balance): `main` is what you can withdraw, `escrow` what buyers paid for parcels
 * not yet received. Amounts in euros, as text ("12.5"). Nothing for another currency.
 */
export const readVintedWallet = (body: Json): WalletRead | undefined => {
  const {main, escrow} = body as {main?: Json; escrow?: Json};
  if (!isObject(main) || 'EUR' !== main.currency_code) return undefined;
  const available = cents(main.amount);
  if (undefined === available) return undefined;
  const coming = isObject(escrow) && 'EUR' === escrow.currency_code ? (cents(escrow.amount) ?? 0) : 0;

  return {available, coming};
};

/**
 * Vinted's wallet page (core.vinted.fr/api/v2/wallet/invoices/current): `balance` is what you can withdraw,
 * `pending_balance` what is still held for parcels not yet received. Amounts in euros, as text.
 */
export const readVintedInvoice = (body: Json): WalletRead | undefined => {
  const {balance, pending_balance: pending} = body as {balance?: Json; pending_balance?: Json};
  if (!isObject(balance) || 'EUR' !== balance.currency_code) return undefined;
  const available = cents(balance.amount);
  if (undefined === available) return undefined;
  const coming = isObject(pending) && 'EUR' === pending.currency_code ? (cents(pending.amount) ?? 0) : 0;

  return {available, coming};
};

/**
 * Leboncoin (api.leboncoin.fr/api/ewallet-account-public-api/v1/ewallet): `available` to withdraw, `incoming` for sales
 * whose parcel is not yet received, both already in cents.
 */
export const readLeboncoinWallet = (body: Json): WalletRead | undefined => {
  const {available, incoming} = body as {available?: unknown; incoming?: unknown};
  if (!Number.isInteger(available)) return undefined;

  return {available: available as number, coming: Number.isInteger(incoming) ? (incoming as number) : 0};
};
