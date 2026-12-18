/* eslint-env jest */
import {
  getDepositedPubkeys,
  isAlreadyDeposited,
  normalizePubkey,
} from './existingDeposits';

// A pubkey with letters in it, so case matters.
const LOWER = `a1b2c3d4e5f6${'ab'.repeat(42)}`;
const UPPER = LOWER.toUpperCase();
const MIXED = LOWER.split('')
  .map((c, i) => (i % 2 ? c.toUpperCase() : c))
  .join('');
const OTHER = 'cd'.repeat(48);

describe('normalizePubkey', () => {
  it('strips an optional 0x or 0X prefix and lowercases', () => {
    expect(normalizePubkey(LOWER)).toBe(LOWER);
    expect(normalizePubkey(`0x${UPPER}`)).toBe(LOWER);
    expect(normalizePubkey(`0X${MIXED}`)).toBe(LOWER);
  });
});

describe('isAlreadyDeposited', () => {
  // The API returns pubkeys 0x-prefixed and lowercase.
  const deposited = getDepositedPubkeys([{ publickey: `0x${LOWER}` }]);

  it.each([
    ['lowercase', LOWER],
    ['uppercase', UPPER],
    ['mixed case', MIXED],
    ['0x-prefixed', `0x${MIXED}`],
  ])('matches a %s deposit file pubkey', (_, pubkey) => {
    expect(isAlreadyDeposited(pubkey, deposited)).toBe(true);
  });

  it('matches when the API returns uppercase', () => {
    const upper = getDepositedPubkeys([{ publickey: `0x${UPPER}` }]);
    expect(isAlreadyDeposited(LOWER, upper)).toBe(true);
  });

  it('does not match a different pubkey', () => {
    expect(isAlreadyDeposited(OTHER, deposited)).toBe(false);
  });

  it('matches nothing when the API returns no deposits', () => {
    expect(isAlreadyDeposited(LOWER, getDepositedPubkeys([]))).toBe(false);
  });
});
