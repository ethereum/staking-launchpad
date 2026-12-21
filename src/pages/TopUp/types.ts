/* eslint-disable camelcase */

import { ByteVector } from '@chainsafe/ssz';

export interface OwnProps {}
export interface StateProps {}
export interface DispatchProps {}
export type Props = StateProps & DispatchProps & OwnProps;

export interface BeaconChainValidatorTransaction {
  amount: number;
  block_number: number;
  block_ts: number;
  from_address: string;
  merkletree_index: string;
  publickey: string;
  removed: boolean;
  signature: string;
  tx_hash: string;
  tx_index: number;
  tx_input: string;
  valid_signature: boolean;
  withdrawal_credentials: string;
}

// beaconcha.in returns `publickey` and `validatorindex`. Some compatible APIs
// (e.g. Dora's validator/eth1 endpoint) return `public_key` and
// `validator_index` instead: read the pubkey with getResponsePubkey.
export interface BeaconChainValidatorResponse {
  publickey?: string;
  public_key?: string;
  valid_signature: boolean;
  validatorindex?: number;
  validator_index?: number;
}

export interface BeaconChainValidator {
  activationeligibilityepoch: number;
  activationepoch: number;
  balance: number;
  effectivebalance: number;
  exitepoch: number;
  lastattestationslot: number;
  name: string;
  pubkey: string;
  slashed: boolean;
  status: string;
  validatorindex: number;
  withdrawableepoch: number;
  withdrawalcredentials: string;
}

export interface DepositData {
  pubkey: ByteVector;
  withdrawalCredentials: ByteVector;
  amount: Number;
  signature: ByteVector;
}
