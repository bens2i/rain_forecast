/**
 * City search input component with 250ms debounce, Open-Meteo Geocoding autocomplete,
 * keyboard navigation, and live i18n re-rendering.
 */

import { GEOCODING_CONFIG } from '../config.js';
import { formatCoordinates, getLanguage, t } from '../i18n/i18n.js';
import { searchCities } from '../services/geocoding.js';

export function createSearchBox(
  { inputEl, clearBtnEl, statusEl, dropdownEl },
  { onSelectCity, onError, onClearError } = {}
) {
  if (!inputEl || !statusEl || !dropdownEl) {
    throw new Error('SearchBox requires inputEl, statusEl, and dropdownEl.');
  }

  let debounceTimer = null;
  let abortController = null;
  let suggestions = [];
  let activeIndex = -1;
  let isLoading = false;
  let lastQuery = '';
  let hasSearched = false;
  let dropdownOpen = false;

  function updateClearButtonVisibility() {
    if (!clearBtnEl) {
      return;
    }
    clearBtnEl.hidden = inputEl.value.trim().length === 0;
  }

  function renderStatus() {
    if (isLoading) {
      statusEl.textContent = t('search.loading');
      statusEl.className = 'search-status is-loading';
      return;
    }

    if (hasSearched && lastQuery.length >= GEOCODING_CONFIG.MIN_QUERY_LENGTH && suggestions.length === 0) {
      statusEl.textContent = t('search.noResults', { query: lastQuery });
      statusEl.className = 'search-status is-empty';
      return;
    }

    statusEl.textContent = t('search.hint');
    statusEl.className = 'search-status';
  }

  function closeDropdown() {
    dropdownOpen = false;
    activeIndex = -1;
    dropdownEl.hidden = true;
    dropdownEl.innerHTML = '';
    inputEl.setAttribute('aria-expanded', 'false');
    inputEl.removeAttribute('aria-activedescendant');
  }

  function selectCity(city) {
    const parts = [city.name, city.admin1, city.country].filter(Boolean);
    inputEl.value = parts.join(', ');
    lastQuery = inputEl.value;
    hasSearched = false;
    suggestions = [];
    updateClearButtonVisibility();
    closeDropdown();
    renderStatus();

    if (typeof onClearError === 'function') {
      onClearError();
    }
    if (typeof onSelectCity === 'function') {
      onSelectCity(city);
    }
  }

  function renderDropdown() {
    dropdownEl.innerHTML = '';

    if (!dropdownOpen || suggestions.length === 0) {
      dropdownEl.hidden = true;
      inputEl.setAttribute('aria-expanded', 'false');
      inputEl.removeAttribute('aria-activedescendant');
      return;
    }

    dropdownEl.setAttribute('aria-label', t('search.suggestionsAriaLabel'));

    suggestions.forEach((city, index) => {
      const item = document.createElement('li');
      item.id = `city-option-${index}`;
      item.className = 'search-dropdown__item';
      item.setAttribute('role', 'option');
      const isSelected = index === activeIndex;
      item.setAttribute('aria-selected', String(isSelected));
      if (isSelected) {
        item.classList.add('is-highlighted');
      }

      const primary = document.createElement('span');
      primary.className = 'search-dropdown__name';
      primary.textContent = city.name;

      const metaParts = [city.admin1, city.country].filter(Boolean);
      const secondary = document.createElement('span');
      secondary.className = 'search-dropdown__meta';
      secondary.textContent = metaParts.join(' · ');

      const coords = document.createElement('span');
      coords.className = 'search-dropdown__coords';
      coords.textContent = formatCoordinates(city.latitude, city.longitude);

      const textGroup = document.createElement('div');
      textGroup.className = 'search-dropdown__text';
      textGroup.appendChild(primary);
      if (metaParts.length > 0) {
        textGroup.appendChild(secondary);
      }

      item.appendChild(textGroup);
      item.appendChild(coords);

      item.addEventListener('mousedown', (event) => {
        event.preventDefault();
        selectCity(city);
      });

      item.addEventListener('mouseenter', () => {
        activeIndex = index;
        updateHighlight();
      });

      dropdownEl.appendChild(item);
    });

    dropdownEl.hidden = false;
    inputEl.setAttribute('aria-expanded', 'true');
  }

  function updateHighlight() {
    const items = dropdownEl.querySelectorAll('.search-dropdown__item');
    items.forEach((el, index) => {
      const isActive = index === activeIndex;
      el.classList.toggle('is-highlighted', isActive);
      el.setAttribute('aria-selected', String(isActive));
    });

    if (activeIndex >= 0 && items[activeIndex]) {
      inputEl.setAttribute('aria-activedescendant', items[activeIndex].id);
      items[activeIndex].scrollIntoView({ block: 'nearest' });
    } else {
      inputEl.removeAttribute('aria-activedescendant');
    }
  }

  async function runSearch(rawQuery) {
    const query = rawQuery.trim();
    lastQuery = query;

    if (abortController) {
      abortController.abort();
      abortController = null;
    }

    if (query.length < GEOCODING_CONFIG.MIN_QUERY_LENGTH) {
      isLoading = false;
      hasSearched = false;
      suggestions = [];
      closeDropdown();
      renderStatus();
      return;
    }

    abortController = new AbortController();
    isLoading = true;
    hasSearched = false;
    renderStatus();

    if (typeof onClearError === 'function') {
      onClearError();
    }

    try {
      const results = await searchCities(query, {
        lang: getLanguage(),
        signal: abortController.signal,
      });

      isLoading = false;
      hasSearched = true;
      suggestions = results;
      activeIndex = results.length > 0 ? 0 : -1;
      dropdownOpen = results.length > 0;
      renderStatus();
      renderDropdown();
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return;
      }

      isLoading = false;
      hasSearched = false;
      suggestions = [];
      closeDropdown();
      renderStatus();

      if (typeof onError === 'function') {
        onError(error, () => runSearch(query));
      }
    }
  }

  function scheduleSearch(value) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      runSearch(value);
    }, GEOCODING_CONFIG.DEBOUNCE_MS);
  }

  inputEl.addEventListener('input', (event) => {
    updateClearButtonVisibility();
    scheduleSearch(event.target.value);
  });

  inputEl.addEventListener('focus', () => {
    if (suggestions.length > 0) {
      dropdownOpen = true;
      renderDropdown();
    }
  });

  inputEl.addEventListener('keydown', (event) => {
    if (!dropdownOpen || suggestions.length === 0) {
      if (event.key === 'Escape') {
        closeDropdown();
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      activeIndex = (activeIndex + 1) % suggestions.length;
      updateHighlight();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      activeIndex = (activeIndex - 1 + suggestions.length) % suggestions.length;
      updateHighlight();
    } else if (event.key === 'Enter') {
      if (activeIndex >= 0 && suggestions[activeIndex]) {
        event.preventDefault();
        selectCity(suggestions[activeIndex]);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeDropdown();
    }
  });

  if (clearBtnEl) {
    clearBtnEl.addEventListener('click', () => {
      clearTimeout(debounceTimer);
      if (abortController) {
        abortController.abort();
        abortController = null;
      }
      inputEl.value = '';
      lastQuery = '';
      isLoading = false;
      hasSearched = false;
      suggestions = [];
      updateClearButtonVisibility();
      closeDropdown();
      renderStatus();
      if (typeof onClearError === 'function') {
        onClearError();
      }
      inputEl.focus();
    });
  }

  document.addEventListener('click', (event) => {
    if (!dropdownOpen) {
      return;
    }
    const wrapper = inputEl.closest('.search-input-wrap');
    if (wrapper && !wrapper.contains(event.target)) {
      closeDropdown();
    }
  });

  updateClearButtonVisibility();
  renderStatus();

  return {
    setDisplayValue(text) {
      clearTimeout(debounceTimer);
      if (abortController) {
        abortController.abort();
        abortController = null;
      }
      inputEl.value = typeof text === 'string' ? text : '';
      lastQuery = inputEl.value;
      isLoading = false;
      hasSearched = false;
      suggestions = [];
      updateClearButtonVisibility();
      closeDropdown();
      renderStatus();
    },
    rerender() {
      renderStatus();
      if (dropdownOpen) {
        renderDropdown();
      }
    },
  };
}
