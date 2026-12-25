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

  function injectNavButtons() {
    if (document.getElementById('dzrpc-nav-container')) return;
    const chakraStack = document.querySelector('#dzr-app > .naboo > div[class*="css-"] > div[class*="css-"] a.chakra-link');
    if (!chakraStack) return;
    const navContainer = document.createElement('div');
    navContainer.id = 'dzrpc-nav-container';
    navContainer.style.display = 'flex';
    navContainer.style.justifyContent = 'space-around';
    navContainer.style.gap = '12px';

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
    chakraStack.replaceWith(navContainer);
  }

  let hooked = false;
  function tryHookPlayer() {
    if (!location.hostname.endsWith('deezer.com')) return;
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

    injectNavButtons();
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
