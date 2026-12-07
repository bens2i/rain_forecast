/**
 * Interactive 2D Map visualization (Leaflet + CARTO Dark Matter tiles):
 * - Smooth fly-to transition to the selected city
 * - Proportional rainfall circle marker + animated pulsating radar ring + live mm badge
 * - Mode switcher between Forecast (15 days) and Observed (30 days, ERA5-Land)
 * - Temporal playback bar (Play/Pause/Slider) synchronized with forecast & historical charts
 * - Mobile-optimized touch controls and in-place bilingual re-rendering
 */

import { assertMatchingLength } from '../analytics/ensembleStats.js';
import { formatMm, formatShortDate, getLanguage, t } from '../i18n/i18n.js';
import { validateDailyForecastSeries } from '../services/forecastApi.js';

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

const PLAYBACK_INTERVAL_MS = 900;
const DEFAULT_CENTER = [-15.78, -47.93];
const DEFAULT_ZOOM = 4;
const CITY_ZOOM = 10;

export const GLOBE_MODES = Object.freeze(['forecast', 'observed']);

export function computeMarkerRadius(mm) {
  if (typeof mm !== 'number' || !Number.isFinite(mm)) {
    return 7;
  }
  if (mm <= 0) {
    return 8;
  }
  // Smooth, strictly non-decreasing radius in pixels (9px to 34px) capped at 60 mm.
  const clamped = Math.min(mm, 60);
  const scaled = 9 + (Math.sqrt(clamped) / Math.sqrt(60)) * 25;
  return Math.round(scaled * 10) / 10;
}

// Keep alias exported for backwards compatibility with existing imports/tests.
export const computeColumnAltitude = computeMarkerRadius;

export function classifyRainIntensity(mm) {
  if (typeof mm !== 'number' || !Number.isFinite(mm)) {
    return {
      tier: 'unavailable',
      color: '#64748b',
      ringColor: 'rgba(100, 116, 139, 0.35)',
      radiusPx: computeMarkerRadius(null),
      pulsePx: 32,
      pulseDurationSec: 2.4,
      labelKey: 'globe.intensity.unavailable',
    };
  }

  if (mm <= 0) {
    return {
      tier: 'dry',
      color: '#94a3b8',
      ringColor: 'rgba(148, 163, 184, 0.45)',
      radiusPx: computeMarkerRadius(0),
      pulsePx: 36,
      pulseDurationSec: 2.4,
      labelKey: 'globe.intensity.dry',
    };
  }

  if (mm < 5.0) {
    return {
      tier: 'light',
      color: '#3b82f6',
      ringColor: 'rgba(59, 130, 246, 0.72)',
      radiusPx: computeMarkerRadius(mm),
      pulsePx: 54,
      pulseDurationSec: 1.9,
      labelKey: 'globe.intensity.light',
    };
  }

  if (mm < 20.0) {
    return {
      tier: 'moderate',
      color: '#22d3ee',
      ringColor: 'rgba(34, 211, 238, 0.82)',
      radiusPx: computeMarkerRadius(mm),
      pulsePx: 74,
      pulseDurationSec: 1.5,
      labelKey: 'globe.intensity.moderate',
    };
  }

  const heavyColor = mm >= 45 ? '#ef4444' : mm >= 30 ? '#f97316' : '#f59e0b';
  const heavyRing =
    mm >= 45
      ? 'rgba(239, 68, 68, 0.9)'
      : mm >= 30
        ? 'rgba(249, 115, 22, 0.88)'
        : 'rgba(245, 158, 11, 0.86)';

  return {
    tier: 'heavy',
    color: heavyColor,
    ringColor: heavyRing,
    radiusPx: computeMarkerRadius(mm),
    pulsePx: 96,
    pulseDurationSec: 1.15,
    labelKey: 'globe.intensity.heavy',
  };
}

