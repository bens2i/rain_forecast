import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  HOURLY_CACHE_TTL_MS,
  buildHourlyForecastUrl,
  buildHourlyStripItems,
  fetchCityHourlyForecast,
  parseHourlyForecastPayload,
} from '../src/services/hourlyApi.js';

const SAMPLE_CITY = {
  id: 3461335,
  name: 'Indaiatuba',
  latitude: -23.0903,
  longitude: -47.2181,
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

function buildMockHourlyPayload(startDate = '2026-12-08', currentHour = 6) {
  const times = [];
  const precipitation = [];
  const precipitation_probability = [];
  const temperature_2m = [];
  const cloud_cover = [];

  for (let d = 0; d < 3; d += 1) {
    const dayNum = String(8 + d).padStart(2, '0');
    const dateIso = `2026-12-${dayNum}`;
    for (let h = 0; h < 24; h += 1) {
      times.push(`${dateIso}T${String(h).padStart(2, '0')}:00`);
      precipitation.push(h % 3 === 0 ? 1.5 : 0.5);
      precipitation_probability.push(Math.min(100, (h % 6) * 15 + 10));
      temperature_2m.push(20 + (h % 12));
      cloud_cover.push(70);
    }
  }

  return {
    current: {
      time: `${startDate}T${String(currentHour).padStart(2, '0')}:30`,
      precipitation: 0.5,
      temperature_2m: 22,
    },
    hourly: {
      time: times,
      precipitation,
      precipitation_probability,
      temperature_2m,
      cloud_cover,
    },
  };
}

describe('hourlyApi URL building, slicing, 3h grouping, and 1h caching', () => {
  it('builds Open-Meteo hourly forecast URL with precipitation, probability, temp, and current time', () => {
    const url = new URL(buildHourlyForecastUrl(SAMPLE_CITY));
    assert.equal(url.origin + url.pathname, 'https://api.open-meteo.com/v1/forecast');
    assert.equal(url.searchParams.get('forecast_days'), '3');
    assert.ok(url.searchParams.get('hourly').includes('precipitation_probability'));
    assert.ok(url.searchParams.get('current').includes('precipitation'));
  });

  it('slices 48 upcoming hours starting at city current local hour and aggregates 1h vs 3h blocks accurately', () => {
    const parsed = parseHourlyForecastPayload(buildMockHourlyPayload('2026-12-08', 6), SAMPLE_CITY.id);
    assert.equal(parsed.hours.length, 48);
    assert.equal(parsed.hours[0].time, '2026-12-08T06:00');

    const hourlyItems = buildHourlyStripItems(parsed, 1);
    assert.equal(hourlyItems.length, 24);
    assert.equal(hourlyItems[0].startHour, 6);
    assert.equal(hourlyItems[0].rainMm, 1.5);

    const threeHourItems = buildHourlyStripItems(parsed, 3);
    assert.equal(threeHourItems.length, 16);
    assert.equal(threeHourItems[0].startHour, 6);
    assert.equal(threeHourItems[0].endHour, 9);
    // Sum of hours 6, 7, 8: 1.5 + 0.5 + 0.5 = 2.5 mm
    assert.equal(threeHourItems[0].rainMm, 2.5);
    // Max probability of hours 6 (10%), 7 (25%), 8 (40%) = 40%
    assert.equal(threeHourItems[0].probPct, 40);
  });

  it('caches hourly forecast in localStorage for 1 hour', async () => {
    const storage = createMemoryStorage();
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => buildMockHourlyPayload() };
    };

    const t0 = 1_765_180_000_000;
    const first = await fetchCityHourlyForecast(SAMPLE_CITY, { fetchImpl: mockFetch, storage, now: t0 });
    assert.equal(first.fromCache, false);
    assert.equal(calls, 1);

    const second = await fetchCityHourlyForecast(SAMPLE_CITY, {
      fetchImpl: async () => {
        throw new Error('Should serve from cache');
      },
      storage,
      now: t0 + HOURLY_CACHE_TTL_MS - 1000,
    });
    assert.equal(second.fromCache, true);
    assert.deepEqual(second.hourly, first.hourly);
  });
});
