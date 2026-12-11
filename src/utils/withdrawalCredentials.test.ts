/* eslint-env jest */
/* eslint-disable camelcase */
import {
  getWithdrawalCredentialsIssue,
  isSupportedDepositCredentials,
} from './withdrawalCredentials';

const ADDRESS_PART = `${'00'.repeat(11)}${'ab'.repeat(20)}`;
const BLS_PART = 'cd'.repeat(31);

const TYPE_0 = `00${BLS_PART}`;
const TYPE_1 = `01${ADDRESS_PART}`;
const TYPE_2 = `02${ADDRESS_PART}`;
const BUILDER = `b0${ADDRESS_PART}`;
const TYPE_3 = `03${ADDRESS_PART}`;

const datum = (withdrawal_credentials: unknown) => ({ withdrawal_credentials });

describe('isSupportedDepositCredentials', () => {
  it('accepts Type 1 and Type 2 credentials', () => {
    expect(isSupportedDepositCredentials(TYPE_1)).toBe(true);
    expect(isSupportedDepositCredentials(TYPE_2)).toBe(true);
  });

  it('accepts 0x-prefixed and uppercase credentials', () => {
    expect(isSupportedDepositCredentials(`0x${TYPE_1}`)).toBe(true);
    expect(isSupportedDepositCredentials(`0X${TYPE_2.toUpperCase()}`)).toBe(
      true
    );
  });

  it('rejects Type 0 (BLS) credentials', () => {
    expect(isSupportedDepositCredentials(TYPE_0)).toBe(false);
    expect(isSupportedDepositCredentials(`0x${TYPE_0}`)).toBe(false);
  });

  it('rejects unknown and builder prefixes', () => {
    expect(isSupportedDepositCredentials(TYPE_3)).toBe(false);
    expect(isSupportedDepositCredentials(BUILDER)).toBe(false);
  });

  it('rejects non-string values', () => {
    expect(isSupportedDepositCredentials(undefined)).toBe(false);
    expect(isSupportedDepositCredentials(null)).toBe(false);
    expect(isSupportedDepositCredentials(1)).toBe(false);
  });
});

describe('getWithdrawalCredentialsIssue', () => {
  it('returns null for files with a single supported type', () => {
    expect(getWithdrawalCredentialsIssue([datum(TYPE_1)])).toBeNull();
    expect(
      getWithdrawalCredentialsIssue([datum(TYPE_2), datum(TYPE_2)])
    ).toBeNull();
  });

  it('flags Type 0 (BLS) credentials', () => {
    expect(getWithdrawalCredentialsIssue([datum(TYPE_0)])).toBe('bls');
  });

  it('flags Type 0 even when only one entry in the file uses it', () => {
    expect(getWithdrawalCredentialsIssue([datum(TYPE_1), datum(TYPE_0)])).toBe(
      'bls'
    );
    expect(
      getWithdrawalCredentialsIssue([datum(TYPE_2), datum(`0x${TYPE_0}`)])
    ).toBe('bls');
  });

  it('prioritizes the Type 0 message over other issues', () => {
    expect(
      getWithdrawalCredentialsIssue([
        datum(TYPE_3),
        datum(TYPE_1),
        datum(TYPE_0),
      ])
    ).toBe('bls');
  });

  it('flags unknown prefixes as unsupported', () => {
    expect(getWithdrawalCredentialsIssue([datum(TYPE_3)])).toBe('unsupported');
    expect(getWithdrawalCredentialsIssue([datum(BUILDER)])).toBe('unsupported');
    expect(getWithdrawalCredentialsIssue([datum(TYPE_2), datum(TYPE_3)])).toBe(
      'unsupported'
    );
  });

  it('flags files mixing Type 1 and Type 2', () => {
    expect(getWithdrawalCredentialsIssue([datum(TYPE_1), datum(TYPE_2)])).toBe(
      'mixed'
    );
  });

  it('ignores entries without string credentials (field validation handles them)', () => {
    expect(getWithdrawalCredentialsIssue([datum(undefined)])).toBeNull();
    expect(
      getWithdrawalCredentialsIssue([datum(TYPE_1), datum(42), {} as any])
    ).toBeNull();
  });
});
