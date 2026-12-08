/**
 * Horizontal Next-Hours Forecast Strip (1-hourly 24h / 3-hourly 48h).
 * Placed directly below the selected city card for instant at-a-glance
 * expected rainfall (mm), rain probability (%), and temperature.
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
    return 6;
  }
  const cap = stepHours === 3 ? 15 : 6;
  return Math.max(14, Math.min(100, Math.round((rainMm / cap) * 100)));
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

function getDayTagLabel(slotDate, currentDate, lang) {
  if (!slotDate) return '';
  if (slotDate === currentDate) {
    return t('hourly.today', {}, lang);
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
  let activeStepHours = 3; // Default to clean 3-hourly blocks (48h)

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
          render();
        }
      });
      modeGroup.appendChild(btn);
    }

    toolbar.appendChild(hint);
    toolbar.appendChild(modeGroup);
    containerEl.appendChild(toolbar);

    // Horizontal swipeable strip
    const strip = document.createElement('div');
    strip.className = 'hourly-strip';
    strip.setAttribute('role', 'list');

    const items = buildHourlyStripItems(currentHourly, activeStepHours);
    let lastShownDate = null;

    for (const slot of items) {
      const card = document.createElement('div');
      card.className = 'hourly-slot';
      card.setAttribute('role', 'listitem');
      if (typeof slot.rainMm === 'number' && slot.rainMm >= 0.5) {
        card.classList.add('is-wet');
      }

      const dayTag = document.createElement('span');
      dayTag.className = 'hourly-slot__day';
      if (slot.date !== lastShownDate) {
        dayTag.textContent = getDayTagLabel(slot.date, currentHourly.currentDate, lang);
        lastShownDate = slot.date;
      } else {
        dayTag.innerHTML = '&nbsp;';
      }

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

    containerEl.appendChild(strip);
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
