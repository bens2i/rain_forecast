import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  GLOBE_MODES,
  buildForecastGlobeSeries,
  buildObservedGlobeSeries,
  classifyRainIntensity,
  computeColumnAltitude,
} from '../src/ui/globeView.js';
import { ForecastApiError } from '../src/services/forecastApi.js';

describe('globeView rain intensity classification and column altitude scale', () => {
  it('classifies rainfall strictly into the 4 GEMINI.md tiers plus unavailable', () => {
    assert.equal(classifyRainIntensity(0).tier, 'dry');
    assert.equal(classifyRainIntensity(0.1).tier, 'light');
    assert.equal(classifyRainIntensity(4.9).tier, 'light');
    assert.equal(classifyRainIntensity(5.0).tier, 'moderate');
    assert.equal(classifyRainIntensity(19.9).tier, 'moderate');
    assert.equal(classifyRainIntensity(20.0).tier, 'heavy');
    assert.equal(classifyRainIntensity(55.0).tier, 'heavy');
    assert.equal(classifyRainIntensity(null).tier, 'unavailable');
  });

  it('computes monotonically non-decreasing column altitudes proportional to mm', () => {
    const samples = [0, 0.2, 2.5, 5.0, 12.0, 20.0, 40.0, 60.0, 120.0];
    const altitudes = samples.map(computeColumnAltitude);

    for (let i = 1; i < altitudes.length; i += 1) {
      assert.ok(
        altitudes[i] >= altitudes[i - 1],
        `Expected altitude(${samples[i]})=${altitudes[i]} >= altitude(${samples[i - 1]})=${altitudes[i - 1]}`
      );
    }
    assert.ok(altitudes[0] > 0);
    assert.ok(altitudes[altitudes.length - 1] <= 0.6);
  });

  it('builds aligned 15-day globe forecast series from ensemble consensus with deterministic fallback', () => {
    const forecast = {
      cityId: 3461335,
      fetchedAt: '2026-12-07T12:00:00.000Z',
      dates: ['2026-12-07', '2026-12-08', '2026-12-09'],
      deterministic: {
        gfs: [0.0, 6.0, null],
        ecmwf_ifs: [0.0, 8.0, null],
        ecmwf_aifs: [0.0, null, null],
      },
      ensembles: {
        gefs: {
          mean: [2.0, null, null],
          p10: [0, null, null],
          p50: [2, null, null],
          p90: [4, null, null],
          prob1mm: [50, null, null],
          prob5mm: [10, null, null],
        },
        ecmwf_eps: {
          mean: [4.0, null, null],
          p10: [1, null, null],
          p50: [4, null, null],
          p90: [7, null, null],
          prob1mm: [70, null, null],
          prob5mm: [30, null, null],
        },
      },
      warnings: [],
    };

    const series = buildForecastGlobeSeries(forecast);
    assert.deepEqual(series.dates, forecast.dates);
    // Day 0: avg ensemble mean (2+4)/2 = 3; Day 1: fallback deterministic avg (6+8)/2 = 7; Day 2: null
    assert.deepEqual(series.valuesMm, [3, 7, null]);
  });

  it('rejects mismatched forecast arrays before building globe series', () => {
    assert.throws(
      () =>
        buildForecastGlobeSeries({
          dates: ['2026-12-07', '2026-12-08'],
          deterministic: { gfs: [1.0], ecmwf_ifs: [1.0, 2.0], ecmwf_aifs: [1.0, 2.0] },
          ensembles: {
            gefs: { mean: [1, 2], p10: [1, 2], p50: [1, 2], p90: [1, 2], prob1mm: [0, 0], prob5mm: [0, 0] },
            ecmwf_eps: { mean: [1, 2], p10: [1, 2], p50: [1, 2], p90: [1, 2], prob1mm: [0, 0], prob5mm: [0, 0] },
          },
        }),
      (err) => err instanceof ForecastApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );
  });

  it('builds aligned 30-day observed ERA5-Land globe series and rejects length mismatches', () => {
    assert.deepEqual(GLOBE_MODES, ['forecast', 'observed']);

    const observed = buildObservedGlobeSeries({
      dates: ['2026-11-03', '2026-11-04', '2026-11-05'],
      observedMm: [0.0, 14.2, null],
    });
    assert.deepEqual(observed.dates, ['2026-11-03', '2026-11-04', '2026-11-05']);
    assert.deepEqual(observed.valuesMm, [0, 14.2, null]);

    assert.throws(
      () =>
        buildObservedGlobeSeries({
          dates: ['2026-11-03', '2026-11-04'],
          observedMm: [1.0],
        }),
      /Array length mismatch/
    );
  });
});
