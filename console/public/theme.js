// Applies the saved or system theme before the app loads, so there is no light flash in dark mode.
try {
  var t = localStorage.getItem('oriel.theme') || 'system'
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
} catch (e) {}
