/**
 * Application entry point and UI orchestrator (Phase 1 + Phase 2).
 * Coordinates language state, city search autocomplete, selected city card,
 * 15-day forecast data engine (with 6h cache), and error banner.
 */

import { DETERMINISTIC_MODELS, ENSEMBLE_MODELS } from './config.js';
import { computeCumulativeSeries } from './analytics/ensembleStats.js';
import {
  applyTranslations,
  formatCoordinates,
  formatMm,
  formatShortDate,
  initLanguage,
  onLanguageChange,
  t,
} from './i18n/i18n.js';
import { ForecastApiError, fetchCityForecast } from './services/forecastApi.js';
import { GeocodingError } from './services/geocoding.js';
import { createLanguageToggle } from './ui/languageToggle.js';
import { createSearchBox } from './ui/searchBox.js';

const state = {
  selectedCity: null,
  forecast: null,
  forecastFromCache: false,
  forecastLoading: false,
  activeError: null,
  retryHandler: null,
};

let forecastAbortController = null;

function getErrorMessage(error) {
  if (error instanceof GeocodingError || error instanceof ForecastApiError) {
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

function getLatestCumulativeValue(dates, dailySeries) {
  const cumulative = computeCumulativeSeries(dates, dailySeries);
  for (let i = cumulative.length - 1; i >= 0; i -= 1) {
    if (typeof cumulative[i] === 'number' && Number.isFinite(cumulative[i])) {
      return cumulative[i];
    }
  }
  return null;
}

function renderForecastStatus(containerEl, onForceRefresh) {
  containerEl.innerHTML = '';

  if (state.forecastLoading && state.selectedCity) {
    containerEl.className = 'placeholder-box';
    const text = document.createElement('p');
    text.className = 'placeholder-box__text';
    text.textContent = t('forecast.loading', { city: state.selectedCity.name });
    containerEl.appendChild(text);
    return;
  }

  if (!state.forecast) {
    containerEl.className = 'placeholder-box';
    const text = document.createElement('p');
    text.className = 'placeholder-box__text';
    text.textContent = t('section.forecastPlaceholder');
    containerEl.appendChild(text);
    return;
  }

  containerEl.className = 'forecast-status';

  const { dates, deterministic, ensembles, warnings = [] } = state.forecast;

  const bar = document.createElement('div');
  bar.className = 'forecast-status__bar';

  const meta = document.createElement('div');
  meta.className = 'forecast-status__meta';

  const sourceBadge = document.createElement('span');
  sourceBadge.className = `badge ${state.forecastFromCache ? 'badge--cache' : 'badge--live'}`;
  sourceBadge.textContent = state.forecastFromCache
    ? t('forecast.sourceCache')
    : t('forecast.sourceLive');

  const periodText = document.createElement('span');
  periodText.textContent = t('forecast.periodLabel', {
    days: dates.length,
    start: formatShortDate(dates[0]),
    end: formatShortDate(dates[dates.length - 1]),
  });

  meta.appendChild(sourceBadge);
  meta.appendChild(periodText);

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn';
  refreshBtn.textContent = t('forecast.refresh');
  refreshBtn.addEventListener('click', () => {
    if (typeof onForceRefresh === 'function') {
      onForceRefresh();
    }
  });

  bar.appendChild(meta);
  bar.appendChild(refreshBtn);
  containerEl.appendChild(bar);

  const modelsGrid = document.createElement('div');
  modelsGrid.className = 'forecast-models-grid';

  const modelSummaries = [
    ...Object.values(DETERMINISTIC_MODELS).map((model) => ({
      label: model.label,
      totalMm: getLatestCumulativeValue(dates, deterministic[model.key]),
    })),
    ...Object.values(ENSEMBLE_MODELS).map((model) => ({
      label: model.label,
      totalMm: getLatestCumulativeValue(dates, ensembles[model.key].mean),
    })),
  ];

  for (const summary of modelSummaries) {
    const card = document.createElement('div');
    card.className = 'forecast-model-card';

    const nameEl = document.createElement('span');
    nameEl.className = 'forecast-model-card__name';
    nameEl.textContent = summary.label;

    const valEl = document.createElement('span');
    valEl.className = 'forecast-model-card__value';
    valEl.textContent =
      summary.totalMm !== null ? formatMm(summary.totalMm) : t('forecast.modelUnavailable');

    const subEl = document.createElement('span');
    subEl.className = 'forecast-model-card__sub';
    subEl.textContent = t('forecast.total15dLabel');

    card.appendChild(nameEl);
    card.appendChild(valEl);
    card.appendChild(subEl);
    modelsGrid.appendChild(card);
  }

  containerEl.appendChild(modelsGrid);

  if (warnings.length > 0) {
    const warningList = document.createElement('ul');
    warningList.className = 'forecast-warnings';

    for (const warning of warnings) {
      const li = document.createElement('li');
      li.textContent =
        warning.reason === 'PARTIAL_DATA'
          ? t('forecast.warningPartial', {
              model: warning.label,
              missing: warning.missingDays ?? '?',
            })
          : t('forecast.warningUnavailable', { model: warning.label });
      warningList.appendChild(li);
    }

    containerEl.appendChild(warningList);
  }

  const nextPhaseNote = document.createElement('p');
  nextPhaseNote.className = 'forecast-note';
  nextPhaseNote.textContent = t('forecast.chartsNextPhase');
  containerEl.appendChild(nextPhaseNote);
}

function bootstrap() {
  initLanguage();

  const langContainer = document.getElementById('language-toggle-container');
  const errorBannerEl = document.getElementById('error-banner');
  const errorMessageEl = document.getElementById('error-banner-message');
  const errorRetryBtnEl = document.getElementById('error-retry-btn');
  const citySummaryContentEl = document.getElementById('city-summary-content');
  const forecastContainerEl = document.getElementById('forecast-container');

  const searchInputEl = document.getElementById('city-search-input');
  const searchClearBtnEl = document.getElementById('city-search-clear');
  const searchStatusEl = document.getElementById('city-search-status');
  const searchDropdownEl = document.getElementById('city-search-dropdown');

  const languageToggle = createLanguageToggle(langContainer);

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
    renderForecastStatus(forecastContainerEl, () => loadCityForecast(city, { forceRefresh: true }));

    try {
      const { forecast, fromCache } = await fetchCityForecast(city, {
        forceRefresh,
        signal: forecastAbortController.signal,
      });

      state.forecast = forecast;
      state.forecastFromCache = fromCache;
      state.forecastLoading = false;
      renderForecastStatus(forecastContainerEl, () => loadCityForecast(city, { forceRefresh: true }));
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return;
      }

      state.forecastLoading = false;
      state.activeError = error;
      state.retryHandler = () => loadCityForecast(city, { forceRefresh: true });
      renderForecastStatus(forecastContainerEl, () => loadCityForecast(city, { forceRefresh: true }));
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
        renderSelectedCity(citySummaryContentEl);
        loadCityForecast(city);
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
    renderForecastStatus(forecastContainerEl, () => {
      if (state.selectedCity) {
        loadCityForecast(state.selectedCity, { forceRefresh: true });
      }
    });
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
