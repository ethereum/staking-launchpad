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
 * Upstream: LAUNCHPAD_API_URL if set, otherwise BEACONCHAIN_URL
 * In development: calls the upstream directly without key
 * In production: routes through Netlify function, which adds the server-side key
 *
 * @param path - The API path (e.g., 'validator/123', 'ethstore/latest')
 * @param queryParams - Optional query parameters to append
 * @returns The full URL to call
 */
export const getBeaconchainV1ApiUrl = (
  path: string,
  queryParams?: Record<string, string | number>
): string => {
  // Called directly in development, through the proxy in production.
  const baseUrl = LAUNCHPAD_API_URL || BEACONCHAIN_URL;

  if (IS_DEV) {
    return buildDirectUrl(baseUrl, path, queryParams);
  }

  const params = new URLSearchParams({
    path,
    url: baseUrl,
    ...(queryParams as Record<string, string>),
  });
  return `/.netlify/functions/beaconchain-api?${params.toString()}`;
};
