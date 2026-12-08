/**
 * Closed configuration constants for the 15-Day Rain Forecast & Verification Dashboard.
 * All endpoints, model identifiers, storage keys, and thresholds follow GEMINI.md.
 */

export const SUPPORTED_LANGUAGES = Object.freeze(['pt-BR', 'en-US']);
export const DEFAULT_LANGUAGE = 'pt-BR';

export const LANGUAGE_TO_GEOCODING_PARAM = Object.freeze({
  'pt-BR': 'pt',
  'en-US': 'en',
});

export const STORAGE_KEYS = Object.freeze({
  LANGUAGE: 'rain_forecast_lang',
  FORECAST_CACHE_PREFIX: 'rain_forecast_cache_v1_',
  FAVORITES: 'rain_forecast_favorites',
});

export const MAX_FAVORITE_CITIES = 10;

export const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export const API_ENDPOINTS = Object.freeze({
  GEOCODING: 'https://geocoding-api.open-meteo.com/v1/search',
  FORECAST: 'https://api.open-meteo.com/v1/forecast',
  ENSEMBLE: 'https://ensemble-api.open-meteo.com/v1/ensemble',
  ARCHIVE: 'https://archive-api.open-meteo.com/v1/archive',
  PREVIOUS_RUNS: 'https://previous-runs-api.open-meteo.com/v1/forecast',
});

export const GEOCODING_CONFIG = Object.freeze({
  DEBOUNCE_MS: 250,
  MIN_QUERY_LENGTH: 2,
  RESULTS_COUNT: 8,
});

export const FORECAST_CONFIG = Object.freeze({
  DAYS: 15,
  RAIN_DAY_THRESHOLD_MM: 1.0,
  MODERATE_RAIN_THRESHOLD_MM: 5.0,
  HEAVY_RAIN_THRESHOLD_MM: 20.0,
});

export const VERIFICATION_CONFIG = Object.freeze({
  WINDOW_DAYS: 30,
  ERA5_LAG_DAYS: 5,
  ALLOWED_LEAD_DAYS: Object.freeze([1, 3, 5]),
  DEFAULT_LEAD_DAYS: 3,
});

export const DETERMINISTIC_MODELS = Object.freeze({
  gfs: Object.freeze({
    key: 'gfs',
    apiModel: 'gfs_seamless',
    label: 'GFS',
  }),
  ecmwf_ifs: Object.freeze({
    key: 'ecmwf_ifs',
    apiModel: 'ecmwf_ifs025',
    label: 'ECMWF IFS',
  }),
  ecmwf_aifs: Object.freeze({
    key: 'ecmwf_aifs',
    apiModel: 'ecmwf_aifs025_single',
    label: 'ECMWF AIFS',
  }),
});

export const ENSEMBLE_MODELS = Object.freeze({
  gefs: Object.freeze({
    key: 'gefs',
    apiModel: 'gfs_seamless',
    label: 'GEFS',
  }),
  ecmwf_eps: Object.freeze({
    key: 'ecmwf_eps',
    apiModel: 'ecmwf_ifs025',
    label: 'ECMWF EPS',
  }),
});
