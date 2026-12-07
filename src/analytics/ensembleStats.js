/**
 * Ensemble precipitation statistics: mean, P10, P50, P90, cumulative rainfall,
 * and rain probability consensus (>= 1 mm and >= 5 mm).
 */

import { FORECAST_CONFIG } from '../config.js';

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function assertMatchingLength(dates, series, label = 'series') {
  if (!Array.isArray(dates)) {
    throw new TypeError('dates must be an array.');
  }
  if (!Array.isArray(series)) {
    throw new TypeError(`${label} must be an array.`);
  }
  if (dates.length !== series.length) {
    throw new Error(
      `Array length mismatch for ${label}: expected ${dates.length} entries to match dates, got ${series.length}.`
    );
  }
}

export function calculatePercentile(sortedValues, quantile) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) {
    return null;
  }
  if (typeof quantile !== 'number' || quantile < 0 || quantile > 1) {
    throw new RangeError('quantile must be a number between 0 and 1.');
  }
  if (sortedValues.length === 1) {
    return sortedValues[0];
  }

  const index = (sortedValues.length - 1) * quantile;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);

  if (lower === upper) {
    return sortedValues[lower];
  }

  const weight = index - lower;
  return sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight;
}

export function computeDayEnsembleStats(
  memberValues,
  {
    threshold1mm = FORECAST_CONFIG.RAIN_DAY_THRESHOLD_MM,
    threshold5mm = FORECAST_CONFIG.MODERATE_RAIN_THRESHOLD_MM,
  } = {}
) {
  if (!Array.isArray(memberValues)) {
    throw new TypeError('memberValues must be an array.');
  }

  const valid = memberValues.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (valid.length === 0) {
    return {
      mean: null,
      p10: null,
      p50: null,
      p90: null,
      prob1mm: null,
      prob5mm: null,
    };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  const count1mm = sorted.filter((value) => value >= threshold1mm).length;
  const count5mm = sorted.filter((value) => value >= threshold5mm).length;

  return {
    mean: roundTo(sum / sorted.length, 2),
    p10: roundTo(calculatePercentile(sorted, 0.1), 2),
    p50: roundTo(calculatePercentile(sorted, 0.5), 2),
    p90: roundTo(calculatePercentile(sorted, 0.9), 2),
    prob1mm: roundTo((count1mm / sorted.length) * 100, 1),
    prob5mm: roundTo((count5mm / sorted.length) * 100, 1),
  };
}

export function computeEnsembleSeriesStats(dates, memberSeriesList) {
  if (!Array.isArray(dates)) {
    throw new TypeError('dates must be an array.');
  }
  if (!Array.isArray(memberSeriesList)) {
    throw new TypeError('memberSeriesList must be an array of member series.');
  }

  memberSeriesList.forEach((series, idx) => {
    assertMatchingLength(dates, series, `memberSeries[${idx}]`);
  });

  const mean = [];
  const p10 = [];
  const p50 = [];
  const p90 = [];
  const prob1mm = [];
  const prob5mm = [];

  for (let dayIndex = 0; dayIndex < dates.length; dayIndex += 1) {
    const valuesForDay = memberSeriesList.map((series) => series[dayIndex]);
    const stats = computeDayEnsembleStats(valuesForDay);
    mean.push(stats.mean);
    p10.push(stats.p10);
    p50.push(stats.p50);
    p90.push(stats.p90);
    prob1mm.push(stats.prob1mm);
    prob5mm.push(stats.prob5mm);
  }

  return { mean, p10, p50, p90, prob1mm, prob5mm };
}

export function computeCumulativeSeries(dates, dailyValues) {
  assertMatchingLength(dates, dailyValues, 'dailyValues');

  const cumulative = [];
  let runningTotal = 0;

  for (let i = 0; i < dailyValues.length; i += 1) {
    const value = dailyValues[i];
    if (typeof value === 'number' && Number.isFinite(value)) {
      runningTotal += value;
      cumulative.push(roundTo(runningTotal, 4));
    } else {
      cumulative.push(null);
    }
  }

  return cumulative;
}

export function computeConsensusProbabilities(dates, ensembleSummaries) {
  if (!Array.isArray(dates)) {
    throw new TypeError('dates must be an array.');
  }
  if (!Array.isArray(ensembleSummaries)) {
    throw new TypeError('ensembleSummaries must be an array.');
  }

  const validSummaries = ensembleSummaries.filter((summary) => summary && typeof summary === 'object');
  validSummaries.forEach((summary, idx) => {
    assertMatchingLength(dates, summary.prob1mm, `ensemble[${idx}].prob1mm`);
    assertMatchingLength(dates, summary.prob5mm, `ensemble[${idx}].prob5mm`);
  });

  const prob1mm = [];
  const prob5mm = [];

  for (let i = 0; i < dates.length; i += 1) {
    const vals1 = validSummaries
      .map((s) => s.prob1mm[i])
      .filter((v) => typeof v === 'number' && Number.isFinite(v));
    const vals5 = validSummaries
      .map((s) => s.prob5mm[i])
      .filter((v) => typeof v === 'number' && Number.isFinite(v));

    prob1mm.push(vals1.length > 0 ? roundTo(vals1.reduce((a, b) => a + b, 0) / vals1.length, 1) : null);
    prob5mm.push(vals5.length > 0 ? roundTo(vals5.reduce((a, b) => a + b, 0) / vals5.length, 1) : null);
  }

  return { prob1mm, prob5mm };
}
