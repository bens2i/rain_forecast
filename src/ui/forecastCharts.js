/**
 * Forecast visualization module (Phase 3):
 * - Daily precipitation plume (Fan Chart P10-P90 + ensemble means + deterministic lines) via Apache ECharts
 * - 15-day cumulative rainfall chart via Apache ECharts
 * - Daily breakdown table with ensemble consensus probabilities (>= 1 mm and >= 5 mm)
 * All titles, axes, legends, tooltips, and columns re-render on language change without API calls.
 */

import { DETERMINISTIC_MODELS, ENSEMBLE_MODELS } from '../config.js';
import {
  computeConsensusProbabilities,
  computeCumulativeSeries,
} from '../analytics/ensembleStats.js';
import {
  formatMm,
  formatNumber,
  formatShortDate,
  getLanguage,
  t,
} from '../i18n/i18n.js';
import { validateDailyForecastSeries } from '../services/forecastApi.js';

const CHART_COLORS = Object.freeze({
  gefsBand: 'rgba(56, 189, 248, 0.20)',
  gefsMean: '#38bdf8',
  ecmwfEpsBand: 'rgba(45, 212, 191, 0.20)',
  ecmwfEpsMean: '#2dd4bf',
  gfs: '#f59e0b',
  ecmwfIfs: '#a78bfa',
  ecmwfAifs: '#fb7185',
  axisText: '#9fb0cc',
  axisLine: '#243352',
  splitLine: 'rgba(36, 51, 82, 0.65)',
  tooltipBg: '#0e1628',
  tooltipBorder: '#354b75',
  tooltipText: '#eef4ff',
});

function computeBandDelta(p10Series, p90Series) {
  return p10Series.map((low, i) => {
    const high = p90Series[i];
    if (
      typeof low === 'number' &&
      Number.isFinite(low) &&
      typeof high === 'number' &&
      Number.isFinite(high)
    ) {
      return Math.max(0, Math.round((high - low + Number.EPSILON) * 100) / 100);
    }
    return null;
  });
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

function formatProbPct(value, lang) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return `${formatNumber(value, 0, lang)}%`;
}

function formatRangeCell(ensemble, index, lang) {
  const p10 = ensemble.p10[index];
  const p90 = ensemble.p90[index];
  const mean = ensemble.mean[index];

  if (
    typeof mean !== 'number' ||
    !Number.isFinite(mean)
  ) {
    return '—';
  }

  const p10Str = typeof p10 === 'number' && Number.isFinite(p10) ? formatNumber(p10, 1, lang) : '—';
  const p90Str = typeof p90 === 'number' && Number.isFinite(p90) ? formatNumber(p90, 1, lang) : '—';
  const meanStr = formatMm(mean, lang);
  return `${p10Str}–${p90Str} (${meanStr})`;
}

