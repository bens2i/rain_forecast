/**
 * Open-Meteo 15-day forecast API client.
 * Collects and normalizes the closed list of deterministic (GFS, ECMWF IFS, ECMWF AIFS)
 * and ensemble (GEFS, ECMWF EPS) models into DailyForecastSeries with 6-hour localStorage caching.
 */

import {
  API_ENDPOINTS,
  CACHE_TTL_MS,
  DETERMINISTIC_MODELS,
  ENSEMBLE_MODELS,
  FORECAST_CONFIG,
} from '../config.js';
import { assertMatchingLength, computeEnsembleSeriesStats } from '../analytics/ensembleStats.js';
import { buildForecastCacheKey, getCached, setCached } from './cache.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ENSEMBLE_STAT_KEYS = Object.freeze(['mean', 'p10', 'p50', 'p90', 'prob1mm', 'prob5mm']);

export class ForecastApiError extends Error {
  constructor(code, { status = null, modelKey = null, cause = null, detail = null } = {}) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ForecastApiError';
    this.code = code;
    this.status = status;
    this.modelKey = modelKey;
    if (cause !== null) {
      this.cause = cause;
    }
  }
}

export function buildDeterministicUrl(city, apiModel, days = FORECAST_CONFIG.DAYS) {
  const url = new URL(API_ENDPOINTS.FORECAST);
  url.searchParams.set('latitude', String(city.latitude));
  url.searchParams.set('longitude', String(city.longitude));
  url.searchParams.set('daily', 'precipitation_sum');
  url.searchParams.set('models', apiModel);
  url.searchParams.set('forecast_days', String(days));
  url.searchParams.set('timezone', city.timezone || 'auto');
  return url.toString();
}

export function buildEnsembleUrl(city, apiModel, days = FORECAST_CONFIG.DAYS) {
  const url = new URL(API_ENDPOINTS.ENSEMBLE);
  url.searchParams.set('latitude', String(city.latitude));
  url.searchParams.set('longitude', String(city.longitude));
  url.searchParams.set('daily', 'precipitation_sum');
  url.searchParams.set('models', apiModel);
  url.searchParams.set('forecast_days', String(days));
  url.searchParams.set('timezone', city.timezone || 'auto');
  return url.toString();
}

function normalizePrecipitationValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value === 0 ? 0 : value;
  }
  return null;
}

function extractValidDates(payload, modelKey) {
  const dates = payload?.daily?.time;
  if (!Array.isArray(dates) || dates.length === 0) {
    throw new ForecastApiError('INVALID_DATA', {
      modelKey,
      detail: 'Missing or empty daily.time array.',
    });
  }
  for (const date of dates) {
    if (typeof date !== 'string' || !ISO_DATE_RE.test(date)) {
      throw new ForecastApiError('INVALID_DATA', {
        modelKey,
        detail: `Invalid ISO date "${date}" in daily.time.`,
      });
    }
  }
  return dates;
}

export function parseDeterministicPayload(payload, apiModel, modelKey = apiModel) {
  const dates = extractValidDates(payload, modelKey);
  const daily = payload.daily;

  const rawValues = Array.isArray(daily.precipitation_sum)
    ? daily.precipitation_sum
    : Array.isArray(daily[`precipitation_sum_${apiModel}`])
      ? daily[`precipitation_sum_${apiModel}`]
      : null;

  if (!rawValues) {
    throw new ForecastApiError('INVALID_DATA', {
      modelKey,
      detail: 'Missing precipitation_sum series in deterministic payload.',
    });
  }

  if (dates.length !== rawValues.length) {
    throw new ForecastApiError('ARRAY_LENGTH_MISMATCH', {
      modelKey,
      detail: `dates (${dates.length}) !== precipitation_sum (${rawValues.length})`,
    });
  }

  return {
    dates,
    values: rawValues.map(normalizePrecipitationValue),
  };
}

export function parseEnsemblePayload(payload, apiModel, modelKey = apiModel) {
  const dates = extractValidDates(payload, modelKey);
  const daily = payload.daily;

  const memberKeys = Object.keys(daily).filter(
    (key) => (key === 'precipitation_sum' || key.startsWith('precipitation_sum_')) && Array.isArray(daily[key])
  );

  if (memberKeys.length === 0) {
    throw new ForecastApiError('INVALID_DATA', {
      modelKey,
      detail: 'No ensemble precipitation member arrays found in payload.',
    });
  }

  const memberSeriesList = memberKeys.map((key) => {
    const rawSeries = daily[key];
    if (dates.length !== rawSeries.length) {
      throw new ForecastApiError('ARRAY_LENGTH_MISMATCH', {
        modelKey,
        detail: `dates (${dates.length}) !== ${key} (${rawSeries.length})`,
      });
    }
    return rawSeries.map(normalizePrecipitationValue);
  });

  const stats = computeEnsembleSeriesStats(dates, memberSeriesList);

  return {
    dates,
    stats,
    memberCount: memberSeriesList.length,
  };
}

