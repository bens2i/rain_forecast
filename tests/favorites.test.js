import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  FAVORITES_STORAGE_KEY,
  MAX_FAVORITES,
  addFavorite,
  getFavorites,
  isFavorite,
  removeFavorite,
  toggleFavorite,
} from '../src/services/favorites.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function makeCity(id, name = `City ${id}`) {
  return {
    id,
    name,
    admin1: 'São Paulo',
    country: 'Brazil',
    latitude: -23.09 + (id % 5) * 0.1,
    longitude: -47.22 - (id % 5) * 0.1,
    timezone: 'America/Sao_Paulo',
  };
}

describe('favorites service (localStorage persistence, deduplication, and 10-city limit)', () => {
  let storage;

  beforeEach(() => {
    storage = createMemoryStorage();
  });

  it('returns an empty list when storage is empty or contains corrupted data', () => {
    assert.deepEqual(getFavorites({ storage }), []);

    const corrupt = createMemoryStorage({ [FAVORITES_STORAGE_KEY]: '{broken-json' });
    assert.deepEqual(getFavorites({ storage: corrupt }), []);

    const nonArray = createMemoryStorage({ [FAVORITES_STORAGE_KEY]: JSON.stringify({ id: 1 }) });
    assert.deepEqual(getFavorites({ storage: nonArray }), []);
  });

  it('adds, reads, checks, and persists CitySelection objects under rain_forecast_favorites', () => {
    const indaiatuba = {
      ...makeCity(3461335, 'Indaiatuba'),
      extraIgnoredProp: 'should-not-persist',
    };

    const res = addFavorite(indaiatuba, { storage });
    assert.equal(res.added, true);
    assert.equal(res.reason, 'ADDED');
    assert.equal(res.favorites.length, 1);
    assert.equal(isFavorite(3461335, { storage }), true);
    assert.equal(isFavorite(999, { storage }), false);

    // Verify exact persisted schema in localStorage under 'rain_forecast_favorites'
    const raw = JSON.parse(storage.getItem('rain_forecast_favorites'));
    assert.equal(raw.length, 1);
    assert.deepEqual(Object.keys(raw[0]).sort(), [
      'admin1',
      'country',
      'id',
      'latitude',
      'longitude',
      'name',
      'timezone',
    ]);
    assert.equal(raw[0].name, 'Indaiatuba');
  });

  it('prevents duplicate favorites by city id', () => {
    const city = makeCity(3461335, 'Indaiatuba');
    const first = addFavorite(city, { storage });
    assert.equal(first.added, true);

    const duplicate = addFavorite({ ...city, name: 'Indaiatuba Dup' }, { storage });
    assert.equal(duplicate.added, false);
    assert.equal(duplicate.reason, 'DUPLICATE');
    assert.equal(getFavorites({ storage }).length, 1);
  });

  it('enforces the maximum limit of 10 favorite cities', () => {
    assert.equal(MAX_FAVORITES, 10);

    for (let i = 1; i <= 10; i += 1) {
      const res = addFavorite(makeCity(i, `Cidade ${i}`), { storage });
      assert.equal(res.added, true);
      assert.equal(res.favorites.length, i);
    }

    // 11th city must be rejected without modifying the existing 10
    const eleventh = addFavorite(makeCity(11, 'Cidade 11'), { storage });
    assert.equal(eleventh.added, false);
    assert.equal(eleventh.reason, 'LIMIT_REACHED');
    assert.equal(getFavorites({ storage }).length, 10);
    assert.equal(isFavorite(11, { storage }), false);
  });

  it('removes favorites by id and allows adding a new city once below the limit', () => {
    for (let i = 1; i <= 10; i += 1) {
      addFavorite(makeCity(i), { storage });
    }

    const removed = removeFavorite(5, { storage });
    assert.equal(removed.removed, true);
    assert.equal(removed.favorites.length, 9);
    assert.equal(isFavorite(5, { storage }), false);

    const missingRemove = removeFavorite(9999, { storage });
    assert.equal(missingRemove.removed, false);

    const added = addFavorite(makeCity(11, 'Campinas'), { storage });
    assert.equal(added.added, true);
    assert.equal(getFavorites({ storage }).length, 10);
    assert.equal(isFavorite(11, { storage }), true);
  });

  it('toggles a city in and out of favorites and respects the 10-city limit', () => {
    const city = makeCity(3461335, 'Indaiatuba');

    const added = toggleFavorite(city, { storage });
    assert.equal(added.isFavorite, true);
    assert.equal(added.action, 'ADDED');
    assert.equal(isFavorite(city.id, { storage }), true);

    const removed = toggleFavorite(city, { storage });
    assert.equal(removed.isFavorite, false);
    assert.equal(removed.action, 'REMOVED');
    assert.equal(isFavorite(city.id, { storage }), false);

    // Fill to limit and ensure toggle reports LIMIT_REACHED for a new city
    for (let i = 1; i <= 10; i += 1) {
      addFavorite(makeCity(i), { storage });
    }
    const blocked = toggleFavorite(makeCity(99, 'Sorocaba'), { storage });
    assert.equal(blocked.isFavorite, false);
    assert.equal(blocked.action, 'LIMIT_REACHED');
  });

  it('degrades gracefully when storage throws errors or city data is invalid', () => {
    const invalid = addFavorite({ id: 'bad', name: '', latitude: 200, longitude: 0 }, { storage });
    assert.equal(invalid.added, false);
    assert.equal(invalid.reason, 'INVALID_CITY');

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
    assert.deepEqual(getFavorites({ storage: brokenStorage }), []);
    const failedAdd = addFavorite(makeCity(1), { storage: brokenStorage });
    assert.equal(failedAdd.added, false);
    assert.equal(failedAdd.reason, 'STORAGE_ERROR');
  });
});
