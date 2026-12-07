import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  GLOBE_MODES,
  bilinearSample,
  buildForecastGlobeSeries,
  buildObservedGlobeSeries,
  classifyRainIntensity,
  computeEdgeFeather,
  computeMarkerRadius,
  computeRainCloudRgba,
  latToMercatorY,
  mercatorYToLat,
} from '../src/ui/globeView.js';
import { ForecastApiError } from '../src/services/forecastApi.js';

describe('globeView (2D Leaflet map) rain intensity classification and marker radius scale', () => {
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

  it('computes monotonically non-decreasing marker radii proportional to mm', () => {
    const samples = [0, 0.2, 2.5, 5.0, 12.0, 20.0, 40.0, 60.0, 120.0];
    const radii = samples.map(computeMarkerRadius);

    for (let i = 1; i < radii.length; i += 1) {
      assert.ok(
        radii[i] >= radii[i - 1],
        `Expected radius(${samples[i]})=${radii[i]} >= radius(${samples[i - 1]})=${radii[i - 1]}`
      );
    }
    assert.ok(radii[0] >= 7);
    assert.ok(radii[radii.length - 1] <= 36);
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

  it('interpolates 5x5 regional grids smoothly, feathers outer edges to 0, and maps rain/clouds to RGBA', () => {
    const grid = [0, 10, 20, 30]; // 2x2
    assert.equal(bilinearSample(grid, 2, 2, 0, 0), 0);
    assert.equal(bilinearSample(grid, 2, 2, 1, 1), 30);
    assert.equal(bilinearSample(grid, 2, 2, 0.5, 0.5), 15);

    assert.equal(computeEdgeFeather(0, 0.5), 0);
    assert.equal(computeEdgeFeather(0.5, 1), 0);
    assert.equal(computeEdgeFeather(0.5, 0.5), 1);

    const clearSky = computeRainCloudRgba(0, 10, 1);
    assert.equal(clearSky[3], 0);

    const cloudyDry = computeRainCloudRgba(0, 90, 1);
    assert.ok(cloudyDry[3] > 0 && cloudyDry[3] < 100);

    const heavyRain = computeRainCloudRgba(35, 95, 1);
    assert.ok(heavyRain[3] > 180);
    assert.ok(heavyRain[0] > 200); // warm orange/red channel
  });

  it('converts latitudes to Web Mercator Y and back accurately across continental spans', () => {
    for (const lat of [-60, -41.09, -23.09, -5.09, 0, 25, 51.51]) {
      const roundTrip = mercatorYToLat(latToMercatorY(lat));
      assert.ok(Math.abs(roundTrip - lat) < 1e-6, `Expected ${roundTrip} ≈ ${lat}`);
    }
    assert.ok(latToMercatorY(-5) > latToMercatorY(-41));
  });
});
