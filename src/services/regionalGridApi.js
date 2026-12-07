/**
 * Continental 9x9 Open-Meteo grid service:
 * Fetches daily precipitation, cloud cover, pressure, temperature, wind, and humidity
 * for 81 coordinates (~4,000 km x 4,000 km, +/-18 deg) centered on the selected city
 * in a single HTTP request, normalized for Web Mercator Leaflet overlays and synoptic context.
 */

import { API_ENDPOINTS, CACHE_TTL_MS, FORECAST_CONFIG } from '../config.js';
import { getCached, setCached } from './cache.js';

export const REGIONAL_GRID_CONFIG = Object.freeze({
  ROWS: 9,
  COLS: 9,
  STEP_DEG: 4.5,
  CACHE_PREFIX: 'rain_forecast_grid_v2_',
});

const DAILY_VARS = Object.freeze([
  'precipitation_sum',
  'cloud_cover_mean',
  'temperature_2m_max',
  'temperature_2m_min',
  'pressure_msl_mean',
  'wind_direction_10m_dominant',
  'relative_humidity_2m_mean',
]);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundCoord(value) {
  return Math.round(value * 100) / 100;
}

function normalizeFinite(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value === 0 ? 0 : value;
  }
  return null;
}

export function buildRegionalGridCacheKey(cityId) {
  return `${REGIONAL_GRID_CONFIG.CACHE_PREFIX}${String(cityId).trim()}`;
}

/**
 * Generates row-major 5x5 coordinates ordered North -> South (rows 0..4), West -> East (cols 0..4).
 */
export function buildRegionalGridCoordinates(
  centerLat,
  centerLon,
  {
    rows = REGIONAL_GRID_CONFIG.ROWS,
    cols = REGIONAL_GRID_CONFIG.COLS,
    stepDeg = REGIONAL_GRID_CONFIG.STEP_DEG,
  } = {}
) {
  const halfRows = Math.floor(rows / 2);
  const halfCols = Math.floor(cols / 2);

  const lats = [];
  const lons = [];

  for (let r = 0; r < rows; r += 1) {
    // Row 0 is northernmost (+halfRows * stepDeg), last row is southernmost (-halfRows * stepDeg).
    const lat = roundCoord(clamp(centerLat + (halfRows - r) * stepDeg, -80, 80));
    for (let c = 0; c < cols; c += 1) {
      const lon = roundCoord(clamp(centerLon + (c - halfCols) * stepDeg, -180, 180));
      lats.push(lat);
      lons.push(lon);
    }
  }

  const north = Math.max(...lats);
  const south = Math.min(...lats);
  const west = Math.min(...lons);
  const east = Math.max(...lons);

  return {
    rows,
    cols,
    lats,
    lons,
    bounds: { south, north, west, east },
  };
}

export function buildRegionalGridUrl(city, gridCoords, days = FORECAST_CONFIG.DAYS) {
  const url = new URL(API_ENDPOINTS.FORECAST);
  url.searchParams.set('latitude', gridCoords.lats.join(','));
  url.searchParams.set('longitude', gridCoords.lons.join(','));
  url.searchParams.set('daily', DAILY_VARS.join(','));
  url.searchParams.set('forecast_days', String(days));
  url.searchParams.set('timezone', city.timezone || 'auto');
  return url.toString();
}

export function parseRegionalGridPayload(payload, gridCoords, cityId, now = Date.now()) {
  const expectedPoints = gridCoords.rows * gridCoords.cols;
  const items = Array.isArray(payload) ? payload : payload && typeof payload === 'object' ? [payload] : null;

  if (!items || items.length !== expectedPoints) {
    throw new Error(
      `Regional grid response count mismatch: expected ${expectedPoints} points, got ${items ? items.length : 0}.`
    );
  }

  const centerIdx = Math.floor(expectedPoints / 2);
  const centerDaily = items[centerIdx]?.daily;
  const dates = centerDaily?.time;

  if (!Array.isArray(dates) || dates.length === 0) {
    throw new Error('Regional grid response missing daily.time array.');
  }

  const dayCount = dates.length;
  const rainGrids = Array.from({ length: dayCount }, () => Array(expectedPoints).fill(null));
  const cloudGrids = Array.from({ length: dayCount }, () => Array(expectedPoints).fill(null));

  for (let p = 0; p < expectedPoints; p += 1) {
    const daily = items[p]?.daily;
    const rainArr = daily?.precipitation_sum;
    const cloudArr = daily?.cloud_cover_mean;

    if (!Array.isArray(rainArr) || rainArr.length !== dayCount) {
      throw new Error(`Regional grid precipitation_sum mismatch at point ${p}.`);
    }
    if (!Array.isArray(cloudArr) || cloudArr.length !== dayCount) {
      throw new Error(`Regional grid cloud_cover_mean mismatch at point ${p}.`);
    }

    for (let d = 0; d < dayCount; d += 1) {
      rainGrids[d][p] = normalizeFinite(rainArr[d]);
      cloudGrids[d][p] = normalizeFinite(cloudArr[d]);
    }
  }

  const extractCenterSeries = (key) => {
    const arr = centerDaily?.[key];
    if (!Array.isArray(arr) || arr.length !== dayCount) {
      return Array(dayCount).fill(null);
    }
    return arr.map(normalizeFinite);
  };

  return {
    cityId,
    fetchedAt: new Date(now).toISOString(),
    rows: gridCoords.rows,
    cols: gridCoords.cols,
    bounds: gridCoords.bounds,
    dates: [...dates],
    rainGrids,
    cloudGrids,
    centerSeries: {
      rainMm: extractCenterSeries('precipitation_sum'),
      cloudPct: extractCenterSeries('cloud_cover_mean'),
      tempMaxC: extractCenterSeries('temperature_2m_max'),
      tempMinC: extractCenterSeries('temperature_2m_min'),
      pressureHpa: extractCenterSeries('pressure_msl_mean'),
      windDirDeg: extractCenterSeries('wind_direction_10m_dominant'),
      humidityPct: extractCenterSeries('relative_humidity_2m_mean'),
    },
  };
}

export async function fetchRegionalGridForecast(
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
    throw new Error('Valid CitySelection is required for regional grid forecast.');
  }

  const cacheKey = buildRegionalGridCacheKey(city.id);
  const cacheOptions = storage !== undefined ? { storage, now } : { now };

  if (!forceRefresh) {
    const cached = getCached(cacheKey, cacheOptions);
    if (cached && Array.isArray(cached.dates) && Array.isArray(cached.rainGrids)) {
      return { regionalGrid: cached, fromCache: true };
    }
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable.');
  }

  const gridCoords = buildRegionalGridCoordinates(city.latitude, city.longitude);
  const url = buildRegionalGridUrl(city, gridCoords);

  const response = await fetchImpl(url, {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    const err = new Error(`Regional grid HTTP ${response.status}`);
    err.status = response.status;
    throw err;
  }

  const payload = await response.json();
  const regionalGrid = parseRegionalGridPayload(payload, gridCoords, city.id, now);

  const setOptions = storage !== undefined ? { ttlMs: CACHE_TTL_MS, storage, now } : { ttlMs: CACHE_TTL_MS, now };
  setCached(cacheKey, regionalGrid, setOptions);

  return { regionalGrid, fromCache: false };
}
