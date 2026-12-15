/* eslint-env jest */
/* global BigInt */
import { createHash } from 'crypto';
import { buildTopUpDeposit } from './SSZ';

const PUBKEY = `0x${'a1'.repeat(48)}`;
const CREDS_01 = `0x01${'00'.repeat(11)}${'ab'.repeat(20)}`;

const validator = (overrides = {}) => ({
  pubkey: PUBKEY,
  withdrawalcredentials: CREDS_01,
  validatorindex: 42,
  ...overrides,
});

// Independent SSZ hash_tree_root of DepositData, per the consensus spec.
const sha = (a: Buffer, b: Buffer) =>
  createHash('sha256')
    .update(Buffer.concat([a, b]))
    .digest();
const chunks = (bytes: Buffer, count: number) => {
  const padded = Buffer.alloc(count * 32);
  bytes.copy(padded);
  return Array.from({ length: count }, (_, i) =>
    padded.subarray(i * 32, (i + 1) * 32)
  );
};
const merkleize = (leaves: Buffer[]): Buffer => {
  let layer = leaves;
  while (layer.length > 1) {
    const next = [];
    for (let i = 0; i < layer.length; i += 2)
      next.push(sha(layer[i], layer[i + 1]));
    layer = next;
  }
  return layer[0];
};
const depositDataRoot = (
  pubkey: Buffer,
  creds: Buffer,
  amountGwei: number,
  signature: Buffer
) => {
  const amount = Buffer.alloc(32);
  amount.writeBigUInt64LE(BigInt(amountGwei));
  return `0x${merkleize([
    merkleize(chunks(pubkey, 2)),
    creds,
    amount,
    merkleize(chunks(signature, 4)),
  ]).toString('hex')}`;
};

describe('buildTopUpDeposit', () => {
  it("sends the validator's real withdrawal credentials", () => {
    const deposit = buildTopUpDeposit(validator(), 1e9);
    expect(`0x${deposit.withdrawalCredentials.toString('hex')}`).toBe(CREDS_01);
    expect(`0x${deposit.pubkey.toString('hex')}`).toBe(PUBKEY);
    expect(deposit.signature.equals(Buffer.alloc(96))).toBe(true);
  });

  it('produces the spec deposit_data_root', () => {
    const amount = 1234567890;
    const deposit = buildTopUpDeposit(validator(), amount);
    expect(deposit.depositDataRoot).toBe(
      depositDataRoot(
        Buffer.from(PUBKEY.slice(2), 'hex'),
        Buffer.from(CREDS_01.slice(2), 'hex'),
        amount,
        Buffer.alloc(96)
      )
    );
  });

  it('accepts hex without a 0x prefix', () => {
    const deposit = buildTopUpDeposit(
      validator({
        pubkey: PUBKEY.slice(2),
        withdrawalcredentials: CREDS_01.slice(2),
      }),
      1e9
    );
    expect(`0x${deposit.withdrawalCredentials.toString('hex')}`).toBe(CREDS_01);
  });

  it.each([
    ['no validator index', { validatorindex: undefined }],
    ['a negative index', { validatorindex: -1 }],
    ['zeroed-out credentials field', { withdrawalcredentials: '' }],
    ['short credentials', { withdrawalcredentials: '0x01ab' }],
    ['a short pubkey', { pubkey: '0xabcd' }],
  ])('rejects a validator with %s', (_, overrides) => {
    expect(() => buildTopUpDeposit(validator(overrides) as any, 1e9)).toThrow();
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects amount %p',
    amount => {
      expect(() => buildTopUpDeposit(validator(), amount)).toThrow();
    }
  );
});
