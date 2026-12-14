// For the mail readers' tests: a made-up mail, read as Colisée reads one (api/capture.ts through the readers' table).
import type {Mail} from '../_lib/mail/common.js';
import {readPage} from '../_lib/readers.js';

/** A made-up mail from that sender, read as Colisée reads one: its orders (`.facts`) and parcel scans (`.scans`). */
export const readMailPage = (sender: string, mail: Partial<Mail>) =>
  readPage({
    site: 'mail',
    url: `mail://${sender.split('@')[1]}/1000000000000000001`,
    body: {
      source: 'label',
      from: sender,
      name: '',
      subject: '',
      date: '2026-03-02T10:00:00+01:00',
      text: null,
      html: null,
      ...mail,
    },
  });

/** A made-up mail from that sender, read as Colisée reads one: the orders it gives. */
export const readMailOf = (sender: string, mail: Partial<Mail>) => readMailPage(sender, mail).facts;
