import { describe, expect, it } from 'vitest';
import { navKeyForKey } from '../src/components/useNavKeys';

describe('keyboard board navigation mapping', () => {
  it('maps arrows and Home/End to navigation actions', () => {
    expect(navKeyForKey('ArrowLeft')).toBe('prev');
    expect(navKeyForKey('ArrowRight')).toBe('next');
    expect(navKeyForKey('Home')).toBe('first');
    expect(navKeyForKey('End')).toBe('last');
  });

  it('maps f/F to flip', () => {
    expect(navKeyForKey('f')).toBe('flip');
    expect(navKeyForKey('F')).toBe('flip');
  });

  it('ignores unrelated keys', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'a', 'Enter', ' ', 'Backspace', 'x']) {
      expect(navKeyForKey(k), k).toBeNull();
    }
  });
});
