// Inline script: flags that JS is available (so scroll-reveal styles only
// hide content when it can be revealed again) and detects the OS theme on
// first paint. Stored in localStorage under "theme". Re-applied on each load.
export const initScript = `
(function(){
  var d = document.documentElement;
  d.classList.add('js');
  try {
    var t = localStorage.getItem('theme');
    if (!t) t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    d.classList.toggle('dark', t === 'dark');
    d.dataset.theme = t;
  } catch(e) {}
})();
`;