export function buildPlumeChartOption(forecast, lang = getLanguage(), { compact = false } = {}) {
  validateDailyForecastSeries(forecast);

  const { dates, deterministic, ensembles } = forecast;
  const formattedDates = dates.map((d) => formatShortDate(d, lang));

  const gefsDelta = computeBandDelta(ensembles.gefs.p10, ensembles.gefs.p90);
  const epsDelta = computeBandDelta(ensembles.ecmwf_eps.p10, ensembles.ecmwf_eps.p90);

  const labels = {
    gefsBand: t('forecast.series.gefsBand', {}, lang),
    gefsMean: t('forecast.series.gefsMean', {}, lang),
    ecmwfEpsBand: t('forecast.series.ecmwfEpsBand', {}, lang),
    ecmwfEpsMean: t('forecast.series.ecmwfEpsMean', {}, lang),
    gfs: t('forecast.series.gfs', {}, lang),
    ecmwfIfs: t('forecast.series.ecmwfIfs', {}, lang),
    ecmwfAifs: t('forecast.series.ecmwfAifs', {}, lang),
  };

  return {
    backgroundColor: 'transparent',
    animationDuration: 350,
    color: [
      CHART_COLORS.gefsMean,
      CHART_COLORS.ecmwfEpsMean,
      CHART_COLORS.gfs,
      CHART_COLORS.ecmwfIfs,
      CHART_COLORS.ecmwfAifs,
    ],
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: CHART_COLORS.tooltipBg,
      borderColor: CHART_COLORS.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.tooltipText, fontSize: 12 },
      formatter(params) {
        if (!Array.isArray(params) || params.length === 0) {
          return '';
        }
        const dayIndex = params[0].dataIndex;
        const header = `<div style="font-weight:700;margin-bottom:6px;">${formattedDates[dayIndex]} (${dates[dayIndex]})</div>`;
        const lines = [];

        const ensEntries = [
          { key: 'gefs', label: labels.gefsMean, bandLabel: labels.gefsBand, color: CHART_COLORS.gefsMean },
          { key: 'ecmwf_eps', label: labels.ecmwfEpsMean, bandLabel: labels.ecmwfEpsBand, color: CHART_COLORS.ecmwfEpsMean },
        ];

        for (const ens of ensEntries) {
          const stats = ensembles[ens.key];
          const mean = stats.mean[dayIndex];
          const p10 = stats.p10[dayIndex];
          const p90 = stats.p90[dayIndex];
          const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${ens.color};margin-right:6px;"></span>`;
          if (typeof mean === 'number' && Number.isFinite(mean)) {
            lines.push(
              `<div>${dot}${ens.label}: <strong>${formatMm(mean, lang)}</strong> <span style="color:#9fb0cc;">[${formatNumber(p10, 1, lang)}–${formatNumber(p90, 1, lang)} mm]</span></div>`
            );
          } else {
            lines.push(`<div>${dot}${ens.label}: —</div>`);
          }
        }

        const detEntries = [
          { key: 'gfs', label: labels.gfs, color: CHART_COLORS.gfs },
          { key: 'ecmwf_ifs', label: labels.ecmwfIfs, color: CHART_COLORS.ecmwfIfs },
          { key: 'ecmwf_aifs', label: labels.ecmwfAifs, color: CHART_COLORS.ecmwfAifs },
        ];

        for (const det of detEntries) {
          const val = deterministic[det.key][dayIndex];
          const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${det.color};margin-right:6px;"></span>`;
          lines.push(`<div>${dot}${det.label}: <strong>${formatMm(val, lang)}</strong></div>`);
        }

        return header + lines.join('');
      },
    },
    legend: {
      type: compact ? 'scroll' : 'plain',
      top: 0,
      textStyle: { color: CHART_COLORS.axisText, fontSize: compact ? 10 : 11 },
      pageTextStyle: { color: CHART_COLORS.axisText },
      pageIconColor: '#38bdf8',
      pageIconInactiveColor: '#475569',
      data: [
        labels.gefsBand,
        labels.gefsMean,
        labels.ecmwfEpsBand,
        labels.ecmwfEpsMean,
        labels.gfs,
        labels.ecmwfIfs,
        labels.ecmwfAifs,
      ],
    },
    grid: {
      left: compact ? 40 : 52,
      right: compact ? 10 : 18,
      top: compact ? 42 : 56,
      bottom: compact ? 26 : 32,
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: formattedDates,
      axisLine: { lineStyle: { color: CHART_COLORS.axisLine } },
      axisLabel: { color: CHART_COLORS.axisText, fontSize: compact ? 10 : 11, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      name: t('forecast.axis.rainMm', {}, lang),
      nameTextStyle: {
        color: CHART_COLORS.axisText,
        fontSize: compact ? 10 : 11,
        padding: compact ? [0, 0, 0, 10] : [0, 0, 0, 18],
      },
      min: 0,
      axisLabel: { color: CHART_COLORS.axisText, fontSize: compact ? 10 : 11 },
      splitLine: { lineStyle: { color: CHART_COLORS.splitLine } },
    },
    series: [
      {
        name: '__gefs_p10_base',
        type: 'line',
        stack: 'gefs_band',
        symbol: 'none',
        silent: true,
        lineStyle: { opacity: 0 },
        areaStyle: { opacity: 0 },
        data: ensembles.gefs.p10,
      },
      {
        name: labels.gefsBand,
        type: 'line',
        stack: 'gefs_band',
        symbol: 'none',
        lineStyle: { opacity: 0 },
        areaStyle: { color: CHART_COLORS.gefsBand },
        itemStyle: { color: CHART_COLORS.gefsMean },
        data: gefsDelta,
      },
      {
        name: '__ecmwf_eps_p10_base',
        type: 'line',
        stack: 'ecmwf_eps_band',
        symbol: 'none',
        silent: true,
        lineStyle: { opacity: 0 },
        areaStyle: { opacity: 0 },
        data: ensembles.ecmwf_eps.p10,
      },
      {
        name: labels.ecmwfEpsBand,
        type: 'line',
        stack: 'ecmwf_eps_band',
        symbol: 'none',
        lineStyle: { opacity: 0 },
        areaStyle: { color: CHART_COLORS.ecmwfEpsBand },
        itemStyle: { color: CHART_COLORS.ecmwfEpsMean },
        data: epsDelta,
      },
      {
        name: labels.gefsMean,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2, type: 'dashed', color: CHART_COLORS.gefsMean },
        itemStyle: { color: CHART_COLORS.gefsMean },
        data: ensembles.gefs.mean,
      },
      {
        name: labels.ecmwfEpsMean,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2, type: 'dashed', color: CHART_COLORS.ecmwfEpsMean },
        itemStyle: { color: CHART_COLORS.ecmwfEpsMean },
        data: ensembles.ecmwf_eps.mean,
      },
      {
        name: labels.gfs,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.2, color: CHART_COLORS.gfs },
        itemStyle: { color: CHART_COLORS.gfs },
        data: deterministic.gfs,
      },
      {
        name: labels.ecmwfIfs,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.2, color: CHART_COLORS.ecmwfIfs },
        itemStyle: { color: CHART_COLORS.ecmwfIfs },
        data: deterministic.ecmwf_ifs,
      },
      {
        name: labels.ecmwfAifs,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.2, color: CHART_COLORS.ecmwfAifs },
        itemStyle: { color: CHART_COLORS.ecmwfAifs },
        data: deterministic.ecmwf_aifs,
      },
    ],
  };
}

