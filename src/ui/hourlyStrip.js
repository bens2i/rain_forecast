/**
 * Horizontal 15-Day 3-Hourly / 48h 1-Hourly Forecast Strip.
 * Features a visible bottom horizontal scrollbar, quick day-jump chips across all 15 days,
 * intensity bars, expected rainfall (mm), rain probability (%), and temperature.
 */

import {
  formatMm,
  formatNumber,
  formatShortDate,
  getLanguage,
  t,
} from '../i18n/i18n.js';
import { HOURLY_MODES, buildHourlyStripItems } from '../services/hourlyApi.js';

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

function getRainBarHeightPct(rainMm, stepHours) {
  if (typeof rainMm !== 'number' || !Number.isFinite(rainMm) || rainMm <= 0) {
    return 8;
  }
  const cap = stepHours === 3 ? 15 : 6;
  return Math.max(16, Math.min(100, Math.round((rainMm / cap) * 100)));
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

function getShortDayLabel(slotDate, currentDate, lang) {
  if (!slotDate) return '';
  if (slotDate === currentDate) {
    return t('hourly.today', {}, lang);
  }
  if (slotDate === computeTomorrowIso(currentDate)) {
    return t('hourly.tomorrow', {}, lang);
  }
  return formatShortDate(slotDate, lang);
}

export function createHourlyStripView(containerEl) {
  if (!containerEl) {
    throw new Error('Hourly strip container element is required.');
  }

  let currentHourly = null;
  let currentCity = null;
  let isLoading = false;
  let activeStepHours = 3; // Default: 3-hourly across all 15 days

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

    // Top bar with subtitle and 3h (15d) / 1h (48h) selector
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
          render();
        }
      });
      modeGroup.appendChild(btn);
    }

    toolbar.appendChild(hint);
    toolbar.appendChild(modeGroup);
    containerEl.appendChild(toolbar);

    const items = buildHourlyStripItems(currentHourly, activeStepHours);

    // Quick Day-Jump Chips bar (so users can jump directly to any of the 15 days)
    const uniqueDates = [...new Set(items.map((item) => item.date))];
    const dayTabsEl = document.createElement('div');
    dayTabsEl.className = 'hourly-day-tabs';
    dayTabsEl.setAttribute('role', 'tablist');
    dayTabsEl.setAttribute('aria-label', t('hourly.dayJumpLabel', {}, lang));

    const firstCardByDate = new Map();
    const tabBtnByDate = new Map();

    // Horizontal strip with visible bottom scrollbar + synced tactile range scrubber
    const strip = document.createElement('div');
    strip.className = 'hourly-strip';
    strip.setAttribute('role', 'list');

    const scrubberEl = document.createElement('input');
    scrubberEl.type = 'range';
    scrubberEl.className = 'hourly-scrubber';
    scrubberEl.min = '0';
    scrubberEl.max = '1000';
    scrubberEl.value = '0';
    scrubberEl.setAttribute('aria-label', t('hourly.scrubberAriaLabel', {}, lang));

    function setActiveDayTab(dateIso, { scrollTabIntoView = false } = {}) {
      for (const [d, el] of tabBtnByDate.entries()) {
        const isActive = d === dateIso;
        el.classList.toggle('is-active', isActive);
        if (isActive && scrollTabIntoView && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
        }
      }
    }

    function syncScrubberFromStrip() {
      const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
      if (maxScroll <= 0) {
        scrubberEl.value = '0';
        scrubberEl.disabled = true;
        return;
      }
      scrubberEl.disabled = false;
      scrubberEl.value = String(Math.round((strip.scrollLeft / maxScroll) * 1000));
    }

    uniqueDates.forEach((dateIso, idx) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'hourly-day-tab';
      if (idx === 0) {
        tab.classList.add('is-active');
      }
      tab.textContent = getShortDayLabel(dateIso, currentHourly.currentDate, lang);
      tab.addEventListener('click', () => {
        setActiveDayTab(dateIso);
        const targetCard = firstCardByDate.get(dateIso);
        if (targetCard) {
          const stripRect = strip.getBoundingClientRect();
          const cardRect = targetCard.getBoundingClientRect();
          const targetLeft = Math.max(0, strip.scrollLeft + (cardRect.left - stripRect.left) - 4);
          strip.scrollTo({
            left: targetLeft,
            behavior: 'smooth',
          });
        }
      });
      tabBtnByDate.set(dateIso, tab);
      dayTabsEl.appendChild(tab);
    });

    let lastDate = null;

    for (const slot of items) {
      const isNewDay = slot.date !== lastDate;
      if (isNewDay) {
        lastDate = slot.date;
      }

      const card = document.createElement('div');
      card.className = 'hourly-slot';
      card.dataset.date = slot.date;
      card.setAttribute('role', 'listitem');

      if (isNewDay && firstCardByDate.size > 0) {
        card.classList.add('is-day-start');
      }
      if (typeof slot.rainMm === 'number' && slot.rainMm >= 0.5) {
        card.classList.add('is-wet');
      }
      if (!firstCardByDate.has(slot.date)) {
        firstCardByDate.set(slot.date, card);
      }

      const dayTag = document.createElement('span');
      dayTag.className = 'hourly-slot__day';
      dayTag.textContent = getShortDayLabel(slot.date, currentHourly.currentDate, lang);

      const timeEl = document.createElement('span');
      timeEl.className = 'hourly-slot__time';
      timeEl.textContent = formatSlotTimeLabel(slot, activeStepHours, lang);

      const barTrack = document.createElement('div');
      barTrack.className = 'hourly-slot__bar-track';
      const barFill = document.createElement('div');
      barFill.className = 'hourly-slot__bar-fill';
      barFill.style.height = `${getRainBarHeightPct(slot.rainMm, activeStepHours)}%`;
      barFill.style.backgroundColor = getRainBarColor(slot.rainMm, activeStepHours);
      barTrack.appendChild(barFill);

      const rainEl = document.createElement('span');
      rainEl.className = 'hourly-slot__mm';
      rainEl.textContent = formatMm(slot.rainMm, lang);
      if (typeof slot.rainMm === 'number' && slot.rainMm > 0) {
        rainEl.classList.add('has-rain');
      }

      const probEl = document.createElement('span');
      probEl.className = `prob-pill hourly-slot__prob ${getProbTierClass(slot.probPct)}`;
      probEl.textContent =
        typeof slot.probPct === 'number' && Number.isFinite(slot.probPct)
          ? `${formatNumber(slot.probPct, 0, lang)}%`
          : '—';

      const tempEl = document.createElement('span');
      tempEl.className = 'hourly-slot__temp';
      tempEl.textContent =
        typeof slot.tempC === 'number' && Number.isFinite(slot.tempC)
          ? `${formatNumber(slot.tempC, 0, lang)}°C`
          : '—';

      card.appendChild(dayTag);
      card.appendChild(timeEl);
      card.appendChild(barTrack);
      card.appendChild(rainEl);
      card.appendChild(probEl);
      card.appendChild(tempEl);
      strip.appendChild(card);
    }

    // Sync active day tab + tactile scrubber as user scrolls the horizontal strip
    let scrollRaf = null;
    strip.addEventListener('scroll', () => {
      if (scrollRaf !== null) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        syncScrubberFromStrip();
        const stripRect = strip.getBoundingClientRect();
        let currentVisibleDate = uniqueDates[0];
        for (const [dateIso, cardEl] of firstCardByDate.entries()) {
          const cardRect = cardEl.getBoundingClientRect();
          if (cardRect.left - stripRect.left <= 36) {
            currentVisibleDate = dateIso;
          } else {
            break;
          }
        }
        setActiveDayTab(currentVisibleDate);
      });
    });

    scrubberEl.addEventListener('input', () => {
      const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
      if (maxScroll > 0) {
        strip.scrollLeft = (Number(scrubberEl.value) / 1000) * maxScroll;
      }
    });

    containerEl.appendChild(dayTabsEl);
    containerEl.appendChild(strip);
    containerEl.appendChild(scrubberEl);

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(syncScrubberFromStrip);
    }
  }

  render();

  return {
    render(hourly, { isLoading: loading = false, city = null } = {}) {
      currentHourly = hourly;
      isLoading = loading;
      currentCity = city;
      render();
    },
    rerender() {
      render();
    },
  };
}
