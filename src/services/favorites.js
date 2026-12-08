/**
 * Favorite cities persistence service (localStorage key: 'rain_forecast_favorites').
 * Stores normalized CitySelection objects with duplicate prevention by id
 * and a strict maximum limit of 10 favorite cities.
 */

import { MAX_FAVORITE_CITIES, STORAGE_KEYS } from '../config.js';

export const FAVORITES_STORAGE_KEY = STORAGE_KEYS.FAVORITES;
export const MAX_FAVORITES = MAX_FAVORITE_CITIES;

function getDefaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Accessing localStorage can throw in restricted browser contexts.
  }
  return null;
}

export function normalizeFavoriteCity(raw) {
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

function persistFavorites(list, storage) {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function getFavorites({ storage = getDefaultStorage() } = {}) {
  if (!storage) {
    return [];
  }

  let raw;
  try {
    raw = storage.getItem(FAVORITES_STORAGE_KEY);
  } catch {
    return [];
  }

  if (typeof raw !== 'string' || raw.length === 0) {
    return [];
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const seenIds = new Set();
  const normalized = [];

  for (const item of parsed) {
    const city = normalizeFavoriteCity(item);
    if (!city || seenIds.has(city.id)) {
      continue;
    }
    seenIds.add(city.id);
    normalized.push(city);
    if (normalized.length >= MAX_FAVORITES) {
      break;
    }
  }

  return normalized;
}

export function isFavorite(cityId, { storage = getDefaultStorage() } = {}) {
  const numericId = Number(cityId);
  if (!Number.isFinite(numericId)) {
    return false;
  }
  return getFavorites({ storage }).some((city) => city.id === numericId);
}

export function addFavorite(city, { storage = getDefaultStorage() } = {}) {
  const current = getFavorites({ storage });
  const normalized = normalizeFavoriteCity(city);

  if (!normalized) {
    return { added: false, reason: 'INVALID_CITY', favorites: current };
  }

  if (current.some((item) => item.id === normalized.id)) {
    return { added: false, reason: 'DUPLICATE', favorites: current };
  }

  if (current.length >= MAX_FAVORITES) {
    return { added: false, reason: 'LIMIT_REACHED', favorites: current };
  }

  const next = [...current, normalized];
  const saved = persistFavorites(next, storage);
  if (!saved) {
    return { added: false, reason: 'STORAGE_ERROR', favorites: current };
  }

  return { added: true, reason: 'ADDED', favorites: next };
}

export function removeFavorite(cityId, { storage = getDefaultStorage() } = {}) {
  const current = getFavorites({ storage });
  const numericId = Number(cityId);

  if (!Number.isFinite(numericId)) {
    return { removed: false, favorites: current };
  }

  const next = current.filter((item) => item.id !== numericId);
  if (next.length === current.length) {
    return { removed: false, favorites: current };
  }

  const saved = persistFavorites(next, storage);
  if (!saved) {
    return { removed: false, favorites: current };
  }

  return { removed: true, favorites: next };
}

export function toggleFavorite(city, { storage = getDefaultStorage() } = {}) {
  const normalized = normalizeFavoriteCity(city);
  if (!normalized) {
    return {
      isFavorite: false,
      action: 'INVALID_CITY',
      favorites: getFavorites({ storage }),
    };
  }

  if (isFavorite(normalized.id, { storage })) {
    const res = removeFavorite(normalized.id, { storage });
    return {
      isFavorite: !res.removed,
      action: res.removed ? 'REMOVED' : 'STORAGE_ERROR',
      favorites: res.favorites,
    };
  }

  const res = addFavorite(normalized, { storage });
  return {
    isFavorite: res.added,
    action: res.reason,
    favorites: res.favorites,
  };
}
