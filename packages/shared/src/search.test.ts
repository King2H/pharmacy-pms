import { describe, expect, it } from 'vitest';
import { homophoneTranslation, searchKey, searchTokens } from './search.js';

describe('search keys', () => {
  it('lower-cases, normalizes and collapses spaces', () => {
    expect(searchKey('  Amoxil   500MG ')).toBe('amoxil 500mg');
    expect(searchKey('Café')).toBe('café');
  });

  it('writes the Ethiopic homophones alike, in every vowel order', () => {
    expect(searchKey('ሐኪም')).toBe(searchKey('ሀኪም'));
    expect(searchKey('ኀይል')).toBe('ሀይል');
    expect(searchKey('ሠላም')).toBe('ሰላም');
    expect(searchKey('ዐይን')).toBe('አይን');
    expect(searchKey('ፀሐይ')).toBe('ጸሀይ');
    expect(searchKey('ሖ')).toBe('ሆ');
    // Letters outside the families are kept.
    expect(searchKey('ፓናዶል')).toBe('ፓናዶል');
  });

  it('gives PostgreSQL the same folding', () => {
    const { from, to } = homophoneTranslation();
    expect([...from]).toHaveLength(35);
    expect([...to]).toHaveLength(35);
    expect(searchKey(from)).toBe(to);
  });

  it('splits a query into distinct words, at most six', () => {
    expect(searchTokens(' Amox  500 amox ')).toEqual(['amox', '500']);
    expect(searchTokens('   ')).toEqual([]);
    expect(searchTokens('a b c d e f g h')).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});
