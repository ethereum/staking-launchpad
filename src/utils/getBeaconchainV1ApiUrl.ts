import { BEACONCHAIN_URL, IS_DEV, LAUNCHPAD_API_URL } from './envVars';

const buildDirectUrl = (
  baseUrl: string,
  path: string,
  queryParams?: Record<string, string | number>
): string => {
  const params = new URLSearchParams(queryParams as Record<string, string>);
  const queryString = params.toString();
  return `${baseUrl}/api/v1/${path}${queryString ? `?${queryString}` : ''}`;
};

/**
 * Helper function to build Beaconcha.in API URL
 * If LAUNCHPAD_API_URL is set: calls that beaconcha.in-compatible API directly
 * In development: calls API directly without key
 * In production: routes through Netlify function with server-side key
 *
 * @param path - The API path (e.g., 'validator/123', 'ethstore/latest')
 * @param queryParams - Optional query parameters to append
 * @returns The full URL to call
 */
export const getBeaconchainV1ApiUrl = (
  path: string,
  queryParams?: Record<string, string | number>
): string => {
  if (LAUNCHPAD_API_URL) {
    return buildDirectUrl(LAUNCHPAD_API_URL, path, queryParams);
  }

  if (IS_DEV) {
    return buildDirectUrl(BEACONCHAIN_URL, path, queryParams);
  }

  const params = new URLSearchParams({
    path,
    url: BEACONCHAIN_URL,
    ...(queryParams as Record<string, string>),
  });
  return `/.netlify/functions/beaconchain-api?${params.toString()}`;
};
