// Test copy only (see reset.html): clears this site's storage in this browser.
(async () => {
  const state = document.getElementById('state');
  try {
    localStorage.clear();
    sessionStorage.clear();
    if (indexedDB.databases) {
      for (const d of await indexedDB.databases()) if (d.name) indexedDB.deleteDatabase(d.name);
    }
    if (self.caches) for (const k of await caches.keys()) await caches.delete(k);
    if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    for (const c of document.cookie.split(';')) {
      const name = c.split('=')[0].trim();
      if (name) document.cookie = name + '=; Max-Age=0; path=/';
    }
    state.textContent = 'Done: this browser is signed out of the test copy.';
  } catch (e) {
    state.textContent = 'Could not clear everything: ' + e;
  }
})();
