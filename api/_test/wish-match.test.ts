import {describe, expect, it} from 'vitest';

// By a name the type check does not follow: Vercel builds without extension/ (.vercelignore).
const script = new URL('../../extension/wish-match.js', import.meta.url).href;
await import(script);

type Ad = {title: string; details?: string; price?: number};
type Match = {wish: {title: string}; sure: boolean} | null;
const match = (globalThis as unknown as {coliseeWishMatch: (wishes: object[], ad: Ad) => Match}).coliseeWishMatch;

const verdict = (title: string, ad: string | Ad, near?: number) => {
  const found = match([{title, near}], 'string' === typeof ad ? {title: ad} : ad);

  return found ? (found.sure ? 'sure' : 'likely') : 'no';
};

describe('coliseeWishMatch', () => {
  it('is sure when the ad has every word, however they are written', () => {
    expect(verdict('🔊 Acme XLS300', 'Caisson ACME XLS 300 noir')).toBe('sure');
    expect(verdict('Volt EP-35 K.O. Amp', 'volt ep35 KO amp, très bon état')).toBe('sure');
    expect(verdict("Puzzle Chant d'automne", 'Puzzle « Chant d’automne » 1000 pièces')).toBe('sure');
    expect(verdict('Roue 42|49 Aero', 'Roues Aero 42/49')).toBe('likely');
  });

  it('wants the size and colour too, in the title or the text, in French or English', () => {
    expect(verdict('Rivage Sailor XL Navy', 'Pull Rivage Sailor')).toBe('likely');
    expect(verdict('Rivage Sailor XL Navy', {title: 'Pull Rivage Sailor', details: 'Taille XL, bleu marine'})).toBe(
      'sure',
    );
    expect(verdict('Rivage Sailor XL Navy', {title: 'Pull Rivage Sailor XXL', details: 'marine'})).toBe('likely');
  });

  it('asks when only its kind is missing, or a word beside the model number', () => {
    expect(verdict('Kesk Diamond front rack', 'Kesk Diamond')).toBe('likely');
    expect(verdict('Volt Sound EP-35 K.O. Amp', 'Volt EP-35')).toBe('likely');
  });

  it('is not another model, nor another thing of the same brand', () => {
    expect(verdict('Acme XLS300', 'Acme XLS200')).toBe('no');
    expect(verdict('Acme XLS300', 'Acme XLS3000')).toBe('no');
    expect(verdict('Brewster Select Orange', 'Brewster orange')).toBe('no');
    expect(verdict('Lampe Bic', 'Lot de stylos Bic')).toBe('no');
    expect(verdict('Mini Audi tt', 'Audi A3')).toBe('no');
    expect(verdict('Puzzle', 'Puzzle 500 pièces')).toBe('no');
  });

  it('doubts a part for it, or a price too low, and refuses both together', () => {
    expect(verdict('Brewster Select', 'Couvercle Brewster Select')).toBe('likely');
    expect(verdict('Brewster Select', {title: 'Brewster Select', price: 1500}, 25000)).toBe('likely');
    expect(verdict('Brewster Select', {title: 'Filtres pour Brewster Select', price: 500}, 25000)).toBe('no');
    expect(verdict('Brewster Select', {title: 'Brewster Select', price: 12000}, 25000)).toBe('sure');
  });

  it('reads the text when the title is plain, sure when it opens with the name', () => {
    const plainAd = (details: string, price = 12000) => ({title: 'Headphones Sonora', details, price});
    const name = 'Sonora Edition XS';
    expect(verdict(name, plainAd('SONORA Edition XS planar headphones. Headphones and cable only.'), 15000)).toBe(
      'sure',
    );
    expect(verdict(name, plainAd('Casque Sonora Edition XS, très bon état'), 15000)).toBe('sure');
    expect(verdict(name, plainAd('Très bon casque ouvert, peu servi. Modèle Sonora Edition XS'), 15000)).toBe('likely');
    expect(verdict(name, plainAd('Bon état, coussinets pour Sonora Edition XS'), 15000)).toBe('no');
    expect(verdict(name, plainAd('Sonora Edition XS', 1000), 15000)).toBe('no');
    expect(verdict(name, plainAd('Sonora Ananda, première édition, taille XS'), 15000)).toBe('no');
  });

  it('is sure of neither when two things fit as well', () => {
    const wishes = [{title: 'Volt One'}, {title: 'Volt Two'}];
    expect(match(wishes, {title: 'Volt One et Volt Two'})?.sure).toBe(false);
    expect(match(wishes, {title: 'Volt Two'})).toMatchObject({sure: true, wish: {title: 'Volt Two'}});
  });
});
