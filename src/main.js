/**
 * Application entry point and UI orchestrator.
 * Coordinates language state, city search autocomplete, selected city card,
 * regional plain-language climate context, 2D Leaflet map with animated cloud/rain
 * overlay (Forecast 15d & Observed 30d), 15-day forecast ECharts & daily consensus table,
 * 30-day historical verification scorecard (D-1/D-3/D-5), and localized error banner.
 */

import { analyzeSynopticContext } from './analytics/synopticContext.js';
import {
  applyTranslations,
  formatCoordinates,
  formatMm,
  formatNumber,
  formatShortDate,
  initLanguage,
  onLanguageChange,
  t,
} from './i18n/i18n.js';
import {
  MAX_FAVORITES,
  getFavorites,
  isFavorite,
  removeFavorite,
  toggleFavorite,
} from './services/favorites.js';
import { ForecastApiError, fetchCityForecast } from './services/forecastApi.js';
import { GeocodingError } from './services/geocoding.js';
import { HistoricalApiError, fetchHistoricalVerification } from './services/historicalApi.js';
import { fetchCityHourlyForecast } from './services/hourlyApi.js';
import { fetchRegionalGridForecast } from './services/regionalGridApi.js';
import { createFavoritesBar } from './ui/favoritesBar.js';
import { createForecastChartsView } from './ui/forecastCharts.js';
import { createGlobeView } from './ui/globeView.js';
import { createHourlyStripView } from './ui/hourlyStrip.js';
import { createLanguageToggle } from './ui/languageToggle.js';
import { createScorecardView } from './ui/scorecardView.js';
import { createSearchBox } from './ui/searchBox.js';

const state = {
  selectedCity: null,
  favorites: [],
  favoriteLimitNotice: false,
  forecast: null,
  forecastFromCache: false,
  forecastLoading: false,
  historical: null,
  historicalFromCache: false,
  historicalLoading: false,
  regionalGrid: null,
  regionalLoading: false,
  regionalContext: null,
  hourly: null,
  hourlyLoading: false,
  selectedForecastDayIndex: -1,
  selectedObservedDayIndex: -1,
  activeError: null,
  retryHandler: null,
};

let forecastAbortController = null;
let historicalAbortController = null;
let regionalAbortController = null;
let hourlyAbortController = null;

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

function renderSelectedCity(containerEl, onToggleFavorite) {
  containerEl.innerHTML = '';

  if (!state.selectedCity) {
    const empty = document.createElement('p');
    empty.className = 'city-summary__empty';
    empty.textContent = t('city.emptyState');
    containerEl.appendChild(empty);
    return;
  }

  const city = state.selectedCity;
  const favorited = isFavorite(city.id);

  const header = document.createElement('div');
  header.className = 'city-summary__header';

  const nameEl = document.createElement('h3');
  nameEl.className = 'city-summary__name';
  nameEl.textContent = city.name;
  header.appendChild(nameEl);

  const starBtn = document.createElement('button');
  starBtn.type = 'button';
  starBtn.className = 'favorite-star-btn';
  if (favorited) {
    starBtn.classList.add('is-favorited');
  }
  const starTooltip = favorited
    ? t('favorites.removeAria', { city: city.name })
    : t('favorites.addAria', { city: city.name });
  starBtn.setAttribute('aria-pressed', String(favorited));
  starBtn.setAttribute('aria-label', starTooltip);
  starBtn.title = starTooltip;

  const starGlyph = document.createElement('span');
  starGlyph.setAttribute('aria-hidden', 'true');
  starGlyph.textContent = favorited ? '★' : '☆';
  starBtn.appendChild(starGlyph);

  starBtn.addEventListener('click', () => {
    if (typeof onToggleFavorite === 'function') {
      onToggleFavorite(city);
    }
  });
  header.appendChild(starBtn);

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

  if (state.favoriteLimitNotice) {
    const notice = document.createElement('p');
    notice.className = 'favorite-limit-notice';
    notice.setAttribute('role', 'status');
    notice.textContent = t('favorites.limitReached', { max: MAX_FAVORITES });
    containerEl.appendChild(notice);
  }

  containerEl.appendChild(list);
}

