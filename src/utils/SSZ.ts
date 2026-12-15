import {
  NumberUintType,
  ByteVector,
  ByteVectorType,
  ContainerType,
} from '@chainsafe/ssz';
import { DepositKeyInterface } from '../store/reducers';

export const bufferHex = (x: string): Buffer => Buffer.from(x, 'hex');

const DepositMessage = new ContainerType({
  fields: {
    pubkey: new ByteVectorType({
      length: 48,
    }),
    withdrawalCredentials: new ByteVectorType({
      length: 32,
    }),
    amount: new NumberUintType({
      byteLength: 8,
    }),
  },
});

interface DepositMessage {
  pubkey: ByteVector;
  withdrawalCredentials: ByteVector;
  amount: Number;
}

const DepositData = new ContainerType({
  fields: {
    pubkey: new ByteVectorType({
      length: 48,
    }),
    withdrawalCredentials: new ByteVectorType({
      length: 32,
    }),
    amount: new NumberUintType({
      byteLength: 8,
    }),
    signature: new ByteVectorType({
      length: 96,
    }),
  },
});

interface DepositData {
  pubkey: ByteVector;
  withdrawalCredentials: ByteVector;
  amount: Number;
  signature: ByteVector;
}

export const verifyDepositRoots = (
  depositDatum: DepositKeyInterface
): boolean => {
  const depositMessage: DepositMessage = {
    pubkey: bufferHex(depositDatum.pubkey),
    withdrawalCredentials: bufferHex(depositDatum.withdrawal_credentials),
    amount: Number(depositDatum.amount),
  };
  const depositData: DepositData = {
    pubkey: bufferHex(depositDatum.pubkey),
    withdrawalCredentials: bufferHex(depositDatum.withdrawal_credentials),
    amount: Number(depositDatum.amount),
    signature: bufferHex(depositDatum.signature),
  };
  if (
    bufferHex(depositDatum.deposit_message_root).compare(
      DepositMessage.hashTreeRoot(depositMessage)
    ) === 0 &&
    bufferHex(depositDatum.deposit_data_root).compare(
      DepositData.hashTreeRoot(depositData)
    ) === 0
  ) {
    return true;
  }
  return false;
};

export const SigningData = new ContainerType({
  fields: {
    objectRoot: new ByteVectorType({
      length: 32,
    }), // Ideally this would be a RootType, but AFIK, there is no generic expanded type for roots in @chainsafe/ssz
    domain: new ByteVectorType({
      length: 32,
    }),
  },
});

export interface SigningData {
  objectRoot: ByteVector;
  domain: ByteVector;
}

export const ForkData = new ContainerType({
  fields: {
    currentVersion: new ByteVectorType({
      length: 4,
    }),
    genesisValidatorsRoot: new ByteVectorType({
      length: 32,
    }),
  },
});

export interface ForkData {
  currentVersion: ByteVector;
  genesisValidatorsRoot: ByteVector;
}

export interface TopUpDeposit {
  pubkey: Buffer;
  withdrawalCredentials: Buffer;
  signature: Buffer;
  depositDataRoot: string;
}

const strip0x = (x: string): string =>
  x.startsWith('0x') || x.startsWith('0X') ? x.slice(2) : x;

/**
 * Builds deposit contract arguments for topping up an existing validator.
 *
 * The consensus layer ignores the withdrawal credentials and signature of a
 * deposit for an already-registered pubkey, but this sends the validator's
 * real withdrawal credentials rather than zero bytes. Zero bytes carry the
 * 0x00 prefix, so the deposit would not depend on how future forks treat
 * 0x00 deposits (EIP-8365 and follow-ups). The signature stays empty.
 *
 * Throws unless the validator is registered (has an index) and has
 * well-formed 32-byte withdrawal credentials.
 */
export const buildTopUpDeposit = (
  validator: {
    pubkey: string;
    withdrawalcredentials: string;
    validatorindex: number;
  },
  amountGwei: number
): TopUpDeposit => {
  if (
    !Number.isInteger(validator.validatorindex) ||
    validator.validatorindex < 0
  ) {
    throw new Error('Top-ups require a registered validator with an index');
  }
  const credentials = strip0x(validator.withdrawalcredentials || '');
  if (!/^[0-9a-fA-F]{64}$/.test(credentials)) {
    throw new Error('Validator has malformed withdrawal credentials');
  }
  const pubkey = strip0x(validator.pubkey || '');
  if (!/^[0-9a-fA-F]{96}$/.test(pubkey)) {
    throw new Error('Validator has a malformed public key');
  }
  if (!Number.isSafeInteger(amountGwei) || amountGwei <= 0) {
    throw new Error('Top-up amount must be a positive whole number of gwei');
  }

  const depositData: DepositData = {
    pubkey: bufferHex(pubkey),
    withdrawalCredentials: bufferHex(credentials),
    amount: amountGwei,
    signature: Buffer.alloc(96),
  };
  const root = Buffer.from(DepositData.hashTreeRoot(depositData)).toString(
    'hex'
  );

  return {
    pubkey: depositData.pubkey as Buffer,
    withdrawalCredentials: depositData.withdrawalCredentials as Buffer,
    signature: depositData.signature as Buffer,
    depositDataRoot: `0x${root}`,
  };
};
