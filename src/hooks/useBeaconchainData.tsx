// Import libraries
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
// Utilities + types
import { fetchNetworkStats } from '../utils/fetchNetworkStats';
import { NetworkState } from '../pages/Landing/NetworkStatus';
import { formatPercent, formatNumber } from '../utils/numberFormatters';

export const useBeaconchainData = () => {
  const { locale } = useIntl();
  const [state, setState] = useState<NetworkState>({
    amountEth: '',
    apr: '',
    totalValidators: '',
    status: 0,
  });

  useEffect(() => {
    (async () => {
      const {
        body: { amountEth, apr, totalValidators },
        statusCode,
      } = await fetchNetworkStats();
      setState({
        amountEth: formatNumber(amountEth, locale),
        apr: formatPercent(apr, locale),
        totalValidators: formatNumber(totalValidators, locale),
        // Status Code: 0 default, 200 if successful, 500 if error
        status: statusCode,
      });
    })();
  }, [locale]);
  return state;
};
