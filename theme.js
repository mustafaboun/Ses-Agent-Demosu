'use strict';

(() => {
  const key = 'ses-vitrini-theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  let preference;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved === 'dark' || saved === 'light') preference = saved;
  } catch (error) {
    if (error.name !== 'SecurityError') throw error;
  }

  const apply = () => { root.dataset.theme = preference || (system.matches ? 'dark' : 'light'); };
  apply();

  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme-toggle');
    const render = () => {
      apply();
      button.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
    };
    render();
    button.hidden = false;
    system.addEventListener('change', render);
    button.addEventListener('click', () => {
      preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
      render();
      try {
        window.localStorage.setItem(key, preference);
      } catch (error) {
        if (error.name !== 'SecurityError' && error.name !== 'QuotaExceededError') throw error;
      }
    });
  }, { once: true });
})();