function alignSeriesToDates(canonicalDates, sourceDates, sourceValues, label) {
  assertMatchingLength(sourceDates, sourceValues, label);
  const byDate = new Map();
  for (let i = 0; i < sourceDates.length; i += 1) {
    byDate.set(sourceDates[i], sourceValues[i]);
  }
  return canonicalDates.map((date) => (byDate.has(date) ? byDate.get(date) : null));
}

function alignEnsembleStatsToDates(canonicalDates, sourceDates, sourceStats, modelKey) {
  const aligned = {};
  for (const statKey of ENSEMBLE_STAT_KEYS) {
    aligned[statKey] = alignSeriesToDates(
      canonicalDates,
      sourceDates,
      sourceStats[statKey],
      `${modelKey}.${statKey}`
    );
  }
  return aligned;
}

function createNullSeries(length) {
  return Array.from({ length }, () => null);
}

function createNullEnsembleStats(length) {
  const stats = {};
  for (const statKey of ENSEMBLE_STAT_KEYS) {
    stats[statKey] = createNullSeries(length);
  }
  return stats;
}

export function validateDailyForecastSeries(forecast) {
  if (!forecast || typeof forecast !== 'object') {
    throw new ForecastApiError('INVALID_DATA', { detail: 'Forecast object is required.' });
  }
  if (!Array.isArray(forecast.dates) || forecast.dates.length === 0) {
    throw new ForecastApiError('INVALID_DATA', { detail: 'Forecast dates must be a non-empty array.' });
  }

  const expectedLength = forecast.dates.length;

  for (const modelKey of Object.keys(DETERMINISTIC_MODELS)) {
    const series = forecast.deterministic?.[modelKey];
    if (!Array.isArray(series) || series.length !== expectedLength) {
      throw new ForecastApiError('ARRAY_LENGTH_MISMATCH', {
        modelKey,
        detail: `deterministic.${modelKey} length does not match dates (${expectedLength}).`,
      });
    }
  }

  for (const modelKey of Object.keys(ENSEMBLE_MODELS)) {
    const ensemble = forecast.ensembles?.[modelKey];
    if (!ensemble || typeof ensemble !== 'object') {
      throw new ForecastApiError('INVALID_DATA', {
        modelKey,
        detail: `Missing ensembles.${modelKey}.`,
      });
    }
    for (const statKey of ENSEMBLE_STAT_KEYS) {
      const series = ensemble[statKey];
      if (!Array.isArray(series) || series.length !== expectedLength) {
        throw new ForecastApiError('ARRAY_LENGTH_MISMATCH', {
          modelKey,
          detail: `ensembles.${modelKey}.${statKey} length does not match dates (${expectedLength}).`,
        });
      }
    }
  }

  return true;
}

async function fetchJson(url, { modelKey, signal, fetchImpl }) {
  if (typeof fetchImpl !== 'function') {
    throw new ForecastApiError('NETWORK_ERROR', { modelKey });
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
    throw new ForecastApiError('NETWORK_ERROR', { modelKey, cause: error });
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new ForecastApiError('RATE_LIMIT', { status: 429, modelKey });
    }
    throw new ForecastApiError('HTTP_ERROR', { status: response.status, modelKey });
  }

  try {
    return await response.json();
  } catch (error) {
    throw new ForecastApiError('INVALID_DATA', { modelKey, cause: error });
  }
}

function selectCanonicalDates(settledEntries) {
  const successful = settledEntries.filter((entry) => entry.status === 'fulfilled');
  if (successful.length === 0) {
    return null;
  }

  // Prefer GFS dates when available; otherwise pick the longest available date sequence.
  const gfsEntry = successful.find((entry) => entry.modelKey === 'gfs');
  if (gfsEntry) {
    return gfsEntry.value.dates.slice(0, FORECAST_CONFIG.DAYS);
  }

  let bestDates = successful[0].value.dates;
  for (const entry of successful) {
    if (entry.value.dates.length > bestDates.length) {
      bestDates = entry.value.dates;
    }
  }
  return bestDates.slice(0, FORECAST_CONFIG.DAYS);
}

