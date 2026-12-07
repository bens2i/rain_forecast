import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCumulativeChartOption,
  buildDailyTableRows,
  buildPlumeChartOption,
} from '../src/ui/forecastCharts.js';
import { ForecastApiError } from '../src/services/forecastApi.js';

const SAMPLE_FORECAST = {
  cityId: 3461335,
  fetchedAt: '2026-12-07T12:00:00.000Z',
  dates: ['2026-12-07', '2026-12-08', '2026-12-09'],
  deterministic: {
    gfs: [0.0, 4.2, 10.0],
    ecmwf_ifs: [0.2, 5.1, 8.5],
    ecmwf_aifs: [0.0, 3.8, null],
  },
  ensembles: {
    gefs: {
      mean: [0.5, 4.0, 9.0],
      p10: [0.0, 1.2, 3.0],
      p50: [0.2, 3.9, 8.5],
      p90: [1.5, 8.4, 15.0],
      prob1mm: [30, 85, 95],
      prob5mm: [5, 42, 70],
    },
    ecmwf_eps: {
      mean: [0.4, 4.8, 11.0],
      p10: [0.0, 2.0, 4.0],
      p50: [0.3, 4.5, 10.5],
      p90: [1.2, 9.1, 18.0],
      prob1mm: [28, 90, 95],
      prob5mm: [4, 48, 80],
    },
  },
  warnings: [],
};

describe('forecastCharts pure builders and i18n reactivity', () => {
  it('builds localized plume chart options for pt-BR and en-US with accurate P10-P90 deltas', () => {
    const ptOption = buildPlumeChartOption(SAMPLE_FORECAST, 'pt-BR');
    assert.deepEqual(ptOption.xAxis.data, ['07/12', '08/12', '09/12']);
    assert.equal(ptOption.yAxis.name, 'Chuva (mm/dia)');
    assert.ok(ptOption.legend.data.includes('GEFS (Média)'));
    assert.ok(ptOption.legend.data.includes('ECMWF EPS (P10–P90)'));

    const gefsBandSeries = ptOption.series.find((s) => s.name === 'GEFS (P10–P90)');
    assert.deepEqual(gefsBandSeries.data, [1.5, 7.2, 12]);

    const enOption = buildPlumeChartOption(SAMPLE_FORECAST, 'en-US');
    assert.deepEqual(enOption.xAxis.data, ['12/07', '12/08', '12/09']);
    assert.equal(enOption.yAxis.name, 'Rain (mm/day)');
    assert.ok(enOption.legend.data.includes('GEFS (Mean)'));
    assert.ok(enOption.legend.data.includes('ECMWF EPS (Mean)'));
  });

  it('builds cumulative chart options matching day-by-day prefix sums for all 5 models', () => {
    const ptCum = buildCumulativeChartOption(SAMPLE_FORECAST, 'pt-BR');
    assert.equal(ptCum.yAxis.name, 'Acumulado (mm)');
    assert.equal(ptCum.series.length, 5);

    const gfsSeries = ptCum.series.find((s) => s.name === 'GFS');
    assert.deepEqual(gfsSeries.data, [0, 4.2, 14.2]);

    const aifsSeries = ptCum.series.find((s) => s.name === 'ECMWF AIFS');
    assert.deepEqual(aifsSeries.data, [0, 3.8, null]);

    const enCum = buildCumulativeChartOption(SAMPLE_FORECAST, 'en-US');
    assert.equal(enCum.yAxis.name, 'Cumulative (mm)');
  });

  it('builds daily consensus table rows with expected mm, averaged probabilities, and preserves nulls', () => {
    const rows = buildDailyTableRows(SAMPLE_FORECAST);
    assert.equal(rows.length, 3);
    assert.equal(rows[0].expectedMm, 0.45); // avg(0.5, 0.4)
    assert.equal(rows[1].expectedMm, 4.4); // avg(4.0, 4.8)
    assert.equal(rows[2].expectedMm, 10); // avg(9.0, 11.0)
    assert.equal(rows[0].prob1mm, 29); // avg(30, 28)
    assert.equal(rows[0].prob5mm, 4.5); // avg(5, 4)
    assert.equal(rows[1].prob1mm, 87.5); // avg(85, 90)
    assert.equal(rows[1].prob5mm, 45); // avg(42, 48)
    assert.equal(rows[2].ecmwf_aifs, null);
  });

  it('throws explicit ARRAY_LENGTH_MISMATCH before plotting when series lengths diverge', () => {
    const malformed = {
      ...SAMPLE_FORECAST,
      deterministic: {
        ...SAMPLE_FORECAST.deterministic,
        gfs: [0.0, 4.2], // missing 3rd day
      },
    };

    assert.throws(
      () => buildPlumeChartOption(malformed, 'pt-BR'),
      (err) => err instanceof ForecastApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );
    assert.throws(
      () => buildCumulativeChartOption(malformed, 'en-US'),
      (err) => err instanceof ForecastApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );
    assert.throws(
      () => buildDailyTableRows(malformed),
      (err) => err instanceof ForecastApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );
  });
});
