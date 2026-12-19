import { describe, expect, it } from 'vitest';

import {
  calculateDeforestationPreventionImpact,
  PREVENTION_METHODOLOGY_REFERENCES,
} from '../preventionImpact';
import type { ProjectBufferZone } from '@/lib/types/adminProject';

const BASE_ZONE: ProjectBufferZone = {
  polygonCoordinates: [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 0],
  ],
  areaHectares: 1000,
  deforestationAlert: false,
};

const withBaseline = (overrides = {}): ProjectBufferZone => ({
  ...BASE_ZONE,
  forestBaseline: {
    forestCoverPercent: 80,
    baselineAnnualLossPercent: 2,
    protectionEffectivenessPercent: 50,
    protectedSince: '2020-01-01T00:00:00.000Z',
    dataSource: 'test',
    ...overrides,
  },
});

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

describe('calculateDeforestationPreventionImpact', () => {
  it('reports only the buffer area and claims no avoided loss without a baseline', () => {
    const impact = calculateDeforestationPreventionImpact(BASE_ZONE);
    expect(impact).toMatchObject({
      bufferAreaHectares: 1000,
      protectedForestHectares: 0,
      hasBaseline: false,
      avoidedLossHectaresPerYear: 0,
      cumulativeAvoidedLossHectares: 0,
    });
  });

  it('computes protected forest as buffer area × forest cover', () => {
    const impact = calculateDeforestationPreventionImpact(
      withBaseline(),
      new Date('2020-01-01T00:00:00.000Z')
    );
    expect(impact.protectedForestHectares).toBe(800);
    expect(impact.cumulativeAvoidedLossHectares).toBe(0);
    // 800 ha × (2% − 1%) at t = 0
    expect(impact.avoidedLossHectaresPerYear).toBe(8);
  });

  it('accumulates avoided loss with compound rates over time', () => {
    const start = new Date('2020-01-01T00:00:00.000Z').getTime();
    const impact = calculateDeforestationPreventionImpact(
      withBaseline(),
      new Date(start + 10 * YEAR_MS)
    );
    const expected = 800 * (Math.exp(-0.01 * 10) - Math.exp(-0.02 * 10));
    expect(impact.yearsProtected).toBe(10);
    expect(impact.cumulativeAvoidedLossHectares).toBeCloseTo(expected, 2);
  });

  it('claims no avoided loss when protection has zero effectiveness', () => {
    const start = new Date('2020-01-01T00:00:00.000Z').getTime();
    const impact = calculateDeforestationPreventionImpact(
      withBaseline({ protectionEffectivenessPercent: 0 }),
      new Date(start + 5 * YEAR_MS)
    );
    expect(impact.avoidedLossHectaresPerYear).toBe(0);
    expect(impact.cumulativeAvoidedLossHectares).toBe(0);
  });

  it('clamps out-of-range percentages and ignores future start dates', () => {
    const impact = calculateDeforestationPreventionImpact(
      withBaseline({ forestCoverPercent: 140, protectedSince: '2099-01-01' }),
      new Date('2026-01-01')
    );
    expect(impact.protectedForestHectares).toBe(1000);
    expect(impact.yearsProtected).toBe(0);
  });

  it('cites peer-reviewed sources with DOIs', () => {
    expect(PREVENTION_METHODOLOGY_REFERENCES.length).toBeGreaterThanOrEqual(3);
    for (const ref of PREVENTION_METHODOLOGY_REFERENCES) {
      expect(ref.doi).toMatch(/^10\.\d{4,}\//);
    }
  });
});
