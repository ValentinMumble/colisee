import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {SITES} from '../_lib/orders.js';
import {READERS} from '../_lib/readers.js';

// The extension is plain JavaScript with no imports, so it keeps its own lists of the sites and their addresses. These
// checks read them out of its files and hold them to the server's list, so a site added on one side is not forgotten on
// the other (as La Poste was once: read by the server, still kept waiting by the extension).

const extension = join(import.meta.dirname, '..', '..', 'extension');
const source = (file: string) => readFileSync(join(extension, file), 'utf8');

/** A `const NAME = [...]` list from a script, as the script itself would build it (regexes and all). */
const listIn = <Value>(file: string, name: string): Value[] => {
  const text = source(file);
  const start = text.indexOf(`const ${name} = [`);
  expect(start, `${name} in ${file}`).toBeGreaterThanOrEqual(0);
  const end = text.indexOf('\n];\n', start);
  expect(end, `the end of ${name} in ${file}`).toBeGreaterThan(start);

  return new Function(`${text.slice(start, end + 3)} return ${name};`)() as Value[];
};

const manifest = JSON.parse(source('manifest.json')) as {content_scripts: {js: string[]; matches: string[]}[]};
/** The hosts page-hook.js runs on: the pages the extension copies from. */
const pageHosts = manifest.content_scripts
  .find(script => script.js.includes('page-hook.js'))!
  .matches.map(match => new URL(match.replace('*.', 'www.')).hostname);

const siteHosts = listIn<[string, RegExp]>('background.js', 'SITE_HOSTS');
const siteOfHost = (host: string) => siteHosts.find(([, pattern]) => pattern.test(host))?.[0];

describe("the extension's sites", () => {
  it('are the server\'s sites, each with its addresses (all but "in person" and other shops, which have none)', () => {
    const named = siteHosts.map(([site]) => site).filter(site => 'carrier' !== site);

    expect(named.filter(site => !SITES.includes(site as never))).toEqual([]);
    expect(SITES.filter(site => !['person', 'shop'].includes(site) && !named.includes(site))).toEqual([]);
  });

  it('name every page the extension copies from', () => {
    expect(pageHosts.filter(host => !siteOfHost(host))).toEqual([]);
  });

  it("each have a page in the popup's checklist", () => {
    // A site of its own (Vinted), or one step of the group of shops, which names its site.
    const listed = listIn<{id: string; steps: {site?: string}[]}>('popup.js', 'SITES').flatMap(entry =>
      'shops' === entry.id ? entry.steps.flatMap(step => (step.site ? [step.site] : [])) : [entry.id],
    );

    expect(listed.filter(site => !SITES.includes(site as never) && 'carrier' !== site)).toEqual([]);
    expect(SITES.filter(site => 'person' !== site && !listed.includes(site))).toEqual([]);
  });

  it("read a shop's or carrier's pages only where the extension runs", () => {
    const shopHosts = [...source('page-hook.js').matchAll(/\bhost: (\/.+?\/),/g)].map(
      ([, literal]) => new Function(`return ${literal};`)() as RegExp,
    );

    expect(shopHosts.filter(pattern => !pageHosts.some(host => pattern.test(host))).map(String)).toEqual([]);
  });
});

describe("carriers' Track pages", () => {
  it('wait for the dev server in the extension only while the server has no reader for them', () => {
    const [, held] = listIn<[string, RegExp]>('background.js', 'WANTED').find(([site]) => 'carrier' === site)!;
    const read = (host: string) =>
      READERS.some(
        reader => 'carrier' === reader.site && reader.page instanceof RegExp && reader.page.test(`${host}/`),
      );
    const carriers = pageHosts.filter(host => 'carrier' === siteOfHost(host));

    expect(carriers.filter(host => held.test(`${host}/`) === read(host))).toEqual([]);
  });
});

describe("the dev server's sites", () => {
  it('keep a page from every site with pages, from carriers and mails', () => {
    const literal = readFileSync(join(import.meta.dirname, '..', '..', 'local-api.ts'), 'utf8').match(
      /const SITE_IDS =\s*(\/.+\/);/,
    )?.[1];
    const kept = new Function(`return ${literal};`)() as RegExp;
    const named = kept.source.match(/\^\((.+)\)\$/)?.[1].split('|') ?? [];

    expect(named.sort()).toEqual([...SITES.filter(site => 'person' !== site), 'carrier', 'mail'].sort());
  });
});
