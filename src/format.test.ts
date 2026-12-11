import {describe, expect, it} from 'vitest';
import {unshouted} from './format.ts';

describe('unshouted', () => {
  it('writes a name in capitals in normal case', () => {
    expect(unshouted('SUPERETTE DU MARCHE')).toBe('Superette du Marche');
    expect(unshouted('TABAC DE LA GARE')).toBe('Tabac de la Gare');
    expect(unshouted('PRESSE SAINT-JEAN')).toBe('Presse Saint-Jean');
    expect(unshouted("L'ATELIER 12")).toBe("L'Atelier 12");
  });

  it('keeps a name that already has small letters', () => {
    expect(unshouted('Relais du Port')).toBe('Relais du Port');
    expect(unshouted('12 rue de la Paix')).toBe('12 rue de la Paix');
  });
});
