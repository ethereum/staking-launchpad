import axios from 'axios';
import { ETH_DEPOSIT_OFFSET } from './envVars';
import { getBeaconchainV1ApiUrl } from './getBeaconchainV1ApiUrl';
import { computeStakingApr } from './stakingApr';

interface EpochData {
  data: {
    // Sum of active validators' effective balances, in gwei
    eligibleether: number;
    validatorscount: number;
  };
}

export interface NetworkStats {
  amountEth: number;
  apr: number;
  totalValidators: number;
}

export interface FetchNetworkStatsResponse {
  statusCode: number;
  body: NetworkStats & { msg?: unknown };
}

/**
 * Derives the landing page stats from a single epoch/latest call, which both
 * beaconcha.in and beaconcha.in v1-compatible APIs (e.g. Dora) serve.
 * APR is computed locally from total stake instead of using ETH.STORE, which
 * only beaconcha.in provides.
 */
export const parseNetworkStats = ({ data }: EpochData): NetworkStats => {
  const { eligibleether: eligibleGwei, validatorscount } = data;
  // An epoch without stats yet would report zeros; treat it as unavailable.
  if (!(eligibleGwei > 0) || !(validatorscount > 0)) {
    throw new Error('Epoch stats unavailable');
  }
  const stakedEth = eligibleGwei * 1e-9;
  return {
    amountEth: +(stakedEth + ETH_DEPOSIT_OFFSET).toFixed(0),
    apr: computeStakingApr(stakedEth),
    totalValidators: validatorscount,
  };
};

export const fetchNetworkStats = async (): Promise<FetchNetworkStatsResponse> => {
  const endpoint = getBeaconchainV1ApiUrl('epoch/latest');
  try {
    const response = await axios.get<EpochData>(endpoint);
    if (response.status !== 200) throw new Error(response.statusText);
    return { statusCode: 200, body: parseNetworkStats(response.data) };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(error);
    return {
      statusCode: 500,
      body: { amountEth: 0, apr: 0, totalValidators: 0, msg: error },
    };
  }
};
