/**
 * Favorite cities compact chip bar displayed below the city search box.
 * Clicking a chip loads the saved city immediately; clicking '×' removes it.
 * Reacts automatically to language changes via rerender().
 */

import { getLanguage, t } from '../i18n/i18n.js';
import { MAX_FAVORITES } from '../services/favorites.js';

export function createFavoritesBar(containerEl, { onSelectCity, onRemoveFavorite } = {}) {
  if (!containerEl) {
    throw new Error('Favorites bar container element is required.');
  }

  let currentFavorites = [];
  let currentSelectedCityId = null;

  function render() {
    const lang = getLanguage();
    containerEl.innerHTML = '';

    if (!Array.isArray(currentFavorites) || currentFavorites.length === 0) {
      containerEl.hidden = true;
      return;
    }

    containerEl.hidden = false;

    const header = document.createElement('div');
    header.className = 'favorites-bar__header';

    const label = document.createElement('span');
    label.className = 'favorites-bar__label';
    label.textContent = t('favorites.barLabel', {}, lang);

    const count = document.createElement('span');
    count.className = 'favorites-bar__count';
    count.textContent = t(
      'favorites.count',
      { count: currentFavorites.length, max: MAX_FAVORITES },
      lang
    );

    header.appendChild(label);
    header.appendChild(count);

    const list = document.createElement('div');
    list.className = 'favorites-bar__list';
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', t('favorites.barLabel', {}, lang));

    for (const city of currentFavorites) {
      const isSelected = currentSelectedCityId !== null && Number(currentSelectedCityId) === city.id;

      const chip = document.createElement('div');
      chip.className = 'favorite-chip';
      chip.setAttribute('role', 'listitem');
      if (isSelected) {
        chip.classList.add('is-active');
      }

      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'favorite-chip__select';
      const locationMeta = [city.name, city.admin1, city.country].filter(Boolean).join(', ');
      const selectTooltip = t('favorites.selectAria', { city: locationMeta }, lang);
      selectBtn.setAttribute('aria-label', selectTooltip);
      selectBtn.title = selectTooltip;

      const starIcon = document.createElement('span');
      starIcon.className = 'favorite-chip__star';
      starIcon.setAttribute('aria-hidden', 'true');
      starIcon.textContent = '★';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'favorite-chip__name';
      nameSpan.textContent = city.name;

      selectBtn.appendChild(starIcon);
      selectBtn.appendChild(nameSpan);
      selectBtn.addEventListener('click', () => {
        if (typeof onSelectCity === 'function') {
          onSelectCity(city);
        }
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'favorite-chip__remove';
      const removeLabel = t('favorites.removeChipAria', { city: city.name }, lang);
      removeBtn.setAttribute('aria-label', removeLabel);
      removeBtn.title = removeLabel;

      const removeGlyph = document.createElement('span');
      removeGlyph.setAttribute('aria-hidden', 'true');
      removeGlyph.textContent = '×';
      removeBtn.appendChild(removeGlyph);

      removeBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (typeof onRemoveFavorite === 'function') {
          onRemoveFavorite(city.id);
        }
      });

      chip.appendChild(selectBtn);
      chip.appendChild(removeBtn);
      list.appendChild(chip);
    }

    containerEl.appendChild(header);
    containerEl.appendChild(list);
  }

  render();

  return {
    render({ favorites = [], selectedCityId = null } = {}) {
      currentFavorites = Array.isArray(favorites) ? favorites : [];
      currentSelectedCityId = selectedCityId;
      render();
    },
    rerender() {
      render();
    },
  };
}
