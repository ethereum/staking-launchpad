// Pubkeys are hex: compare them without the optional 0x prefix and
// case-insensitively, so a deposit file and the API can spell the same key
// differently.
export const normalizePubkey = (pubkey: string): string =>
  pubkey.replace(/^0x/i, '').toLowerCase();

export const getDepositedPubkeys = (
  existingDeposits: { publickey: string }[]
): Set<string> =>
  new Set(existingDeposits.map(deposit => normalizePubkey(deposit.publickey)));

export const isAlreadyDeposited = (
  pubkey: string,
  depositedPubkeys: Set<string>
): boolean => depositedPubkeys.has(normalizePubkey(pubkey));