function renderRegionalContext(containerEl) {
  containerEl.innerHTML = '';

  if (!state.selectedCity) {
    containerEl.className = 'placeholder-box';
    const text = document.createElement('p');
    text.className = 'placeholder-box__text';
    text.textContent = t('section.contextPlaceholder');
    containerEl.appendChild(text);
    return;
  }

  if (state.regionalLoading) {
    containerEl.className = 'placeholder-box';
    const text = document.createElement('p');
    text.className = 'placeholder-box__text';
    text.textContent = t('context.loading');
    containerEl.appendChild(text);
    return;
  }

  if (!state.regionalContext) {
    containerEl.className = 'placeholder-box';
    const text = document.createElement('p');
    text.className = 'placeholder-box__text';
    text.textContent = t('context.unavailable');
    containerEl.appendChild(text);
    return;
  }

  const { patternKey, severity, stats } = state.regionalContext;
  containerEl.className = `context-card context-card--${severity}`;

  const header = document.createElement('div');
  header.className = 'context-card__header';

  const titleEl = document.createElement('h3');
  titleEl.className = 'context-card__title';
  titleEl.textContent = t(`context.pattern.${patternKey}.title`);

  const badgeEl = document.createElement('span');
  badgeEl.className = 'badge badge--cache';
  badgeEl.textContent = t('context.badgeAuto');

  header.appendChild(titleEl);
  header.appendChild(badgeEl);

  const summaryEl = document.createElement('p');
  summaryEl.className = 'context-card__summary';
  summaryEl.textContent = t(`context.pattern.${patternKey}.summary`);

  const factsList = document.createElement('ul');
  factsList.className = 'context-card__facts';

  const factStrings = [];
  factStrings.push(
    t('context.fact.rainyDays', {
      days: stats.rainyDays,
      total: formatMm(stats.totalRainMm),
    })
  );

  if (stats.longestWetStreak >= 3 && stats.peakDate && stats.peakRainMm > 0) {
    factStrings.push(
      t('context.fact.wetStreak', {
        streak: stats.longestWetStreak,
        peak: formatMm(stats.peakRainMm),
        date: formatShortDate(stats.peakDate),
      })
    );
  } else if (stats.peakDate && stats.peakRainMm >= 1.0) {
    factStrings.push(
      t('context.fact.peakOnly', {
        peak: formatMm(stats.peakRainMm),
        date: formatShortDate(stats.peakDate),
      })
    );
  }

  if (stats.maxTempDropC >= 4.0 && stats.tempDropDate) {
    factStrings.push(
      t('context.fact.tempDrop', {
        drop: formatNumber(stats.maxTempDropC, 1),
        date: formatShortDate(stats.tempDropDate),
      })
    );
  }

  if (stats.avgCloudPct !== null && stats.avgHumidityPct !== null) {
    factStrings.push(
      t('context.fact.atmosphere', {
        clouds: formatNumber(stats.avgCloudPct, 0),
        humidity: formatNumber(stats.avgHumidityPct, 0),
      })
    );
  }

  for (const text of factStrings) {
    const li = document.createElement('li');
    li.textContent = text;
    factsList.appendChild(li);
  }

  const tipEl = document.createElement('p');
  tipEl.className = 'context-card__tip';
  tipEl.textContent = t(`context.pattern.${patternKey}.tip`);

  const disclaimerEl = document.createElement('p');
  disclaimerEl.className = 'context-card__disclaimer';
  disclaimerEl.textContent = t('context.disclaimer');

  containerEl.appendChild(header);
  containerEl.appendChild(summaryEl);
  containerEl.appendChild(factsList);
  containerEl.appendChild(tipEl);
  containerEl.appendChild(disclaimerEl);
}

