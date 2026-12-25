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
    discord_username: '',
  };

  let discordAccounts = [];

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

      /* Ambient overlay (Immersive mode) — pure alpha gradient, zero mix-blend-mode GPU readback */
      #dzrpc-ambient-overlay {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 9990;
        opacity: 0;
        transition: opacity 0.6s ease;
        background:
          radial-gradient(ellipse 75% 55% at 15% 10%, rgba(var(--dzrpc-accent-rgb), 0.16), transparent 65%),
          radial-gradient(ellipse 65% 60% at 88% 85%, rgba(var(--dzrpc-secondary-rgb), 0.18), transparent 70%),
          radial-gradient(ellipse 90% 45% at 50% 100%, rgba(var(--dzrpc-ambient-rgb), 0.24), transparent 75%);
      }

      html[data-dzrpc-theme="immersive"] #dzrpc-ambient-overlay {
        opacity: var(--dzrpc-intensity);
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
      html[data-dzrpc-theme="immersive"] [data-testid="miniplayer_container"] .slider-track-input::-webkit-slider-thumb {
        background-color: var(--dzrpc-accent) !important;
      }

      /* Catch-all for hardcoded Deezer purple SVG fills/strokes */
      html[data-dzrpc-theme="subtle"] svg [fill="#A238FF"],
      html[data-dzrpc-theme="subtle"] svg [fill="#a238ff"],
      html[data-dzrpc-theme="subtle"] svg [fill="#AD47FF"],
      html[data-dzrpc-theme="subtle"] svg [fill="#ad47ff"],
      html[data-dzrpc-theme="immersive"] svg [fill="#A238FF"],
      html[data-dzrpc-theme="immersive"] svg [fill="#a238ff"],
      html[data-dzrpc-theme="immersive"] svg [fill="#AD47FF"],
      html[data-dzrpc-theme="immersive"] svg [fill="#ad47ff"] {
        fill: var(--dzrpc-accent) !important;
      }
      html[data-dzrpc-theme="subtle"] svg [stroke="#A238FF"],
      html[data-dzrpc-theme="subtle"] svg [stroke="#a238ff"],
      html[data-dzrpc-theme="immersive"] svg [stroke="#A238FF"],
      html[data-dzrpc-theme="immersive"] svg [stroke="#a238ff"] {
        stroke: var(--dzrpc-accent) !important;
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

      /* Gear button — blends into Deezer native icon buttons */
      #dzrpc-settings-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        border-radius: 9999px;
        border: none;
        background: transparent;
        color: #c7c7d1;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease;
        flex-shrink: 0;
      }
      #dzrpc-settings-btn:hover {
        background: rgba(255, 255, 255, 0.1);
        color: #ffffff;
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
        background: rgba(18, 18, 22, 0.85);
      }

      /* Settings Drawer — Deezer Tempo native aesthetic */
      #dzrpc-drawer-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.6);
        z-index: 99998;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease;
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
        width: 340px;
        max-width: 92vw;
        background: #121216;
        color: #ffffff;
        border-left: 1px solid rgba(255, 255, 255, 0.08);
        z-index: 99999;
        transform: translateX(100%);
        transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
        font-family: "Deezer", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        display: flex;
        flex-direction: column;
      }
      #dzrpc-drawer.open {
        transform: translateX(0);
      }

      .dzrpc-accent-bar {
        height: 2px;
        width: 100%;
        background: linear-gradient(90deg, var(--dzrpc-accent), rgba(var(--dzrpc-secondary-rgb), 0.6));
        transition: background 0.6s ease;
      }

      .dzrpc-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 20px 24px 16px;
      }
      .dzrpc-header h2 {
        margin: 0;
        font-size: 20px;
        font-weight: 800;
        letter-spacing: -0.025em;
        color: #ffffff;
      }
      .dzrpc-close {
        width: 34px;
        height: 34px;
        border-radius: 9999px;
        border: none;
        background: transparent;
        color: #a2a2ad;
        font-size: 22px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.15s ease, color 0.15s ease;
      }
      .dzrpc-close:hover {
        background: rgba(255, 255, 255, 0.09);
        color: #ffffff;
      }

      .dzrpc-body {
        padding: 4px 24px 24px;
        overflow-y: auto;
        flex: 1;
        display: flex;
        flex-direction: column;
      }

      .dzrpc-group {
        padding: 18px 0;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .dzrpc-group:first-child {
        border-top: none;
        padding-top: 8px;
      }
      .dzrpc-group-title {
        font-size: 13px;
        font-weight: 700;
        color: #a2a2ad;
        margin: 0;
      }

      .dzrpc-pills {
        display: flex;
        gap: 8px;
      }
      .dzrpc-pills button {
        flex: 1;
        padding: 8px 10px;
        border-radius: 9999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: transparent;
        color: #d1d1db;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .dzrpc-pills button:hover {
        border-color: rgba(255, 255, 255, 0.32);
        color: #ffffff;
      }
      .dzrpc-pills button.active {
        background: var(--dzrpc-accent);
        border-color: var(--dzrpc-accent);
        color: #ffffff;
      }

      .dzrpc-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
      }
      .dzrpc-row label {
        font-size: 14px;
        font-weight: 500;
        color: #f0f0f5;
        cursor: pointer;
      }
      .dzrpc-val {
        font-size: 13px;
        color: #a2a2ad;
        font-variant-numeric: tabular-nums;
      }
      .dzrpc-range {
        width: 100%;
        height: 4px;
        accent-color: var(--dzrpc-accent);
        cursor: pointer;
      }
      .dzrpc-range:disabled {
        opacity: 0.35;
        cursor: not-allowed;
      }
      .dzrpc-select {
        width: 100%;
        padding: 10px 14px;
        border-radius: 9999px;
        background: #1e1e24;
        color: #ffffff;
        border: 1px solid rgba(255, 255, 255, 0.1);
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        outline: none;
      }
      .dzrpc-select:focus {
        border-color: var(--dzrpc-accent);
      }
      .dzrpc-toggle {
        width: 40px;
        height: 22px;
        appearance: none;
        -webkit-appearance: none;
        background: #32323c;
        border-radius: 9999px;
        position: relative;
        cursor: pointer;
        transition: background 0.18s ease;
        flex-shrink: 0;
      }
      .dzrpc-toggle::after {
        content: '';
        position: absolute;
        top: 3px;
        left: 3px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #ffffff;
        transition: transform 0.18s ease;
      }
      .dzrpc-toggle:checked {
        background: var(--dzrpc-accent);
      }
      .dzrpc-toggle:checked::after {
        transform: translateX(18px);
      }
      .dzrpc-footer {
        padding: 14px 24px;
        border-top: 1px solid rgba(255, 255, 255, 0.06);
        font-size: 12px;
        color: #72727e;
        display: flex;
        justify-content: space-between;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // =========================================================================
  // 2b. Automatic Deezer Purple Token Scanner & Full-App Recolor Engine
  // =========================================================================
  // Discovers all Deezer CSS custom properties (Tempo / Chakra UI) that resolve
  // to Deezer's purple hue (#A238FF family) and dynamically rebinds them to the
  // current album palette — restoring originals cleanly when theme is "off".
  const discoveredPurpleVars = new Map(); // varName -> { lum, alpha }
  let lastScannedSheetCount = 0;

  function parseCssColor(str) {
    if (!str) return null;
    str = str.trim();
    let m = str.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (m) {
      let hex = m[1];
      if (hex.length === 3) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    m = str.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
    if (m) {
      let a = 1;
      if (m[4] !== undefined) {
        a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      }
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
    }
    return null;
  }

  function rgbToHslJs(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0)
          : max === g ? (b - r) / d + 2
          : (r - g) / d + 4;
    return [h * 60, s, l];
  }

  function hslToRgbaCss(hDeg, s, l, a) {
    const h = ((hDeg % 360) + 360) % 360 / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const r = Math.round(hue2rgb(h + 1 / 3) * 255);
    const g = Math.round(hue2rgb(h) * 255);
    const b = Math.round(hue2rgb(h - 1 / 3) * 255);
    return a < 0.999 ? `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})` : `rgb(${r}, ${g}, ${b})`;
  }

  function isDeezerPurple(c) {
    if (!c || c.a <= 0.02) return false;
    const [h, s, l] = rgbToHslJs(c.r, c.g, c.b);
    // Deezer brand purple sits around 262-290 deg, high saturation
    return h >= 252 && h <= 302 && s >= 0.38 && l >= 0.14 && l <= 0.88;
  }

  function scanDeezerPurpleTokens() {
    const seenNames = new Set();
    const collectFromRules = (rules) => {
      if (!rules) return;
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (rule.style) {
          for (let j = 0; j < rule.style.length; j++) {
            const prop = rule.style[j];
            if (prop.startsWith('--') && !prop.startsWith('--dzrpc-')) {
              seenNames.add(prop);
            }
          }
        }
        if (rule.cssRules) collectFromRules(rule.cssRules);
      }
    };

    for (let i = 0; i < document.styleSheets.length; i++) {
      try {
        collectFromRules(document.styleSheets[i].cssRules);
      } catch (_) {}
    }

    const targets = [document.documentElement, document.body].filter(Boolean);
    const themeHost = document.querySelector('[data-theme], #dzr-app');
    if (themeHost) targets.push(themeHost);

    for (const el of targets) {
      const cs = getComputedStyle(el);
      seenNames.forEach((name) => {
        if (discoveredPurpleVars.has(name)) return;
        const val = cs.getPropertyValue(name);
        const parsed = parseCssColor(val);
        if (isDeezerPurple(parsed)) {
          const [, , lum] = rgbToHslJs(parsed.r, parsed.g, parsed.b);
          discoveredPurpleVars.set(name, { lum, alpha: parsed.a });
        }
      });
    }

    lastScannedSheetCount = document.styleSheets.length;
  }

  let lastAppliedTokenSignature = '';

  function applyPurpleTokenOverrides(mode) {
    const prevSize = discoveredPurpleVars.size;
    if (document.styleSheets.length !== lastScannedSheetCount) {
      scanDeezerPurpleTokens();
    }

    const [ar, ag, ab] = currentPalette.accentRgb || [162, 56, 255];
    const sig = `${mode}|${ar},${ag},${ab}|${discoveredPurpleVars.size}`;
    if (sig === lastAppliedTokenSignature && discoveredPurpleVars.size === prevSize) {
      return; // Nothing changed — avoid CSSOM invalidation & Blink style recalc
    }
    lastAppliedTokenSignature = sig;

    let styleEl = document.getElementById('dzrpc-token-overrides');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'dzrpc-token-overrides';
      (document.head || document.documentElement).appendChild(styleEl);
    }

    if (mode === 'off' || discoveredPurpleVars.size === 0) {
      if (styleEl.textContent !== '') styleEl.textContent = '';
      return;
    }

    const [h, s] = rgbToHslJs(ar, ag, ab);
    const lines = [];
    discoveredPurpleVars.forEach(({ lum, alpha }, varName) => {
      // Preserve each token's original brightness/alpha (hover, pressed, subtle bg, text)
      const mapped = hslToRgbaCss(h, Math.max(0.45, Math.min(0.92, s)), lum, alpha);
      lines.push(`  ${varName}: ${mapped} !important;`);
    });

    // Apply on :root, body, [data-theme], and #dzr-app so scoped Chakra/Tempo theme containers inherit it everywhere
    styleEl.textContent = `:root, body, [data-theme], #dzr-app {\n${lines.join('\n')}\n}`;
  }

  let lastAppliedThemeSignature = '';

  function applyThemeToDom() {
    ensureStyles();
    const mode = currentConfig.dynamic_theme_mode || 'subtle';
    const intensityNum = Math.max(20, Math.min(100, Number(currentConfig.theme_intensity || 65)));
    const themeSig = `${mode}|${intensityNum}|${currentPalette.accentHex}|${currentPalette.ambientHex}|${currentPalette.secondaryHex}`;

    if (themeSig !== lastAppliedThemeSignature) {
      lastAppliedThemeSignature = themeSig;
      const root = document.documentElement;
      const intensity = intensityNum / 100;

      root.setAttribute('data-dzrpc-theme', mode);
      root.style.setProperty('--dzrpc-accent', currentPalette.accentHex || '#a238ff');
      root.style.setProperty('--dzrpc-accent-rgb', (currentPalette.accentRgb || [162, 56, 255]).join(', '));
      root.style.setProperty('--dzrpc-ambient-rgb', (currentPalette.ambientRgb || [45, 22, 74]).join(', '));
      root.style.setProperty('--dzrpc-secondary-rgb', (currentPalette.secondaryRgb || [94, 43, 140]).join(', '));
      root.style.setProperty('--dzrpc-intensity', intensity.toFixed(2));
    }

    applyPurpleTokenOverrides(mode);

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
      <div class="dzrpc-accent-bar"></div>
      <div class="dzrpc-header">
        <h2>Paramètres</h2>
        <button class="dzrpc-close" id="dzrpc-close-btn" aria-label="Fermer">&times;</button>
      </div>
      <div class="dzrpc-body">
        <div class="dzrpc-group">
          <p class="dzrpc-group-title">Thème dynamique</p>
          <div class="dzrpc-pills" role="radiogroup" aria-label="Mode du thème dynamique">
            <button type="button" data-mode="off">Désactivé</button>
            <button type="button" data-mode="subtle">Subtil</button>
            <button type="button" data-mode="immersive">Immersif</button>
          </div>
          <div>
            <div class="dzrpc-row" style="margin-bottom:8px;">
              <label for="dzrpc-intensity-range">Intensité</label>
              <span id="dzrpc-intensity-val" class="dzrpc-val">65%</span>
            </div>
            <input id="dzrpc-intensity-range" class="dzrpc-range" type="range" min="20" max="100" step="5" value="65" />
          </div>
        </div>

        <div class="dzrpc-group">
          <p class="dzrpc-group-title">Discord</p>
          <select id="dzrpc-account-select" class="dzrpc-select" aria-label="Compte Discord cible">
            <option value="">Compte : Auto (premier détecté)</option>
          </select>
          <select id="dzrpc-status-select" class="dzrpc-select" aria-label="Nom affiché dans Discord">
            <option value="app_name">Statut : Deezer</option>
            <option value="song_title">Statut : Titre du morceau</option>
            <option value="artists_song">Statut : Artistes</option>
            <option value="artists_and_title">Statut : Artistes - Titre</option>
            <option value="title_and_artists">Statut : Titre - Artistes</option>
          </select>
        </div>

        <div class="dzrpc-group">
          <p class="dzrpc-group-title">Application</p>
          <div class="dzrpc-row">
            <label for="dzrpc-autostart-chk">Lancer avec Windows</label>
            <input id="dzrpc-autostart-chk" class="dzrpc-toggle" type="checkbox" />
          </div>
          <div class="dzrpc-row">
            <label for="dzrpc-closetray-chk">Quitter à la fermeture</label>
            <input id="dzrpc-closetray-chk" class="dzrpc-toggle" type="checkbox" />
          </div>
        </div>
      </div>
      <div class="dzrpc-footer">
        <span>Deezer Discord RPC</span>
        <span>v1.6.7</span>
      </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);

    drawer.querySelector('#dzrpc-close-btn').addEventListener('click', closeSettingsDrawer);

    drawer.querySelectorAll('.dzrpc-pills button').forEach((btn) => {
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

    const accountSel = drawer.querySelector('#dzrpc-account-select');
    accountSel.addEventListener('change', () => {
      currentConfig.discord_username = accountSel.value;
      postToRust('update_config', { discordUsername: accountSel.value });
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

    const mode = currentConfig.dynamic_theme_mode || 'subtle';
    drawer.querySelectorAll('.dzrpc-pills button').forEach((btn) => {
      const active = btn.getAttribute('data-mode') === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    const intensity = Number(currentConfig.theme_intensity || 65);
    const range = drawer.querySelector('#dzrpc-intensity-range');
    const valEl = drawer.querySelector('#dzrpc-intensity-val');
    if (range) {
      range.value = String(intensity);
      range.disabled = mode === 'off';
    }
    if (valEl) valEl.textContent = `${intensity}%`;

    const accountSel = drawer.querySelector('#dzrpc-account-select');
    if (accountSel) {
      const target = currentConfig.discord_username || '';
      const opts = ['<option value="">Compte : Auto (premier détecté)</option>'];
      let targetInList = target === '';
      for (const acc of discordAccounts) {
        if (acc.username.toLowerCase() === target.toLowerCase()) targetInList = true;
        const label = acc.globalName && acc.globalName !== acc.username
          ? `${acc.globalName} (@${acc.username})`
          : `@${acc.username}`;
        opts.push(`<option value="${acc.username}">Compte : ${label}</option>`);
      }
      if (!targetInList) {
        opts.push(`<option value="${target}">Compte : @${target} (hors ligne)</option>`);
      }
      accountSel.innerHTML = opts.join('');
      accountSel.value = target;
    }

    const statusSel = drawer.querySelector('#dzrpc-status-select');
    if (statusSel) statusSel.value = currentConfig.status_name || 'app_name';

    const autoChk = drawer.querySelector('#dzrpc-autostart-chk');
    if (autoChk) autoChk.checked = !!currentConfig.launch_at_startup;

    const closeChk = drawer.querySelector('#dzrpc-closetray-chk');
    if (closeChk) closeChk.checked = !!currentConfig.dont_close_to_tray;
  }

  function openSettingsDrawer() {
    ensureDrawerDom();
    postToRust('refresh_accounts', {});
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
  window.__deezerRpcSyncAccounts = function (accs) {
    if (!Array.isArray(accs)) return;
    discordAccounts = accs;
    syncDrawerUi();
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
  let lastActivitySig = '';
  let lastControlsSig = '';

  function pushActivity(timeChanged) {
    if (timeChanged) pendingTimeChanged = true;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const tc = pendingTimeChanged;
      pendingTimeChanged = false;
      const data = collectActivity();
      if (!data) return;
      const sig = `${data.playing}|${data.trackId}|${data.trackName}|${data.songTime}|${data.coverUrl}`;
      if (!tc && sig === lastActivitySig) return;
      lastActivitySig = sig;
      data.timeChanged = tc;
      postToRust('activity', data);
    }, 300);
  }

  function pushPlayerControls() {
    const controls = collectPlayerControls();
    if (!controls) return;
    const sig = `${controls.playing}|${controls.hasPrevious}|${controls.hasNext}|${controls.shuffle}|${controls.canShuffle}|${controls.repeat}|${controls.canRepeat}`;
    if (sig === lastControlsSig) return;
    lastControlsSig = sig;
    postToRust('controls', controls);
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
    try { applyThemeToDom(); } catch (_) {}
    try { injectNavAndSettingsButton(); } catch (_) {}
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

  // Lightweight fallback poll every 3s (MutationObservers handle instant updates; caches avoid redundant IPC/CSS work)
  setInterval(() => {
    if (!location.hostname.endsWith('deezer.com')) return;
    tryHookPlayer();
    if (hooked) {
      pushActivity(false);
      pushPlayerControls();
    }
  }, 3000);
})();
