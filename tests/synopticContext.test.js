import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { SYNOPTIC_PATTERNS, analyzeSynopticContext } from '../src/analytics/synopticContext.js';

const INDAIATUBA = { id: 3461335, name: 'Indaiatuba', latitude: -23.09, longitude: -47.22 };
const LONDON = { id: 2643743, name: 'London', latitude: 51.51, longitude: -0.13 };

const DEC_DATES = Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 7).padStart(2, '0')}`);

describe('synopticContext plain-language regional weather classifier', () => {
  it('identifies a ZCAS-like moisture corridor in Southeast Brazil during summer', () => {
    const result = analyzeSynopticContext(INDAIATUBA, {
      dates: DEC_DATES,
      centerSeries: {
        rainMm: [28, 16, 12, 18, 10, 4, 2, 0, 1, 0],
        cloudPct: [92, 85, 80, 88, 76, 70, 60, 40, 50, 40],
        tempMaxC: [26, 27, 27, 26, 28, 29, 29, 30, 30, 31],
        humidityPct: [90, 88, 86, 89, 82, 78, 75, 70, 72, 68],
      },
    });

    assert.equal(result.patternKey, 'zcas');
    assert.equal(result.severity, 'high');
    assert.equal(result.stats.longestWetStreak, 7);
    assert.equal(result.stats.peakRainMm, 28);
    assert.equal(result.stats.peakDate, '2026-12-07');
  });

  it('classifies persistent rain outside Brazil as moisture_corridor rather than ZCAS', () => {
    const result = analyzeSynopticContext(LONDON, {
      dates: DEC_DATES,
      centerSeries: {
        rainMm: [14, 10, 12, 15, 8, 2, 0, 0, 0, 0],
        cloudPct: [90, 88, 85, 92, 80, 75, 60, 55, 50, 45],
        tempMaxC: [10, 9, 10, 9, 11, 10, 11, 11, 10, 10],
        humidityPct: [88, 86, 85, 90, 82, 78, 75, 72, 70, 70],
      },
    });

    assert.equal(result.patternKey, 'moisture_corridor');
    assert.ok(SYNOPTIC_PATTERNS.includes(result.patternKey));
  });

  it('identifies a cold front passage when temperature drops sharply with rain', () => {
    const result = analyzeSynopticContext(INDAIATUBA, {
      dates: DEC_DATES,
      centerSeries: {
        rainMm: [0, 0, 18, 6, 0, 0, 0, 0, 0, 0],
        cloudPct: [20, 35, 85, 65, 25, 15, 15, 20, 20, 25],
        tempMaxC: [31, 32, 24, 21, 23, 25, 27, 28, 29, 29],
        humidityPct: [55, 60, 82, 74, 60, 55, 52, 54, 56, 58],
      },
    });

    assert.equal(result.patternKey, 'cold_front');
    assert.ok(result.stats.maxTempDropC >= 8);
    assert.equal(result.stats.tempDropDate, '2026-12-10');
  });

  it('identifies dry_block when rainfall is minimal over the forecast window', () => {
    const result = analyzeSynopticContext(INDAIATUBA, {
      dates: DEC_DATES,
      centerSeries: {
        rainMm: [0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0],
        cloudPct: [15, 10, 20, 25, 10, 10, 15, 20, 15, 10],
        tempMaxC: [30, 31, 31, 30, 31, 32, 32, 31, 31, 32],
        humidityPct: [45, 42, 44, 48, 40, 38, 40, 42, 43, 41],
      },
    });

    assert.equal(result.patternKey, 'dry_block');
    assert.equal(result.severity, 'low');
  });

  it('identifies convective_heat for warm humid days with intermittent showers', () => {
    const result = analyzeSynopticContext(INDAIATUBA, {
      dates: DEC_DATES,
      centerSeries: {
        rainMm: [0, 8, 0, 12, 0, 6, 0, 5, 0, 0],
        cloudPct: [40, 60, 35, 65, 40, 55, 35, 55, 30, 35],
        tempMaxC: [31, 30, 32, 31, 32, 31, 32, 30, 31, 32],
        humidityPct: [68, 74, 66, 75, 67, 72, 65, 71, 64, 65],
      },
    });

    assert.equal(result.patternKey, 'convective_heat');
  });
});
