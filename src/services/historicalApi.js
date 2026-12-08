/**
 * Open-Meteo Historical Verification API client:
 * - Observed rainfall: Archive API (30-day window ending at today - 5 days, default ERA5-Land/ERA5 seamless)
 * - Past forecasts: Previous Runs API via hourly precipitation_previous_day{1,3,5} aggregated to daily totals
 * - Builds precomputed VerificationScorecards for D-1, D-3, and D-5 with 6-hour localStorage cache.
 */

import {
  API_ENDPOINTS,
  CACHE_TTL_MS,
  DETERMINISTIC_MODELS,
  VERIFICATION_CONFIG,
} from '../config.js';
import { assertMatchingLength } from '../analytics/ensembleStats.js';
import {
  buildVerificationScorecard,
  computeVerificationWindow,
} from '../analytics/verification.js';
import { getCached, setCached } from './cache.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const HISTORICAL_CACHE_PREFIX = 'rain_forecast_hist_v2_';

export class HistoricalApiError extends Error {
  constructor(code, { status = null, modelKey = null, cause = null, detail = null } = {}) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'HistoricalApiError';
    this.code = code;
    this.status = status;
    this.modelKey = modelKey;
    if (cause !== null) {
      this.cause = cause;
    }
  }
}

export function buildHistoricalCacheKey(cityId, startDate, endDate) {
  return `${HISTORICAL_CACHE_PREFIX}${String(cityId).trim()}_${startDate}_${endDate}`;
}

export function buildArchiveUrl(city, startDate, endDate) {
  const url = new URL(API_ENDPOINTS.ARCHIVE);
  url.searchParams.set('latitude', String(city.latitude));
  url.searchParams.set('longitude', String(city.longitude));
  url.searchParams.set('start_date', startDate);
  url.searchParams.set('end_date', endDate);
  url.searchParams.set('daily', 'precipitation_sum');
  url.searchParams.set('timezone', city.timezone || 'auto');
  return url.toString();
}

export function buildPreviousRunsUrl(
  city,
  apiModel,
  startDate,
  endDate,
  leadDaysList = VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS
) {
  const url = new URL(API_ENDPOINTS.PREVIOUS_RUNS);
  const hourlyVars = leadDaysList.map((lead) => `precipitation_previous_day${lead}`).join(',');
  url.searchParams.set('latitude', String(city.latitude));
  url.searchParams.set('longitude', String(city.longitude));
  url.searchParams.set('start_date', startDate);
  url.searchParams.set('end_date', endDate);
  url.searchParams.set('hourly', hourlyVars);
  url.searchParams.set('models', apiModel);
  url.searchParams.set('timezone', city.timezone || 'auto');
  return url.toString();
}

function normalizePrecipitationValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value === 0 ? 0 : value;
  }
  return null;
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function extractValidDates(payload, modelKey) {
  const dates = payload?.daily?.time;
  if (!Array.isArray(dates) || dates.length === 0) {
    throw new HistoricalApiError('INVALID_DATA', {
      modelKey,
      detail: 'Missing or empty daily.time array.',
    });
  }
  for (const date of dates) {
    if (typeof date !== 'string' || !ISO_DATE_RE.test(date)) {
      throw new HistoricalApiError('INVALID_DATA', {
        modelKey,
        detail: `Invalid ISO date "${date}" in daily.time.`,
      });
    }
  }
  return dates;
}

export function parseArchivePayload(payload) {
  const dates = extractValidDates(payload, 'era5_land');
  const daily = payload.daily;
  const raw = Array.isArray(daily.precipitation_sum)
    ? daily.precipitation_sum
    : Array.isArray(daily.precipitation_sum_era5_land)
      ? daily.precipitation_sum_era5_land
      : null;

  if (!raw) {
    throw new HistoricalApiError('INVALID_DATA', {
      modelKey: 'era5_land',
      detail: 'Missing precipitation_sum in Archive response.',
    });
  }

  if (dates.length !== raw.length) {
    throw new HistoricalApiError('ARRAY_LENGTH_MISMATCH', {
      modelKey: 'era5_land',
      detail: `dates (${dates.length}) !== precipitation_sum (${raw.length})`,
    });
  }

  return {
    dates,
    observedMm: raw.map(normalizePrecipitationValue),
  };
}

