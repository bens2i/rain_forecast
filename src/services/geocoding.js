/**
 * Open-Meteo Geocoding API client.
 * Normalizes responses into the CitySelection schema and sends the active language parameter.
 */

import { API_ENDPOINTS, GEOCODING_CONFIG } from '../config.js';
import { getGeocodingLanguage, getLanguage } from '../i18n/i18n.js';

export class GeocodingError extends Error {
  constructor(code, { status = null, cause = null } = {}) {
    super(code);
    this.name = 'GeocodingError';
    this.code = code;
    this.status = status;
    if (cause !== null) {
      this.cause = cause;
    }
  }
}

export function buildGeocodingUrl(query, lang = getLanguage(), count = GEOCODING_CONFIG.RESULTS_COUNT) {
  const url = new URL(API_ENDPOINTS.GEOCODING);
  url.searchParams.set('name', String(query).trim());
  url.searchParams.set('count', String(count));
  url.searchParams.set('language', getGeocodingLanguage(lang));
  url.searchParams.set('format', 'json');
  return url.toString();
}

export function normalizeCityResult(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const id = Number(raw.id);
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const latitude = Number(raw.latitude);
  const longitude = Number(raw.longitude);

  if (
    !Number.isFinite(id) ||
    !name ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return {
    id,
    name,
    admin1: typeof raw.admin1 === 'string' && raw.admin1.trim() ? raw.admin1.trim() : null,
    country: typeof raw.country === 'string' && raw.country.trim() ? raw.country.trim() : null,
    latitude,
    longitude,
    timezone: typeof raw.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim() : 'auto',
  };
}

export async function searchCities(
  query,
  {
    lang = getLanguage(),
    count = GEOCODING_CONFIG.RESULTS_COUNT,
    signal,
    fetchImpl = globalThis.fetch,
  } = {}
) {
  const trimmed = typeof query === 'string' ? query.trim() : '';
  if (trimmed.length < GEOCODING_CONFIG.MIN_QUERY_LENGTH) {
    return [];
  }

  if (typeof fetchImpl !== 'function') {
    throw new GeocodingError('NETWORK_ERROR');
  }

  const url = buildGeocodingUrl(trimmed, lang, count);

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
    throw new GeocodingError('NETWORK_ERROR', { cause: error });
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new GeocodingError('RATE_LIMIT', { status: 429 });
    }
    throw new GeocodingError('HTTP_ERROR', { status: response.status });
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    throw new GeocodingError('INVALID_DATA', { cause: error });
  }

  if (!payload || typeof payload !== 'object') {
    throw new GeocodingError('INVALID_DATA');
  }

  if (payload.results === undefined || payload.results === null) {
    return [];
  }

  if (!Array.isArray(payload.results)) {
    throw new GeocodingError('INVALID_DATA');
  }

  return payload.results.map(normalizeCityResult).filter(Boolean);
}
