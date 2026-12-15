/*
  eslint-disable camelcase
 */
/*
  Withdrawal credential checks for new validator deposits.

  Only Type 1 (0x01, execution address) and Type 2 (0x02, compounding)
  credentials are accepted. Type 0 (0x00, BLS) credentials are rejected:
  EIP-8365 (Hegota) makes the consensus layer skip any deposit that would
  create a new validator with 0x00 credentials, which leaves the ETH stuck
  in the deposit contract with no refund. Pending deposits are not
  grandfathered at the fork, so these are blocked regardless of network or
  fork timing. See https://eips.ethereum.org/EIPS/eip-8365
*/

export const SUPPORTED_DEPOSIT_CREDENTIAL_PREFIXES = ['01', '02'];

const BLS_PREFIX = '00';

export type WithdrawalCredentialsIssue = 'bls' | 'unsupported' | 'mixed';

const getPrefix = (withdrawalCredentials: string): string =>
  withdrawalCredentials
    .replace(/^0x/i, '')
    .slice(0, 2)
    .toLowerCase();

export const isSupportedDepositCredentials = (
  withdrawalCredentials: unknown
): boolean =>
  typeof withdrawalCredentials === 'string' &&
  SUPPORTED_DEPOSIT_CREDENTIAL_PREFIXES.includes(
    getPrefix(withdrawalCredentials)
  );

/**
 * Returns the reason a set of deposit data entries can't be used to create
 * new validators, or null if every entry uses the same supported credential
 * type. Entries without string credentials are ignored here; field validation
 * rejects them separately.
 */
export const getWithdrawalCredentialsIssue = (
  depositData: { withdrawal_credentials?: unknown }[]
): WithdrawalCredentialsIssue | null => {
  const prefixes = depositData
    .map(datum => datum?.withdrawal_credentials)
    .filter((wc): wc is string => typeof wc === 'string')
    .map(getPrefix);

  if (prefixes.includes(BLS_PREFIX)) return 'bls';
  if (prefixes.some(p => !SUPPORTED_DEPOSIT_CREDENTIAL_PREFIXES.includes(p)))
    return 'unsupported';
  if (new Set(prefixes).size > 1) return 'mixed';
  return null;
};
