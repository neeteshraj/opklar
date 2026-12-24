// Applies the saved or system theme before the app loads, so there is no light flash in dark mode.
try {
  // First of all, what the console kept in this browser when Opklar was called Oriel is copied to its new name, once.
  // The former entries stay: a tab from before the update still reads them, and without its project would show another.
  ;[localStorage, sessionStorage].forEach(function (store) {
    if (store.getItem('opklar.copied')) return
    Object.keys(store).forEach(function (key) {
      if (key.indexOf('oriel.') === 0) store.setItem(key.replace('oriel', 'opklar'), store.getItem(key))
    })
    store.setItem('opklar.copied', 'yes')
  })
  var t = localStorage.getItem('opklar.theme') || 'system'
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
} catch (e) {}
