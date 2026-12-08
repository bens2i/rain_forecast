/**
 * Historical Verification Scorecard View (Phase 4):
 * - Lead-time selector (D-1 | D-3 | D-5) switching instantaneously from in-memory scorecards
 * - Ranked scorecard table (MAE, Bias with direction hint, Rain-Day Accuracy >= 1 mm, valid days)
 * - Observed (ERA5-Land) vs. Predicted (D-k) ECharts chart
 * - Discreet localized warnings for missing/partial Previous Runs coverage
 */

import { VERIFICATION_CONFIG } from '../config.js';
import { assertMatchingLength } from '../analytics/ensembleStats.js';
import {
  formatMm,
  formatNumber,
  formatShortDate,
  getLanguage,
  t,
} from '../i18n/i18n.js';

const MODEL_COLORS = Object.freeze({
  observed: 'rgba(56, 189, 248, 0.55)',
  observedBorder: '#38bdf8',
  gfs: '#f59e0b',
  ecmwf_ifs: '#a78bfa',
  ecmwf_aifs: '#fb7185',
});

const CHART_STYLE = Object.freeze({
  axisText: '#9fb0cc',
  axisLine: '#243352',
  splitLine: 'rgba(36, 51, 82, 0.65)',
  tooltipBg: '#0e1628',
  tooltipBorder: '#354b75',
  tooltipText: '#eef4ff',
});

function formatSignedBias(bias, lang) {
  if (typeof bias !== 'number' || !Number.isFinite(bias)) {
    return '—';
  }
  const absFormatted = formatNumber(Math.abs(bias), 1, lang);
  if (bias > 0) {
    return `+${absFormatted} mm`;
  }
  if (bias < 0) {
    return `-${absFormatted} mm`;
  }
  return `${absFormatted} mm`;
}

function getBiasMeta(bias, lang) {
  if (typeof bias !== 'number' || !Number.isFinite(bias)) {
    return null;
  }
  if (bias > 0.05) {
    return { label: t('scorecard.biasOver', {}, lang), className: 'bias-tag--over' };
  }
  if (bias < -0.05) {
    return { label: t('scorecard.biasUnder', {}, lang), className: 'bias-tag--under' };
  }
  return { label: t('scorecard.biasNeutral', {}, lang), className: 'bias-tag--neutral' };
}

export function buildVerificationChartOption(scorecard, lang = getLanguage(), { compact = false } = {}) {
  if (!scorecard || typeof scorecard !== 'object') {
    throw new TypeError('scorecard is required.');
  }

  const { dates, observedMm, models } = scorecard;
  assertMatchingLength(dates, observedMm, 'scorecard.observedMm');
  for (const model of models) {
    assertMatchingLength(dates, model.predictedMm, `scorecard.${model.modelKey}`);
  }

  const formattedDates = dates.map((d) => formatShortDate(d, lang));
  const observedLabel = t('scorecard.series.observed', {}, lang);

  const series = [
    {
      name: observedLabel,
      type: 'bar',
      barMaxWidth: 16,
      itemStyle: {
        color: MODEL_COLORS.observed,
        borderColor: MODEL_COLORS.observedBorder,
        borderWidth: 1,
        borderRadius: [3, 3, 0, 0],
      },
      data: observedMm,
    },
    ...models.map((model) => {
      const color = MODEL_COLORS[model.modelKey] || '#2dd4bf';
      return {
        name: model.label,
        type: 'line',
        smooth: 0.12,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.2, color },
        itemStyle: { color },
        data: model.predictedMm,
      };
    }),
  ];

  return {
    backgroundColor: 'transparent',
    animationDuration: 350,
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: CHART_STYLE.tooltipBg,
      borderColor: CHART_STYLE.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: CHART_STYLE.tooltipText, fontSize: 12 },
      formatter(params) {
        if (!Array.isArray(params) || params.length === 0) {
          return '';
        }
        const dayIndex = params[0].dataIndex;
        const header = `<div style="font-weight:700;margin-bottom:6px;">${formattedDates[dayIndex]} (${dates[dayIndex]})</div>`;
        const lines = params.map((p) => {
          const val =
            typeof p.value === 'number' && Number.isFinite(p.value)
              ? formatMm(p.value, lang)
              : '—';
          return `<div>${p.marker}${p.seriesName}: <strong>${val}</strong></div>`;
        });
        return header + lines.join('');
      },
    },
    legend: {
      type: compact ? 'scroll' : 'plain',
      top: 0,
      textStyle: { color: CHART_STYLE.axisText, fontSize: compact ? 10 : 11 },
      pageTextStyle: { color: CHART_STYLE.axisText },
      pageIconColor: '#38bdf8',
      pageIconInactiveColor: '#475569',
      data: [observedLabel, ...models.map((m) => m.label)],
    },
    grid: {
      left: compact ? 42 : 52,
      right: compact ? 10 : 18,
      top: compact ? 52 : 52,
      bottom: compact ? 26 : 32,
    },
    xAxis: {
      type: 'category',
      data: formattedDates,
      axisLine: { lineStyle: { color: CHART_STYLE.axisLine } },
      axisLabel: { color: CHART_STYLE.axisText, fontSize: compact ? 10 : 11, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      name: t('forecast.axis.rainMm', {}, lang),
      nameTextStyle: {
        color: CHART_STYLE.axisText,
        fontSize: compact ? 10 : 11,
        padding: compact ? [0, 0, 0, 10] : [0, 0, 0, 18],
      },
      min: 0,
      axisLabel: { color: CHART_STYLE.axisText, fontSize: compact ? 10 : 11 },
      splitLine: { lineStyle: { color: CHART_STYLE.splitLine } },
    },
    series,
  };
}

