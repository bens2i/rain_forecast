/**
 * Mobile-first Next-Hours Table (3-hourly 48h / 1-hourly 24h).
 * Placed directly below the selected city card so users on phones can scan
 * expected rainfall (mm), rain probability (%), and temperature with zero horizontal scroll.
 */

import {
  formatMm,
  formatNumber,
  formatShortDate,
  getLanguage,
  t,
} from '../i18n/i18n.js';
import { HOURLY_MODES, buildHourlyStripItems } from '../services/hourlyApi.js';

const INITIAL_VISIBLE_3H_ROWS = 8; // Next 24h (8 x 3h) visible immediately; expandable to 48h
const INITIAL_VISIBLE_1H_ROWS = 12; // Next 12h visible immediately; expandable to 24h

function getRainBarColor(rainMm, stepHours) {
  if (typeof rainMm !== 'number' || !Number.isFinite(rainMm) || rainMm <= 0) {
    return '#475569';
  }
  const heavyThreshold = stepHours === 3 ? 10 : 4;
  const moderateThreshold = stepHours === 3 ? 3 : 1.2;
  if (rainMm >= heavyThreshold) return '#f59e0b';
  if (rainMm >= moderateThreshold) return '#22d3ee';
  return '#3b82f6';
}

function getRainBarWidthPct(rainMm, stepHours) {
  if (typeof rainMm !== 'number' || !Number.isFinite(rainMm) || rainMm <= 0) {
    return 0;
  }
  const cap = stepHours === 3 ? 15 : 6;
  return Math.max(10, Math.min(100, Math.round((rainMm / cap) * 100)));
}

function getProbTierClass(probPct) {
  if (typeof probPct !== 'number' || !Number.isFinite(probPct)) {
    return 'prob-pill--none';
  }
  if (probPct >= 70) return 'prob-pill--high';
  if (probPct >= 35) return 'prob-pill--medium';
  return 'prob-pill--low';
}

function formatSlotTimeLabel(slot, stepHours, lang) {
  const start = String(slot.startHour).padStart(2, '0');
  if (stepHours === 3 && slot.endHour !== null) {
    const end = String(slot.endHour).padStart(2, '0');
    return `${start}h–${end}h`;
  }
  return lang === 'en-US' ? `${start}:00` : `${start}h`;
}

