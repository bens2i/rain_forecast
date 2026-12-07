/**
 * 3D Globe visualization (Phases 5 & 6 — Globe.gl):
 * - Smooth fly-to camera transition to the selected city
 * - 3D precipitation column + pulsating ring scaled by daily rainfall intensity (mm)
 * - Mode switcher between Forecast (15 days) and Observed (30 days, ERA5-Land)
 * - Temporal playback bar (Play/Pause/Slider) synchronized with forecast & historical charts
 * - In-place bilingual re-rendering without recreating the WebGL context
 */

import { assertMatchingLength } from '../analytics/ensembleStats.js';
import { formatMm, formatShortDate, getLanguage, t } from '../i18n/i18n.js';
import { validateDailyForecastSeries } from '../services/forecastApi.js';

const EARTH_NIGHT_TEXTURE = 'https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-night.jpg';
const EARTH_TOPOLOGY_TEXTURE = 'https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-topology.png';

const PLAYBACK_INTERVAL_MS = 900;
const FLY_TO_DURATION_MS = 1100;
const DEFAULT_CAMERA_ALTITUDE = 1.75;
export const GLOBE_MODES = Object.freeze(['forecast', 'observed']);

export function computeColumnAltitude(mm) {
  if (typeof mm !== 'number' || !Number.isFinite(mm)) {
    return 0.015;
  }
  if (mm <= 0) {
    return 0.025;
  }
  const clamped = Math.min(mm, 60);
  const scaled = 0.03 + (Math.sqrt(clamped) / Math.sqrt(60)) * 0.52;
  return Math.round(scaled * 1000) / 1000;
}

