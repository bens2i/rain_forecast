import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CACHE_TTL_MS } from '../src/config.js';
import { computeVerificationWindow } from '../src/analytics/verification.js';
import {
  HistoricalApiError,
  aggregateHourlyToDailySums,
  buildArchiveUrl,
  buildPreviousRunsUrl,
  fetchHistoricalVerification,
  parseArchivePayload,
  parsePreviousRunsPayload,
} from '../src/services/historicalApi.js';

const SAMPLE_CITY = {
  id: 3461335,
  name: 'Indaiatuba',
  admin1: 'São Paulo',
  country: 'Brazil',
  latitude: -23.0903,
  longitude: -47.2181,
  timezone: 'America/Sao_Paulo',
};

const REFERENCE_DATE = '2026-12-07';
const WINDOW = computeVerificationWindow(REFERENCE_DATE);

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function buildHourlyTimestamps(dates) {
  const out = [];
  for (const d of dates) {
    for (let h = 0; h < 24; h += 1) {
      out.push(`${d}T${String(h).padStart(2, '0')}:00`);
    }
  }
  return out;
}

function expandDailyToHourly(dailyValues) {
  const out = [];
  for (const val of dailyValues) {
    for (let h = 0; h < 24; h += 1) {
      if (val === null) {
        out.push(null);
      } else {
        out.push(h === 0 ? val : 0);
      }
    }
  }
  return out;
}

function buildMockHistoricalFetch({ failModel = null, rateLimitArchive = false } = {}) {
  const requestedUrls = [];
  const hourlyTime = buildHourlyTimestamps(WINDOW.dates);

  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    const parsed = new URL(url);

    if (parsed.hostname.startsWith('archive-api')) {
      if (rateLimitArchive) {
        return { ok: false, status: 429 };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          daily: {
            time: WINDOW.dates,
            precipitation_sum: WINDOW.dates.map((_, i) => (i % 3 === 0 ? 6.0 : 0.0)),
          },
        }),
      };
    }

    const model = parsed.searchParams.get('models');
    if (failModel && model === failModel) {
      return { ok: false, status: 500 };
    }

    // Make ECMWF IFS closest to observed, GFS medium error, AIFS partial nulls
    const offset = model === 'ecmwf_ifs025' ? 0.5 : model === 'gfs_seamless' ? 2.5 : 1.5;
    const buildLeadSeries = (lead) =>
      expandDailyToHourly(
        WINDOW.dates.map((_, i) => {
          if (model === 'ecmwf_aifs025_single' && i < 10) {
            return null;
          }
          const base = i % 3 === 0 ? 6.0 : 0.0;
          return Number((base + offset * (lead / 3)).toFixed(2));
        })
      );

    return {
      ok: true,
      status: 200,
      json: async () => ({
        hourly: {
          time: hourlyTime,
          precipitation_previous_day1: buildLeadSeries(1),
          precipitation_previous_day3: buildLeadSeries(3),
          precipitation_previous_day5: buildLeadSeries(5),
        },
      }),
    };
  };

  return { fetchImpl, requestedUrls };
}

describe('historicalApi URL builders, hourly aggregation, and parsers', () => {
  it('builds Archive (default ERA5-Land/ERA5 seamless) and Previous Runs hourly (D-1, D-3, D-5) URLs properly', () => {
    const archUrl = new URL(buildArchiveUrl(SAMPLE_CITY, WINDOW.startDate, WINDOW.endDate));
    assert.equal(archUrl.origin + archUrl.pathname, 'https://archive-api.open-meteo.com/v1/archive');
    assert.equal(archUrl.searchParams.get('daily'), 'precipitation_sum');
    assert.equal(archUrl.searchParams.get('models'), null);
    assert.equal(archUrl.searchParams.get('start_date'), '2026-11-03');
    assert.equal(archUrl.searchParams.get('end_date'), '2026-12-02');

    const prevUrl = new URL(buildPreviousRunsUrl(SAMPLE_CITY, 'ecmwf_ifs025', WINDOW.startDate, WINDOW.endDate));
    assert.equal(prevUrl.origin + prevUrl.pathname, 'https://previous-runs-api.open-meteo.com/v1/forecast');
    assert.equal(
      prevUrl.searchParams.get('hourly'),
      'precipitation_previous_day1,precipitation_previous_day3,precipitation_previous_day5'
    );
    assert.equal(prevUrl.searchParams.get('models'), 'ecmwf_ifs025');
  });

  it('aggregates hourly Previous Runs precipitation into daily totals and preserves all-null days as null', () => {
    const timestamps = [
      '2026-11-03T00:00',
      '2026-11-03T01:00',
      '2026-11-04T00:00',
      '2026-11-04T01:00',
    ];
    const aggregated = aggregateHourlyToDailySums(timestamps, [1.2, 2.3, null, null], 'gfs');
    assert.deepEqual(aggregated.dates, ['2026-11-03', '2026-11-04']);
    assert.deepEqual(aggregated.values, [3.5, null]);
  });

  it('throws explicit ARRAY_LENGTH_MISMATCH when Archive or Previous Runs arrays diverge', () => {
    assert.throws(
      () =>
        parseArchivePayload({
          daily: { time: ['2026-11-03', '2026-11-04'], precipitation_sum: [1.0] },
        }),
      (err) => err instanceof HistoricalApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );

    assert.throws(
      () =>
        parsePreviousRunsPayload(
          {
            hourly: {
              time: ['2026-11-03T00:00', '2026-11-03T01:00'],
              precipitation_previous_day1: [1.0],
              precipitation_previous_day3: [1.0, 2.0],
              precipitation_previous_day5: [1.0, 2.0],
            },
          },
          'gfs_seamless',
          'gfs'
        ),
      (err) => err instanceof HistoricalApiError && err.code === 'ARRAY_LENGTH_MISMATCH'
    );
  });
});