export function aggregateHourlyToDailySums(timestamps, hourlyValues, modelKey = 'previous_runs') {
  if (!Array.isArray(timestamps) || !Array.isArray(hourlyValues)) {
    throw new HistoricalApiError('INVALID_DATA', {
      modelKey,
      detail: 'Hourly timestamps and values must be arrays.',
    });
  }
  if (timestamps.length !== hourlyValues.length) {
    throw new HistoricalApiError('ARRAY_LENGTH_MISMATCH', {
      modelKey,
      detail: `hourly.time (${timestamps.length}) !== hourly values (${hourlyValues.length})`,
    });
  }

  const orderedDates = [];
  const buckets = new Map();

  for (let i = 0; i < timestamps.length; i += 1) {
    const ts = timestamps[i];
    if (typeof ts !== 'string' || !ISO_DATETIME_RE.test(ts)) {
      throw new HistoricalApiError('INVALID_DATA', {
        modelKey,
        detail: `Invalid ISO timestamp "${ts}" in hourly.time.`,
      });
    }

    const dayIso = ts.slice(0, 10);
    if (!buckets.has(dayIso)) {
      orderedDates.push(dayIso);
      buckets.set(dayIso, { sum: 0, validCount: 0 });
    }

    const val = normalizePrecipitationValue(hourlyValues[i]);
    if (val !== null) {
      const bucket = buckets.get(dayIso);
      bucket.sum += val;
      bucket.validCount += 1;
    }
  }

  const dailyValues = orderedDates.map((dayIso) => {
    const bucket = buckets.get(dayIso);
    return bucket.validCount > 0 ? roundTo(bucket.sum, 2) : null;
  });

  return { dates: orderedDates, values: dailyValues };
}

export function parsePreviousRunsPayload(
  payload,
  apiModel,
  modelKey = apiModel,
  leadDaysList = VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS
) {
  // Primary format: Open-Meteo Previous Runs hourly endpoint aggregated into daily totals.
  if (payload?.hourly && Array.isArray(payload.hourly.time) && payload.hourly.time.length > 0) {
    const hourly = payload.hourly;
    const timestamps = hourly.time;
    let dates = null;
    const byLead = {};

    for (const lead of leadDaysList) {
      const baseKey = `precipitation_previous_day${lead}`;
      const modelScopedKey = `${baseKey}_${apiModel}`;
      const raw = Array.isArray(hourly[baseKey])
        ? hourly[baseKey]
        : Array.isArray(hourly[modelScopedKey])
          ? hourly[modelScopedKey]
          : null;

      if (!raw) {
        if (!dates) {
          dates = [...new Set(timestamps.map((ts) => String(ts).slice(0, 10)))];
        }
        byLead[lead] = Array.from({ length: dates.length }, () => null);
        continue;
      }

      const aggregated = aggregateHourlyToDailySums(timestamps, raw, modelKey);
      if (!dates) {
        dates = aggregated.dates;
      }
      byLead[lead] = aggregated.values;
    }

    return { dates: dates ?? [], byLead };
  }

  // Fallback format: daily payload (if ever returned directly).
  const dates = extractValidDates(payload, modelKey);
  const daily = payload.daily;
  const byLead = {};

  for (const lead of leadDaysList) {
    const baseKey = `precipitation_sum_previous_day${lead}`;
    const modelScopedKey = `${baseKey}_${apiModel}`;
    const raw = Array.isArray(daily[baseKey])
      ? daily[baseKey]
      : Array.isArray(daily[modelScopedKey])
        ? daily[modelScopedKey]
        : null;

    if (!raw) {
      byLead[lead] = Array.from({ length: dates.length }, () => null);
      continue;
    }

    if (dates.length !== raw.length) {
      throw new HistoricalApiError('ARRAY_LENGTH_MISMATCH', {
        modelKey,
        detail: `dates (${dates.length}) !== ${baseKey} (${raw.length})`,
      });
    }

    byLead[lead] = raw.map(normalizePrecipitationValue);
  }

  return { dates, byLead };
}