export async function fetchCityForecast(
  city,
  {
    forceRefresh = false,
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
    throw new ForecastApiError('INVALID_DATA', { detail: 'Valid CitySelection is required.' });
  }

  const cacheKey = buildForecastCacheKey(city.id);
  const cacheOptions = storage !== undefined ? { storage, now } : { now };

  if (!forceRefresh) {
    const cached = getCached(cacheKey, cacheOptions);
    if (cached) {
      try {
        validateDailyForecastSeries(cached);
        return { forecast: cached, fromCache: true };
      } catch {
        // Ignore stale or incompatible cache schemas and re-fetch cleanly.
      }
    }
  }

  const deterministicEntries = Object.values(DETERMINISTIC_MODELS);
  const ensembleEntries = Object.values(ENSEMBLE_MODELS);

  const tasks = [
    ...deterministicEntries.map((model) => ({
      kind: 'deterministic',
      model,
      promise: fetchJson(buildDeterministicUrl(city, model.apiModel), {
        modelKey: model.key,
        signal,
        fetchImpl,
      }).then((payload) => parseDeterministicPayload(payload, model.apiModel, model.key)),
    })),
    ...ensembleEntries.map((model) => ({
      kind: 'ensemble',
      model,
      promise: fetchJson(buildEnsembleUrl(city, model.apiModel), {
        modelKey: model.key,
        signal,
        fetchImpl,
      }).then((payload) => parseEnsemblePayload(payload, model.apiModel, model.key)),
    })),
  ];

  const settled = await Promise.all(
    tasks.map((task) =>
      task.promise.then(
        (value) => ({ status: 'fulfilled', kind: task.kind, modelKey: task.model.key, label: task.model.label, value }),
        (reason) => ({ status: 'rejected', kind: task.kind, modelKey: task.model.key, label: task.model.label, reason })
      )
    )
  );

  // If aborted, propagate AbortError immediately.
  const abortHit = settled.find((entry) => entry.status === 'rejected' && entry.reason?.name === 'AbortError');
  if (abortHit) {
    throw abortHit.reason;
  }

  const canonicalDates = selectCanonicalDates(settled);
  if (!canonicalDates) {
    const errors = settled.map((entry) => entry.reason);
    const rateLimitErr = errors.find((err) => err instanceof ForecastApiError && err.code === 'RATE_LIMIT');
    if (rateLimitErr) {
      throw rateLimitErr;
    }
    const mismatchErr = errors.find((err) => err instanceof ForecastApiError && err.code === 'ARRAY_LENGTH_MISMATCH');
    if (mismatchErr) {
      throw mismatchErr;
    }
    const httpErr = errors.find((err) => err instanceof ForecastApiError && err.code === 'HTTP_ERROR');
    if (httpErr) {
      throw httpErr;
    }
    const firstErr = errors[0];
    if (firstErr instanceof ForecastApiError) {
      throw firstErr;
    }
    throw new ForecastApiError('NETWORK_ERROR', { cause: firstErr });
  }

  const deterministic = {};
  const ensembles = {};
  const warnings = [];
  let hasFailedRequest = false;

  for (const entry of settled) {
    if (entry.kind === 'deterministic') {
      if (entry.status === 'fulfilled') {
        const aligned = alignSeriesToDates(
          canonicalDates,
          entry.value.dates,
          entry.value.values,
          `deterministic.${entry.modelKey}`
        );
        deterministic[entry.modelKey] = aligned;

        const missingDays = aligned.filter((v) => v === null).length;
        if (missingDays === canonicalDates.length) {
          warnings.push({ modelKey: entry.modelKey, label: entry.label, reason: 'UNAVAILABLE' });
        } else if (missingDays > 0) {
          warnings.push({ modelKey: entry.modelKey, label: entry.label, reason: 'PARTIAL_DATA', missingDays });
        }
      } else {
        hasFailedRequest = true;
        deterministic[entry.modelKey] = createNullSeries(canonicalDates.length);
        warnings.push({ modelKey: entry.modelKey, label: entry.label, reason: 'UNAVAILABLE' });
      }
    } else if (entry.kind === 'ensemble') {
      if (entry.status === 'fulfilled') {
        const aligned = alignEnsembleStatsToDates(
          canonicalDates,
          entry.value.dates,
          entry.value.stats,
          entry.modelKey
        );
        ensembles[entry.modelKey] = aligned;

        const missingDays = aligned.mean.filter((v) => v === null).length;
        if (missingDays === canonicalDates.length) {
          warnings.push({ modelKey: entry.modelKey, label: entry.label, reason: 'UNAVAILABLE' });
        } else if (missingDays > 0) {
          warnings.push({ modelKey: entry.modelKey, label: entry.label, reason: 'PARTIAL_DATA', missingDays });
        }
      } else {
        hasFailedRequest = true;
        ensembles[entry.modelKey] = createNullEnsembleStats(canonicalDates.length);
        warnings.push({ modelKey: entry.modelKey, label: entry.label, reason: 'UNAVAILABLE' });
      }
    }
  }

  const forecast = {
    cityId: city.id,
    fetchedAt: new Date(now).toISOString(),
    dates: canonicalDates,
    deterministic,
    ensembles,
    warnings,
  };

  validateDailyForecastSeries(forecast);

  // Avoid locking transient HTTP failures into the 6-hour cache.
  if (!hasFailedRequest) {
    const setOptions = storage !== undefined ? { ttlMs: CACHE_TTL_MS, storage, now } : { ttlMs: CACHE_TTL_MS, now };
    setCached(cacheKey, forecast, setOptions);
  }

  return { forecast, fromCache: false };
}
