import React from 'react';
import { FormattedMessage } from 'react-intl';
import { Alert as AlertIcon } from 'grommet-icons';
import { Alert } from './Alert';
import { Code } from './Code';
import { Link } from './Link';
import { Text } from './Text';
import { routesEnum } from '../Routes';

const EIP_8433_URL = 'https://eips.ethereum.org/EIPS/eip-8433';
const EIP_8483_URL = 'https://eips.ethereum.org/EIPS/eip-8483';
const PQ_STAKERS_URL = 'https://pq.ethereum.org/for-you/#stakers';

const BtecGuideLink = () => (
  <Link primary inline to={routesEnum.btecGuide}>
    <FormattedMessage defaultMessage="Add a withdrawal address with the BTEC guide" />
  </Link>
);

/**
 * Encourages owners of Type 0 (0x00) validators to convert to execution
 * withdrawal credentials. Copy about forced retirement must stay hedged:
 * EIP-8433 is a draft and has not been scheduled for any upgrade.
 */
export const BlsCredentialsNotice = ({ count }: { count: number }) => (
  <Alert variant="warning" className="my10">
    <div style={{ display: 'flex', gap: '1rem' }}>
      <AlertIcon color="redLight" />
      <div>
        <Text className="mb10 text-bold">
          <FormattedMessage
            defaultMessage="{count, plural, one {# validator uses} other {# validators use}} Type 0 ({type0}) withdrawal credentials"
            values={{ count, type0: <Code>0x00</Code> }}
          />
        </Text>
        <Text className="mb10">
          <FormattedMessage
            defaultMessage="Type 0 validators have no withdrawal address. They can't use partial withdrawals, consolidation, or exits triggered from a wallet. They also can't register a post-quantum key under {eip8483}, planned for the Hegotá upgrade, which only accepts Type 2 ({type2}) validators. Converting to Type 1, then upgrading to Type 2, is strongly recommended for maximum protection and quantum readiness."
            values={{
              type2: <Code>0x02</Code>,
              eip8483: (
                <Link primary inline to={EIP_8483_URL}>
                  EIP-8483
                </Link>
              ),
            }}
          />
        </Text>
        <Text className="mb10">
          <FormattedMessage
            defaultMessage="A proposal to retire remaining Type 0 validators in a future upgrade ({eip8433}) is under discussion. It has not been confirmed."
            values={{
              eip8433: (
                <Link primary inline to={EIP_8433_URL}>
                  EIP-8433
                </Link>
              ),
            }}
          />
        </Text>
        <Text>
          <BtecGuideLink />
          {' · '}
          <Link primary inline to={PQ_STAKERS_URL}>
            <FormattedMessage defaultMessage="Post-quantum readiness for stakers" />
          </Link>
        </Text>
      </div>
    </div>
  </Alert>
);

/**
 * Explains why Type 0 validators never show up on pages that look up
 * validators by withdrawal address.
 */
export const BlsCredentialsHint = () => (
  <Text className="mt10">
    <FormattedMessage
      defaultMessage="Type 0 ({type0}) validators have no withdrawal address, so they can't be found here. {btecGuide} first."
      values={{ type0: <Code>0x00</Code>, btecGuide: <BtecGuideLink /> }}
    />
  </Text>
);
