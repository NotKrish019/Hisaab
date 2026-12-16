/*
 * Runs before the page paints (a plain script in <head>), so the saved theme, text size and
 * language apply at once and the page never flashes the wrong colours.
 */
(() => {
  const html = document.documentElement;
  const read = (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  let theme = read('hisaab:theme:v1');
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  html.dataset.theme = theme;
  const size = read('hisaab:text-size:v1');
  html.dataset.text = size === 'lg' || size === 'xl' ? size : 'md';
  const lang = read('hisaab:lang:v1');
  if (lang === 'hi' || lang === 'hn') {
    html.dataset.lang = lang;
    html.lang = lang === 'hi' ? 'hi' : 'hi-Latn';
  }
})();
