import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  GeocodingError,
  buildGeocodingUrl,
  normalizeCityResult,
  searchCities,
} from '../src/services/geocoding.js';

describe('geocoding URL builder and schema normalization', () => {
  it('builds Open-Meteo Geocoding URL with language=pt for pt-BR and language=en for en-US', () => {
    const ptUrl = new URL(buildGeocodingUrl('Indaiatuba', 'pt-BR', 8));
    assert.equal(ptUrl.origin + ptUrl.pathname, 'https://geocoding-api.open-meteo.com/v1/search');
    assert.equal(ptUrl.searchParams.get('name'), 'Indaiatuba');
    assert.equal(ptUrl.searchParams.get('language'), 'pt');
    assert.equal(ptUrl.searchParams.get('count'), '8');
    assert.equal(ptUrl.searchParams.get('format'), 'json');

    const enUrl = new URL(buildGeocodingUrl('  New York  ', 'en-US', 5));
    assert.equal(enUrl.searchParams.get('name'), 'New York');
    assert.equal(enUrl.searchParams.get('language'), 'en');
    assert.equal(enUrl.searchParams.get('count'), '5');
  });

  it('normalizes valid API entries into the CitySelection schema', () => {
    const normalized = normalizeCityResult({
      id: 3461335,
      name: 'Indaiatuba',
      admin1: 'São Paulo',
      country: 'Brazil',
      latitude: -23.0903,
      longitude: -47.2181,
      timezone: 'America/Sao_Paulo',
      population: 256223,
    });

    assert.deepEqual(normalized, {
      id: 3461335,
      name: 'Indaiatuba',
      admin1: 'São Paulo',
      country: 'Brazil',
      latitude: -23.0903,
      longitude: -47.2181,
      timezone: 'America/Sao_Paulo',
    });
  });

  it('rejects entries with out-of-range coordinates or missing required fields', () => {
    assert.equal(normalizeCityResult({ id: 1, name: 'Bad Lat', latitude: 95, longitude: 0 }), null);
    assert.equal(normalizeCityResult({ id: 2, name: 'Bad Lon', latitude: 0, longitude: -181 }), null);
    assert.equal(normalizeCityResult({ id: 3, name: '', latitude: 0, longitude: 0 }), null);
    assert.equal(normalizeCityResult(null), null);
  });
});

describe('searchCities service behavior', () => {
  it('returns empty array without calling fetch when query is shorter than 2 characters', async () => {
    let called = false;
    const result = await searchCities('a', {
      lang: 'pt-BR',
      fetchImpl: async () => {
        called = true;
        throw new Error('Should not be called');
      },
    });
    assert.deepEqual(result, []);
    assert.equal(called, false);
  });

  it('returns normalized cities and passes active language to the API', async () => {
    let requestedUrl = null;
    const mockFetch = async (url) => {
      requestedUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              id: 3461335,
              name: 'Indaiatuba',
              admin1: 'São Paulo',
              country: 'Brasil',
              latitude: -23.0903,
              longitude: -47.2181,
              timezone: 'America/Sao_Paulo',
            },
          ],
        }),
      };
    };

    const cities = await searchCities('Indaiatuba', { lang: 'pt-BR', fetchImpl: mockFetch });
    assert.equal(new URL(requestedUrl).searchParams.get('language'), 'pt');
    assert.equal(cities.length, 1);
    assert.equal(cities[0].id, 3461335);
    assert.equal(cities[0].name, 'Indaiatuba');
  });

  it('returns empty array when Open-Meteo response has no results field', async () => {
    const cities = await searchCities('XyzNotFoundCity', {
      lang: 'en-US',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ generationtime_ms: 0.4 }),
      }),
    });
    assert.deepEqual(cities, []);
  });

  it('throws GeocodingError with RATE_LIMIT on HTTP 429 and HTTP_ERROR on other non-OK statuses', async () => {
    await assert.rejects(
      () =>
        searchCities('São Paulo', {
          lang: 'pt-BR',
          fetchImpl: async () => ({ ok: false, status: 429 }),
        }),
      (err) => err instanceof GeocodingError && err.code === 'RATE_LIMIT' && err.status === 429
    );

    await assert.rejects(
      () =>
        searchCities('São Paulo', {
          lang: 'pt-BR',
          fetchImpl: async () => ({ ok: false, status: 503 }),
        }),
      (err) => err instanceof GeocodingError && err.code === 'HTTP_ERROR' && err.status === 503
    );
  });

  it('propagates AbortError without wrapping it as NETWORK_ERROR', async () => {
    const abortError = new Error('Aborted');
    abortError.name = 'AbortError';

    await assert.rejects(
      () =>
        searchCities('Campinas', {
          lang: 'pt-BR',
          fetchImpl: async () => {
            throw abortError;
          },
        }),
      (err) => err.name === 'AbortError'
    );
  });
});
