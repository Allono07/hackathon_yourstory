/**
 * Google Analytics (gtag.js) helper for Trash Buddy pages.
 */
(function () {
  let ready = false;
  const queue = [];
  const DEFAULT_MEASUREMENT_ID = 'G-285E706VWH';

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  async function init() {
    if (ready) return;

    try {
      let measurementId = DEFAULT_MEASUREMENT_ID;

      try {
        const response = await fetch('/api/public/config');
        const config = await response.json();
        measurementId = config.googleAnalytics?.measurementId || measurementId;
      } catch (_) {
        // Use default measurement ID when config is unavailable
      }

      window.dataLayer = window.dataLayer || [];
      function gtag() {
        window.dataLayer.push(arguments);
      }
      window.gtag = gtag;
      gtag('js', new Date());
      gtag('config', measurementId);

      await loadScript(`https://www.googletagmanager.com/gtag/js?id=${measurementId}`);

      ready = true;

      queue.splice(0).forEach(({ eventName, params }) => {
        gtag('event', eventName, params);
      });
    } catch (error) {
      console.warn('[Analytics] Init failed', error);
    }
  }

  function logEvent(eventName, params = {}) {
    if (ready && window.gtag) {
      window.gtag('event', eventName, params);
      return;
    }
    queue.push({ eventName, params });
  }

  window.TrashBuddyAnalytics = { init, logEvent };
  init();
})();
