/* eslint-env jest */
import { computeStakingApr } from './stakingApr';

describe('computeStakingApr', () => {
  it('matches the base-reward formula', () => {
    // 64 * 82,181.25 epochs per year / sqrt(34M ETH in gwei)
    expect(computeStakingApr(34_000_000)).toBeCloseTo(0.02852, 5);
  });

  it('falls as total stake grows', () => {
    expect(computeStakingApr(40_000_000)).toBeLessThan(
      computeStakingApr(30_000_000)
    );
  });
});
