/**
 * Internationalization (i18n) manager for 'pt-BR' and 'en-US'.
 * Handles active language state, localStorage persistence, DOM translation,
 * and locale-aware date/number/coordinate formatting.
 */

import {
  DEFAULT_LANGUAGE,
  LANGUAGE_TO_GEOCODING_PARAM,
  STORAGE_KEYS,
  SUPPORTED_LANGUAGES,
} from '../config.js';
import { translations } from './translations.js';

let currentLanguage = DEFAULT_LANGUAGE;
const listeners = new Set();

function getDefaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Storage access can throw in restricted browser contexts.
  }
  return null;
}

export function isSupportedLanguage(lang) {
  return typeof lang === 'string' && SUPPORTED_LANGUAGES.includes(lang);
}

export function getLanguage() {
  return currentLanguage;
}

export function getGeocodingLanguage(lang = currentLanguage) {
  const safeLang = isSupportedLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  return LANGUAGE_TO_GEOCODING_PARAM[safeLang];
}

export function initLanguage(storage = getDefaultStorage()) {
  let saved = null;
  try {
    saved = storage ? storage.getItem(STORAGE_KEYS.LANGUAGE) : null;
  } catch {
    saved = null;
  }

  currentLanguage = isSupportedLanguage(saved) ? saved : DEFAULT_LANGUAGE;

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = currentLanguage;
  }

  return currentLanguage;
}

export function setLanguage(lang, storage = getDefaultStorage()) {
  const nextLang = isSupportedLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  const changed = nextLang !== currentLanguage;
  currentLanguage = nextLang;

  try {
    if (storage) {
      storage.setItem(STORAGE_KEYS.LANGUAGE, currentLanguage);
    }
  } catch {
    // Ignore storage quota / privacy errors without breaking the UI.
  }

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = currentLanguage;
  }

  if (changed) {
    for (const listener of listeners) {
      listener(currentLanguage);
    }
  }

  return currentLanguage;
}

export function onLanguageChange(listener) {
  if (typeof listener !== 'function') {
    throw new TypeError('Language change listener must be a function.');
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function t(key, params = {}, lang = currentLanguage) {
  const safeLang = isSupportedLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  const activeDict = translations[safeLang];
  const fallbackDict = translations[DEFAULT_LANGUAGE];

  let template = activeDict[key];
  if (template === undefined) {
    template = fallbackDict[key];
  }
  if (template === undefined) {
    return key;
  }

  return template.replace(/\{(\w+)\}/g, (match, token) => {
    if (Object.prototype.hasOwnProperty.call(params, token) && params[token] !== undefined && params[token] !== null) {
      return String(params[token]);
    }
    return match;
  });
}

export function applyTranslations(root = typeof document !== 'undefined' ? document : null) {
  if (!root) {
    return;
  }

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = currentLanguage;
  }

  const textNodes = root.querySelectorAll('[data-i18n]');
  for (const el of textNodes) {
    const key = el.getAttribute('data-i18n');
    if (key) {
      el.textContent = t(key);
    }
  }

  const placeholderNodes = root.querySelectorAll('[data-i18n-placeholder]');
  for (const el of placeholderNodes) {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) {
      el.setAttribute('placeholder', t(key));
    }
  }

  const ariaLabelNodes = root.querySelectorAll('[data-i18n-aria-label]');
  for (const el of ariaLabelNodes) {
    const key = el.getAttribute('data-i18n-aria-label');
    if (key) {
      el.setAttribute('aria-label', t(key));
    }
  }
}

export function formatShortDate(isoDate, lang = currentLanguage) {
  if (typeof isoDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    throw new Error(`Invalid ISO date format: "${isoDate}". Expected YYYY-MM-DD.`);
  }

  const [, month, day] = isoDate.split('-');
  const safeLang = isSupportedLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  return safeLang === 'en-US' ? `${month}/${day}` : `${day}/${month}`;
}

export function formatNumber(value, decimals = 1, lang = currentLanguage) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }

  const safeLang = isSupportedLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  return new Intl.NumberFormat(safeLang, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatMm(value, lang = currentLanguage) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return `${formatNumber(value, 1, lang)} mm`;
}

export function formatCoordinates(latitude, longitude, lang = currentLanguage) {
  if (
    typeof latitude !== 'number' ||
    !Number.isFinite(latitude) ||
    typeof longitude !== 'number' ||
    !Number.isFinite(longitude)
  ) {
    return '—';
  }

  const latDir = latitude >= 0 ? t('city.coordNorth', {}, lang) : t('city.coordSouth', {}, lang);
  const lonDir = longitude >= 0 ? t('city.coordEast', {}, lang) : t('city.coordWest', {}, lang);
  const latStr = formatNumber(Math.abs(latitude), 4, lang);
  const lonStr = formatNumber(Math.abs(longitude), 4, lang);

  return `${latStr}° ${latDir}, ${lonStr}° ${lonDir}`;
}
