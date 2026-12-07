/**
 * Application entry point and UI orchestrator (Phase 1).
 * Coordinates language state, city search autocomplete, selected city card, and error banner.
 */

import {
  applyTranslations,
  formatCoordinates,
  initLanguage,
  onLanguageChange,
  t,
} from './i18n/i18n.js';
import { GeocodingError } from './services/geocoding.js';
import { createLanguageToggle } from './ui/languageToggle.js';
import { createSearchBox } from './ui/searchBox.js';

const state = {
  selectedCity: null,
  activeError: null,
  retryHandler: null,
};

function getErrorMessage(error) {
  if (error instanceof GeocodingError) {
    if (error.code === 'RATE_LIMIT') {
      return t('error.rateLimit');
    }
    if (error.code === 'HTTP_ERROR') {
      return t('error.http', { status: error.status ?? '?' });
    }
    if (error.code === 'INVALID_DATA') {
      return t('error.invalidData');
    }
  }
  return t('error.network');
}

function renderErrorBanner(bannerEl, messageEl, retryBtnEl) {
  if (!state.activeError) {
    bannerEl.hidden = true;
    messageEl.textContent = '';
    retryBtnEl.hidden = true;
    return;
  }

  bannerEl.hidden = false;
  messageEl.textContent = getErrorMessage(state.activeError);
  retryBtnEl.hidden = typeof state.retryHandler !== 'function';
}

function renderSelectedCity(containerEl) {
  containerEl.innerHTML = '';

  if (!state.selectedCity) {
    const empty = document.createElement('p');
    empty.className = 'city-summary__empty';
    empty.textContent = t('city.emptyState');
    containerEl.appendChild(empty);
    return;
  }

  const city = state.selectedCity;

  const header = document.createElement('div');
  header.className = 'city-summary__header';

  const nameEl = document.createElement('h3');
  nameEl.className = 'city-summary__name';
  nameEl.textContent = city.name;
  header.appendChild(nameEl);

  const list = document.createElement('dl');
  list.className = 'city-summary__grid';

  const entries = [
    { label: t('city.stateLabel'), value: city.admin1 || t('city.notAvailable'), mono: false },
    { label: t('city.countryLabel'), value: city.country || t('city.notAvailable'), mono: false },
    {
      label: t('city.coordinatesLabel'),
      value: formatCoordinates(city.latitude, city.longitude),
      mono: true,
    },
    { label: t('city.timezoneLabel'), value: city.timezone || t('city.notAvailable'), mono: true },
  ];

  for (const entry of entries) {
    const item = document.createElement('div');
    item.className = 'city-summary__item';

    const dt = document.createElement('dt');
    dt.textContent = entry.label;

    const dd = document.createElement('dd');
    dd.textContent = entry.value;
    if (entry.mono) {
      dd.classList.add('is-mono');
    }

    item.appendChild(dt);
    item.appendChild(dd);
    list.appendChild(item);
  }

  containerEl.appendChild(header);
  containerEl.appendChild(list);
}

function bootstrap() {
  initLanguage();

  const langContainer = document.getElementById('language-toggle-container');
  const errorBannerEl = document.getElementById('error-banner');
  const errorMessageEl = document.getElementById('error-banner-message');
  const errorRetryBtnEl = document.getElementById('error-retry-btn');
  const citySummaryContentEl = document.getElementById('city-summary-content');

  const searchInputEl = document.getElementById('city-search-input');
  const searchClearBtnEl = document.getElementById('city-search-clear');
  const searchStatusEl = document.getElementById('city-search-status');
  const searchDropdownEl = document.getElementById('city-search-dropdown');

  const languageToggle = createLanguageToggle(langContainer);

  const searchBox = createSearchBox(
    {
      inputEl: searchInputEl,
      clearBtnEl: searchClearBtnEl,
      statusEl: searchStatusEl,
      dropdownEl: searchDropdownEl,
    },
    {
      onSelectCity(city) {
        state.selectedCity = city;
        renderSelectedCity(citySummaryContentEl);
      },
      onError(error, retryFn) {
        state.activeError = error;
        state.retryHandler = retryFn;
        renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
      },
      onClearError() {
        state.activeError = null;
        state.retryHandler = null;
        renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
      },
    }
  );

  errorRetryBtnEl.addEventListener('click', () => {
    const retry = state.retryHandler;
    state.activeError = null;
    state.retryHandler = null;
    renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    if (typeof retry === 'function') {
      retry();
    }
  });

  function renderAll() {
    applyTranslations(document);
    languageToggle.rerender();
    searchBox.rerender();
    renderSelectedCity(citySummaryContentEl);
    renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
  }

  onLanguageChange(() => {
    renderAll();
  });

  renderAll();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
}
