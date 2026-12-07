import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { DEFAULT_LANGUAGE, STORAGE_KEYS, SUPPORTED_LANGUAGES } from '../src/config.js';
import { translations } from '../src/i18n/translations.js';
import {
  formatCoordinates,
  formatMm,
  formatNumber,
  formatShortDate,
  getGeocodingLanguage,
  getLanguage,
  initLanguage,
  onLanguageChange,
  setLanguage,
  t,
} from '../src/i18n/i18n.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
}

describe('i18n dictionary parity and integrity', () => {
  it('contains strictly the supported languages', () => {
    assert.deepEqual(Object.keys(translations).sort(), [...SUPPORTED_LANGUAGES].sort());
  });

  it('has identical key sets between pt-BR and en-US', () => {
    const ptKeys = Object.keys(translations['pt-BR']).sort();
    const enKeys = Object.keys(translations['en-US']).sort();
    assert.deepEqual(ptKeys, enKeys);
    assert.ok(ptKeys.length > 0, 'Dictionary must not be empty');
  });

  it('has no empty or whitespace-only values in any language', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const [key, value] of Object.entries(translations[lang])) {
        assert.equal(typeof value, 'string', `${lang}.${key} must be a string`);
        assert.ok(value.trim().length > 0, `${lang}.${key} must not be empty`);
      }
    }
  });

  it('matches required contract keys from GEMINI.md', () => {
    assert.equal(translations['pt-BR']['app.title'], 'Previsão de Chuva — 15 Dias');
    assert.equal(translations['pt-BR']['search.placeholder'], 'Digite o nome da cidade...');
    assert.equal(translations['en-US']['app.title'], 'Rain Forecast — 15 Days');
    assert.equal(translations['en-US']['search.placeholder'], 'Type a city name...');
  });

  it('defines every data-i18n* key referenced in index.html in both languages', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const attrPattern = /data-i18n(?:-[a-z-]+)?="([^"]+)"/g;
    const keys = new Set();
    let match;
    while ((match = attrPattern.exec(html)) !== null) {
      keys.add(match[1]);
    }
    assert.ok(keys.size > 0, 'index.html should reference data-i18n keys');
    for (const key of keys) {
      assert.ok(key in translations['pt-BR'], `Missing pt-BR translation for HTML key "${key}"`);
      assert.ok(key in translations['en-US'], `Missing en-US translation for HTML key "${key}"`);
    }
  });

  it('has identical interpolation placeholders between pt-BR and en-US for every key', () => {
    const extractPlaceholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(translations['pt-BR'])) {
      const ptTokens = extractPlaceholders(translations['pt-BR'][key]);
      const enTokens = extractPlaceholders(translations['en-US'][key]);
      assert.deepEqual(ptTokens, enTokens, `Placeholder mismatch for key "${key}"`);
    }
  });

  it('defines every t("...") key referenced across src/**/*.js in both languages', () => {
    function collectJsFiles(dir) {
      const files = [];
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          files.push(...collectJsFiles(full));
        } else if (entry.endsWith('.js')) {
          files.push(full);
        }
      }
      return files;
    }

    const jsFiles = collectJsFiles(resolve(process.cwd(), 'src'));
    const callPattern = /\bt\(\s*['"]([a-zA-Z0-9._-]+)['"]/g;
    const keys = new Set();

    for (const file of jsFiles) {
      const source = readFileSync(file, 'utf8');
      let match;
      while ((match = callPattern.exec(source)) !== null) {
        keys.add(match[1]);
      }
    }

    assert.ok(keys.size > 0, 'Expected t() calls in src/');
    for (const key of keys) {
      assert.ok(key in translations['pt-BR'], `Missing pt-BR translation for JS key "${key}"`);
      assert.ok(key in translations['en-US'], `Missing en-US translation for JS key "${key}"`);
    }
  });
});

describe('i18n runtime behavior, persistence, and formatters', () => {
  let storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    initLanguage(storage);
  });

  it('defaults to pt-BR when storage is empty or contains an invalid language', () => {
    assert.equal(getLanguage(), DEFAULT_LANGUAGE);
    assert.equal(getLanguage(), 'pt-BR');

    const invalidStorage = createMemoryStorage({ [STORAGE_KEYS.LANGUAGE]: 'fr-FR' });
    assert.equal(initLanguage(invalidStorage), 'pt-BR');
  });

  it('restores saved language from localStorage key rain_forecast_lang', () => {
    const savedStorage = createMemoryStorage({ [STORAGE_KEYS.LANGUAGE]: 'en-US' });
    assert.equal(initLanguage(savedStorage), 'en-US');
    assert.equal(getLanguage(), 'en-US');
  });

  it('persists language changes and notifies subscribers', () => {
    const observed = [];
    const unsubscribe = onLanguageChange((lang) => observed.push(lang));

    setLanguage('en-US', storage);
    assert.equal(getLanguage(), 'en-US');
    assert.equal(storage.getItem('rain_forecast_lang'), 'en-US');
    assert.deepEqual(observed, ['en-US']);

    // Setting the same language again should not re-fire listeners.
    setLanguage('en-US', storage);
    assert.deepEqual(observed, ['en-US']);

    // Unsupported language falls back to default pt-BR.
    setLanguage('es-ES', storage);
    assert.equal(getLanguage(), 'pt-BR');
    assert.equal(storage.getItem('rain_forecast_lang'), 'pt-BR');
    assert.deepEqual(observed, ['en-US', 'pt-BR']);

    unsubscribe();
  });

  it('translates keys, interpolates parameters, and falls back to key when missing', () => {
    setLanguage('pt-BR', storage);
    assert.equal(t('search.noResults', { query: 'Indaiatuba' }), 'Nenhuma cidade encontrada para "Indaiatuba".');

    setLanguage('en-US', storage);
    assert.equal(t('search.noResults', { query: 'Indaiatuba' }), 'No cities found for "Indaiatuba".');

    assert.equal(t('non.existent.key'), 'non.existent.key');
  });

  it('maps active language to Open-Meteo Geocoding language parameter', () => {
    assert.equal(getGeocodingLanguage('pt-BR'), 'pt');
    assert.equal(getGeocodingLanguage('en-US'), 'en');
  });

  it('formats ISO dates as DD/MM in pt-BR and MM/DD in en-US', () => {
    assert.equal(formatShortDate('2026-12-07', 'pt-BR'), '07/12');
    assert.equal(formatShortDate('2026-12-07', 'en-US'), '12/07');
    assert.throws(() => formatShortDate('07/12/2026', 'pt-BR'));
  });

  it('formats precipitation in mm with 1 decimal place per locale', () => {
    assert.equal(formatMm(12.34, 'pt-BR'), '12,3 mm');
    assert.equal(formatMm(12.34, 'en-US'), '12.3 mm');
    assert.equal(formatMm(0, 'pt-BR'), '0,0 mm');
    assert.equal(formatMm(null, 'pt-BR'), '—');
    assert.equal(formatNumber(Number.NaN, 1, 'en-US'), '—');
  });

  it('formats coordinates with localized cardinal directions', () => {
    assert.equal(formatCoordinates(-23.0903, -47.2181, 'pt-BR'), '23,0903° S, 47,2181° O');
    assert.equal(formatCoordinates(-23.0903, -47.2181, 'en-US'), '23.0903° S, 47.2181° W');
    assert.equal(formatCoordinates(40.7128, 13.405, 'en-US'), '40.7128° N, 13.4050° E');
  });
});
