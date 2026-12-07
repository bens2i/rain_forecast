/**
 * Header language toggle component (PT-BR | EN-US).
 * Renders accessible toggle buttons with clear active state and delegates language updates to i18n.
 */

import { SUPPORTED_LANGUAGES } from '../config.js';
import { getLanguage, setLanguage, t } from '../i18n/i18n.js';

const LANG_LABEL_KEYS = Object.freeze({
  'pt-BR': 'lang.ptBR',
  'en-US': 'lang.enUS',
});

export function createLanguageToggle(container) {
  if (!container) {
    throw new Error('Language toggle container element is required.');
  }

  function render() {
    const activeLang = getLanguage();
    container.innerHTML = '';

    const group = document.createElement('div');
    group.className = 'lang-toggle';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t('lang.toggleAriaLabel'));

    for (const lang of SUPPORTED_LANGUAGES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lang-toggle__btn';
      button.dataset.lang = lang;
      button.textContent = t(LANG_LABEL_KEYS[lang]);

      const isActive = lang === activeLang;
      button.setAttribute('aria-pressed', String(isActive));
      if (isActive) {
        button.classList.add('is-active');
      }

      button.addEventListener('click', () => {
        if (getLanguage() !== lang) {
          setLanguage(lang);
        }
      });

      group.appendChild(button);
    }

    container.appendChild(group);
  }

  render();

  return {
    rerender: render,
  };
}
