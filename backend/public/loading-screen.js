(() => {
  const sessionKey = 'trashbuddyLoadingVideoShown:v1';
  try {
    if (sessionStorage.getItem(sessionKey) === '1') return;
    sessionStorage.setItem(sessionKey, '1');
  } catch {
    // Still show the intro for this page if browser storage is unavailable.
  }

  const style = document.createElement('style');
  style.textContent = `
    html.trashbuddy-intro-active body {
      visibility: hidden !important; opacity: 0;
      transition: opacity 420ms ease;
    }
    html.trashbuddy-intro-active.trashbuddy-intro-done body {
      visibility: visible !important; opacity: 1;
    }
    #trashbuddy-intro {
      position: fixed; inset: 0; z-index: 2147483647;
      display: grid; place-items: center; overflow: hidden;
      background: #012302; opacity: 1;
      transition: opacity 420ms ease;
    }
    #trashbuddy-intro.is-closing { opacity: 0; }
    #trashbuddy-intro video {
      display: block; width: 100vw; height: 100vh; height: 100dvh;
      max-width: none; max-height: none;
      object-fit: contain;
    }
    @media (prefers-reduced-motion: reduce) {
      #trashbuddy-intro,
      html.trashbuddy-intro-active body { transition: none; }
    }
    @media (max-aspect-ratio: 3/4) {
      #trashbuddy-intro video { object-fit: cover; }
    }
  `;
  document.head.append(style);
  document.documentElement.classList.add('trashbuddy-intro-active');

  const overlay = document.createElement('div');
  overlay.id = 'trashbuddy-intro';
  overlay.setAttribute('aria-hidden', 'true');
  const video = document.createElement('video');
  video.src = '/loading.webm';
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  overlay.append(video);
  document.documentElement.append(overlay);

  let closed = false;
  const dismiss = () => {
    if (closed) return;
    closed = true;
    video.pause();
    document.documentElement.classList.add('trashbuddy-intro-done');
    overlay.classList.add('is-closing');
    window.setTimeout(() => {
      overlay.remove();
      document.documentElement.classList.remove('trashbuddy-intro-active', 'trashbuddy-intro-done');
      window.dispatchEvent(new Event('trashbuddy:intro-complete'));
    }, 440);
  };
  video.addEventListener('timeupdate', () => {
    if (Number.isFinite(video.duration) && video.duration > 1 && video.currentTime >= video.duration - 1) dismiss();
  });
  video.addEventListener('ended', dismiss, { once: true });
  video.addEventListener('error', dismiss, { once: true });
  window.setTimeout(dismiss, 12000);
  video.play().catch(dismiss);
})();
