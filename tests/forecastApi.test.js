import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CACHE_TTL_MS } from '../src/config.js';
import {
  ForecastApiError,
  buildDeterministicUrl,
  buildEnsembleUrl,
  fetchCityForecast,
  parseDeterministicPayload,
  parseEnsemblePayload,
  validateDailyForecastSeries,
} from '../src/services/forecastApi.js';

const SAMPLE_CITY = {
  id: 3461335,
  name: 'Indaiatuba',
  admin1: 'São Paulo',
  country: 'Brazil',
  latitude: -23.0903,
  longitude: -47.2181,
  timezone: 'America/Sao_Paulo',
};

const SAMPLE_DATES = Array.from({ length: 15 }, (_, idx) => {
  const day = String(idx + 7).padStart(2, '0');
  return `2026-12-${day}`;
});

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function buildMockForecastFetch({ failModel = null, rateLimitAll = false } = {}) {
  const requestedUrls = [];

  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    const parsed = new URL(url);
    const model = parsed.searchParams.get('models');
    const isEnsemble = parsed.hostname.startsWith('ensemble-api');

    if (rateLimitAll) {
      return { ok: false, status: 429 };
    }

    if (failModel && model === failModel) {
      return { ok: false, status: 500 };
    }

    if (!isEnsemble) {
      const series = SAMPLE_DATES.map((_, i) =>
        model === 'ecmwf_aifs025_single' && i >= 12 ? null : Number((i * 0.5).toFixed(1))
      );
      return {
        ok: true,
        status: 200,
        json: async () => ({
          daily: {
            time: SAMPLE_DATES,
            precipitation_sum: series,
          },
        }),
      };
    }

    // Ensemble payload with control + 4 perturbed members
    return {
      ok: true,
      status: 200,
      json: async () => ({
        daily: {
          time: SAMPLE_DATES,
          precipitation_sum: SAMPLE_DATES.map((_, i) => i * 0.4),
          precipitation_sum_member01: SAMPLE_DATES.map((_, i) => i * 0.2),
          precipitation_sum_member02: SAMPLE_DATES.map((_, i) => i * 0.6),
          precipitation_sum_member03: SAMPLE_DATES.map((_, i) => i * 1.0),
          precipitation_sum_member04: SAMPLE_DATES.map((_, i) => i * 1.4),
        },
      }),
    };
  };

  return { fetchImpl, requestedUrls };
}

describe('forecastApi URL builders and parsers', () => {
  it('builds Open-Meteo deterministic and ensemble URLs with 15 forecast days', () => {
    const detUrl = new URL(buildDeterministicUrl(SAMPLE_CITY, 'ecmwf_ifs025'));
    assert.equal(detUrl.origin + detUrl.pathname, 'https://api.open-meteo.com/v1/forecast');
    assert.equal(detUrl.searchParams.get('models'), 'ecmwf_ifs025');
    assert.equal(detUrl.searchParams.get('forecast_days'), '15');
    assert.equal(detUrl.searchParams.get('daily'), 'precipitation_sum');
    assert.equal(detUrl.searchParams.get('timezone'), 'America/Sao_Paulo');

    const ensUrl = new URL(buildEnsembleUrl(SAMPLE_CITY, 'gfs_seamless'));
    assert.equal(ensUrl.origin + ensUrl.pathname, 'https://ensemble-api.open-meteo.com/v1/ensemble');
    assert.equal(ensUrl.searchParams.get('models'), 'gfs_seamless');
    assert.equal(ensUrl.searchParams.get('forecast_days'), '15');
  });

  it('throws explicit ARRAY_LENGTH_MISMATCH when dates and series lengths diverge', () => {
    assert.throws(
      () =>
        parseDeterministicPayload(
          {
            daily: {
              time: ['2026-12-07', '2026-12-08'],
              precipitation_sum: [1.2],
            },
          },
          'gfs_seamless',
          'gfs'
        ),
      (err) => err instanceof ForecastApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );

    assert.throws(
      () =>
        parseEnsemblePayload(
          {
            daily: {
              time: ['2026-12-07', '2026-12-08'],
              precipitation_sum_member01: [0.5, 1.0],
              precipitation_sum_member02: [0.5],
            },
          },
          'gfs_seamless',
          'gefs'
        ),
      (err) => err instanceof ForecastApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );
  });
});

