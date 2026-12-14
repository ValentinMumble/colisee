// What the mail readers make of the mails kept in captures/mail/ (scripts/mail-watch.py --dev), without saving anything:
// how many mails each reader read, and each order or parcel scan it gives. To write and check readers against real
// mails. A mail kept twice (sent again after a refusal) counts once.
//   npx vite-node scripts/read-mails.ts               every mail
//   npx vite-node scripts/read-mails.ts bike24        mails whose sender or subject has that text
//   npx vite-node scripts/read-mails.ts --missed      the mails no reader read, by sender
import {readdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readMail, readMailScans} from '../api/_lib/mail.js';

const ROOT = join(import.meta.dirname, '..', 'captures', 'mail');
const args = process.argv.slice(2);
const missed = args.includes('--missed');
const only = args.find(arg => !arg.startsWith('--'))?.toLowerCase();

const unread = new Map<string, number>();
const seen = new Set<string>();
let read = 0;
let total = 0;
for (const name of (await readdir(ROOT)).sort()) {
  const {url, body} = JSON.parse(await readFile(join(ROOT, name), 'utf8'));
  if (seen.has(url)) continue;
  seen.add(url);
  const sender = new URL(url).hostname;
  if (only && !`${sender} ${body.subject}`.toLowerCase().includes(only)) continue;
  total++;
  const facts = readMail(new URL(url), body);
  const scans = readMailScans(new URL(url), body);
  if (!facts.length && !scans.length) {
    unread.set(sender, (unread.get(sender) ?? 0) + 1);
    continue;
  }
  read++;
  if (missed) continue;
  for (const fact of facts) {
    const price = undefined === fact.price ? '' : ` ${(fact.price / 100).toFixed(2)} ${fact.currency ?? ''}`;
    const tracking = fact.trackingNumber ? ` [${fact.carrier ?? '?'} ${fact.trackingNumber}]` : '';
    console.log(
      `${body.date?.slice(0, 10)} ${fact.site}:${fact.id ?? (fact.orderId ? `order ${fact.orderId}` : `ad ${fact.itemId}`)} ${fact.stage}${price}${tracking} | ${fact.title ?? '-'}`,
    );
  }
  for (const scan of scans) {
    const steps = scan.steps.map(step => [step.label, step.detail].filter(Boolean).join(', ')).join('; ');
    console.log(`${body.date?.slice(0, 10)} scan ${scan.trackingNumber} ${scan.stage ?? ''} | ${steps}`);
  }
}
console.log(`\n${read} of ${total} mails read.`);
if (missed)
  for (const [sender, count] of [...unread].sort((one, other) => other[1] - one[1])) console.log(`${count} ${sender}`);
