/* eslint-env jest */
import { initBLS } from '@chainsafe/bls';
import { DepositKeyInterface } from '../../store/reducers';
import {
  ETHER_TO_GWEI,
  MAX_EFFECTIVE_BALANCE,
  MIN_ACTIVATION_BALANCE,
  MIN_DEPOSIT_GWEI,
} from '../../utils/envVars';
import {
  validateDepositKey,
  validateFieldFormatting,
} from './validateDepositKey';

jest.mock('@chainsafe/bls', () => ({ initBLS: jest.fn() }));

const ADDRESS_PART = `${'00'.repeat(11)}${'ab'.repeat(20)}`;

const makeDatum = (
  prefix: string,
  amount = MIN_ACTIVATION_BALANCE * ETHER_TO_GWEI
): DepositKeyInterface =>
  (({
    pubkey: 'a'.repeat(96),
    withdrawal_credentials:
      prefix === '00' ? `00${'cd'.repeat(31)}` : `${prefix}${ADDRESS_PART}`,
    amount,
    signature: 'b'.repeat(192),
    deposit_message_root: 'c'.repeat(64),
    deposit_data_root: 'd'.repeat(64),
    fork_version: '00000000',
    deposit_cli_version: '1.3.1',
  } as unknown) as DepositKeyInterface);

describe('validateDepositKey: withdrawal credential guard', () => {
  beforeEach(() => {
    (initBLS as jest.Mock).mockClear();
  });

  it('rejects a file with Type 0 (BLS) credentials before any BLS work', async () => {
    expect(await validateDepositKey([makeDatum('00')])).toBe(false);
    expect(initBLS).not.toHaveBeenCalled();
  });

  it('rejects a file where only one entry uses Type 0', async () => {
    expect(await validateDepositKey([makeDatum('02'), makeDatum('00')])).toBe(
      false
    );
    expect(initBLS).not.toHaveBeenCalled();
  });

  it('rejects a file mixing Type 1 and Type 2', async () => {
    expect(await validateDepositKey([makeDatum('01'), makeDatum('02')])).toBe(
      false
    );
    expect(initBLS).not.toHaveBeenCalled();
  });

  it('rejects unknown credential prefixes', async () => {
    expect(await validateDepositKey([makeDatum('03')])).toBe(false);
    expect(initBLS).not.toHaveBeenCalled();
  });

  it('rejects empty and non-array input', async () => {
    expect(await validateDepositKey([])).toBe(false);
    expect(await validateDepositKey((null as unknown) as [])).toBe(false);
  });
});

describe('validateFieldFormatting: amount limits per credential type', () => {
  it('accepts the minimum deposit', () => {
    expect(validateFieldFormatting(makeDatum('01', MIN_DEPOSIT_GWEI))).toBe(
      true
    );
    expect(validateFieldFormatting(makeDatum('02', MIN_DEPOSIT_GWEI))).toBe(
      true
    );
  });

  it('rejects amounts below the minimum deposit', () => {
    expect(validateFieldFormatting(makeDatum('01', MIN_DEPOSIT_GWEI - 1))).toBe(
      false
    );
  });

  it(`caps Type 1 deposits at ${MIN_ACTIVATION_BALANCE} ETH`, () => {
    const max = MIN_ACTIVATION_BALANCE * ETHER_TO_GWEI;
    expect(validateFieldFormatting(makeDatum('01', max))).toBe(true);
    expect(validateFieldFormatting(makeDatum('01', max + 1))).toBe(false);
  });

  it(`caps Type 2 deposits at ${MAX_EFFECTIVE_BALANCE} ETH`, () => {
    const max = MAX_EFFECTIVE_BALANCE * ETHER_TO_GWEI;
    expect(validateFieldFormatting(makeDatum('02', max))).toBe(true);
    expect(validateFieldFormatting(makeDatum('02', max + 1))).toBe(false);
  });

  it('rejects malformed fields', () => {
    const datum = makeDatum('01');
    expect(
      validateFieldFormatting({ ...datum, pubkey: datum.pubkey.slice(2) })
    ).toBe(false);
    expect(
      validateFieldFormatting({
        ...datum,
        withdrawal_credentials: `0x${datum.withdrawal_credentials}`,
      })
    ).toBe(false);
  });
});
