import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CACHE_TTL_MS, STORAGE_KEYS } from '../src/config.js';
import {
  buildForecastCacheKey,
  clearCacheByPrefix,
  getCached,
  removeCached,
  setCached,
} from '../src/services/cache.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    key: (index) => Array.from(store.keys())[index] ?? null,
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    has: (key) => store.has(key),
  };
}

describe('cache serialization and TTL expiration', () => {
  it('builds deterministic city cache keys using the configured prefix', () => {
    const key = buildForecastCacheKey(3461335);
    assert.equal(key, `${STORAGE_KEYS.FORECAST_CACHE_PREFIX}3461335`);
    assert.throws(() => buildForecastCacheKey(''));
    assert.throws(() => buildForecastCacheKey(null));
  });

  it('stores and retrieves serialized objects before TTL expires', () => {
    const storage = createMemoryStorage();
    const key = buildForecastCacheKey(3461335);
    const payload = {
      cityId: 3461335,
      dates: ['2026-12-07', '2026-12-08'],
      deterministic: { gfs: [0.0, 4.2] },
    };

    const t0 = 1_700_000_000_000;
    const saved = setCached(key, payload, { storage, now: t0, ttlMs: CACHE_TTL_MS });
    assert.equal(saved, true);

    const beforeExpiry = getCached(key, { storage, now: t0 + CACHE_TTL_MS - 1 });
    assert.deepEqual(beforeExpiry, payload);
  });

  it('returns null and evicts entry once TTL (6 hours) has elapsed', () => {
    const storage = createMemoryStorage();
    const key = buildForecastCacheKey(3461335);
    const t0 = 1_700_000_000_000;

    setCached(key, { ok: true }, { storage, now: t0, ttlMs: CACHE_TTL_MS });
    assert.equal(storage.has(key), true);

    const atExpiry = getCached(key, { storage, now: t0 + CACHE_TTL_MS });
    assert.equal(atExpiry, null);
    assert.equal(storage.has(key), false);
  });

  it('returns null and cleans up corrupted or malformed JSON entries', () => {
    const storage = createMemoryStorage({
      corrupt_key: '{invalid-json',
      bad_envelope: JSON.stringify({ foo: 'bar' }),
    });

    assert.equal(getCached('corrupt_key', { storage }), null);
    assert.equal(storage.has('corrupt_key'), false);

    assert.equal(getCached('bad_envelope', { storage }), null);
    assert.equal(storage.has('bad_envelope'), false);
  });

  it('degrades gracefully when storage throws quota or access errors', () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };

    assert.equal(setCached('k', { v: 1 }, { storage: brokenStorage }), false);
    assert.equal(getCached('k', { storage: brokenStorage }), null);
    assert.equal(removeCached('k', { storage: brokenStorage }), false);
  });

  it('clears only keys matching the forecast cache prefix', () => {
    const storage = createMemoryStorage({
      [STORAGE_KEYS.LANGUAGE]: 'pt-BR',
      [buildForecastCacheKey(100)]: JSON.stringify({ storedAt: 0, expiresAt: 9999, data: {} }),
      [buildForecastCacheKey(200)]: JSON.stringify({ storedAt: 0, expiresAt: 9999, data: {} }),
    });

    const removed = clearCacheByPrefix(STORAGE_KEYS.FORECAST_CACHE_PREFIX, { storage });
    assert.equal(removed, 2);
    assert.equal(storage.getItem(STORAGE_KEYS.LANGUAGE), 'pt-BR');
    assert.equal(storage.has(buildForecastCacheKey(100)), false);
    assert.equal(storage.has(buildForecastCacheKey(200)), false);
  });
});