export function buildForecastGlobeSeries(forecast) {
  validateDailyForecastSeries(forecast);
  const { dates, deterministic, ensembles } = forecast;

  const valuesMm = dates.map((_, idx) => {
    const ensembleMeans = [ensembles.gefs.mean[idx], ensembles.ecmwf_eps.mean[idx]].filter(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    if (ensembleMeans.length > 0) {
      const avg = ensembleMeans.reduce((a, b) => a + b, 0) / ensembleMeans.length;
      return Math.round((avg + Number.EPSILON) * 100) / 100;
    }

    const detValues = [
      deterministic.ecmwf_ifs[idx],
      deterministic.gfs[idx],
      deterministic.ecmwf_aifs[idx],
    ].filter((v) => typeof v === 'number' && Number.isFinite(v));

    if (detValues.length > 0) {
      const avg = detValues.reduce((a, b) => a + b, 0) / detValues.length;
      return Math.round((avg + Number.EPSILON) * 100) / 100;
    }

    return null;
  });

  assertMatchingLength(dates, valuesMm, 'globeForecastSeries');
  return { dates: [...dates], valuesMm };
}

export function buildObservedGlobeSeries(historical) {
  if (!historical || typeof historical !== 'object') {
    throw new TypeError('historical bundle is required.');
  }
  assertMatchingLength(historical.dates, historical.observedMm, 'globeObservedSeries');
  const valuesMm = historical.observedMm.map((v) =>
    typeof v === 'number' && Number.isFinite(v) ? (v === 0 ? 0 : v) : null
  );
  return { dates: [...historical.dates], valuesMm };
}

function createPlayIconSvg() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"></polygon></svg>`;
}