function alignSeriesToDates(canonicalDates, sourceDates, sourceValues, label) {
  assertMatchingLength(sourceDates, sourceValues, label);
  const byDate = new Map();
  for (let i = 0; i < sourceDates.length; i += 1) {
    byDate.set(sourceDates[i], sourceValues[i]);
  }
  return canonicalDates.map((date) => (byDate.has(date) ? byDate.get(date) : null));
}

async function fetchJson(url, { modelKey, signal, fetchImpl }) {
  if (typeof fetchImpl !== 'function') {
    throw new HistoricalApiError('NETWORK_ERROR', { modelKey });
  }

  let response;
  try {
    response = await fetchImpl(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw error;
    }
    throw new HistoricalApiError('NETWORK_ERROR', { modelKey, cause: error });
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new HistoricalApiError('RATE_LIMIT', { status: 429, modelKey });
    }
    throw new HistoricalApiError('HTTP_ERROR', { status: response.status, modelKey });
  }

  try {
    return await response.json();
  } catch (error) {
    throw new HistoricalApiError('INVALID_DATA', { modelKey, cause: error });
  }
}

export function validateHistoricalBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') {
    throw new HistoricalApiError('INVALID_DATA', { detail: 'Historical bundle must be an object.' });
  }
  if (!Array.isArray(bundle.dates) || bundle.dates.length === 0) {
    throw new HistoricalApiError('INVALID_DATA', { detail: 'Historical dates must be a non-empty array.' });
  }
  if (!Array.isArray(bundle.observedMm) || bundle.observedMm.length !== bundle.dates.length) {
    throw new HistoricalApiError('ARRAY_LENGTH_MISMATCH', {
      modelKey: 'era5_land',
      detail: 'observedMm length does not match dates.',
    });
  }
  for (const lead of VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS) {
    const scorecard = bundle.scorecards?.[lead];
    if (!scorecard || !Array.isArray(scorecard.models)) {
      throw new HistoricalApiError('INVALID_DATA', { detail: `Missing scorecard for lead D-${lead}.` });
    }
    for (const model of scorecard.models) {
      if (!Array.isArray(model.predictedMm) || model.predictedMm.length !== bundle.dates.length) {
        throw new HistoricalApiError('ARRAY_LENGTH_MISMATCH', {
          modelKey: model.modelKey,
          detail: `predictedMm length mismatch for ${model.modelKey} at D-${lead}.`,
        });
      }
    }
  }
  return true;
}

