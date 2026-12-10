import {describe, expect, it} from 'vitest';
import {decodeEntities} from '../_lib/entities.js';

describe('decodeEntities', () => {
  it('decodes numbered and named entities, and text encoded twice', () => {
    expect(decodeEntities('Localisateur d&#x27;article')).toBe("Localisateur d'article");
    expect(decodeEntities('v&amp;eacute;lo s&amp;eacute;rie Marque&amp;reg;')).toBe('vélo série Marque®');
    expect(decodeEntities('R&amp;amp;D')).toBe('R&D');
    expect(decodeEntities('&unknown; stays')).toBe('&unknown; stays');
  });
});
