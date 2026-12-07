import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CACHE_TTL_MS } from '../src/config.js';
import {
  buildRegionalGridCoordinates,
  buildRegionalGridUrl,
  fetchRegionalGridForecast,
  parseRegionalGridPayload,
} from '../src/services/regionalGridApi.js';

const SAMPLE_CITY = {
  id: 3461335,
  name: 'Indaiatuba',
  latitude: -23.09,
  longitude: -47.22,
  timezone: 'America/Sao_Paulo',
};

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('regionalGridApi coordinate generation, parsing, and caching', () => {
  it('generates a North->South, West->East 5x5 coordinate grid centered on the city', () => {
    const grid = buildRegionalGridCoordinates(SAMPLE_CITY.latitude, SAMPLE_CITY.longitude);
    assert.equal(grid.rows, 5);
    assert.equal(grid.cols, 5);
    assert.equal(grid.lats.length, 25);
    assert.equal(grid.lons.length, 25);
    // Row 0 is northernmost, row 4 is southernmost
    assert.ok(grid.lats[0] > grid.lats[24]);
    // Col 0 is westernmost, col 4 is easternmost
    assert.ok(grid.lons[0] < grid.lons[4]);
    // Center point (index 12) matches city
    assert.equal(grid.lats[12], -23.09);
    assert.equal(grid.lons[12], -47.22);
    assert.equal(grid.bounds.north, grid.lats[0]);
    assert.equal(grid.bounds.south, grid.lats[24]);
  });

  it('fetches 25 points in one Open-Meteo request, normalizes grids, and caches for 6h', async () => {
    const storage = createMemoryStorage();
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09'];
    let fetchCalls = 0;

    const mockFetch = async (url) => {
      fetchCalls += 1;
      const parsedUrl = new URL(url);
      assert.equal(parsedUrl.searchParams.get('latitude').split(',').length, 25);
      assert.equal(parsedUrl.searchParams.get('longitude').split(',').length, 25);
      assert.ok(parsedUrl.searchParams.get('daily').includes('cloud_cover_mean'));
      assert.ok(parsedUrl.searchParams.get('daily').includes('pressure_msl_mean'));

      const payload = Array.from({ length: 25 }, (_, idx) => ({
        daily: {
          time: dates,
          precipitation_sum: [idx, idx * 0.5, 0],
          cloud_cover_mean: [80, 60, 20],
          temperature_2m_max: [27, 26, 29],
          temperature_2m_min: [19, 18, 19],
          pressure_msl_mean: [1011, 1013, 1015],
          wind_direction_10m_dominant: [330, 350, 80],
          relative_humidity_2m_mean: [88, 84, 65],
        },
      }));

      return { ok: true, status: 200, json: async () => payload };
    };

    const t0 = 1_765_108_800_000;
    const first = await fetchRegionalGridForecast(SAMPLE_CITY, {
      fetchImpl: mockFetch,
      storage,
      now: t0,
    });
    assert.equal(first.fromCache, false);
    assert.equal(fetchCalls, 1);
    assert.equal(first.regionalGrid.rainGrids.length, 3);
    assert.equal(first.regionalGrid.rainGrids[0].length, 25);
    assert.equal(first.regionalGrid.centerSeries.rainMm[0], 12);
    assert.equal(first.regionalGrid.centerSeries.pressureHpa[0], 1011);

    const second = await fetchRegionalGridForecast(SAMPLE_CITY, {
      fetchImpl: async () => {
        throw new Error('Should hit cache');
      },
      storage,
      now: t0 + CACHE_TTL_MS - 1000,
    });
    assert.equal(second.fromCache, true);
    assert.deepEqual(second.regionalGrid, first.regionalGrid);
  });

  it('rejects payloads with mismatched point counts or array lengths', () => {
    const grid = buildRegionalGridCoordinates(SAMPLE_CITY.latitude, SAMPLE_CITY.longitude);
    assert.ok(buildRegionalGridUrl(SAMPLE_CITY, grid).includes('api.open-meteo.com/v1/forecast'));
    assert.throws(() => parseRegionalGridPayload([], grid, SAMPLE_CITY.id), /count mismatch/);
  });
});