describe('fetchHistoricalVerification end-to-end normalization, partial nulls, and caching', () => {
  it('fetches Archive + 3 deterministic Previous Runs (hourly->daily), ranks by MAE, and caches for 6h', async () => {
    const storage = createMemoryStorage();
    const { fetchImpl, requestedUrls } = buildMockHistoricalFetch();
    const t0 = 1_765_108_800_000;

    const first = await fetchHistoricalVerification(SAMPLE_CITY, {
      referenceDate: REFERENCE_DATE,
      fetchImpl,
      storage,
      now: t0,
    });

    assert.equal(first.fromCache, false);
    assert.equal(requestedUrls.length, 4);
    assert.equal(first.historical.dates.length, 30);
    assert.equal(first.historical.observedMm.length, 30);

    const d3 = first.historical.scorecards[3];
    assert.equal(d3.leadDays, 3);
    assert.equal(d3.models[0].modelKey, 'ecmwf_ifs');
    assert.ok(d3.models[0].mae < d3.models[1].mae);
    assert.ok(d3.models[1].mae < d3.models[2].mae);

    assert.ok(
      first.historical.warningsByLead[3].some(
        (w) => w.modelKey === 'ecmwf_aifs' && w.reason === 'PARTIAL_DATA' && w.missingDays === 10
      )
    );

    const second = await fetchHistoricalVerification(SAMPLE_CITY, {
      referenceDate: REFERENCE_DATE,
      fetchImpl: async () => {
        throw new Error('Should serve from cache');
      },
      storage,
      now: t0 + CACHE_TTL_MS - 1000,
    });
    assert.equal(second.fromCache, true);
    assert.deepEqual(second.historical, first.historical);
  });

  it('keeps working when one Previous Runs model fails (e.g. AIFS) and records UNAVAILABLE warning', async () => {
    const storage = createMemoryStorage();
    const { fetchImpl } = buildMockHistoricalFetch({ failModel: 'ecmwf_aifs025_single' });

    const result = await fetchHistoricalVerification(SAMPLE_CITY, {
      referenceDate: REFERENCE_DATE,
      fetchImpl,
      storage,
    });

    const d1 = result.historical.scorecards[1];
    const aifs = d1.models.find((m) => m.modelKey === 'ecmwf_aifs');
    assert.equal(aifs.mae, null);
    assert.equal(d1.models[d1.models.length - 1].modelKey, 'ecmwf_aifs');
    assert.ok(
      result.historical.warningsByLead[1].some(
        (w) => w.modelKey === 'ecmwf_aifs' && w.reason === 'UNAVAILABLE'
      )
    );
  });

  it('throws RATE_LIMIT when Archive API returns HTTP 429', async () => {
    const storage = createMemoryStorage();
    const { fetchImpl } = buildMockHistoricalFetch({ rateLimitArchive: true });

    await assert.rejects(
      () =>
        fetchHistoricalVerification(SAMPLE_CITY, {
          referenceDate: REFERENCE_DATE,
          fetchImpl,
          storage,
        }),
      (err) => err instanceof HistoricalApiError && err.code === 'RATE_LIMIT' && err.status === 429
    );
  });
});
