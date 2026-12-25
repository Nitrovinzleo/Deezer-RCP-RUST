(function () {
  if (window.__deezerRpcInjected) return;
  window.__deezerRpcInjected = true;

  // 1. Ad-blocker & telemetry blocker (blocks deezer.adConfig, Google Analytics, Sentry)
  const isBlockedUrl = (url) => {
    if (typeof url !== 'string') return false;
    return (
      url.includes('gw-light.php?method=deezer.adConfig') ||
      url.includes('google-analytics.com') ||
      url.includes('googletagmanager.com') ||
      url.includes('doubleclick.net') ||
      url.includes('sentry.io')
    );
  };

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input?.url;
      if (isBlockedUrl(url)) {
        return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return origFetch.apply(this, arguments);
    };
  }

  const origXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__blocked = isBlockedUrl(url);
    return origXhrOpen.apply(this, arguments);
  };
  const origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (this.__blocked) {
      Object.defineProperty(this, 'readyState', { value: 4 });
      Object.defineProperty(this, 'status', { value: 200 });
      Object.defineProperty(this, 'responseText', { value: '{}' });
      if (typeof this.onreadystatechange === 'function') this.onreadystatechange();
      if (typeof this.onload === 'function') this.onload();
      return;
    }
    return origXhrSend.apply(this, arguments);
  };

  // Helper to send structured messages to Rust via wry IPC
  function postToRust(type, payload) {
    try {
      if (window.ipc && typeof window.ipc.postMessage === 'function') {
        window.ipc.postMessage(JSON.stringify({ type, payload }));
      }
    } catch (_) {}
  }

  // =========================================================================
  // 2. Dynamic Album Theme + Integrated Settings Drawer
  // =========================================================================
  let currentConfig = {
    dynamic_theme_mode: 'subtle',
    theme_intensity: 65,
    status_name: 'app_name',
    dont_close_to_tray: false,
    launch_at_startup: true,
  };

  let currentPalette = {
    accentRgb: [162, 56, 255],
    ambientRgb: [45, 22, 74],
    secondaryRgb: [94, 43, 140],
    accentHex: '#a238ff',
    ambientHex: '#2d164a',
    secondaryHex: '#5e2b8c',
  };

  function ensureStyles() {
    if (document.getElementById('dzrpc-theme-styles')) return;
    const style = document.createElement('style');
    style.id = 'dzrpc-theme-styles';
    style.textContent = `
      :root {
        --dzrpc-accent: #a238ff;
        --dzrpc-accent-rgb: 162, 56, 255;
        --dzrpc-ambient-rgb: 45, 22, 74;
        --dzrpc-secondary-rgb: 94, 43, 140;
        --dzrpc-intensity: 0.65;
      }

      /* Ambient overlay (Immersive mode) */
      #dzrpc-ambient-overlay {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 1;
        opacity: 0;
        transition: opacity 0.7s ease, background 0.8s ease;
        background:
          radial-gradient(ellipse 75% 55% at 15% 10%, rgba(var(--dzrpc-accent-rgb), 0.32), transparent 65%),
          radial-gradient(ellipse 65% 60% at 88% 85%, rgba(var(--dzrpc-secondary-rgb), 0.36), transparent 70%),
          radial-gradient(ellipse 90% 45% at 50% 100%, rgba(var(--dzrpc-ambient-rgb), 0.55), transparent 75%);
        mix-blend-mode: screen;
      }

      html[data-dzrpc-theme="immersive"] #dzrpc-ambient-overlay {
        opacity: calc(var(--dzrpc-intensity) * 0.72);
      }

      /* Subtle & Immersive: Player bar, progress slider, active accents */
      html[data-dzrpc-theme="subtle"] [data-testid="miniplayer_container"],
      html[data-dzrpc-theme="immersive"] [data-testid="miniplayer_container"],
      html[data-dzrpc-theme="subtle"] #page_player,
      html[data-dzrpc-theme="immersive"] #page_player {
        background: linear-gradient(
          90deg,
          rgba(var(--dzrpc-ambient-rgb), calc(var(--dzrpc-intensity) * 0.75)) 0%,
          rgba(18, 18, 22, 0.92) 55%,
          rgba(var(--dzrpc-secondary-rgb), calc(var(--dzrpc-intensity) * 0.45)) 100%
        ) !important;
        border-top: 1px solid rgba(var(--dzrpc-accent-rgb), 0.45) !important;
        box-shadow: 0 -4px 24px rgba(var(--dzrpc-accent-rgb), calc(var(--dzrpc-intensity) * 0.22)) !important;
        transition: background 0.7s ease, border-color 0.7s ease, box-shadow 0.7s ease !important;
      }

      html[data-dzrpc-theme="subtle"] [data-testid="miniplayer_container"] .slider-track-active,
      html[data-dzrpc-theme="immersive"] [data-testid="miniplayer_container"] .slider-track-active,
      html[data-dzrpc-theme="subtle"] [data-testid="miniplayer_container"] .slider-track-input::-webkit-slider-thumb,
      html[data-dzrpc-theme="immersive"] [data-dzrpc-theme="immersive"] .slider-track-active {
        background-color: var(--dzrpc-accent) !important;
      }

      html[data-dzrpc-theme="subtle"] [data-testid="miniplayer_container"] [role="slider"],
      html[data-dzrpc-theme="immersive"] [data-testid="miniplayer_container"] [role="slider"] {
        accent-color: var(--dzrpc-accent) !important;
      }

      html[data-dzrpc-theme="immersive"] #page_sidebar,
      html[data-dzrpc-theme="immersive"] nav[aria-label] {
        background: linear-gradient(
          180deg,
          rgba(var(--dzrpc-ambient-rgb), calc(var(--dzrpc-intensity) * 0.48)) 0%,
          rgba(16, 16, 20, 0.94) 100%
        ) !important;
        transition: background 0.7s ease !important;
      }

      /* Scrollbar accent */
      html[data-dzrpc-theme="subtle"] ::-webkit-scrollbar-thumb,
      html[data-dzrpc-theme="immersive"] ::-webkit-scrollbar-thumb {
        background: rgba(var(--dzrpc-accent-rgb), 0.42);
        border-radius: 6px;
      }

      /* Gear button */
      #dzrpc-settings-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        border-radius: 10px;
        border: 1px solid rgba(var(--dzrpc-accent-rgb), 0.35);
        background: rgba(24, 24, 30, 0.85);
        color: #f4f4f6;
        cursor: pointer;
        transition: transform 0.2s ease, border-color 0.3s ease, background 0.2s ease;
        flex-shrink: 0;
      }
      #dzrpc-settings-btn:hover {
        background: rgba(var(--dzrpc-accent-rgb), 0.22);
        border-color: var(--dzrpc-accent);
      }
      #dzrpc-settings-btn:focus-visible {
        outline: 2px solid var(--dzrpc-accent);
        outline-offset: 2px;
      }
      #dzrpc-settings-btn.dzrpc-floating {
        position: fixed;
        top: 12px;
        right: 16px;
        z-index: 99990;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
      }

      /* Settings Drawer Backdrop & Panel */
      #dzrpc-drawer-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.55);
        backdrop-filter: blur(6px);
        z-index: 99998;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.22s ease;
      }
      #dzrpc-drawer-backdrop.open {
        opacity: 1;
        pointer-events: auto;
      }

      #dzrpc-drawer {
        position: fixed;
        top: 0;
        right: 0;
        bottom: 0;
        width: 360px;
        max-width: 92vw;
        background: #131318;
        color: #f4f4f6;
        border-left: 1px solid rgba(var(--dzrpc-accent-rgb), 0.32);
        box-shadow: -12px 0 40px rgba(0, 0, 0, 0.65);
        z-index: 99999;
        transform: translateX(100%);
        transition: transform 0.26s cubic-bezier(0.16, 1, 0.3, 1);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        display: flex;
        flex-direction: column;
      }
      #dzrpc-drawer.open {
        transform: translateX(0);
      }

      .dzrpc-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 18px 20px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      .dzrpc-header h2 {
        margin: 0;
        font-size: 16px;
        font-weight: 700;
        letter-spacing: -0.01em;
      }
      .dzrpc-badge {
        font-size: 11px;
        font-weight: 600;
        padding: 2px 8px;
        border-radius: 999px;
        background: rgba(var(--dzrpc-accent-rgb), 0.2);
        color: #fff;
        border: 1px solid rgba(var(--dzrpc-accent-rgb), 0.45);
        margin-left: 8px;
      }
      .dzrpc-close {
        width: 36px;
        height: 36px;
        border-radius: 8px;
        border: none;
        background: transparent;
        color: #c8c8d4;
        font-size: 20px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .dzrpc-close:hover {
        background: rgba(255, 255, 255, 0.08);
        color: #fff;
      }

      .dzrpc-body {
        padding: 18px 20px;
        overflow-y: auto;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 20px;
      }

      .dzrpc-section {
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.07);
        border-radius: 12px;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .dzrpc-section-title {
        font-size: 12px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: #b0b0c0;
        margin: 0;
      }

      .dzrpc-swatches {
        display: flex;
        gap: 10px;
      }
      .dzrpc-swatch {
        flex: 1;
        border-radius: 8px;
        padding: 8px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .dzrpc-swatch-dot {
        height: 22px;
        border-radius: 6px;
        transition: background-color 0.5s ease;
      }
      .dzrpc-swatch-label {
        font-size: 11px;
        color: #c8c8d4;
      }

      .dzrpc-seg {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
        background: rgba(0, 0, 0, 0.35);
        padding: 4px;
        border-radius: 10px;
      }
      .dzrpc-seg button {
        padding: 9px 6px;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: #c8c8d4;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.2s ease, color 0.2s ease;
      }
      .dzrpc-seg button.active {
        background: var(--dzrpc-accent);
        color: #ffffff;
        box-shadow: 0 2px 10px rgba(var(--dzrpc-accent-rgb), 0.35);
      }

      .dzrpc-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .dzrpc-row label {
        font-size: 13px;
        color: #e6e6ee;
        cursor: pointer;
      }
      .dzrpc-range {
        width: 100%;
        accent-color: var(--dzrpc-accent);
        cursor: pointer;
      }
      .dzrpc-select {
        width: 100%;
        padding: 9px 10px;
        border-radius: 8px;
        background: #1c1c24;
        color: #f4f4f6;
        border: 1px solid rgba(255, 255, 255, 0.14);
        font-size: 13px;
      }
      .dzrpc-toggle {
        width: 42px;
        height: 24px;
        appearance: none;
        -webkit-appearance: none;
        background: #2e2e3a;
        border-radius: 999px;
        position: relative;
        cursor: pointer;
        transition: background 0.2s ease;
        flex-shrink: 0;
      }
      .dzrpc-toggle::after {
        content: '';
        position: absolute;
        top: 3px;
        left: 3px;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background: #fff;
        transition: transform 0.2s ease;
      }
      .dzrpc-toggle:checked {
        background: var(--dzrpc-accent);
      }
      .dzrpc-toggle:checked::after {
        transform: translateX(18px);
      }
      .dzrpc-hint {
        font-size: 12px;
        color: #9e9eb0;
        margin: 0;
        line-height: 1.45;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function applyThemeToDom() {
    ensureStyles();
    const root = document.documentElement;
    const mode = currentConfig.dynamic_theme_mode || 'subtle';
    const intensity = Math.max(20, Math.min(100, Number(currentConfig.theme_intensity || 65))) / 100;

    root.setAttribute('data-dzrpc-theme', mode);
    root.style.setProperty('--dzrpc-accent', currentPalette.accentHex || '#a238ff');
    root.style.setProperty('--dzrpc-accent-rgb', (currentPalette.accentRgb || [162, 56, 255]).join(', '));
    root.style.setProperty('--dzrpc-ambient-rgb', (currentPalette.ambientRgb || [45, 22, 74]).join(', '));
    root.style.setProperty('--dzrpc-secondary-rgb', (currentPalette.secondaryRgb || [94, 43, 140]).join(', '));
    root.style.setProperty('--dzrpc-intensity', intensity.toFixed(2));

    if (!document.getElementById('dzrpc-ambient-overlay') && document.body) {
      const overlay = document.createElement('div');
      overlay.id = 'dzrpc-ambient-overlay';
      document.body.appendChild(overlay);
    }

    syncDrawerUi();
  }

  function ensureDrawerDom() {
    if (!document.body || document.getElementById('dzrpc-drawer')) return;
    ensureStyles();

    const backdrop = document.createElement('div');
    backdrop.id = 'dzrpc-drawer-backdrop';
    backdrop.addEventListener('click', closeSettingsDrawer);

    const drawer = document.createElement('aside');
    drawer.id = 'dzrpc-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Paramètres Deezer Discord RPC');
    drawer.innerHTML = `
      <div class="dzrpc-header">
        <div style="display:flex;align-items:center;">
          <h2>Paramètres</h2>
          <span class="dzrpc-badge">Rust v1.6</span>
        </div>
        <button class="dzrpc-close" id="dzrpc-close-btn" aria-label="Fermer les paramètres">&times;</button>
      </div>
      <div class="dzrpc-body">
        <section class="dzrpc-section">
          <h3 class="dzrpc-section-title">Thème dynamique (pochette)</h3>
          <div class="dzrpc-seg" role="radiogroup" aria-label="Mode du thème dynamique">
            <button type="button" data-mode="off">Désactivé</button>
            <button type="button" data-mode="subtle">Subtil</button>
            <button type="button" data-mode="immersive">Immersif</button>
          </div>
          <div>
            <div class="dzrpc-row" style="margin-bottom:6px;">
              <label for="dzrpc-intensity-range">Intensité des couleurs</label>
              <span id="dzrpc-intensity-val" style="font-size:12px;color:#c8c8d4;font-weight:600;">65%</span>
            </div>
            <input id="dzrpc-intensity-range" class="dzrpc-range" type="range" min="20" max="100" step="5" value="65" />
          </div>
          <div class="dzrpc-swatches">
            <div class="dzrpc-swatch">
              <div class="dzrpc-swatch-dot" id="dzrpc-sw-accent"></div>
              <span class="dzrpc-swatch-label" id="dzrpc-sw-accent-txt">Accent</span>
            </div>
            <div class="dzrpc-swatch">
              <div class="dzrpc-swatch-dot" id="dzrpc-sw-ambient"></div>
              <span class="dzrpc-swatch-label" id="dzrpc-sw-ambient-txt">Ambiant</span>
            </div>
            <div class="dzrpc-swatch">
              <div class="dzrpc-swatch-dot" id="dzrpc-sw-secondary"></div>
              <span class="dzrpc-swatch-label" id="dzrpc-sw-secondary-txt">Secondaire</span>
            </div>
          </div>
          <p class="dzrpc-hint">Les couleurs s'adaptent automatiquement à la pochette du titre en cours.</p>
        </section>

        <section class="dzrpc-section">
          <h3 class="dzrpc-section-title">Discord Rich Presence</h3>
          <label for="dzrpc-status-select" style="font-size:13px;color:#e6e6ee;">Nom affiché dans le statut</label>
          <select id="dzrpc-status-select" class="dzrpc-select">
            <option value="app_name">Deezer</option>
            <option value="song_title">Titre du morceau</option>
            <option value="artists_song">Artistes</option>
            <option value="artists_and_title">Artistes - Titre</option>
            <option value="title_and_artists">Titre - Artistes</option>
          </select>
        </section>

        <section class="dzrpc-section">
          <h3 class="dzrpc-section-title">Application</h3>
          <div class="dzrpc-row">
            <label for="dzrpc-autostart-chk">Lancer au démarrage de Windows</label>
            <input id="dzrpc-autostart-chk" class="dzrpc-toggle" type="checkbox" />
          </div>
          <div class="dzrpc-row">
            <label for="dzrpc-closetray-chk">Quitter au lieu de réduire dans le Tray</label>
            <input id="dzrpc-closetray-chk" class="dzrpc-toggle" type="checkbox" />
          </div>
        </section>
      </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);

    drawer.querySelector('#dzrpc-close-btn').addEventListener('click', closeSettingsDrawer);

    drawer.querySelectorAll('.dzrpc-seg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        currentConfig.dynamic_theme_mode = mode;
        applyThemeToDom();
        postToRust('update_config', { dynamicThemeMode: mode });
      });
    });

    const range = drawer.querySelector('#dzrpc-intensity-range');
    range.addEventListener('input', () => {
      const val = Number(range.value);
      currentConfig.theme_intensity = val;
      applyThemeToDom();
    });
    range.addEventListener('change', () => {
      postToRust('update_config', { themeIntensity: Number(range.value) });
    });

    const statusSel = drawer.querySelector('#dzrpc-status-select');
    statusSel.addEventListener('change', () => {
      currentConfig.status_name = statusSel.value;
      postToRust('update_config', { statusName: statusSel.value });
    });

    const autoChk = drawer.querySelector('#dzrpc-autostart-chk');
    autoChk.addEventListener('change', () => {
      currentConfig.launch_at_startup = autoChk.checked;
      postToRust('update_config', { launchAtStartup: autoChk.checked });
    });

    const closeChk = drawer.querySelector('#dzrpc-closetray-chk');
    closeChk.addEventListener('change', () => {
      currentConfig.dont_close_to_tray = closeChk.checked;
      postToRust('update_config', { dontCloseToTray: closeChk.checked });
    });

    syncDrawerUi();
  }

  function syncDrawerUi() {
    const drawer = document.getElementById('dzrpc-drawer');
    if (!drawer) return;

    drawer.querySelectorAll('.dzrpc-seg button').forEach((btn) => {
      const active = btn.getAttribute('data-mode') === (currentConfig.dynamic_theme_mode || 'subtle');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    const intensity = Number(currentConfig.theme_intensity || 65);
    const range = drawer.querySelector('#dzrpc-intensity-range');
    const valEl = drawer.querySelector('#dzrpc-intensity-val');
    if (range) range.value = String(intensity);
    if (valEl) valEl.textContent = `${intensity}%`;

    const swA = drawer.querySelector('#dzrpc-sw-accent');
    const swB = drawer.querySelector('#dzrpc-sw-ambient');
    const swC = drawer.querySelector('#dzrpc-sw-secondary');
    if (swA) swA.style.backgroundColor = currentPalette.accentHex || '#a238ff';
    if (swB) swB.style.backgroundColor = currentPalette.ambientHex || '#2d164a';
    if (swC) swC.style.backgroundColor = currentPalette.secondaryHex || '#5e2b8c';

    const statusSel = drawer.querySelector('#dzrpc-status-select');
    if (statusSel) statusSel.value = currentConfig.status_name || 'app_name';

    const autoChk = drawer.querySelector('#dzrpc-autostart-chk');
    if (autoChk) autoChk.checked = !!currentConfig.launch_at_startup;

    const closeChk = drawer.querySelector('#dzrpc-closetray-chk');
    if (closeChk) closeChk.checked = !!currentConfig.dont_close_to_tray;
  }

  function openSettingsDrawer() {
    ensureDrawerDom();
    syncDrawerUi();
    document.getElementById('dzrpc-drawer-backdrop')?.classList.add('open');
    document.getElementById('dzrpc-drawer')?.classList.add('open');
  }

  function closeSettingsDrawer() {
    document.getElementById('dzrpc-drawer-backdrop')?.classList.remove('open');
    document.getElementById('dzrpc-drawer')?.classList.remove('open');
  }

  window.__deezerRpcOpenSettings = openSettingsDrawer;
  window.__deezerRpcSyncConfig = function (cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    currentConfig = Object.assign({}, currentConfig, cfg);
    applyThemeToDom();
  };
  window.__deezerRpcApplyPalette = function (pal) {
    if (!pal || typeof pal !== 'object') return;
    currentPalette = Object.assign({}, currentPalette, pal);
    applyThemeToDom();
  };

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSettingsDrawer();
    if ((e.ctrlKey || e.metaKey) && e.key === ',') {
      e.preventDefault();
      openSettingsDrawer();
    }
  });

  // Expose helper for Rust to call player controls & immediately push refreshed state
  window.__deezerRpcControl = function (action, arg) {
    try {
      if (typeof dzPlayer === 'undefined') return;
      switch (action) {
        case 'prev': dzPlayer.control.prevSong(); break;
        case 'toggle': dzPlayer.control.togglePause(); break;
        case 'next': dzPlayer.control.nextSong(); break;
        case 'shuffle': dzPlayer.control.setShuffle(!!arg); break;
        case 'repeat': dzPlayer.control.setRepeat(Number(arg)); break;
      }
      setTimeout(() => {
        pushPlayerControls();
        pushActivity(false);
      }, 150);
    } catch (_) {}
  };

  function collectActivity() {
    if (typeof dzPlayer === 'undefined') return null;
    try {
      const currentSong = dzPlayer.getCurrentSong();
      const albumId = currentSong?.ALB_ID != null ? String(currentSong.ALB_ID) : '';
      const trackId = String(dzPlayer.getSongId() || dzPlayer.getRadioId() || '');
      const radioType = dzPlayer.getRadioType() || '';
      const playerType = dzPlayer.getPlayerType() || 'track';
      const mediaType = dzPlayer.getMediaType() || 'song';
      const isLivestreamRadio = playerType === 'radio' && radioType === 'livestream';
      const playerInfo = document.querySelector('[data-testid="miniplayer_container"] .marquee-content')?.textContent || '';

      const baseTitle = dzPlayer.getSongTitle() || '';
      const version = currentSong?.VERSION ? ' ' + currentSong.VERSION : '';
      const trackName = (baseTitle ? baseTitle + version : '') ||
        currentSong?.LIVESTREAM_TITLE || currentSong?.EPISODE_TITLE || playerInfo;

      const albumName = (!isLivestreamRadio ? dzPlayer.getAlbumTitle() : currentSong?.LIVESTREAM_TITLE) ||
        currentSong?.SHOW_NAME || playerInfo;

      const artists = currentSong?.ARTISTS?.map((a) => a.ART_NAME).join(', ') ||
        dzPlayer.getArtistName() || currentSong?.SHOW_NAME || playerInfo.split(' · ')?.[1] || '';

      const firstArtistId = currentSong?.ART_ID != null ? String(currentSong.ART_ID) : '';
      const playing = !!dzPlayer.isPlaying();
      const songTime = Math.floor((dzPlayer.getDuration() || 0) * 1000);
      const timeLeft = Math.floor((dzPlayer.getRemainingTime() || 0) * 1000);

      const cover = currentSong?.LIVESTREAM_IMAGE_MD5 || currentSong?.EPISODE_IMAGE_MD5 ||
        currentSong?.SHOW_ART_MD5 || dzPlayer.getCover() || '';
      let coverType = 'misc';
      if (mediaType === 'song') coverType = 'cover';
      if (mediaType === 'episode') coverType = 'talk';
      const coverUrl = cover ? `https://e-cdns-images.dzcdn.net/images/${coverType}/${cover}/256x256-000000-80-0-0.jpg` : '';

      return {
        albumId,
        trackId,
        mediaType,
        playerType,
        trackName,
        albumName,
        artists,
        playing,
        songTime,
        timeLeft,
        coverUrl,
        isLivestreamRadio,
        firstArtistId,
      };
    } catch (_) {
      return null;
    }
  }

  function collectPlayerControls() {
    if (typeof dzPlayer === 'undefined') return null;
    try {
      const isAllowed = (testId) => {
        const el = document.querySelector(`[data-testid^="${testId}"]`);
        return el ? el.disabled === false : false;
      };
      return {
        playing: !!dzPlayer.isPlaying(),
        hasPrevious: !!dzPlayer.getPrevSong(),
        hasNext: !!dzPlayer.getNextSong(),
        shuffle: !!dzPlayer.isShuffle(),
        canShuffle: isAllowed('shuffle_play_button_'),
        repeat: Number(dzPlayer.getRepeat() || 0),
        canRepeat: isAllowed('repeat_button_'),
      };
    } catch (_) {
      return null;
    }
  }

  let debounceTimer = null;
  let pendingTimeChanged = false;

  function pushActivity(timeChanged) {
    if (timeChanged) pendingTimeChanged = true;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const tc = pendingTimeChanged;
      pendingTimeChanged = false;
      const data = collectActivity();
      if (data) {
        data.timeChanged = tc;
        postToRust('activity', data);
      }
    }, 300);
  }

  function pushPlayerControls() {
    const controls = collectPlayerControls();
    if (controls) {
      postToRust('controls', controls);
    }
  }

  function createSettingsButton(floating) {
    const btn = document.createElement('button');
    btn.id = 'dzrpc-settings-btn';
    if (floating) btn.classList.add('dzrpc-floating');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Paramètres Deezer RPC');
    btn.title = 'Paramètres Deezer RPC (Ctrl+,)';
    btn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
    btn.addEventListener('click', openSettingsDrawer);
    return btn;
  }

  function injectNavAndSettingsButton() {
    if (!document.getElementById('dzrpc-nav-container')) {
      const chakraStack = document.querySelector('#dzr-app > .naboo > div[class*="css-"] > div[class*="css-"] a.chakra-link');
      if (chakraStack) {
        const navContainer = document.createElement('div');
        navContainer.id = 'dzrpc-nav-container';
        navContainer.style.display = 'flex';
        navContainer.style.alignItems = 'center';
        navContainer.style.justifyContent = 'space-around';
        navContainer.style.gap = '10px';

        const makeBtn = (label, onClick) => {
          const btn = document.createElement('button');
          btn.textContent = label;
          btn.style.background = 'transparent';
          btn.style.border = 'none';
          btn.style.color = 'inherit';
          btn.style.fontSize = '22px';
          btn.style.cursor = 'pointer';
          btn.style.opacity = '0.7';
          btn.addEventListener('click', onClick);
          return btn;
        };

        navContainer.appendChild(makeBtn('<', () => history.back()));
        navContainer.appendChild(makeBtn('>', () => history.forward()));
        navContainer.appendChild(createSettingsButton(false));
        chakraStack.replaceWith(navContainer);
      }
    }

    // Fallback: if Deezer's top-bar selector didn't match, mount a clean floating gear button
    if (!document.getElementById('dzrpc-settings-btn') && document.body) {
      document.body.appendChild(createSettingsButton(true));
    }
  }

  let hooked = false;
  function tryHookPlayer() {
    if (!location.hostname.endsWith('deezer.com')) return;
    applyThemeToDom();
    injectNavAndSettingsButton();
    if (hooked) return;
    const titleEl = document.querySelector('[data-testid="item_title"]');
    if (!titleEl) return;
    hooked = true;

    const slider = document.querySelector('[data-testid="miniplayer_container"] .slider');
    if (slider) {
      slider.addEventListener('click', () => pushActivity(true));
    }

    const trackTarget = document.querySelector('.marquee-content > [data-testid="item_title"]') || titleEl;
    if (trackTarget) {
      new MutationObserver(() => pushActivity(false)).observe(trackTarget, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    const playBtn = document.querySelector('.chakra-button__group > button[data-testid^="play_button_"]');
    if (playBtn) {
      new MutationObserver(() => {
        pushActivity(false);
        pushPlayerControls();
      }).observe(playBtn, { attributes: true, childList: false, subtree: false });
      playBtn.addEventListener('click', () => {
        pushActivity(false);
        pushPlayerControls();
      });
    }

    postToRust('ready', {});
    pushPlayerControls();
    pushActivity(false);
  }

  // Poll every 1.5s (keeps Discord synced even when Deezer re-renders DOM and detaches MutationObservers)
  setInterval(() => {
    if (!location.hostname.endsWith('deezer.com')) return;
    tryHookPlayer();
    if (hooked) {
      pushActivity(false);
      pushPlayerControls();
    }
  }, 1500);
})();
