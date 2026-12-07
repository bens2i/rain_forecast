/**
 * Application entry point and UI orchestrator (Phases 1–5).
 * Coordinates language state, city search autocomplete, selected city card,
 * 3D Globe forecast animation (Globe.gl), 15-day forecast engine & ECharts,
 * 30-day historical verification scorecard (D-1/D-3/D-5), and localized error banner.
 */

import {
  applyTranslations,
  formatCoordinates,
  initLanguage,
  onLanguageChange,
  t,
} from './i18n/i18n.js';
import { ForecastApiError, fetchCityForecast } from './services/forecastApi.js';
import { GeocodingError } from './services/geocoding.js';
import { HistoricalApiError, fetchHistoricalVerification } from './services/historicalApi.js';
import { createForecastChartsView } from './ui/forecastCharts.js';
import { createGlobeView } from './ui/globeView.js';
import { createLanguageToggle } from './ui/languageToggle.js';
import { createScorecardView } from './ui/scorecardView.js';
import { createSearchBox } from './ui/searchBox.js';

const state = {
  selectedCity: null,
  forecast: null,
  forecastFromCache: false,
  forecastLoading: false,
  historical: null,
  historicalFromCache: false,
  historicalLoading: false,
  selectedDayIndex: -1,
  activeError: null,
  retryHandler: null,
};

let forecastAbortController = null;
let historicalAbortController = null;

function getErrorMessage(error) {
  if (
    error instanceof GeocodingError ||
    error instanceof ForecastApiError ||
    error instanceof HistoricalApiError
  ) {
    if (error.code === 'RATE_LIMIT') {
      return t('error.rateLimit');
    }
    if (error.code === 'HTTP_ERROR') {
      return t('error.http', { status: error.status ?? '?' });
    }
    if (error.code === 'ARRAY_LENGTH_MISMATCH') {
      return t('error.arrayMismatch');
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
  const globeContainerEl = document.getElementById('globe-container');
  const forecastContainerEl = document.getElementById('forecast-container');
  const scorecardContainerEl = document.getElementById('scorecard-container');

  const searchInputEl = document.getElementById('city-search-input');
  const searchClearBtnEl = document.getElementById('city-search-clear');
  const searchStatusEl = document.getElementById('city-search-status');
  const searchDropdownEl = document.getElementById('city-search-dropdown');

  const languageToggle = createLanguageToggle(langContainer);

  let forecastView = null;

  const globeView = createGlobeView(globeContainerEl, {
    onDayChange(dayIndex) {
      state.selectedDayIndex = dayIndex;
      if (forecastView) {
        forecastView.setHighlightedDay(dayIndex);
      }
    },
  });

  forecastView = createForecastChartsView(forecastContainerEl, {
    onForceRefresh() {
      if (state.selectedCity) {
        loadCityForecast(state.selectedCity, { forceRefresh: true });
      }
    },
    onDaySelect(dayIndex) {
      state.selectedDayIndex = dayIndex;
      forecastView.setHighlightedDay(dayIndex);
      globeView.setDayIndex(dayIndex);
    },
  });

  const scorecardView = createScorecardView(scorecardContainerEl, {
    onForceRefresh() {
      if (state.selectedCity) {
        loadCityHistorical(state.selectedCity, { forceRefresh: true });
      }
    },
  });

  function syncForecastView() {
    try {
      forecastView.render(state.forecast, {
        fromCache: state.forecastFromCache,
        isLoading: state.forecastLoading,
        city: state.selectedCity,
      });
      if (state.selectedDayIndex >= 0) {
        forecastView.setHighlightedDay(state.selectedDayIndex);
      }
    } catch (error) {
      state.activeError = error;
      state.retryHandler = state.selectedCity
        ? () => loadCityForecast(state.selectedCity, { forceRefresh: true })
        : null;
      renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    }
  }

  function syncScorecardView() {
    try {
      scorecardView.render(state.historical, {
        fromCache: state.historicalFromCache,
        isLoading: state.historicalLoading,
        city: state.selectedCity,
      });
    } catch (error) {
      state.activeError = error;
      state.retryHandler = state.selectedCity
        ? () => loadCityHistorical(state.selectedCity, { forceRefresh: true })
        : null;
      renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    }
  }

  async function loadCityForecast(city, { forceRefresh = false } = {}) {
    if (!city) {
      return;
    }

    if (forecastAbortController) {
      forecastAbortController.abort();
    }
    forecastAbortController = new AbortController();

    state.forecastLoading = true;
    state.activeError = null;
    state.retryHandler = null;
    renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    globeView.setForecastData(null, { isLoading: true });
    syncForecastView();

    try {
      const { forecast, fromCache } = await fetchCityForecast(city, {
        forceRefresh,
        signal: forecastAbortController.signal,
      });

      state.forecast = forecast;
      state.forecastFromCache = fromCache;
      state.forecastLoading = false;
      state.selectedDayIndex = 0;
      globeView.setForecastData(forecast, { isLoading: false });
      syncForecastView();
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return;
      }

      state.forecastLoading = false;
      state.activeError = error;
      state.retryHandler = () => loadCityForecast(city, { forceRefresh: true });
      globeView.setForecastData(null, { isLoading: false });
      syncForecastView();
      renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    }
  }

  async function loadCityHistorical(city, { forceRefresh = false } = {}) {
    if (!city) {
      return;
    }

    if (historicalAbortController) {
      historicalAbortController.abort();
    }
    historicalAbortController = new AbortController();

    state.historicalLoading = true;
    syncScorecardView();

    try {
      const { historical, fromCache } = await fetchHistoricalVerification(city, {
        forceRefresh,
        signal: historicalAbortController.signal,
      });

      state.historical = historical;
      state.historicalFromCache = fromCache;
      state.historicalLoading = false;
      syncScorecardView();
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return;
      }

      state.historicalLoading = false;
      state.activeError = error;
      state.retryHandler = () => loadCityHistorical(city, { forceRefresh: true });
      syncScorecardView();
      renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    }
  }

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
        state.forecast = null;
        state.forecastFromCache = false;
        state.historical = null;
        state.historicalFromCache = false;
        state.selectedDayIndex = -1;
        renderSelectedCity(citySummaryContentEl);
        globeView.setCity(city);
        loadCityForecast(city);
        loadCityHistorical(city);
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
    globeView.rerender();
    syncForecastView();
    syncScorecardView();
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