function computeTomorrowIso(currentDateIso) {
  if (typeof currentDateIso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(currentDateIso)) {
    return null;
  }
  const [y, m, d] = currentDateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

function getDayHeaderLabel(slotDate, currentDate, lang) {
  if (!slotDate) return '';
  const shortDate = formatShortDate(slotDate, lang);
  if (slotDate === currentDate) {
    return `${t('hourly.today', {}, lang)} · ${shortDate}`;
  }
  if (slotDate === computeTomorrowIso(currentDate)) {
    return `${t('hourly.tomorrow', {}, lang)} · ${shortDate}`;
  }
  return shortDate;
}

export function createHourlyStripView(containerEl) {
  if (!containerEl) {
    throw new Error('Hourly strip container element is required.');
  }

  let currentHourly = null;
  let currentCity = null;
  let isLoading = false;
  let activeStepHours = 3; // Default to clean 3-hourly table
  let isExpanded = false;

  function render() {
    const lang = getLanguage();
    containerEl.innerHTML = '';

    if (!currentCity) {
      containerEl.className = 'placeholder-box placeholder-box--compact';
      const p = document.createElement('p');
      p.className = 'placeholder-box__text';
      p.textContent = t('section.hourlyPlaceholder', {}, lang);
      containerEl.appendChild(p);
      return;
    }

    if (isLoading) {
      containerEl.className = 'placeholder-box placeholder-box--compact';
      const p = document.createElement('p');
      p.className = 'placeholder-box__text';
      p.textContent = t('hourly.loading', { city: currentCity.name }, lang);
      containerEl.appendChild(p);
      return;
    }

    if (!currentHourly || !Array.isArray(currentHourly.hours) || currentHourly.hours.length === 0) {
      containerEl.className = 'placeholder-box placeholder-box--compact';
      const p = document.createElement('p');
      p.className = 'placeholder-box__text';
      p.textContent = t('hourly.unavailable', {}, lang);
      containerEl.appendChild(p);
      return;
    }

    containerEl.className = 'hourly-view';

    // Top bar with subtitle and 3h / 1h segmented selector
    const toolbar = document.createElement('div');
    toolbar.className = 'hourly-toolbar';

    const hint = document.createElement('span');
    hint.className = 'hourly-toolbar__hint';
    hint.textContent =
      activeStepHours === 3
        ? t('hourly.subtitle3h', {}, lang)
        : t('hourly.subtitle1h', {}, lang);

    const modeGroup = document.createElement('div');
    modeGroup.className = 'segmented-control hourly-mode-group';
    modeGroup.setAttribute('role', 'group');
    modeGroup.setAttribute('aria-label', t('hourly.modeSelectorLabel', {}, lang));

    for (const step of HOURLY_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'segmented-control__btn';
      btn.textContent =
        step === 3 ? t('hourly.mode3h', {}, lang) : t('hourly.mode1h', {}, lang);
      const isActive = step === activeStepHours;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
      btn.addEventListener('click', () => {
        if (activeStepHours !== step) {
          activeStepHours = step;
          isExpanded = false;
          render();
        }
      });
      modeGroup.appendChild(btn);
    }

    toolbar.appendChild(hint);
    toolbar.appendChild(modeGroup);
    containerEl.appendChild(toolbar);

    // Mobile-first 4-column table (fits 100% inside mobile viewport with zero horizontal scroll)
    const allItems = buildHourlyStripItems(currentHourly, activeStepHours);
    const initialLimit =
      activeStepHours === 3 ? INITIAL_VISIBLE_3H_ROWS : INITIAL_VISIBLE_1H_ROWS;
    const visibleItems = isExpanded ? allItems : allItems.slice(0, initialLimit);

    const tableWrap = document.createElement('div');
    tableWrap.className = 'hourly-table-wrap';

    const table = document.createElement('table');
    table.className = 'hourly-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const colKeys = [
      'hourly.col.time',
      'hourly.col.rain',
      'hourly.col.prob',
      'hourly.col.temp',
    ];
    for (const key of colKeys) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = t(key, {}, lang);
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);

    const tbody = document.createElement('tbody');
    let lastDate = null;

    for (const slot of visibleItems) {
      if (slot.date !== lastDate) {
        lastDate = slot.date;
        const dayTr = document.createElement('tr');
        dayTr.className = 'hourly-table__day-row';
        const dayTd = document.createElement('td');
        dayTd.colSpan = 4;
        dayTd.textContent = getDayHeaderLabel(slot.date, currentHourly.currentDate, lang);
        dayTr.appendChild(dayTd);
        tbody.appendChild(dayTr);
      }

      const tr = document.createElement('tr');
      if (typeof slot.rainMm === 'number' && slot.rainMm >= 0.5) {
        tr.classList.add('is-wet');
      }

      // Col 1: Time window
      const timeTd = document.createElement('td');
      timeTd.className = 'hourly-table__time is-mono';
      timeTd.textContent = formatSlotTimeLabel(slot, activeStepHours, lang);

      // Col 2: Rain mm + compact visual intensity bar
      const rainTd = document.createElement('td');
      rainTd.className = 'hourly-table__rain';
      const rainVal = document.createElement('span');
      rainVal.className = 'hourly-table__mm is-mono';
      rainVal.textContent = formatMm(slot.rainMm, lang);
      if (typeof slot.rainMm === 'number' && slot.rainMm > 0) {
        rainVal.classList.add('has-rain');
      }
      const barTrack = document.createElement('div');
      barTrack.className = 'hourly-table__bar-track';
      const barFill = document.createElement('div');
      barFill.className = 'hourly-table__bar-fill';
      barFill.style.width = `${getRainBarWidthPct(slot.rainMm, activeStepHours)}%`;
      barFill.style.backgroundColor = getRainBarColor(slot.rainMm, activeStepHours);
      barTrack.appendChild(barFill);
      rainTd.appendChild(rainVal);
      rainTd.appendChild(barTrack);

      // Col 3: Rain probability %
      const probTd = document.createElement('td');
      probTd.className = 'hourly-table__prob';
      const probPill = document.createElement('span');
      probPill.className = `prob-pill hourly-slot__prob ${getProbTierClass(slot.probPct)}`;
      probPill.textContent =
        typeof slot.probPct === 'number' && Number.isFinite(slot.probPct)
          ? `${formatNumber(slot.probPct, 0, lang)}%`
          : '—';
      probTd.appendChild(probPill);

      // Col 4: Temperature
      const tempTd = document.createElement('td');
      tempTd.className = 'hourly-table__temp is-mono';
      tempTd.textContent =
        typeof slot.tempC === 'number' && Number.isFinite(slot.tempC)
          ? `${formatNumber(slot.tempC, 0, lang)}°C`
          : '—';

      tr.appendChild(timeTd);
      tr.appendChild(rainTd);
      tr.appendChild(probTd);
      tr.appendChild(tempTd);
      tbody.appendChild(tr);
    }

    table.appendChild(thead);
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    containerEl.appendChild(tableWrap);

    // Expand / Collapse button when more periods exist
    if (allItems.length > initialLimit) {
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'btn hourly-expand-btn';
      expandBtn.textContent = isExpanded
        ? activeStepHours === 3
          ? t('hourly.showLess3h', {}, lang)
          : t('hourly.showLess1h', {}, lang)
        : activeStepHours === 3
          ? t('hourly.showMore3h', { count: allItems.length - initialLimit }, lang)
          : t('hourly.showMore1h', { count: allItems.length - initialLimit }, lang);
      expandBtn.addEventListener('click', () => {
        isExpanded = !isExpanded;
        render();
      });
      containerEl.appendChild(expandBtn);
    }
  }

  render();

  return {
    render(hourly, { isLoading: loading = false, city = null } = {}) {
      const cityChanged = !currentCity || !city || currentCity.id !== city.id;
      currentHourly = hourly;
      isLoading = loading;
      currentCity = city;
      if (cityChanged) {
        isExpanded = false;
      }
      render();
    },
    rerender() {
      render();
    },
  };
}
