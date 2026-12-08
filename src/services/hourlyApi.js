/**
 * Open-Meteo 15-Day Hourly Forecast API client (3-hourly across all 15 days / 1-hourly for 48h).
 * Provides expected rainfall (mm), rain probability (%), temperature (C), and cloud cover (%)
 * starting from the city's current local hour, with 1-hour localStorage caching.
 */

import { API_ENDPOINTS, FORECAST_CONFIG } from '../config.js';
import { getCached, setCached } from './cache.js';

export const HOURLY_CACHE_PREFIX = 'rain_forecast_hourly_v2_';
export const HOURLY_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
export const HOURLY_MODES = Object.freeze([3, 1]); // 3-hourly (15 days) and 1-hourly (48h)

const HOURLY_VARS = Object.freeze([
  'precipitation',
  'precipitation_probability',
  'temperature_2m',
  'cloud_cover',
]);

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function normalizeFinite(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value === 0 ? 0 : value;
  }
  return null;
}

export function buildHourlyCacheKey(cityId) {
  return `${HOURLY_CACHE_PREFIX}${String(cityId).trim()}`;
}

export function buildHourlyForecastUrl(city, days = FORECAST_CONFIG.DAYS) {
  const url = new URL(API_ENDPOINTS.FORECAST);
  url.searchParams.set('latitude', String(city.latitude));
  url.searchParams.set('longitude', String(city.longitude));
  url.searchParams.set('hourly', HOURLY_VARS.join(','));
  url.searchParams.set('current', 'precipitation,temperature_2m');
  url.searchParams.set('forecast_days', String(days));
  url.searchParams.set('timezone', city.timezone || 'auto');
  return url.toString();
}

export function parseHourlyForecastPayload(payload, cityId, now = Date.now()) {
  const hourly = payload?.hourly;
  const times = hourly?.time;
  if (!Array.isArray(times) || times.length === 0) {
    throw new Error('Hourly forecast payload missing hourly.time array.');
  }

  const precip = hourly.precipitation;
  const prob = hourly.precipitation_probability;
  const temp = hourly.temperature_2m;
  const cloud = hourly.cloud_cover;

  if (!Array.isArray(precip) || precip.length !== times.length) {
    throw new Error('Hourly forecast precipitation array length mismatch.');
  }
  if (!Array.isArray(prob) || prob.length !== times.length) {
    throw new Error('Hourly forecast precipitation_probability array length mismatch.');
  }

  // Locate the city's current local hour so we only show upcoming hours across all 15 days.
  let startIndex = 0;
  const currentTime = typeof payload?.current?.time === 'string' ? payload.current.time : null;
  if (currentTime && currentTime.length >= 13) {
    const currentHourPrefix = `${currentTime.slice(0, 13)}:00`;
    const foundIdx = times.findIndex((ts) => typeof ts === 'string' && ts >= currentHourPrefix);
    if (foundIdx >= 0) {
      startIndex = foundIdx;
    }
  }

  const hours = [];
  for (let i = startIndex; i < times.length; i += 1) {
    const ts = String(times[i]);
    hours.push({
      time: ts,
      date: ts.slice(0, 10),
      hour: Number(ts.slice(11, 13)),
      rainMm: normalizeFinite(precip[i]),
      probPct: normalizeFinite(prob[i]),
      tempC: Array.isArray(temp) ? normalizeFinite(temp[i]) : null,
      cloudPct: Array.isArray(cloud) ? normalizeFinite(cloud[i]) : null,
    });
  }

  return {
    cityId,
    fetchedAt: new Date(now).toISOString(),
    currentDate: hours[0]?.date ?? null,
    hours,
  };
}

export function buildHourlyStripItems(hourlyForecast, stepHours = 3) {
  if (!hourlyForecast || !Array.isArray(hourlyForecast.hours)) {
    return [];
  }

  const hours = hourlyForecast.hours;
  if (stepHours === 1) {
    return hours.slice(0, 48).map((slot) => ({
      date: slot.date,
      startHour: slot.hour,
      endHour: null,
      rainMm: slot.rainMm !== null ? roundTo(slot.rainMm, 1) : null,
      probPct: slot.probPct !== null ? Math.round(slot.probPct) : null,
      tempC: slot.tempC !== null ? roundTo(slot.tempC, 0) : null,
      cloudPct: slot.cloudPct !== null ? Math.round(slot.cloudPct) : null,
    }));
  }

  // Bucket into natural 3-hour day-aligned blocks (00-03, 03-06, ..., 21-00) across all 15 days.
  const buckets = [];
  const bucketMap = new Map();

  for (const slot of hours) {
    const blockIdx = Math.floor(slot.hour / 3);
    const key = `${slot.date}_${blockIdx}`;
    let bucket = bucketMap.get(key);
    if (!bucket) {
      bucket = {
        date: slot.date,
        blockIdx,
        slots: [],
      };
      bucketMap.set(key, bucket);
      buckets.push(bucket);
    }
    bucket.slots.push(slot);
  }

  return buckets.map(({ date, blockIdx, slots }) => {
    const validRain = slots.map((s) => s.rainMm).filter((v) => v !== null);
    const validProb = slots.map((s) => s.probPct).filter((v) => v !== null);
    const validTemp = slots.map((s) => s.tempC).filter((v) => v !== null);
    const validCloud = slots.map((s) => s.cloudPct).filter((v) => v !== null);

    const startHour = slots[0].hour;
    const endHour = ((blockIdx + 1) * 3) % 24;

    return {
      date,
      startHour,
      endHour,
      rainMm: validRain.length > 0 ? roundTo(validRain.reduce((a, b) => a + b, 0), 1) : null,
      probPct: validProb.length > 0 ? Math.round(Math.max(...validProb)) : null,
      tempC:
        validTemp.length > 0
          ? roundTo(validTemp.reduce((a, b) => a + b, 0) / validTemp.length, 0)
          : null,
      cloudPct:
        validCloud.length > 0
          ? Math.round(validCloud.reduce((a, b) => a + b, 0) / validCloud.length)
          : null,
    };
  });
}

export async function fetchCityHourlyForecast(
  city,
  {
    forceRefresh = false,
    signal,
    fetchImpl = globalThis.fetch,
    storage,
    now = Date.now(),
  } = {}
) {
  if (!city || typeof city.latitude !== 'number' || typeof city.longitude !== 'number') {
    throw new Error('Valid CitySelection is required for hourly forecast.');
  }

  const cacheKey = buildHourlyCacheKey(city.id);
  const cacheOptions = storage !== undefined ? { storage, now } : { now };

  if (!forceRefresh) {
    const cached = getCached(cacheKey, cacheOptions);
    if (cached && Array.isArray(cached.hours) && cached.hours.length > 0) {
      return { hourly: cached, fromCache: true };
    }
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable.');
  }

  const url = buildHourlyForecastUrl(city);
  const response = await fetchImpl(url, {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    const err = new Error(`Hourly forecast HTTP ${response.status}`);
    err.status = response.status;
    throw err;
  }

  const payload = await response.json();
  const hourly = parseHourlyForecastPayload(payload, city.id, now);

  const setOptions =
    storage !== undefined
      ? { ttlMs: HOURLY_CACHE_TTL_MS, storage, now }
      : { ttlMs: HOURLY_CACHE_TTL_MS, now };
  setCached(cacheKey, hourly, setOptions);

  return { hourly, fromCache: false };
}
