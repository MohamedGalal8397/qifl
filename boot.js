'use strict';
// Runs before the first paint: language, direction, theme and text size, so nothing flickers.
// These are display preferences only; no vault data is ever kept in localStorage.
(() => {
  const root = document.documentElement;
  const get = key => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const lang = (get('qifl.lang') || get('daftar.language')) === 'en' ? 'en' : 'ar';
  root.lang = lang;
  root.dir = lang === 'ar' ? 'rtl' : 'ltr';
  const theme = get('qifl.theme') || 'system';
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.size = get('qifl.size') || 'normal';
})();
