/**
 * Historical precipitation verification metrics (Phase 4):
 * - Closed 30-day window ending at (today - 5 days) for ERA5-Land consolidation lag
 * - MAE, Bias, and Rain-Day Binary Accuracy (>= 1.0 mm)
 * - Scorecard assembly and ranking by lowest MAE first
 */

import { FORECAST_CONFIG, VERIFICATION_CONFIG } from '../config.js';
import { assertMatchingLength } from './ensembleStats.js';

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function formatUtcDateIso(utcDate) {
  const year = utcDate.getUTCFullYear();
  const month = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toUtcMidnight(referenceDate) {
  if (typeof referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
    const [y, m, d] = referenceDate.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }
  const date = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid referenceDate for verification window.');
  }
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function computeVerificationWindow(
  referenceDate = new Date(),
  {
    windowDays = VERIFICATION_CONFIG.WINDOW_DAYS,
    lagDays = VERIFICATION_CONFIG.ERA5_LAG_DAYS,
  } = {}
) {
  const todayUtc = toUtcMidnight(referenceDate);

  const endUtc = new Date(todayUtc.getTime());
  endUtc.setUTCDate(endUtc.getUTCDate() - lagDays);

  const startUtc = new Date(endUtc.getTime());
  startUtc.setUTCDate(startUtc.getUTCDate() - (windowDays - 1));

  const dates = [];
  for (let i = 0; i < windowDays; i += 1) {
    const cursor = new Date(startUtc.getTime());
    cursor.setUTCDate(startUtc.getUTCDate() + i);
    dates.push(formatUtcDateIso(cursor));
  }

  return {
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    dates,
  };
}

export function computeModelVerificationMetrics(
  dates,
  observedMm,
  predictedMm,
  { thresholdMm = FORECAST_CONFIG.RAIN_DAY_THRESHOLD_MM } = {}
) {
  assertMatchingLength(dates, observedMm, 'observedMm');
  assertMatchingLength(dates, predictedMm, 'predictedMm');

  let absErrorSum = 0;
  let biasSum = 0;
  let binaryHits = 0;
  let validDays = 0;

  for (let i = 0; i < dates.length; i += 1) {
    const obs = observedMm[i];
    const pred = predictedMm[i];
    if (
      typeof obs === 'number' &&
      Number.isFinite(obs) &&
      typeof pred === 'number' &&
      Number.isFinite(pred)
    ) {
      const diff = pred - obs;
      absErrorSum += Math.abs(diff);
      biasSum += diff;
      if ((pred >= thresholdMm) === (obs >= thresholdMm)) {
        binaryHits += 1;
      }
      validDays += 1;
    }
  }

  const missingDays = dates.length - validDays;
  if (validDays === 0) {
    return {
      mae: null,
      bias: null,
      rainDayAccuracyPct: null,
      validDays: 0,
      missingDays,
    };
  }

  const rawMae = absErrorSum / validDays;
  const rawBias = biasSum / validDays;
  const rawAcc = (binaryHits / validDays) * 100;

  return {
    mae: Math.max(0, roundTo(rawMae, 2)),
    bias: roundTo(rawBias, 2) === 0 ? 0 : roundTo(rawBias, 2),
    rainDayAccuracyPct: roundTo(rawAcc, 1),
    validDays,
    missingDays,
  };
}

function compareScorecardModels(a, b) {
  const aHasMae = typeof a.mae === 'number' && Number.isFinite(a.mae);
  const bHasMae = typeof b.mae === 'number' && Number.isFinite(b.mae);

  if (aHasMae && !bHasMae) return -1;
  if (!aHasMae && bHasMae) return 1;
  if (!aHasMae && !bHasMae) return a.label.localeCompare(b.label);

  if (a.mae !== b.mae) {
    return a.mae - b.mae;
  }

  if (a.rainDayAccuracyPct !== b.rainDayAccuracyPct) {
    return b.rainDayAccuracyPct - a.rainDayAccuracyPct;
  }

  const absBiasDiff = Math.abs(a.bias) - Math.abs(b.bias);
  if (absBiasDiff !== 0) {
    return absBiasDiff;
  }

  return a.label.localeCompare(b.label);
}

export function buildVerificationScorecard({
  leadDays,
  startDate,
  endDate,
  dates,
  observedMm,
  modelPredictions,
}) {
  if (!VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS.includes(leadDays)) {
    throw new RangeError(
      `Invalid leadDays: ${leadDays}. Allowed values are ${VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS.join(', ')}.`
    );
  }

  assertMatchingLength(dates, observedMm, 'observedMm');
  if (!Array.isArray(modelPredictions)) {
    throw new TypeError('modelPredictions must be an array.');
  }

  const models = modelPredictions.map((entry) => {
    assertMatchingLength(dates, entry.predictedMm, `predictedMm[${entry.modelKey}]`);
    const metrics = computeModelVerificationMetrics(dates, observedMm, entry.predictedMm);
    return {
      modelKey: entry.modelKey,
      label: entry.label,
      mae: metrics.mae,
      bias: metrics.bias,
      rainDayAccuracyPct: metrics.rainDayAccuracyPct,
      predictedMm: [...entry.predictedMm],
      validDays: metrics.validDays,
      missingDays: metrics.missingDays,
    };
  });

  models.sort(compareScorecardModels);

  return {
    leadDays,
    startDate,
    endDate,
    dates: [...dates],
    observedMm: [...observedMm],
    models,
  };
}
