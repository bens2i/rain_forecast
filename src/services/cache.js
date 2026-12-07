/**
 * localStorage cache utility with explicit TTL expiration (default 6 hours).
 * Handles serialization, expiration cleanup, and graceful degradation when storage is unavailable.
 */

import { CACHE_TTL_MS, STORAGE_KEYS } from '../config.js';

function getDefaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Accessing localStorage can throw in restricted browser privacy modes.
  }
  return null;
}

export function buildForecastCacheKey(cityId) {
  if (cityId === null || cityId === undefined || String(cityId).trim() === '') {
    throw new Error('A valid cityId is required to build a forecast cache key.');
  }
  return `${STORAGE_KEYS.FORECAST_CACHE_PREFIX}${String(cityId).trim()}`;
}

export function setCached(
  key,
  data,
  { ttlMs = CACHE_TTL_MS, storage = getDefaultStorage(), now = Date.now() } = {}
) {
  if (typeof key !== 'string' || !key) {
    throw new TypeError('Cache key must be a non-empty string.');
  }
  if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new RangeError('Cache ttlMs must be a positive finite number.');
  }
  if (!storage) {
    return false;
  }

  const envelope = {
    storedAt: now,
    expiresAt: now + ttlMs,
    data,
  };

  try {
    storage.setItem(key, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function getCached(key, { storage = getDefaultStorage(), now = Date.now() } = {}) {
  if (typeof key !== 'string' || !key || !storage) {
    return null;
  }

  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }

  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    removeCached(key, { storage });
    return null;
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof parsed.expiresAt !== 'number' ||
    !Number.isFinite(parsed.expiresAt) ||
    !Object.prototype.hasOwnProperty.call(parsed, 'data')
  ) {
    removeCached(key, { storage });
    return null;
  }

  if (now >= parsed.expiresAt) {
    removeCached(key, { storage });
    return null;
  }

  return parsed.data;
}

export function removeCached(key, { storage = getDefaultStorage() } = {}) {
  if (typeof key !== 'string' || !key || !storage) {
    return false;
  }

  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function clearCacheByPrefix(prefix = STORAGE_KEYS.FORECAST_CACHE_PREFIX, { storage = getDefaultStorage() } = {}) {
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return 0;
  }

  const keysToRemove = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (typeof k === 'string' && k.startsWith(prefix)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
    return keysToRemove.length;
  } catch {
    return 0;
  }
}