describe('fetchCityForecast normalization, partial failure resilience, and 6h cache', () => {
  it('fetches and normalizes all 5 model sets into DailyForecastSeries and caches for 6h', async () => {
    const storage = createMemoryStorage();
    const { fetchImpl, requestedUrls } = buildMockForecastFetch();
    const t0 = 1_765_108_800_000;

    const first = await fetchCityForecast(SAMPLE_CITY, { fetchImpl, storage, now: t0 });
    assert.equal(first.fromCache, false);
    assert.equal(requestedUrls.length, 5);
    assert.equal(first.forecast.cityId, SAMPLE_CITY.id);
    assert.equal(first.forecast.dates.length, 15);
    assert.deepEqual(Object.keys(first.forecast.deterministic).sort(), ['ecmwf_aifs', 'ecmwf_ifs', 'gfs']);
    assert.deepEqual(Object.keys(first.forecast.ensembles).sort(), ['ecmwf_eps', 'gefs']);
    assert.equal(validateDailyForecastSeries(first.forecast), true);

    // Partial nulls in ecmwf_aifs must be preserved as null (never 0) and produce a PARTIAL_DATA warning.
    assert.equal(first.forecast.deterministic.ecmwf_aifs[14], null);
    assert.ok(
      first.forecast.warnings.some((w) => w.modelKey === 'ecmwf_aifs' && w.reason === 'PARTIAL_DATA')
    );

    // Second call within 6h must serve from localStorage cache without any HTTP calls.
    const second = await fetchCityForecast(SAMPLE_CITY, {
      fetchImpl: async () => {
        throw new Error('Should not hit network while cached');
      },
      storage,
      now: t0 + CACHE_TTL_MS - 1000,
    });
    assert.equal(second.fromCache, true);
    assert.deepEqual(second.forecast, first.forecast);

    // Call after 6h TTL expires must hit network again.
    const third = await fetchCityForecast(SAMPLE_CITY, {
      fetchImpl,
      storage,
      now: t0 + CACHE_TTL_MS + 1,
    });
    assert.equal(third.fromCache, false);
    assert.equal(requestedUrls.length, 10);
  });

  it('keeps working when one model fails, records a warning, and avoids caching incomplete network errors', async () => {
    const storage = createMemoryStorage();
    const { fetchImpl } = buildMockForecastFetch({ failModel: 'ecmwf_aifs025_single' });
    const t0 = 1_765_108_800_000;

    const result = await fetchCityForecast(SAMPLE_CITY, { fetchImpl, storage, now: t0 });
    assert.equal(result.fromCache, false);
    assert.equal(result.forecast.deterministic.gfs.length, 15);
    assert.ok(result.forecast.deterministic.ecmwf_aifs.every((v) => v === null));
    assert.ok(
      result.forecast.warnings.some((w) => w.modelKey === 'ecmwf_aifs' && w.reason === 'UNAVAILABLE')
    );

    // Should not cache a failed-request payload.
    const retry = await fetchCityForecast(SAMPLE_CITY, { fetchImpl, storage, now: t0 + 1000 });
    assert.equal(retry.fromCache, false);
  });

  it('throws RATE_LIMIT when all Open-Meteo requests return HTTP 429', async () => {
    const storage = createMemoryStorage();
    const { fetchImpl } = buildMockForecastFetch({ rateLimitAll: true });

    await assert.rejects(
      () => fetchCityForecast(SAMPLE_CITY, { fetchImpl, storage }),
      (err) => err instanceof ForecastApiError && err.code === 'RATE_LIMIT' && err.status === 429
    );
  });
});