function createPauseIconSvg() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>`;
}

export function createGlobeView(containerEl, { onDayChange, onModeChange } = {}) {
  if (!containerEl) {
    throw new Error('Map container element is required.');
  }

  let currentCity = null;
  let activeMode = 'forecast';
  let forecastSeries = null;
  let observedSeries = null;
  let forecastLoading = false;
  let observedLoading = false;

  const dayIndexByMode = { forecast: 0, observed: 0 };
  let isPlaying = false;
  let playbackTimer = null;
  let lastFlownCityId = null;

  let leafletMap = null;
  let circleMarker = null;
  let pulseMarker = null;
  let mapReady = false;
  let resizeObserver = null;

  containerEl.className = 'globe-view';
  containerEl.innerHTML = '';

  // Top mode switcher bar (Forecast 15d | Observed 30d)
  const topToolbarEl = document.createElement('div');
  topToolbarEl.className = 'globe-toolbar';

  const modeGroupEl = document.createElement('div');
  modeGroupEl.className = 'segmented-control globe-mode-group';
  modeGroupEl.setAttribute('role', 'group');

  const forecastModeBtn = document.createElement('button');
  forecastModeBtn.type = 'button';
  forecastModeBtn.className = 'segmented-control__btn';
  forecastModeBtn.dataset.mode = 'forecast';

  const observedModeBtn = document.createElement('button');
  observedModeBtn.type = 'button';
  observedModeBtn.className = 'segmented-control__btn';
  observedModeBtn.dataset.mode = 'observed';

  modeGroupEl.appendChild(forecastModeBtn);
  modeGroupEl.appendChild(observedModeBtn);
  topToolbarEl.appendChild(modeGroupEl);

  // HUD sits cleanly above the map stage so it never obscures the marker or zoom controls on mobile
  const hudEl = document.createElement('div');
  hudEl.className = 'globe-hud';

  const hudTopEl = document.createElement('div');
  hudTopEl.className = 'globe-hud__top';

  const modeBadgeEl = document.createElement('span');
  modeBadgeEl.className = 'badge badge--live';

  const cityNameEl = document.createElement('span');
  cityNameEl.className = 'globe-hud__city';

  hudTopEl.appendChild(modeBadgeEl);
  hudTopEl.appendChild(cityNameEl);

  const hudMetricsEl = document.createElement('div');
  hudMetricsEl.className = 'globe-hud__metrics';

  const dateReadoutEl = document.createElement('span');
  dateReadoutEl.className = 'globe-hud__date';

  const mmReadoutEl = document.createElement('span');
  mmReadoutEl.className = 'globe-hud__mm';

  const intensityPillEl = document.createElement('span');
  intensityPillEl.className = 'globe-intensity-pill';

  hudMetricsEl.appendChild(dateReadoutEl);
  hudMetricsEl.appendChild(mmReadoutEl);
  hudMetricsEl.appendChild(intensityPillEl);

  hudEl.appendChild(hudTopEl);
  hudEl.appendChild(hudMetricsEl);

  const stageEl = document.createElement('div');
  stageEl.className = 'globe-stage';

  const canvasHostEl = document.createElement('div');
  canvasHostEl.className = 'globe-canvas-host';

  const fallbackEl = document.createElement('div');
  fallbackEl.className = 'globe-fallback';
  fallbackEl.hidden = true;

  stageEl.appendChild(canvasHostEl);
  stageEl.appendChild(fallbackEl);

  const controlsBarEl = document.createElement('div');
  controlsBarEl.className = 'globe-controls';

  const playBtnEl = document.createElement('button');
  playBtnEl.type = 'button';
  playBtnEl.className = 'btn globe-play-btn';

  const sliderWrapEl = document.createElement('div');
  sliderWrapEl.className = 'globe-slider-wrap';

  const sliderEl = document.createElement('input');
  sliderEl.type = 'range';
  sliderEl.className = 'globe-slider';
  sliderEl.min = '0';
  sliderEl.max = '0';
  sliderEl.value = '0';
  sliderEl.disabled = true;

  const progressEl = document.createElement('span');
  progressEl.className = 'globe-progress';

  sliderWrapEl.appendChild(sliderEl);
  sliderWrapEl.appendChild(progressEl);

  controlsBarEl.appendChild(playBtnEl);
  controlsBarEl.appendChild(sliderWrapEl);

  const legendEl = document.createElement('div');
  legendEl.className = 'globe-legend';

  containerEl.appendChild(topToolbarEl);
  containerEl.appendChild(hudEl);
  containerEl.appendChild(stageEl);
  containerEl.appendChild(controlsBarEl);
  containerEl.appendChild(legendEl);

  function getActiveSeries() {
    return activeMode === 'observed' ? observedSeries : forecastSeries;
  }

  function isActiveModeLoading() {
    return activeMode === 'observed' ? observedLoading : forecastLoading;
  }

  function initMapInstance() {
    const L = typeof globalThis !== 'undefined' ? globalThis.L : null;
    if (!L || typeof L.map !== 'function') {
      mapReady = false;
      fallbackEl.hidden = false;
      return;
    }

    try {
      leafletMap = L.map(canvasHostEl, {
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        zoomControl: true,
        scrollWheelZoom: false,
        worldCopyJump: true,
      });

      L.tileLayer(OSM_TILE_URL, {
        attribution: OSM_TILE_ATTRIBUTION,
        maxZoom: 18,
      }).addTo(leafletMap);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          leafletMap?.invalidateSize({ animate: false });
        });
        resizeObserver.observe(canvasHostEl);
      }

      mapReady = true;
      fallbackEl.hidden = true;
    } catch {
      leafletMap = null;
      mapReady = false;
      fallbackEl.hidden = false;
    }
  }

  function clearMapMarkers() {
    if (circleMarker && leafletMap) {
      leafletMap.removeLayer(circleMarker);
      circleMarker = null;
    }
    if (pulseMarker && leafletMap) {
      leafletMap.removeLayer(pulseMarker);
      pulseMarker = null;
    }
  }

  function stopPlayback() {
    isPlaying = false;
    if (playbackTimer !== null) {
      clearInterval(playbackTimer);
      playbackTimer = null;
    }
    updatePlayButtonUI();
  }

  function startPlayback() {
    const activeSeries = getActiveSeries();
    if (!activeSeries || activeSeries.dates.length <= 1) {
      return;
    }
    stopPlayback();
    isPlaying = true;
    updatePlayButtonUI();

    playbackTimer = setInterval(() => {
      const series = getActiveSeries();
      if (!series || series.dates.length === 0) {
        stopPlayback();
        return;
      }
      dayIndexByMode[activeMode] = (dayIndexByMode[activeMode] + 1) % series.dates.length;
      updateActiveDayVisuals(true);
    }, PLAYBACK_INTERVAL_MS);
  }

  function updateModeButtonsUI() {
    const lang = getLanguage();
    modeGroupEl.setAttribute('aria-label', t('globe.modeSelectorLabel', {}, lang));

    forecastModeBtn.textContent = t('globe.modeForecastLabel', {}, lang);
    observedModeBtn.textContent = t('globe.modeObservedLabel', {}, lang);

    const isForecast = activeMode === 'forecast';
    forecastModeBtn.classList.toggle('is-active', isForecast);
    forecastModeBtn.setAttribute('aria-pressed', String(isForecast));

    observedModeBtn.classList.toggle('is-active', !isForecast);
    observedModeBtn.setAttribute('aria-pressed', String(!isForecast));
  }

  function updatePlayButtonUI() {
    const lang = getLanguage();
    const series = getActiveSeries();
    const disabled = !series || series.dates.length <= 1;
    playBtnEl.disabled = disabled;
    const label = isPlaying ? t('globe.pause', {}, lang) : t('globe.play', {}, lang);
    playBtnEl.innerHTML = `${isPlaying ? createPauseIconSvg() : createPlayIconSvg()}<span>${label}</span>`;
    playBtnEl.setAttribute('aria-pressed', String(isPlaying));
  }

  function renderLegend() {
    const lang = getLanguage();
    const items = [
      { color: '#94a3b8', key: 'globe.legend.dry' },
      { color: '#3b82f6', key: 'globe.legend.light' },
      { color: '#22d3ee', key: 'globe.legend.moderate' },
      { color: '#f97316', key: 'globe.legend.heavy' },
    ];
    legendEl.innerHTML = '';
    for (const item of items) {
      const span = document.createElement('span');
      span.className = 'globe-legend__item';
      const dot = document.createElement('span');
      dot.className = 'globe-legend__dot';
      dot.style.backgroundColor = item.color;
      span.appendChild(dot);
      span.appendChild(document.createTextNode(t(item.key, {}, lang)));
      legendEl.appendChild(span);
    }
  }

  function updateMapMarkers() {
    const L = typeof globalThis !== 'undefined' ? globalThis.L : null;
    if (!leafletMap || !L) {
      return;
    }

    if (!currentCity) {
      clearMapMarkers();
      return;
    }

    const lang = getLanguage();
    const series = getActiveSeries();
    const hasSeries = series && series.dates.length > 0;
    const currentIdx = hasSeries ? dayIndexByMode[activeMode] : 0;
    const activeDate = hasSeries ? series.dates[currentIdx] : null;
    const activeMm = hasSeries ? series.valuesMm[currentIdx] : null;
    const style = classifyRainIntensity(hasSeries ? activeMm : 0);

    const formattedDate = activeDate ? formatShortDate(activeDate, lang) : '—';
    const formattedMm = hasSeries ? formatMm(activeMm, lang) : '—';
    const modeLabel =
      activeMode === 'observed'
        ? t('globe.modeObservedBadge', {}, lang)
        : t('globe.modeForecastLabel', {}, lang);

    const latLng = [currentCity.latitude, currentCity.longitude];

    const pulseIcon = L.divIcon({
      className: 'map-rain-pulse-wrap',
      iconSize: [style.pulsePx, style.pulsePx],
      iconAnchor: [style.pulsePx / 2, style.pulsePx / 2],
      html: `
        <div
          class="map-rain-pulse"
          style="--pulse-color:${style.color};--pulse-size:${style.pulsePx}px;--pulse-duration:${style.pulseDurationSec}s;"
        >
          <span class="map-rain-pulse__ring"></span>
          <span class="map-rain-pulse__ring map-rain-pulse__ring--delayed"></span>
          <span class="map-rain-pulse__badge">${formattedMm}</span>
        </div>
      `,
    });

    if (!pulseMarker) {
      pulseMarker = L.marker(latLng, { icon: pulseIcon, interactive: false, keyboard: false }).addTo(
        leafletMap
      );
    } else {
      pulseMarker.setLatLng(latLng);
      pulseMarker.setIcon(pulseIcon);
    }

    const tooltipHtml = `
      <div class="map-tooltip">
        <div class="map-tooltip__city">${currentCity.name}</div>
        <div class="map-tooltip__mode">${modeLabel}</div>
        <div class="map-tooltip__value">${formattedDate} · <strong>${formattedMm}</strong></div>
        <div class="map-tooltip__tier" style="color:${style.color};">${t(style.labelKey, {}, lang)}</div>
      </div>
    `;

    if (!circleMarker) {
      circleMarker = L.circleMarker(latLng, {
        radius: style.radiusPx,
        color: style.color,
        weight: 2.5,
        fillColor: style.color,
        fillOpacity: 0.42,
      })
        .bindTooltip(tooltipHtml, { direction: 'top', offset: [0, -10], className: 'map-tooltip-shell' })
        .addTo(leafletMap);
    } else {
      circleMarker.setLatLng(latLng);
      circleMarker.setRadius(style.radiusPx);
      circleMarker.setStyle({
        color: style.color,
        fillColor: style.color,
        fillOpacity: 0.42,
      });
      circleMarker.setTooltipContent(tooltipHtml);
    }
  }

  function updateActiveDayVisuals(notifyParent = false) {
    const lang = getLanguage();
    updateModeButtonsUI();

    modeBadgeEl.className = `badge ${activeMode === 'observed' ? 'badge--cache' : 'badge--live'}`;
    modeBadgeEl.textContent =
      activeMode === 'observed'
        ? t('globe.modeObservedBadge', {}, lang)
        : t('globe.modeForecastLabel', {}, lang);

    sliderEl.setAttribute('aria-label', t('globe.sliderAriaLabel', {}, lang));

    if (!mapReady) {
      fallbackEl.textContent = t('globe.webglFallback', {}, lang);
    }

    if (!currentCity) {
      cityNameEl.textContent = t('globe.selectCityHint', {}, lang);
      dateReadoutEl.textContent = '';
      mmReadoutEl.textContent = '';
      intensityPillEl.hidden = true;
      sliderEl.disabled = true;
      sliderEl.max = '0';
      sliderEl.value = '0';
      progressEl.textContent = '';
      updatePlayButtonUI();
      updateMapMarkers();
      return;
    }

    cityNameEl.textContent = currentCity.name;

    const series = getActiveSeries();
    if (isActiveModeLoading()) {
      dateReadoutEl.textContent = t('globe.loadingSeries', {}, lang);
      mmReadoutEl.textContent = '';
      intensityPillEl.hidden = true;
      sliderEl.disabled = true;
      sliderEl.max = '0';
      sliderEl.value = '0';
      progressEl.textContent = '';
      updatePlayButtonUI();
      updateMapMarkers();
      return;
    }

    if (!series || series.dates.length === 0) {
      dateReadoutEl.textContent =
        activeMode === 'observed'
          ? t('globe.observedUnavailable', {}, lang)
          : t('globe.loadingSeries', {}, lang);
      mmReadoutEl.textContent = '';
      intensityPillEl.hidden = true;
      sliderEl.disabled = true;
      sliderEl.max = '0';
      sliderEl.value = '0';
      progressEl.textContent = '';
      updatePlayButtonUI();
      updateMapMarkers();
      return;
    }

    const total = series.dates.length;
    const clampedIndex = Math.max(0, Math.min(dayIndexByMode[activeMode], total - 1));
    dayIndexByMode[activeMode] = clampedIndex;

    const isoDate = series.dates[clampedIndex];
    const mm = series.valuesMm[clampedIndex];
    const style = classifyRainIntensity(mm);

    dateReadoutEl.textContent = `${formatShortDate(isoDate, lang)} (${isoDate})`;
    mmReadoutEl.textContent = formatMm(mm, lang);

    intensityPillEl.hidden = false;
    intensityPillEl.textContent = t(style.labelKey, {}, lang);
    intensityPillEl.style.borderColor = style.color;
    intensityPillEl.style.color = style.color;

    sliderEl.disabled = false;
    sliderEl.max = String(total - 1);
    sliderEl.value = String(clampedIndex);
    progressEl.textContent = t('globe.dayProgress', { current: clampedIndex + 1, total }, lang);

    updatePlayButtonUI();
    updateMapMarkers();

    if (notifyParent && typeof onDayChange === 'function') {
      onDayChange(clampedIndex, activeMode);
    }
  }

  function switchMode(nextMode, { notify = true } = {}) {
    if (!GLOBE_MODES.includes(nextMode) || nextMode === activeMode) {
      return;
    }
    stopPlayback();
    activeMode = nextMode;
    updateActiveDayVisuals(notify);
    if (notify && typeof onModeChange === 'function') {
      onModeChange(activeMode, dayIndexByMode[activeMode]);
    }
  }

  forecastModeBtn.addEventListener('click', () => switchMode('forecast'));
  observedModeBtn.addEventListener('click', () => switchMode('observed'));

  playBtnEl.addEventListener('click', () => {
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlayback();
    }
  });

  sliderEl.addEventListener('input', (event) => {
    stopPlayback();
    dayIndexByMode[activeMode] = Number(event.target.value) || 0;
    updateActiveDayVisuals(true);
  });

  initMapInstance();
  renderLegend();
  updateActiveDayVisuals(false);

  return {
    setCity(city) {
      const cityChanged = !currentCity || !city || currentCity.id !== city.id;
      currentCity = city;
      if (cityChanged) {
        stopPlayback();
        dayIndexByMode.forecast = 0;
        dayIndexByMode.observed = 0;
      }

      if (city && leafletMap && lastFlownCityId !== city.id) {
        lastFlownCityId = city.id;
        leafletMap.flyTo([city.latitude, city.longitude], CITY_ZOOM, {
          duration: 1.1,
          easeLinearity: 0.25,
        });
      }

      updateActiveDayVisuals(false);
    },

    setForecastData(forecast, { isLoading = false } = {}) {
      forecastLoading = isLoading;
      if (forecast) {
        forecastSeries = buildForecastGlobeSeries(forecast);
        dayIndexByMode.forecast = Math.max(
          0,
          Math.min(dayIndexByMode.forecast, forecastSeries.dates.length - 1)
        );
      } else {
        forecastSeries = null;
        if (activeMode === 'forecast') {
          stopPlayback();
        }
        dayIndexByMode.forecast = 0;
      }
      updateActiveDayVisuals(false);
    },

    setHistoricalData(historical, { isLoading = false } = {}) {
      observedLoading = isLoading;
      if (historical) {
        observedSeries = buildObservedGlobeSeries(historical);
        dayIndexByMode.observed = Math.max(
          0,
          Math.min(dayIndexByMode.observed, observedSeries.dates.length - 1)
        );
      } else {
        observedSeries = null;
        if (activeMode === 'observed') {
          stopPlayback();
        }
        dayIndexByMode.observed = 0;
      }
      updateActiveDayVisuals(false);
    },

    setMode(mode) {
      switchMode(mode, { notify: false });
    },

    getMode() {
      return activeMode;
    },

    setDayIndex(nextIndex, mode = activeMode) {
      if (GLOBE_MODES.includes(mode) && mode !== activeMode) {
        stopPlayback();
        activeMode = mode;
      }
      const series = getActiveSeries();
      if (!series || series.dates.length === 0) {
        updateActiveDayVisuals(false);
        return;
      }
      stopPlayback();
      dayIndexByMode[activeMode] = Math.max(
        0,
        Math.min(Number(nextIndex) || 0, series.dates.length - 1)
      );
      updateActiveDayVisuals(false);
    },

    rerender() {
      renderLegend();
      updateActiveDayVisuals(false);
    },

    dispose() {
      stopPlayback();
      clearMapMarkers();
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (leafletMap) {
        leafletMap.remove();
        leafletMap = null;
      }
    },
  };
}