export function buildCumulativeChartOption(forecast, lang = getLanguage(), { compact = false } = {}) {
  validateDailyForecastSeries(forecast);

  const { dates, deterministic, ensembles } = forecast;
  const formattedDates = dates.map((d) => formatShortDate(d, lang));

  const cumGfs = computeCumulativeSeries(dates, deterministic.gfs);
  const cumIfs = computeCumulativeSeries(dates, deterministic.ecmwf_ifs);
  const cumAifs = computeCumulativeSeries(dates, deterministic.ecmwf_aifs);
  const cumGefs = computeCumulativeSeries(dates, ensembles.gefs.mean);
  const cumEps = computeCumulativeSeries(dates, ensembles.ecmwf_eps.mean);

  const labels = {
    gefsMean: t('forecast.series.gefsMean', {}, lang),
    ecmwfEpsMean: t('forecast.series.ecmwfEpsMean', {}, lang),
    gfs: t('forecast.series.gfs', {}, lang),
    ecmwfIfs: t('forecast.series.ecmwfIfs', {}, lang),
    ecmwfAifs: t('forecast.series.ecmwfAifs', {}, lang),
  };

  return {
    backgroundColor: 'transparent',
    animationDuration: 350,
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: CHART_COLORS.tooltipBg,
      borderColor: CHART_COLORS.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: CHART_COLORS.tooltipText, fontSize: 12 },
      formatter(params) {
        if (!Array.isArray(params) || params.length === 0) {
          return '';
        }
        const dayIndex = params[0].dataIndex;
        const header = `<div style="font-weight:700;margin-bottom:6px;">${formattedDates[dayIndex]} (${dates[dayIndex]})</div>`;
        const rows = params.map((p) => {
          const val = typeof p.value === 'number' && Number.isFinite(p.value) ? formatMm(p.value, lang) : '—';
          return `<div>${p.marker}${p.seriesName}: <strong>${val}</strong></div>`;
        });
        return header + rows.join('');
      },
    },
    legend: {
      type: compact ? 'scroll' : 'plain',
      top: 0,
      textStyle: { color: CHART_COLORS.axisText, fontSize: compact ? 10 : 11 },
      pageTextStyle: { color: CHART_COLORS.axisText },
      pageIconColor: '#38bdf8',
      pageIconInactiveColor: '#475569',
      data: [labels.gefsMean, labels.ecmwfEpsMean, labels.gfs, labels.ecmwfIfs, labels.ecmwfAifs],
    },
    grid: {
      left: compact ? 40 : 52,
      right: compact ? 10 : 18,
      top: compact ? 42 : 56,
      bottom: compact ? 26 : 32,
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: formattedDates,
      axisLine: { lineStyle: { color: CHART_COLORS.axisLine } },
      axisLabel: { color: CHART_COLORS.axisText, fontSize: compact ? 10 : 11, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      name: t('forecast.axis.cumulativeMm', {}, lang),
      nameTextStyle: {
        color: CHART_COLORS.axisText,
        fontSize: compact ? 10 : 11,
        padding: compact ? [0, 0, 0, 14] : [0, 0, 0, 26],
      },
      min: 0,
      axisLabel: { color: CHART_COLORS.axisText, fontSize: compact ? 10 : 11 },
      splitLine: { lineStyle: { color: CHART_COLORS.splitLine } },
    },
    series: [
      {
        name: labels.gefsMean,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2, type: 'dashed', color: CHART_COLORS.gefsMean },
        itemStyle: { color: CHART_COLORS.gefsMean },
        data: cumGefs,
      },
      {
        name: labels.ecmwfEpsMean,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2, type: 'dashed', color: CHART_COLORS.ecmwfEpsMean },
        itemStyle: { color: CHART_COLORS.ecmwfEpsMean },
        data: cumEps,
      },
      {
        name: labels.gfs,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.2, color: CHART_COLORS.gfs },
        itemStyle: { color: CHART_COLORS.gfs },
        data: cumGfs,
      },
      {
        name: labels.ecmwfIfs,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.2, color: CHART_COLORS.ecmwfIfs },
        itemStyle: { color: CHART_COLORS.ecmwfIfs },
        data: cumIfs,
      },
      {
        name: labels.ecmwfAifs,
        type: 'line',
        smooth: 0.15,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.2, color: CHART_COLORS.ecmwfAifs },
        itemStyle: { color: CHART_COLORS.ecmwfAifs },
        data: cumAifs,
      },
    ],
  };
}

