import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildVerificationScorecard,
  computeModelVerificationMetrics,
  computeVerificationWindow,
} from '../src/analytics/verification.js';
import { buildVerificationChartOption } from '../src/ui/scorecardView.js';

describe('verification window calculation (30 days ending at today - 5)', () => {
  it('computes exact 30-day consolidated ERA5-Land window', () => {
    const win = computeVerificationWindow('2026-12-07');
    assert.equal(win.endDate, '2026-12-02');
    assert.equal(win.startDate, '2026-11-03');
    assert.equal(win.dates.length, 30);
    assert.equal(win.dates[0], '2026-11-03');
    assert.equal(win.dates[29], '2026-12-02');
  });

  it('handles year boundaries and leap years accurately in UTC', () => {
    const win = computeVerificationWindow('2024-03-06');
    // endDate = 2024-03-01, 29 days earlier in leap year 2024 = 2024-02-01
    assert.equal(win.endDate, '2024-03-01');
    assert.equal(win.startDate, '2024-02-01');
    assert.equal(win.dates.length, 30);
    assert.ok(win.dates.includes('2024-02-29'));
  });
});

describe('verification metrics (MAE, Bias, rainDayAccuracyPct)', () => {
  it('computes MAE, positive/negative Bias, and binary rain-day accuracy (>= 1.0 mm)', () => {
    const dates = ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'];
    const observed = [0.0, 10.0, 2.0, 0.5];
    const predicted = [0.4, 8.0, 0.2, 1.5];

    // diffs: +0.4, -2.0, -1.8, +1.0 => abs sum = 5.2 => MAE = 1.3; bias sum = -2.4 => Bias = -0.6
    // rain >= 1.0: obs = [F, T, T, F], pred = [F, T, F, T] => hits = 2/4 = 50.0%
    const metrics = computeModelVerificationMetrics(dates, observed, predicted);
    assert.equal(metrics.mae, 1.3);
    assert.equal(metrics.bias, -0.6);
    assert.equal(metrics.rainDayAccuracyPct, 50);
    assert.equal(metrics.validDays, 4);
    assert.equal(metrics.missingDays, 0);
    assert.ok(metrics.mae >= 0);
  });

  it('guarantees MAE >= 0 and handles positive bias (overestimation)', () => {
    const dates = ['2026-11-03', '2026-11-04', '2026-11-05'];
    const observed = [0.0, 0.0, 1.0];
    const predicted = [3.0, 6.0, 4.0];

    const metrics = computeModelVerificationMetrics(dates, observed, predicted);
    assert.equal(metrics.mae, 4);
    assert.equal(metrics.bias, 4);
    assert.ok(metrics.mae >= 0);
    assert.equal(metrics.rainDayAccuracyPct, 33.3);
  });

  it('ignores null days without inventing zeros and returns null metrics when no valid overlap exists', () => {
    const dates = ['2026-11-03', '2026-11-04', '2026-11-05'];
    const observed = [0.0, 5.0, null];
    const predicted = [null, 7.0, 10.0];

    // Only index 1 has both valid: diff = +2.0, MAE = 2.0, Bias = +2.0, both >= 1.0 => 100%
    const partial = computeModelVerificationMetrics(dates, observed, predicted);
    assert.equal(partial.mae, 2);
    assert.equal(partial.bias, 2);
    assert.equal(partial.rainDayAccuracyPct, 100);
    assert.equal(partial.validDays, 1);
    assert.equal(partial.missingDays, 2);

    const empty = computeModelVerificationMetrics(dates, [null, null, null], [1.0, 2.0, 3.0]);
    assert.equal(empty.mae, null);
    assert.equal(empty.bias, null);
    assert.equal(empty.rainDayAccuracyPct, null);
    assert.equal(empty.validDays, 0);
    assert.equal(empty.missingDays, 3);
  });

  it('throws explicit error when dates and series lengths diverge', () => {
    const dates = ['2026-11-03', '2026-11-04'];
    assert.throws(
      () => computeModelVerificationMetrics(dates, [0.0], [0.0, 1.0]),
      /Array length mismatch/
    );
    assert.throws(
      () => computeModelVerificationMetrics(dates, [0.0, 1.0], [0.0]),
      /Array length mismatch/
    );
  });
});

describe('buildVerificationScorecard sorting and lead-day validation', () => {
  it('sorts models by lowest MAE first and places unavailable (null MAE) models last', () => {
    const dates = ['2026-11-03', '2026-11-04', '2026-11-05'];
    const observedMm = [0.0, 10.0, 4.0];

    const scorecard = buildVerificationScorecard({
      leadDays: 3,
      startDate: '2026-11-03',
      endDate: '2026-11-05',
      dates,
      observedMm,
      modelPredictions: [
        { modelKey: 'gfs', label: 'GFS', predictedMm: [5.0, 15.0, 9.0] }, // MAE 5.0
        { modelKey: 'ecmwf_aifs', label: 'ECMWF AIFS', predictedMm: [null, null, null] }, // MAE null
        { modelKey: 'ecmwf_ifs', label: 'ECMWF IFS', predictedMm: [0.0, 9.0, 5.0] }, // MAE 0.67
      ],
    });

    assert.equal(scorecard.leadDays, 3);
    assert.deepEqual(
      scorecard.models.map((m) => m.modelKey),
      ['ecmwf_ifs', 'gfs', 'ecmwf_aifs']
    );
    assert.ok(scorecard.models[0].mae >= 0);
    assert.ok(scorecard.models[0].mae < scorecard.models[1].mae);
    assert.equal(scorecard.models[2].mae, null);
  });

  it('rejects leadDays outside the closed list [1, 3, 5]', () => {
    const dates = ['2026-11-03'];
    assert.throws(
      () =>
        buildVerificationScorecard({
          leadDays: 2,
          startDate: '2026-11-03',
          endDate: '2026-11-03',
          dates,
          observedMm: [1.0],
          modelPredictions: [],
        }),
      /Invalid leadDays/
    );
  });

  it('builds localized Observed vs Predicted ECharts options for pt-BR and en-US', () => {
    const dates = ['2026-11-03', '2026-11-04'];
    const scorecard = buildVerificationScorecard({
      leadDays: 3,
      startDate: '2026-11-03',
      endDate: '2026-11-04',
      dates,
      observedMm: [0.0, 12.4],
      modelPredictions: [
        { modelKey: 'ecmwf_ifs', label: 'ECMWF IFS', predictedMm: [0.5, 10.2] },
        { modelKey: 'gfs', label: 'GFS', predictedMm: [1.0, 8.0] },
      ],
    });

    const ptOpt = buildVerificationChartOption(scorecard, 'pt-BR');
    assert.deepEqual(ptOpt.xAxis.data, ['03/11', '04/11']);
    assert.equal(ptOpt.series[0].name, 'Realizado (ERA5-Land)');
    assert.equal(ptOpt.series[0].type, 'bar');
    assert.equal(ptOpt.series.length, 3);

    const enOpt = buildVerificationChartOption(scorecard, 'en-US');
    assert.deepEqual(enOpt.xAxis.data, ['11/03', '11/04']);
    assert.equal(enOpt.series[0].name, 'Observed (ERA5-Land)');
  });
});