export function classifyRainIntensity(mm) {
  if (typeof mm !== 'number' || !Number.isFinite(mm)) {
    return {
      tier: 'unavailable',
      color: '#64748b',
      ringColor: 'rgba(100, 116, 139, 0.35)',
      altitude: computeColumnAltitude(null),
      maxRadius: 1.6,
      propagationSpeed: 0.6,
      repeatPeriod: 1800,
      labelKey: 'globe.intensity.unavailable',
    };
  }

  if (mm <= 0) {
    return {
      tier: 'dry',
      color: '#94a3b8',
      ringColor: 'rgba(148, 163, 184, 0.55)',
      altitude: computeColumnAltitude(0),
      maxRadius: 2.2,
      propagationSpeed: 0.8,
      repeatPeriod: 1700,
      labelKey: 'globe.intensity.dry',
    };
  }

  if (mm < 5.0) {
    return {
      tier: 'light',
      color: '#3b82f6',
      ringColor: 'rgba(59, 130, 246, 0.78)',
      altitude: computeColumnAltitude(mm),
      maxRadius: 3.4,
      propagationSpeed: 1.4,
      repeatPeriod: 1350,
      labelKey: 'globe.intensity.light',
    };
  }

  if (mm < 20.0) {
    return {
      tier: 'moderate',
      color: '#22d3ee',
      ringColor: 'rgba(34, 211, 238, 0.86)',
      altitude: computeColumnAltitude(mm),
      maxRadius: 4.8,
      propagationSpeed: 2.0,
      repeatPeriod: 1050,
      labelKey: 'globe.intensity.moderate',
    };
  }

  const heavyColor = mm >= 45 ? '#ef4444' : mm >= 30 ? '#f97316' : '#f59e0b';
  const heavyRing =
    mm >= 45
      ? 'rgba(239, 68, 68, 0.95)'
      : mm >= 30
        ? 'rgba(249, 115, 22, 0.92)'
        : 'rgba(245, 158, 11, 0.9)';

  return {
    tier: 'heavy',
    color: heavyColor,
    ringColor: heavyRing,
    altitude: computeColumnAltitude(mm),
    maxRadius: 6.4,
    propagationSpeed: 2.7,
    repeatPeriod: 800,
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

function instantiateGlobe(GlobeFactory, targetEl) {
  try {
    const maybeBuilder = GlobeFactory();
    if (typeof maybeBuilder === 'function') {
      return maybeBuilder(targetEl);
    }
  } catch {
    // Fall back to class instantiation below.
  }
  return new GlobeFactory(targetEl);
}

function createPlayIconSvg() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"></polygon></svg>`;
}

function createPauseIconSvg() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>`;
}

export function createGlobeView(containerEl, { onDayChange, onModeChange } = {}) {
  if (!containerEl) {
    throw new Error('Globe container element is required.');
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

  let globeInstance = null;
  let webglAvailable = false;
  let resizeObserver = null;

  containerEl.className = 'globe-view';
  containerEl.innerHTML = '';

  // Top mode switcher bar (Forecast 15d | Observed 30d)
  const topToolbarEl = document.createElement('div');
  topToolbarEl.className = 'globe-toolbar';

  const modeGroupEl = document.createElement('div');
  modeGroupEl.className = 'segmented-control';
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

  const stageEl = document.createElement('div');
  stageEl.className = 'globe-stage';

  const canvasHostEl = document.createElement('div');
  canvasHostEl.className = 'globe-canvas-host';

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

  const fallbackEl = document.createElement('div');
  fallbackEl.className = 'globe-fallback';
  fallbackEl.hidden = true;

  stageEl.appendChild(canvasHostEl);
  stageEl.appendChild(hudEl);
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
  containerEl.appendChild(stageEl);
  containerEl.appendChild(controlsBarEl);
  containerEl.appendChild(legendEl);

  function getActiveSeries() {
    return activeMode === 'observed' ? observedSeries : forecastSeries;
  }

  function isActiveModeLoading() {
    return activeMode === 'observed' ? observedLoading : forecastLoading;
  }

  function initGlobeInstance() {
    const GlobeFactory = typeof globalThis !== 'undefined' ? globalThis.Globe : null;
    if (typeof GlobeFactory !== 'function') {
      webglAvailable = false;
      fallbackEl.hidden = false;
      return;
    }

    try {
      const width = Math.max(canvasHostEl.clientWidth || 640, 280);
      const height = Math.max(canvasHostEl.clientHeight || 380, 320);

      globeInstance = instantiateGlobe(GlobeFactory, canvasHostEl)
        .width(width)
        .height(height)
        .backgroundColor('rgba(0,0,0,0)')
        .globeImageUrl(EARTH_NIGHT_TEXTURE)
        .bumpImageUrl(EARTH_TOPOLOGY_TEXTURE)
        .showAtmosphere(true)
        .atmosphereColor('#38bdf8')
        .atmosphereAltitude(0.18)
        .pointLat('lat')
        .pointLng('lng')
        .pointAltitude('altitude')
        .pointColor('color')
        .pointRadius(0.75)
        .pointResolution(16)
        .pointsMerge(false)
        .pointsTransitionDuration(350)
        .pointLabel('labelHtml')
        .ringLat('lat')
        .ringLng('lng')
        .ringColor('ringColor')
        .ringMaxRadius('maxRadius')
        .ringPropagationSpeed('propagationSpeed')
        .ringRepeatPeriod('repeatPeriod');

      const controls = typeof globeInstance.controls === 'function' ? globeInstance.controls() : null;
      if (controls) {
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.autoRotate = false;
      }

      globeInstance.pointOfView({ lat: -15, lng: -48, altitude: 2.35 }, 0);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!globeInstance) {
            return;
          }
          const w = canvasHostEl.clientWidth;
          const h = canvasHostEl.clientHeight;
          if (w > 0 && h > 0) {
            globeInstance.width(w).height(h);
          }
        });
        resizeObserver.observe(canvasHostEl);
      }

      webglAvailable = true;
      fallbackEl.hidden = true;
    } catch {
      globeInstance = null;
      webglAvailable = false;
      fallbackEl.hidden = false;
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

  function updateGlobeMarkers() {
    if (!globeInstance) {
      return;
    }

    if (!currentCity) {
      globeInstance.pointsData([]).ringsData([]);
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

    const labelHtml = `
      <div style="background:#0e1628;border:1px solid #354b75;border-radius:8px;padding:8px 10px;color:#eef4ff;font-size:12px;">
        <div style="font-weight:700;margin-bottom:2px;">${currentCity.name}</div>
        <div style="color:#9fb0cc;font-size:11px;margin-bottom:2px;">${modeLabel}</div>
        <div>${formattedDate} · <strong>${formattedMm}</strong></div>
        <div style="color:${style.color};font-size:11px;">${t(style.labelKey, {}, lang)}</div>
      </div>
    `;

    const pointDatum = {
      lat: currentCity.latitude,
      lng: currentCity.longitude,
      altitude: style.altitude,
      color: style.color,
      labelHtml,
    };

    const ringDatum = {
      lat: currentCity.latitude,
      lng: currentCity.longitude,
      ringColor: style.ringColor,
      maxRadius: style.maxRadius,
      propagationSpeed: style.propagationSpeed,
      repeatPeriod: style.repeatPeriod,
    };

    globeInstance.pointsData([pointDatum]).ringsData([ringDatum]);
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

    if (!webglAvailable) {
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
      updateGlobeMarkers();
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
      updateGlobeMarkers();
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
      updateGlobeMarkers();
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
    updateGlobeMarkers();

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

  initGlobeInstance();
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

      if (city && globeInstance && lastFlownCityId !== city.id) {
        lastFlownCityId = city.id;
        globeInstance.pointOfView(
          {
            lat: city.latitude,
            lng: city.longitude,
            altitude: DEFAULT_CAMERA_ALTITUDE,
          },
          FLY_TO_DURATION_MS
        );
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
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
    },
  };
}