export async function fetchHistoricalVerification(
  city,
  {
    forceRefresh = false,
    referenceDate = new Date(),
    signal,
    fetchImpl = globalThis.fetch,
    storage,
    now = Date.now(),
  } = {}
) {
  if (
    !city ||
    typeof city !== 'object' ||
    city.id === undefined ||
    city.id === null ||
    typeof city.latitude !== 'number' ||
    typeof city.longitude !== 'number'
  ) {
    throw new HistoricalApiError('INVALID_DATA', { detail: 'Valid CitySelection is required.' });
  }

  const { startDate, endDate, dates } = computeVerificationWindow(referenceDate);
  const cacheKey = buildHistoricalCacheKey(city.id, startDate, endDate);
  const cacheOptions = storage !== undefined ? { storage, now } : { now };

  if (!forceRefresh) {
    const cached = getCached(cacheKey, cacheOptions);
    if (cached) {
      try {
        validateHistoricalBundle(cached);
        return { historical: cached, fromCache: true };
      } catch {
        // Ignore stale or incompatible cache entries.
      }
    }
  }

  const archivePromise = fetchJson(buildArchiveUrl(city, startDate, endDate), {
    modelKey: 'era5_land',
    signal,
    fetchImpl,
  }).then(parseArchivePayload);

  const deterministicModels = Object.values(DETERMINISTIC_MODELS);
  const previousRunTasks = deterministicModels.map((model) =>
    fetchJson(buildPreviousRunsUrl(city, model.apiModel, startDate, endDate), {
      modelKey: model.key,
      signal,
      fetchImpl,
    })
      .then((payload) => parsePreviousRunsPayload(payload, model.apiModel, model.key))
      .then(
        (value) => ({ status: 'fulfilled', model, value }),
        (reason) => ({ status: 'rejected', model, reason })
      )
  );

  const [archiveOutcome, ...modelOutcomes] = await Promise.all([
    archivePromise.then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason })
    ),
    ...previousRunTasks,
  ]);

  const abortEntry = [archiveOutcome, ...modelOutcomes].find(
    (item) => item.status === 'rejected' && item.reason?.name === 'AbortError'
  );
  if (abortEntry) {
    throw abortEntry.reason;
  }

  if (archiveOutcome.status === 'rejected') {
    throw archiveOutcome.reason;
  }

  const observedMm = alignSeriesToDates(
    dates,
    archiveOutcome.value.dates,
    archiveOutcome.value.observedMm,
    'era5_land.observedMm'
  );

  let hasFailedModelRequest = false;
  const predictionsByLead = {};
  const warningsByLead = {};

  for (const lead of VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS) {
    predictionsByLead[lead] = [];
    warningsByLead[lead] = [];
  }

  for (const outcome of modelOutcomes) {
    const { model } = outcome;
    if (outcome.status === 'rejected') {
      hasFailedModelRequest = true;
      for (const lead of VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS) {
        predictionsByLead[lead].push({
          modelKey: model.key,
          label: model.label,
          predictedMm: Array.from({ length: dates.length }, () => null),
        });
        warningsByLead[lead].push({
          modelKey: model.key,
          label: model.label,
          reason: 'UNAVAILABLE',
        });
      }
      continue;
    }

    for (const lead of VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS) {
      const alignedPred = alignSeriesToDates(
        dates,
        outcome.value.dates,
        outcome.value.byLead[lead],
        `${model.key}.D-${lead}`
      );
      predictionsByLead[lead].push({
        modelKey: model.key,
        label: model.label,
        predictedMm: alignedPred,
      });

      const missingDays = alignedPred.filter((v) => v === null).length;
      if (missingDays === dates.length) {
        warningsByLead[lead].push({
          modelKey: model.key,
          label: model.label,
          reason: 'UNAVAILABLE',
        });
      } else if (missingDays > 0) {
        warningsByLead[lead].push({
          modelKey: model.key,
          label: model.label,
          reason: 'PARTIAL_DATA',
          missingDays,
        });
      }
    }
  }

  const scorecards = {};
  for (const lead of VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS) {
    scorecards[lead] = buildVerificationScorecard({
      leadDays: lead,
      startDate,
      endDate,
      dates,
      observedMm,
      modelPredictions: predictionsByLead[lead],
    });
  }

  const historical = {
    cityId: city.id,
    fetchedAt: new Date(now).toISOString(),
    startDate,
    endDate,
    dates,
    observedMm,
    scorecards,
    warningsByLead,
  };

  validateHistoricalBundle(historical);

  if (!hasFailedModelRequest) {
    const setOptions = storage !== undefined ? { ttlMs: CACHE_TTL_MS, storage, now } : { ttlMs: CACHE_TTL_MS, now };
    setCached(cacheKey, historical, setOptions);
  }

  return { historical, fromCache: false };
}
