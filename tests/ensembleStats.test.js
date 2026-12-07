import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  assertMatchingLength,
  calculatePercentile,
  computeConsensusProbabilities,
  computeCumulativeSeries,
  computeDayEnsembleStats,
  computeEnsembleSeriesStats,
} from '../src/analytics/ensembleStats.js';

describe('ensembleStats mathematical invariants', () => {
  it('computes mean, P10, P50, P90, prob1mm, and prob5mm accurately for a day', () => {
    // 10 members: 0, 0, 0.5, 1, 2, 4, 5, 8, 12, 20
    const members = [8, 0, 12, 2, 0.5, 20, 1, 5, 4, 0];
    const stats = computeDayEnsembleStats(members);

    assert.equal(stats.mean, 5.25);
    assert.equal(stats.p10, 0);
    assert.equal(stats.p50, 3);
    assert.equal(stats.p90, 12.8);
    assert.equal(stats.prob1mm, 70); // 7 of 10 >= 1.0
    assert.equal(stats.prob5mm, 40); // 4 of 10 >= 5.0
  });

  it('always satisfies p10 <= p50 <= p90 and 0 <= prob5mm <= prob1mm <= 100 across diverse member sets', () => {
    const datasets = [
      [0],
      [0, 0, 0, 0, 0],
      [100, 100, 100],
      [0.2, 0.9, 1.0, 4.99, 5.0, 18.7, 42.1],
      [15.3, 0, 2.1, null, 7.8, undefined, 0.4, 31.2, 1.0, 5.0],
      [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.1, 5.5, 12.2, 25.0],
    ];

    for (const sample of datasets) {
      const stats = computeDayEnsembleStats(sample);
      assert.ok(stats.p10 <= stats.p50, `Expected p10 (${stats.p10}) <= p50 (${stats.p50})`);
      assert.ok(stats.p50 <= stats.p90, `Expected p50 (${stats.p50}) <= p90 (${stats.p90})`);
      assert.ok(stats.prob1mm >= 0 && stats.prob1mm <= 100, 'prob1mm must be in [0, 100]');
      assert.ok(stats.prob5mm >= 0 && stats.prob5mm <= 100, 'prob5mm must be in [0, 100]');
      assert.ok(
        stats.prob5mm <= stats.prob1mm,
        `Expected prob5mm (${stats.prob5mm}) <= prob1mm (${stats.prob1mm})`
      );
    }
  });

  it('returns null stats when all members for a day are null or empty', () => {
    assert.deepEqual(computeDayEnsembleStats([null, undefined, Number.NaN]), {
      mean: null,
      p10: null,
      p50: null,
      p90: null,
      prob1mm: null,
      prob5mm: null,
    });
    assert.equal(calculatePercentile([], 0.5), null);
  });

  it('computes multi-day ensemble series stats and rejects array length mismatches', () => {
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09'];
    const members = [
      [0.0, 2.0, 10.0],
      [0.5, 6.0, 14.0],
      [1.0, 4.0, 6.0],
      [0.0, 8.0, null],
    ];

    const series = computeEnsembleSeriesStats(dates, members);
    assert.equal(series.mean.length, 3);
    assert.equal(series.p10.length, 3);
    assert.equal(series.p50.length, 3);
    assert.equal(series.p90.length, 3);
    assert.equal(series.prob1mm.length, 3);
    assert.equal(series.prob5mm.length, 3);

    for (let i = 0; i < dates.length; i += 1) {
      assert.ok(series.p10[i] <= series.p50[i] && series.p50[i] <= series.p90[i]);
      assert.ok(series.prob5mm[i] <= series.prob1mm[i]);
    }

    assert.throws(() => computeEnsembleSeriesStats(dates, [[0, 1]]), /Array length mismatch/);
    assert.throws(() => assertMatchingLength(dates, [1, 2], 'test'), /Array length mismatch/);
  });

  it('computes cumulative series matching exact prefix sums within < 0.001 tolerance', () => {
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
    const daily = [0.3, 4.7, 12.15, 0.85];
    const cumulative = computeCumulativeSeries(dates, daily);

    for (let k = 0; k < daily.length; k += 1) {
      const expected = daily.slice(0, k + 1).reduce((acc, v) => acc + v, 0);
      assert.ok(
        Math.abs(cumulative[k] - expected) < 0.001,
        `Day ${k}: expected ${expected}, got ${cumulative[k]}`
      );
    }
  });

  it('preserves null positions in cumulative series without inventing zeros and throws on length mismatch', () => {
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09'];
    const cumulative = computeCumulativeSeries(dates, [2.5, null, 3.5]);
    assert.deepEqual(cumulative, [2.5, null, 6]);
    assert.throws(() => computeCumulativeSeries(dates, [1.0]), /Array length mismatch/);
  });

  it('computes consensus probabilities across multiple ensemble summaries', () => {
    const dates = ['2026-12-07', '2026-12-08'];
    const gefs = { prob1mm: [40, 80], prob5mm: [10, 50] };
    const ecmwfEps = { prob1mm: [60, null], prob5mm: [20, null] };

    const consensus = computeConsensusProbabilities(dates, [gefs, ecmwfEps]);
    assert.deepEqual(consensus, {
      prob1mm: [50, 80],
      prob5mm: [15, 50],
    });
  });
});