function bootstrap() {
  initLanguage();
  state.favorites = getFavorites();

  const langContainer = document.getElementById('language-toggle-container');
  const errorBannerEl = document.getElementById('error-banner');
  const errorMessageEl = document.getElementById('error-banner-message');
  const errorRetryBtnEl = document.getElementById('error-retry-btn');
  const citySummaryContentEl = document.getElementById('city-summary-content');
  const favoritesBarContainerEl = document.getElementById('favorites-bar-container');
  const hourlyContainerEl = document.getElementById('hourly-container');
  const contextContainerEl = document.getElementById('context-container');
  const globeContainerEl = document.getElementById('globe-container');
  const forecastContainerEl = document.getElementById('forecast-container');
  const scorecardContainerEl = document.getElementById('scorecard-container');

  const searchInputEl = document.getElementById('city-search-input');
  const searchClearBtnEl = document.getElementById('city-search-clear');
  const searchStatusEl = document.getElementById('city-search-status');
  const searchDropdownEl = document.getElementById('city-search-dropdown');

  const languageToggle = createLanguageToggle(langContainer);
  const hourlyStripView = createHourlyStripView(hourlyContainerEl);

  let forecastView = null;
  let scorecardView = null;

  function syncHighlightsForMode(mode, dayIndex) {
    if (mode === 'observed') {
      state.selectedObservedDayIndex = dayIndex;
      scorecardView?.setHighlightedDay(dayIndex);
      forecastView?.setHighlightedDay(-1);
    } else {
      state.selectedForecastDayIndex = dayIndex;
      forecastView?.setHighlightedDay(dayIndex);
      scorecardView?.setHighlightedDay(-1);
    }
  }

  const globeView = createGlobeView(globeContainerEl, {
    onDayChange(dayIndex, mode) {
      syncHighlightsForMode(mode, dayIndex);
    },
    onModeChange(mode, dayIndex) {
      syncHighlightsForMode(mode, dayIndex);
    },
  });

  forecastView = createForecastChartsView(forecastContainerEl, {
    onForceRefresh() {
      if (state.selectedCity) {
        loadCityForecast(state.selectedCity, { forceRefresh: true });
        loadCityRegionalGrid(state.selectedCity, { forceRefresh: true });
        loadCityHourly(state.selectedCity, { forceRefresh: true });
      }
    },
    onDaySelect(dayIndex) {
      globeView.setDayIndex(dayIndex, 'forecast');
      syncHighlightsForMode('forecast', dayIndex);
    },
  });

  scorecardView = createScorecardView(scorecardContainerEl, {
    onForceRefresh() {
      if (state.selectedCity) {
        loadCityHistorical(state.selectedCity, { forceRefresh: true });
      }
    },
    onDaySelect(dayIndex) {
      globeView.setDayIndex(dayIndex, 'observed');
      syncHighlightsForMode('observed', dayIndex);
    },
  });

  function syncForecastView() {
    try {
      forecastView.render(state.forecast, {
        fromCache: state.forecastFromCache,
        isLoading: state.forecastLoading,
        city: state.selectedCity,
      });
      if (globeView.getMode() === 'forecast' && state.selectedForecastDayIndex >= 0) {
        forecastView.setHighlightedDay(state.selectedForecastDayIndex);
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
      if (globeView.getMode() === 'observed' && state.selectedObservedDayIndex >= 0) {
        scorecardView.setHighlightedDay(state.selectedObservedDayIndex);
      }
    } catch (error) {
      state.activeError = error;
      state.retryHandler = state.selectedCity
        ? () => loadCityHistorical(state.selectedCity, { forceRefresh: true })
        : null;
      renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    }
  }

  async function loadCityHourly(city, { forceRefresh = false } = {}) {
    if (!city) {
      return;
    }

    if (hourlyAbortController) {
      hourlyAbortController.abort();
    }
    hourlyAbortController = new AbortController();

    state.hourlyLoading = true;
    state.hourly = null;
    hourlyStripView.render(null, { isLoading: true, city });

    try {
      const { hourly } = await fetchCityHourlyForecast(city, {
        forceRefresh,
        signal: hourlyAbortController.signal,
      });

      state.hourly = hourly;
      state.hourlyLoading = false;
      hourlyStripView.render(hourly, { isLoading: false, city });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return;
      }
      state.hourly = null;
      state.hourlyLoading = false;
      hourlyStripView.render(null, { isLoading: false, city });
    }
  }

  async function loadCityRegionalGrid(city, { forceRefresh = false } = {}) {
    if (!city) {
      return;
    }

    if (regionalAbortController) {
      regionalAbortController.abort();
    }
    regionalAbortController = new AbortController();

    state.regionalLoading = true;
    state.regionalGrid = null;
    state.regionalContext = null;
    globeView.setRegionalGridData(null);
    renderRegionalContext(contextContainerEl);

    try {
      const { regionalGrid } = await fetchRegionalGridForecast(city, {
        forceRefresh,
        signal: regionalAbortController.signal,
      });

      state.regionalGrid = regionalGrid;
      state.regionalContext = analyzeSynopticContext(city, regionalGrid);
      state.regionalLoading = false;
      globeView.setRegionalGridData(regionalGrid);
      renderRegionalContext(contextContainerEl);
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return;
      }
      state.regionalLoading = false;
      state.regionalGrid = null;
      state.regionalContext = null;
      globeView.setRegionalGridData(null);
      renderRegionalContext(contextContainerEl);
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
      state.selectedForecastDayIndex = 0;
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
    globeView.setHistoricalData(null, { isLoading: true });
    syncScorecardView();

    try {
      const { historical, fromCache } = await fetchHistoricalVerification(city, {
        forceRefresh,
        signal: historicalAbortController.signal,
      });

      state.historical = historical;
      state.historicalFromCache = fromCache;
      state.historicalLoading = false;
      state.selectedObservedDayIndex = 0;
      globeView.setHistoricalData(historical, { isLoading: false });
      syncScorecardView();
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return;
      }

      state.historicalLoading = false;
      state.activeError = error;
      state.retryHandler = () => loadCityHistorical(city, { forceRefresh: true });
      globeView.setHistoricalData(null, { isLoading: false });
      syncScorecardView();
      renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    }
  }

  let searchBox = null;
  let favoritesBar = null;

  function syncFavoritesUI() {
    favoritesBar?.render({
      favorites: state.favorites,
      selectedCityId: state.selectedCity?.id ?? null,
    });
    renderSelectedCity(citySummaryContentEl, handleToggleFavorite);
  }

  function handleToggleFavorite(city) {
    const result = toggleFavorite(city);
    state.favorites = result.favorites;
    state.favoriteLimitNotice = result.action === 'LIMIT_REACHED';
    syncFavoritesUI();
  }

  function selectCity(city, { syncSearchInput = false } = {}) {
    if (!city) {
      return;
    }
    if (syncSearchInput && searchBox) {
      const displayParts = [city.name, city.admin1, city.country].filter(Boolean);
      searchBox.setDisplayValue(displayParts.join(', '));
    }

    state.selectedCity = city;
    state.favoriteLimitNotice = false;
    state.forecast = null;
    state.forecastFromCache = false;
    state.historical = null;
    state.historicalFromCache = false;
    state.regionalGrid = null;
    state.regionalContext = null;
    state.hourly = null;
    state.selectedForecastDayIndex = -1;
    state.selectedObservedDayIndex = -1;
    state.activeError = null;
    state.retryHandler = null;
    renderErrorBanner(errorBannerEl, errorMessageEl, errorRetryBtnEl);
    syncFavoritesUI();
    globeView.setCity(city);
    loadCityHourly(city);
    loadCityForecast(city);
    loadCityRegionalGrid(city);
    loadCityHistorical(city);
  }

  favoritesBar = createFavoritesBar(favoritesBarContainerEl, {
    onSelectCity(city) {
      selectCity(city, { syncSearchInput: true });
    },
    onRemoveFavorite(cityId) {
      const res = removeFavorite(cityId);
      state.favorites = res.favorites;
      state.favoriteLimitNotice = false;
      syncFavoritesUI();
    },
  });

  searchBox = createSearchBox(
    {
      inputEl: searchInputEl,
      clearBtnEl: searchClearBtnEl,
      statusEl: searchStatusEl,
      dropdownEl: searchDropdownEl,
    },
    {
      onSelectCity(city) {
        selectCity(city, { syncSearchInput: false });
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
    syncFavoritesUI();
    hourlyStripView.rerender();
    renderRegionalContext(contextContainerEl);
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
