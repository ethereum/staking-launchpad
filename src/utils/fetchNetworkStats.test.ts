/* eslint-env jest */
import { parseNetworkStats } from './fetchNetworkStats';
import { computeStakingApr } from './stakingApr';

describe('parseNetworkStats', () => {
  it('derives stake, validator count and APR from epoch data', () => {
    const stats = parseNetworkStats({
      data: {
        eligibleether: 34_000_000_400_000_000,
        validatorscount: 1_000_000,
      },
    });
    expect(stats.amountEth).toBe(34_000_000);
    expect(stats.totalValidators).toBe(1_000_000);
    expect(stats.apr).toBeCloseTo(computeStakingApr(34_000_000.4), 10);
  });

  it.each([
    ['zero stake', { eligibleether: 0, validatorscount: 1 }],
    ['zero validators', { eligibleether: 1e9, validatorscount: 0 }],
    ['missing fields', {}],
  ])('rejects %s', (_, data) => {
    expect(() => parseNetworkStats({ data } as any)).toThrow();
  });
});