export function buildDailyTableRows(forecast) {
  validateDailyForecastSeries(forecast);

  const { dates, deterministic, ensembles } = forecast;
  const consensus = computeConsensusProbabilities(dates, [ensembles.gefs, ensembles.ecmwf_eps]);

  return dates.map((date, idx) => {
    const ensembleMeans = [ensembles.gefs.mean[idx], ensembles.ecmwf_eps.mean[idx]].filter(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    let expectedMm = null;
    if (ensembleMeans.length > 0) {
      const avg = ensembleMeans.reduce((a, b) => a + b, 0) / ensembleMeans.length;
      expectedMm = Math.round((avg + Number.EPSILON) * 100) / 100;
    } else {
      const detValues = [
        deterministic.ecmwf_ifs[idx],
        deterministic.gfs[idx],
        deterministic.ecmwf_aifs[idx],
      ].filter((v) => typeof v === 'number' && Number.isFinite(v));
      if (detValues.length > 0) {
        const avg = detValues.reduce((a, b) => a + b, 0) / detValues.length;
        expectedMm = Math.round((avg + Number.EPSILON) * 100) / 100;
      }
    }

    return {
      index: idx,
      date,
      expectedMm,
      prob1mm: consensus.prob1mm[idx],
      prob5mm: consensus.prob5mm[idx],
      gefs: {
        mean: ensembles.gefs.mean[idx],
        p10: ensembles.gefs.p10[idx],
        p90: ensembles.gefs.p90[idx],
      },
      ecmwf_eps: {
        mean: ensembles.ecmwf_eps.mean[idx],
        p10: ensembles.ecmwf_eps.p10[idx],
        p90: ensembles.ecmwf_eps.p90[idx],
      },
      gfs: deterministic.gfs[idx],
      ecmwf_ifs: deterministic.ecmwf_ifs[idx],
      ecmwf_aifs: deterministic.ecmwf_aifs[idx],
    };
  });
}

function getProbabilityTierClass(prob) {
  if (typeof prob !== 'number' || !Number.isFinite(prob)) {
    return 'prob-pill--none';
  }
  if (prob >= 70) {
    return 'prob-pill--high';
  }
  if (prob >= 35) {
    return 'prob-pill--medium';
  }
  return 'prob-pill--low';
}

export function createForecastChartsView(containerEl, { onForceRefresh, onDaySelect } = {}) {
  if (!containerEl) {
    throw new Error('Forecast charts container element is required.');
  }

  let currentForecast = null;
  let currentFromCache = false;
  let currentLoading = false;
  let currentCity = null;
  let highlightedDayIndex = -1;

  let plumeChart = null;
  let cumulativeChart = null;
  let resizeObserver = null;

  function disposeCharts() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (plumeChart) {
      plumeChart.dispose();
      plumeChart = null;
    }
    if (cumulativeChart) {
      cumulativeChart.dispose();
      cumulativeChart = null;
    }
  }

  function buildDayMarkLine(dayIndex) {
    if (
      !currentForecast ||
      typeof dayIndex !== 'number' ||
      dayIndex < 0 ||
      dayIndex >= currentForecast.dates.length
    ) {
      return { silent: true, symbol: 'none', data: [] };
    }
    const lang = getLanguage();
    return {
      silent: true,
      symbol: ['none', 'none'],
      animation: false,
      lineStyle: {
        color: '#38bdf8',
        width: 1.5,
        type: 'dashed',
      },
      label: { show: false },
      data: [{ xAxis: formatShortDate(currentForecast.dates[dayIndex], lang) }],
    };
  }

  function applyChartHighlight() {
    if (!currentForecast) {
      return;
    }
    const lang = getLanguage();
    const markLine = buildDayMarkLine(highlightedDayIndex);
    const gfsName = t('forecast.series.gfs', {}, lang);
    if (plumeChart) {
      plumeChart.setOption({ series: [{ name: gfsName, markLine }] });
    }
    if (cumulativeChart) {
      cumulativeChart.setOption({ series: [{ name: gfsName, markLine }] });
    }
  }

  function applyRowHighlight() {
    const rows = containerEl.querySelectorAll('tbody tr[data-day-index]');
    rows.forEach((row) => {
      const idx = Number(row.dataset.dayIndex);
      row.classList.toggle('is-highlighted', idx === highlightedDayIndex);
    });
    applyChartHighlight();
  }

  function render() {
    const lang = getLanguage();
    disposeCharts();
    containerEl.innerHTML = '';

    if (currentLoading && currentCity) {
      containerEl.className = 'placeholder-box';
      const text = document.createElement('p');
      text.className = 'placeholder-box__text';
      text.textContent = t('forecast.loading', { city: currentCity.name }, lang);
      containerEl.appendChild(text);
      return;
    }

    if (!currentForecast) {
      containerEl.className = 'placeholder-box';
      const text = document.createElement('p');
      text.className = 'placeholder-box__text';
      text.textContent = t('section.forecastPlaceholder', {}, lang);
      containerEl.appendChild(text);
      return;
    }

    validateDailyForecastSeries(currentForecast);

    containerEl.className = 'forecast-view';
    const { dates, deterministic, ensembles, warnings = [] } = currentForecast;

    // 1. Top status bar (cache badge, period, refresh button)
    const bar = document.createElement('div');
    bar.className = 'forecast-status__bar';

    const meta = document.createElement('div');
    meta.className = 'forecast-status__meta';

    const sourceBadge = document.createElement('span');
    sourceBadge.className = `badge ${currentFromCache ? 'badge--cache' : 'badge--live'}`;
    sourceBadge.textContent = currentFromCache
      ? t('forecast.sourceCache', {}, lang)
      : t('forecast.sourceLive', {}, lang);

    const periodText = document.createElement('span');
    periodText.textContent = t(
      'forecast.periodLabel',
      {
        days: dates.length,
        start: formatShortDate(dates[0], lang),
        end: formatShortDate(dates[dates.length - 1], lang),
      },
      lang
    );

    meta.appendChild(sourceBadge);
    meta.appendChild(periodText);

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn';
    refreshBtn.textContent = t('forecast.refresh', {}, lang);
    refreshBtn.addEventListener('click', () => {
      if (typeof onForceRefresh === 'function') {
        onForceRefresh();
      }
    });

    bar.appendChild(meta);
    bar.appendChild(refreshBtn);
    containerEl.appendChild(bar);

    // 2. Model 15d summary cards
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
        summary.totalMm !== null ? formatMm(summary.totalMm, lang) : t('forecast.modelUnavailable', {}, lang);

      const subEl = document.createElement('span');
      subEl.className = 'forecast-model-card__sub';
      subEl.textContent = t('forecast.total15dLabel', {}, lang);

      card.appendChild(nameEl);
      card.appendChild(valEl);
      card.appendChild(subEl);
      modelsGrid.appendChild(card);
    }

    containerEl.appendChild(modelsGrid);

    // 3. Discreet warnings (if any model failed or returned partial coverage)
    if (warnings.length > 0) {
      const warningList = document.createElement('ul');
      warningList.className = 'forecast-warnings';

      for (const warning of warnings) {
        const li = document.createElement('li');
        li.textContent =
          warning.reason === 'PARTIAL_DATA'
            ? t(
                'forecast.warningPartial',
                {
                  model: warning.label,
                  missing: warning.missingDays ?? '?',
                },
                lang
              )
            : t('forecast.warningUnavailable', { model: warning.label }, lang);
        warningList.appendChild(li);
      }

      containerEl.appendChild(warningList);
    }

    // 4. Charts Grid (Plume + Cumulative)
    const chartsGrid = document.createElement('div');
    chartsGrid.className = 'forecast-charts-grid';

    const plumeCard = document.createElement('div');
    plumeCard.className = 'chart-card';
    const plumeHeading = document.createElement('h3');
    plumeHeading.className = 'chart-card__title';
    plumeHeading.textContent = t('forecast.plumeTitle', {}, lang);
    const plumeSub = document.createElement('p');
    plumeSub.className = 'chart-card__subtitle';
    plumeSub.textContent = t('forecast.plumeSubtitle', {}, lang);
    const plumeCanvas = document.createElement('div');
    plumeCanvas.className = 'chart-canvas';
    plumeCard.appendChild(plumeHeading);
    plumeCard.appendChild(plumeSub);
    plumeCard.appendChild(plumeCanvas);

    const cumulativeCard = document.createElement('div');
    cumulativeCard.className = 'chart-card';
    const cumHeading = document.createElement('h3');
    cumHeading.className = 'chart-card__title';
    cumHeading.textContent = t('forecast.cumulativeTitle', {}, lang);
    const cumSub = document.createElement('p');
    cumSub.className = 'chart-card__subtitle';
    cumSub.textContent = t('forecast.cumulativeSubtitle', {}, lang);
    const cumCanvas = document.createElement('div');
    cumCanvas.className = 'chart-canvas';
    cumulativeCard.appendChild(cumHeading);
    cumulativeCard.appendChild(cumSub);
    cumulativeCard.appendChild(cumCanvas);

    chartsGrid.appendChild(plumeCard);
    chartsGrid.appendChild(cumulativeCard);
    containerEl.appendChild(chartsGrid);

    const echartsLib = typeof globalThis !== 'undefined' ? globalThis.echarts : null;
    if (echartsLib && typeof echartsLib.init === 'function') {
      const isCompact = plumeCanvas.clientWidth > 0 && plumeCanvas.clientWidth < 520;
      plumeChart = echartsLib.init(plumeCanvas);
      plumeChart.setOption(buildPlumeChartOption(currentForecast, lang, { compact: isCompact }), true);

      cumulativeChart = echartsLib.init(cumCanvas);
      cumulativeChart.setOption(
        buildCumulativeChartOption(currentForecast, lang, { compact: isCompact }),
        true
      );

      if (highlightedDayIndex >= 0) {
        applyChartHighlight();
      }

      if (typeof onDaySelect === 'function') {
        plumeChart.on('click', (params) => {
          if (typeof params?.dataIndex === 'number') {
            onDaySelect(params.dataIndex);
          }
        });
        cumulativeChart.on('click', (params) => {
          if (typeof params?.dataIndex === 'number') {
            onDaySelect(params.dataIndex);
          }
        });
      }

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          plumeChart?.resize();
          cumulativeChart?.resize();
        });
        resizeObserver.observe(plumeCanvas);
        resizeObserver.observe(cumCanvas);
      }
    } else {
      for (const box of [plumeCanvas, cumCanvas]) {
        box.classList.add('chart-canvas--fallback');
        const msg = document.createElement('p');
        msg.className = 'placeholder-box__text';
        msg.textContent = t('forecast.echartsUnavailable', {}, lang);
        box.appendChild(msg);
      }
    }

    // 5. Daily Consensus Table
    const tableCard = document.createElement('div');
    tableCard.className = 'table-card';

    const tableHeading = document.createElement('h3');
    tableHeading.className = 'chart-card__title';
    tableHeading.textContent = t('forecast.tableTitle', {}, lang);

    const tableSub = document.createElement('p');
    tableSub.className = 'chart-card__subtitle';
    tableSub.textContent = t('forecast.tableSubtitle', {}, lang);

    const swipeHint = document.createElement('p');
    swipeHint.className = 'mobile-swipe-hint';
    swipeHint.textContent = t('forecast.tableSwipeHint', {}, lang);

    const tableScroll = document.createElement('div');
    tableScroll.className = 'table-scroll';

    const table = document.createElement('table');
    table.className = 'data-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const columnKeys = [
      'forecast.col.date',
      'forecast.col.expectedMm',
      'forecast.col.prob1mm',
      'forecast.col.prob5mm',
      'forecast.col.gefsRange',
      'forecast.col.ecmwfEpsRange',
      'forecast.col.gfs',
      'forecast.col.ecmwfIfs',
      'forecast.col.ecmwfAifs',
    ];

    for (const key of columnKeys) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = t(key, {}, lang);
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement('tbody');
    const rowsData = buildDailyTableRows(currentForecast);

    for (const row of rowsData) {
      const tr = document.createElement('tr');
      tr.dataset.dayIndex = String(row.index);
      if (row.index === highlightedDayIndex) {
        tr.classList.add('is-highlighted');
      }

      tr.addEventListener('click', () => {
        highlightedDayIndex = row.index;
        applyRowHighlight();
        if (typeof onDaySelect === 'function') {
          onDaySelect(row.index);
        }
      });

      const dateTd = document.createElement('td');
      dateTd.className = 'is-mono is-strong';
      dateTd.textContent = formatShortDate(row.date, lang);
      tr.appendChild(dateTd);

      const expectedTd = document.createElement('td');
      expectedTd.className = 'is-mono is-strong is-expected-mm';
      expectedTd.textContent = formatMm(row.expectedMm, lang);
      tr.appendChild(expectedTd);

      for (const prob of [row.prob1mm, row.prob5mm]) {
        const td = document.createElement('td');
        const pill = document.createElement('span');
        pill.className = `prob-pill ${getProbabilityTierClass(prob)}`;
        pill.textContent = formatProbPct(prob, lang);
        td.appendChild(pill);
        tr.appendChild(td);
      }

      const gefsTd = document.createElement('td');
      gefsTd.className = 'is-mono';
      gefsTd.textContent = formatRangeCell(ensembles.gefs, row.index, lang);
      tr.appendChild(gefsTd);

      const epsTd = document.createElement('td');
      epsTd.className = 'is-mono';
      epsTd.textContent = formatRangeCell(ensembles.ecmwf_eps, row.index, lang);
      tr.appendChild(epsTd);

      for (const val of [row.gfs, row.ecmwf_ifs, row.ecmwf_aifs]) {
        const td = document.createElement('td');
        td.className = 'is-mono';
        td.textContent = formatMm(val, lang);
        tr.appendChild(td);
      }

      tbody.appendChild(tr);
    }

    table.appendChild(thead);
    table.appendChild(tbody);
    tableScroll.appendChild(table);

    tableCard.appendChild(tableHeading);
    tableCard.appendChild(tableSub);
    tableCard.appendChild(swipeHint);
    tableCard.appendChild(tableScroll);
    containerEl.appendChild(tableCard);
  }

  return {
    render(forecast, { fromCache = false, isLoading = false, city = null } = {}) {
      currentForecast = forecast;
      currentFromCache = fromCache;
      currentLoading = isLoading;
      currentCity = city;
      render();
    },
    rerender() {
      render();
    },
    setHighlightedDay(dayIndex) {
      highlightedDayIndex = typeof dayIndex === 'number' ? dayIndex : -1;
      applyRowHighlight();
    },
    dispose() {
      disposeCharts();
    },
  };
}