export function createScorecardView(containerEl, { onForceRefresh, onDaySelect } = {}) {
  if (!containerEl) {
    throw new Error('Scorecard container element is required.');
  }

  let currentHistorical = null;
  let currentFromCache = false;
  let currentLoading = false;
  let currentCity = null;
  let activeLeadDays = VERIFICATION_CONFIG.DEFAULT_LEAD_DAYS;
  let highlightedDayIndex = -1;

  let comparisonChart = null;
  let resizeObserver = null;

  function applyChartHighlight() {
    if (!comparisonChart || !currentHistorical) {
      return;
    }
    const lang = getLanguage();
    const observedName = t('scorecard.series.observed', {}, lang);
    const hasValidDay =
      typeof highlightedDayIndex === 'number' &&
      highlightedDayIndex >= 0 &&
      highlightedDayIndex < currentHistorical.dates.length;

    const markLine = hasValidDay
      ? {
          silent: true,
          symbol: ['none', 'none'],
          animation: false,
          lineStyle: {
            color: '#22d3ee',
            width: 1.5,
            type: 'dashed',
          },
          label: { show: false },
          data: [{ xAxis: formatShortDate(currentHistorical.dates[highlightedDayIndex], lang) }],
        }
      : { silent: true, symbol: 'none', data: [] };

    comparisonChart.setOption({ series: [{ name: observedName, markLine }] });
  }

  function disposeChart() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (comparisonChart) {
      comparisonChart.dispose();
      comparisonChart = null;
    }
  }

  function render() {
    const lang = getLanguage();
    disposeChart();
    containerEl.innerHTML = '';

    if (currentLoading && currentCity) {
      containerEl.className = 'placeholder-box';
      const text = document.createElement('p');
      text.className = 'placeholder-box__text';
      text.textContent = t('scorecard.loading', { city: currentCity.name }, lang);
      containerEl.appendChild(text);
      return;
    }

    if (!currentHistorical) {
      containerEl.className = 'placeholder-box';
      const text = document.createElement('p');
      text.className = 'placeholder-box__text';
      text.textContent = t('section.scorecardPlaceholder', {}, lang);
      containerEl.appendChild(text);
      return;
    }

    containerEl.className = 'scorecard-view';

    const scorecard = currentHistorical.scorecards[activeLeadDays];
    const warnings = currentHistorical.warningsByLead?.[activeLeadDays] ?? [];

    // 1. Top bar: source badge, 30-day window, lead-time selector (D-1 | D-3 | D-5), refresh button
    const topBar = document.createElement('div');
    topBar.className = 'scorecard-toolbar';

    const meta = document.createElement('div');
    meta.className = 'forecast-status__meta';

    const badge = document.createElement('span');
    badge.className = `badge ${currentFromCache ? 'badge--cache' : 'badge--live'}`;
    badge.textContent = currentFromCache
      ? t('forecast.sourceCache', {}, lang)
      : t('forecast.sourceLive', {}, lang);

    const windowSpan = document.createElement('span');
    windowSpan.textContent = t(
      'scorecard.windowLabel',
      {
        days: currentHistorical.dates.length,
        start: formatShortDate(currentHistorical.startDate, lang),
        end: formatShortDate(currentHistorical.endDate, lang),
      },
      lang
    );

    meta.appendChild(badge);
    meta.appendChild(windowSpan);

    const controls = document.createElement('div');
    controls.className = 'scorecard-controls';

    const leadGroup = document.createElement('div');
    leadGroup.className = 'segmented-control';
    leadGroup.setAttribute('role', 'group');
    leadGroup.setAttribute('aria-label', t('scorecard.leadSelectorLabel', {}, lang));

    for (const lead of VERIFICATION_CONFIG.ALLOWED_LEAD_DAYS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'segmented-control__btn';
      btn.textContent = t('scorecard.leadOption', { days: lead }, lang);
      const isActive = lead === activeLeadDays;
      btn.setAttribute('aria-pressed', String(isActive));
      if (isActive) {
        btn.classList.add('is-active');
      }
      btn.addEventListener('click', () => {
        if (activeLeadDays !== lead) {
          activeLeadDays = lead;
          render();
        }
      });
      leadGroup.appendChild(btn);
    }

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn';
    refreshBtn.textContent = t('scorecard.refresh', {}, lang);
    refreshBtn.addEventListener('click', () => {
      if (typeof onForceRefresh === 'function') {
        onForceRefresh();
      }
    });

    controls.appendChild(leadGroup);
    controls.appendChild(refreshBtn);

    topBar.appendChild(meta);
    topBar.appendChild(controls);
    containerEl.appendChild(topBar);

    // 2. Discreet warnings for partial/missing Previous Runs data
    if (warnings.length > 0) {
      const warningList = document.createElement('ul');
      warningList.className = 'forecast-warnings';
      for (const warning of warnings) {
        const li = document.createElement('li');
        li.textContent =
          warning.reason === 'PARTIAL_DATA'
            ? t(
                'scorecard.warningPartial',
                {
                  model: warning.label,
                  days: activeLeadDays,
                  missing: warning.missingDays ?? '?',
                },
                lang
              )
            : t(
                'scorecard.warningUnavailable',
                { model: warning.label, days: activeLeadDays },
                lang
              );
        warningList.appendChild(li);
      }
      containerEl.appendChild(warningList);
    }

    // 3. Ranked Model Scorecard Table
    const tableCard = document.createElement('div');
    tableCard.className = 'table-card';

    const tableTitle = document.createElement('h3');
    tableTitle.className = 'chart-card__title';
    tableTitle.textContent = t('scorecard.tableTitle', { days: activeLeadDays }, lang);

    const tableSub = document.createElement('p');
    tableSub.className = 'chart-card__subtitle';
    tableSub.textContent = t('scorecard.tableSubtitle', {}, lang);

    const tableScroll = document.createElement('div');
    tableScroll.className = 'table-scroll';

    const table = document.createElement('table');
    table.className = 'data-table data-table--scorecard';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const colKeys = [
      'scorecard.col.rank',
      'scorecard.col.model',
      'scorecard.col.mae',
      'scorecard.col.bias',
      'scorecard.col.rainAcc',
      'scorecard.col.validDays',
    ];
    for (const key of colKeys) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = t(key, {}, lang);
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement('tbody');
    const totalDays = scorecard.dates.length;

    scorecard.models.forEach((model, idx) => {
      const tr = document.createElement('tr');
      const hasMetrics = typeof model.mae === 'number' && Number.isFinite(model.mae);
      if (idx === 0 && hasMetrics) {
        tr.classList.add('is-leader');
      }

      const rankTd = document.createElement('td');
      rankTd.className = 'is-mono is-strong';
      rankTd.textContent = hasMetrics ? `#${idx + 1}` : '—';
      if (idx === 0 && hasMetrics) {
        const bestTag = document.createElement('span');
        bestTag.className = 'leader-badge';
        bestTag.textContent = t('scorecard.bestBadge', {}, lang);
        rankTd.appendChild(bestTag);
      }

      const modelTd = document.createElement('td');
      modelTd.className = 'is-strong';
      const swatch = document.createElement('span');
      swatch.className = 'model-swatch';
      swatch.style.backgroundColor = MODEL_COLORS[model.modelKey] || '#2dd4bf';
      modelTd.appendChild(swatch);
      modelTd.appendChild(document.createTextNode(model.label));

      const maeTd = document.createElement('td');
      maeTd.className = 'is-mono is-strong';
      maeTd.textContent = hasMetrics ? formatMm(model.mae, lang) : t('scorecard.unavailable', {}, lang);

      const biasTd = document.createElement('td');
      biasTd.className = 'is-mono';
      if (hasMetrics) {
        biasTd.appendChild(document.createTextNode(formatSignedBias(model.bias, lang)));
        const biasMeta = getBiasMeta(model.bias, lang);
        if (biasMeta) {
          const tag = document.createElement('span');
          tag.className = `bias-tag ${biasMeta.className}`;
          tag.textContent = biasMeta.label;
          biasTd.appendChild(tag);
        }
      } else {
        biasTd.textContent = '—';
      }

      const accTd = document.createElement('td');
      accTd.className = 'is-mono';
      accTd.textContent =
        typeof model.rainDayAccuracyPct === 'number' && Number.isFinite(model.rainDayAccuracyPct)
          ? `${formatNumber(model.rainDayAccuracyPct, 1, lang)}%`
          : '—';

      const validTd = document.createElement('td');
      validTd.className = 'is-mono';
      validTd.textContent = t(
        'scorecard.validDaysRatio',
        { valid: model.validDays ?? 0, total: totalDays },
        lang
      );

      tr.appendChild(rankTd);
      tr.appendChild(modelTd);
      tr.appendChild(maeTd);
      tr.appendChild(biasTd);
      tr.appendChild(accTd);
      tr.appendChild(validTd);
      tbody.appendChild(tr);
    });

    table.appendChild(thead);
    table.appendChild(tbody);
    tableScroll.appendChild(table);
    tableCard.appendChild(tableTitle);
    tableCard.appendChild(tableSub);
    tableCard.appendChild(tableScroll);
    containerEl.appendChild(tableCard);

    // 4. Observed vs. Predicted Comparison Chart (ECharts)
    const chartCard = document.createElement('div');
    chartCard.className = 'chart-card';

    const chartTitle = document.createElement('h3');
    chartTitle.className = 'chart-card__title';
    chartTitle.textContent = t('scorecard.chartTitle', { days: activeLeadDays }, lang);

    const chartSub = document.createElement('p');
    chartSub.className = 'chart-card__subtitle';
    chartSub.textContent = t('scorecard.chartSubtitle', {}, lang);

    const chartCanvas = document.createElement('div');
    chartCanvas.className = 'chart-canvas';

    chartCard.appendChild(chartTitle);
    chartCard.appendChild(chartSub);
    chartCard.appendChild(chartCanvas);
    containerEl.appendChild(chartCard);

    const echartsLib = typeof globalThis !== 'undefined' ? globalThis.echarts : null;
    if (echartsLib && typeof echartsLib.init === 'function') {
      const isCompact = chartCanvas.clientWidth > 0 && chartCanvas.clientWidth < 520;
      comparisonChart = echartsLib.init(chartCanvas);
      comparisonChart.setOption(
        buildVerificationChartOption(scorecard, lang, { compact: isCompact }),
        true
      );
      if (highlightedDayIndex >= 0) {
        applyChartHighlight();
      }

      if (typeof onDaySelect === 'function') {
        comparisonChart.on('click', (params) => {
          if (typeof params?.dataIndex === 'number') {
            onDaySelect(params.dataIndex);
          }
        });
      }

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          comparisonChart?.resize();
        });
        resizeObserver.observe(chartCanvas);
      }
    } else {
      chartCanvas.classList.add('chart-canvas--fallback');
      const msg = document.createElement('p');
      msg.className = 'placeholder-box__text';
      msg.textContent = t('forecast.echartsUnavailable', {}, lang);
      chartCanvas.appendChild(msg);
    }
  }

  return {
    render(historical, { fromCache = false, isLoading = false, city = null } = {}) {
      currentHistorical = historical;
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
      applyChartHighlight();
    },
    getActiveLeadDays() {
      return activeLeadDays;
    },
    dispose() {
      disposeChart();
    },
  };
}
