(function () {
  if (window.__ytmdBridgeLoaded) return;
  window.__ytmdBridgeLoaded = true;

  const post = (kind, payload) => {
    try {
      if (window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage(JSON.stringify({ kind, payload }));
      }
    } catch (_) {}
  };

  const SEL = {
    next: [
      'ytmusic-player-bar .next-button',
      'ytmusic-player-bar tp-yt-paper-icon-button.next-button',
      'ytmusic-player-bar [aria-label="Next song"]',
      'ytmusic-player-bar [aria-label="Next"]'
    ],
    previous: [
      'ytmusic-player-bar .previous-button',
      'ytmusic-player-bar tp-yt-paper-icon-button.previous-button',
      'ytmusic-player-bar [aria-label="Previous song"]',
      'ytmusic-player-bar [aria-label="Previous"]'
    ],
    likeRenderer: [
      'ytmusic-player-bar ytmusic-like-button-renderer#like-button-renderer',
      'ytmusic-player-bar ytmusic-like-button-renderer',
      'ytmusic-like-button-renderer'
    ],
    likeButton: [
      'ytmusic-player-bar ytmusic-like-button-renderer #button-shape-like button',
      'ytmusic-player-bar ytmusic-like-button-renderer .like button',
      'ytmusic-player-bar ytmusic-like-button-renderer .like',
      'ytmusic-player-bar [aria-label="Like"]',
      'ytmusic-player-bar [aria-label="Unlike"]'
    ],
    dislikeButton: [
      'ytmusic-player-bar ytmusic-like-button-renderer #button-shape-dislike button',
      'ytmusic-player-bar ytmusic-like-button-renderer .dislike button',
      'ytmusic-player-bar ytmusic-like-button-renderer .dislike',
      'ytmusic-player-bar [aria-label="Dislike"]',
      'ytmusic-player-bar [aria-label="Remove dislike"]'
    ],
    shuffle: [
      'ytmusic-player-bar tp-yt-paper-icon-button.shuffle',
      'ytmusic-player-bar .shuffle',
      'ytmusic-player-bar [aria-label="Shuffle"]'
    ],
    repeat: [
      'ytmusic-player-bar tp-yt-paper-icon-button.repeat',
      'ytmusic-player-bar .repeat',
      'ytmusic-player-bar [aria-label^="Repeat"]'
    ],
    slider: ['ytmusic-player-bar #volume-slider', 'ytmusic-player-bar tp-yt-paper-slider.volume-slider'],
    title: ['ytmusic-player-bar .title', 'ytmusic-player-bar yt-formatted-string.title'],
    byline: ['ytmusic-player-bar .byline', 'ytmusic-player-bar yt-formatted-string.byline'],
    art: ['ytmusic-player-bar img.image', '#song-image img', 'ytmusic-player-bar #thumbnail img']
  };

  const q = (selectors) => {
    for (const s of selectors) {
      try {
        const el = document.querySelector(s);
        if (el) return el;
      } catch (_) {}
    }
    return null;
  };

  const clickFirst = (selectors) => {
    const el = q(selectors);
    if (!el) return false;
    el.click();
    return true;
  };

  const clamp = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.min(100, Math.max(0, Math.round(v)));
  };

  const getPlayer = () => {
    const p = document.getElementById('movie_player');
    return p && typeof p.getVolume === 'function' ? p : null;
  };

  const getVideo = () =>
    document.querySelector('video.html5-main-video') || document.querySelector('video');

  let lastAudible = 50;

  const readVolume = () => {
    const p = getPlayer();
    try {
      if (p) return clamp(p.getVolume());
    } catch (_) {}
    const slider = q(SEL.slider);
    if (slider && typeof slider.value === 'number') return clamp(slider.value);
    const v = getVideo();
    return v ? clamp(v.volume * 100) : 0;
  };

  const readMuted = () => {
    const p = getPlayer();
    try {
      if (p && typeof p.isMuted === 'function') return Boolean(p.isMuted());
    } catch (_) {}
    const v = getVideo();
    return v ? v.muted : false;
  };

  const readLikeState = () => {
    const r = q(SEL.likeRenderer);
    if (r) {
      const s = r.getAttribute('like-status');
      if (s === 'LIKE' || s === 'DISLIKE' || s === 'INDIFFERENT') return s;
    }
    const likeBtn = q(SEL.likeButton);
    if (likeBtn && likeBtn.getAttribute('aria-pressed') === 'true') return 'LIKE';
    const dislikeBtn = q(SEL.dislikeButton);
    if (dislikeBtn && dislikeBtn.getAttribute('aria-pressed') === 'true') return 'DISLIKE';
    return 'UNKNOWN';
  };

  const readShuffle = () => {
    const el = q(SEL.shuffle);
    if (!el) return false;
    return el.getAttribute('aria-pressed') === 'true' || el.hasAttribute('active');
  };

  const readRepeat = () => {
    const el = q(SEL.repeat);
    if (!el) return 'NONE';
    const label = (el.getAttribute('aria-label') || '').toLowerCase();
    if (label.includes('one')) return 'ONE';
    if (label.includes('all') || el.getAttribute('aria-pressed') === 'true') return 'ALL';
    return 'NONE';
  };

  const readSnapshot = () => {
    const p = getPlayer();
    const v = getVideo();
    let videoId = '';
    let title = '';
    let artist = '';
    let album = '';
    let isAd = false;

    try {
      if (p && typeof p.getVideoData === 'function') {
        const d = p.getVideoData() || {};
        videoId = d.video_id || '';
        title = d.title || '';
        artist = d.author || '';
      }
      if (p && typeof p.getPlayerResponse === 'function') {
        const pr = p.getPlayerResponse();
        if (pr && pr.videoDetails) {
          videoId = videoId || pr.videoDetails.videoId || '';
          title = title || pr.videoDetails.title || '';
          artist = artist || pr.videoDetails.author || '';
        }
      }
      if (p && typeof p.getAdState === 'function') {
        isAd = p.getAdState() === 1;
      }
    } catch (_) {}

    const tEl = q(SEL.title);
    if (tEl && tEl.textContent && tEl.textContent.trim()) {
      title = tEl.textContent.trim();
    }
    const bEl = q(SEL.byline);
    if (bEl && bEl.textContent) {
      const parts = bEl.textContent.split('•').map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 1 && !artist) artist = parts[0];
      else if (parts.length >= 1) artist = parts[0];
      if (parts.length >= 2) album = parts[1];
    }

    let artworkUrl = '';
    const artEl = q(SEL.art);
    if (artEl && artEl.src && !artEl.src.startsWith('data:')) {
      artworkUrl = artEl.src;
    }

    let duration = 0;
    let currentTime = 0;
    try {
      if (p && typeof p.getDuration === 'function') duration = Number(p.getDuration()) || 0;
      if (p && typeof p.getCurrentTime === 'function') currentTime = Number(p.getCurrentTime()) || 0;
    } catch (_) {}
    if ((!duration || !Number.isFinite(duration)) && v && Number.isFinite(v.duration)) {
      duration = v.duration;
    }
    if ((!currentTime || !Number.isFinite(currentTime)) && v && Number.isFinite(v.currentTime)) {
      currentTime = v.currentTime;
    }

    const isPlaying = v ? !v.paused && !v.ended : false;
    const volume = readVolume();
    if (volume > 0) lastAudible = volume;

    return {
      hasTrack: Boolean(videoId || title),
      isAd,
      videoId,
      title,
      artist,
      album,
      artworkUrl,
      duration: Number.isFinite(duration) ? duration : 0,
      currentTime: Number.isFinite(currentTime) ? currentTime : 0,
      isPlaying,
      volume,
      isMuted: readMuted(),
      likeState: readLikeState(),
      shuffle: readShuffle(),
      repeat: readRepeat()
    };
  };

  let lastJson = '';
  const pushState = (force) => {
    const snap = readSnapshot();
    const json = JSON.stringify(snap);
    if (force || json !== lastJson) {
      lastJson = json;
      post('state', snap);
    }
  };

  const hookedVideos = new WeakSet();
  const hookVideo = () => {
    const v = getVideo();
    if (!v || hookedVideos.has(v)) return;
    hookedVideos.add(v);
    for (const ev of ['play', 'pause', 'ended', 'loadedmetadata', 'durationchange', 'volumechange', 'seeked']) {
      v.addEventListener(ev, () => pushState(true), { passive: true });
    }
    // Lightweight timeupdate throttle (every ~1s)
    let lastTimePush = 0;
    v.addEventListener('timeupdate', () => {
      const now = Date.now();
      if (now - lastTimePush >= 900) {
        lastTimePush = now;
        pushState(false);
      }
    }, { passive: true });
    pushState(true);
  };

  // Observe editing focus
  const checkEditing = () => {
    const el = document.activeElement;
    const isEd = Boolean(
      el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.isContentEditable)
    );
    post('editing', isEd);
  };
  document.addEventListener('focusin', checkEditing, true);
  document.addEventListener('focusout', checkEditing, true);

  // Periodic re-hook & nav check (cheap, 1.5s)
  let lastCanBack = false;
  setInterval(() => {
    hookVideo();
    pushState(false);
    const canBack = window.history.length > 1;
    if (canBack !== lastCanBack) {
      lastCanBack = canBack;
      post('nav', { canGoBack: canBack, canGoForward: false });
    }
  }, 1500);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      hookVideo();
      pushState(true);
    });
  } else {
    hookVideo();
    pushState(true);
  }

  window.__ytmdExec = (cmd) => {
    const p = getPlayer();
    const v = getVideo();
    switch (cmd.type) {
      case 'snapshot':
        pushState(true);
        break;
      case 'play':
        if (p && p.playVideo) p.playVideo();
        else if (v) v.play().catch(() => {});
        break;
      case 'pause':
        if (p && p.pauseVideo) p.pauseVideo();
        else if (v) v.pause();
        break;
      case 'toggle':
        if (v && !v.paused) {
          if (p && p.pauseVideo) p.pauseVideo();
          else v.pause();
        } else {
          if (p && p.playVideo) p.playVideo();
          else if (v) v.play().catch(() => {});
        }
        break;
      case 'next':
        clickFirst(SEL.next);
        break;
      case 'previous':
        clickFirst(SEL.previous);
        break;
      case 'setVolume': {
        const vol = clamp(cmd.volume);
        if (p && p.setVolume) {
          if (vol > 0 && p.isMuted && p.isMuted()) p.unMute();
          p.setVolume(vol);
        } else if (v) {
          v.volume = vol / 100;
          if (vol > 0) v.muted = false;
        }
        if (vol > 0) lastAudible = vol;
        break;
      }
      case 'mute':
        if (p && p.mute) p.mute();
        else if (v) v.muted = true;
        break;
      case 'unmute':
        if (p && p.unMute) p.unMute();
        else if (v) v.muted = false;
        if (readVolume() === 0 && p && p.setVolume) p.setVolume(lastAudible || 50);
        break;
      case 'like':
        clickFirst(SEL.likeButton);
        break;
      case 'dislike':
        clickFirst(SEL.dislikeButton);
        break;
      case 'seek':
        if (p && p.seekTo) p.seekTo(Number(cmd.time) || 0, true);
        else if (v) v.currentTime = Number(cmd.time) || 0;
        break;
      case 'shuffle':
        clickFirst(SEL.shuffle);
        break;
      case 'repeat':
        clickFirst(SEL.repeat);
        break;
    }
    setTimeout(() => pushState(true), 60);
  };

  window.__ytmdApplyCss = (id, css) => {
    const elId = 'ytmd-style-' + id;
    let el = document.getElementById(elId);
    if (!css) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('style');
      el.id = elId;
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = css;
  };

  let lowPower = false;
  let videoMode = { lowVideoRam: true, forceAudioOnly: false };

  const applyVideoOptimizations = () => {
    const p = getPlayer();
    const v = getVideo();
    if (v) {
      v.disablePictureInPicture = true;
    }
    const useTiny = lowPower || videoMode.lowVideoRam;
    if (p) {
      try {
        if (useTiny) {
          if (typeof p.setPlaybackQualityRange === 'function') p.setPlaybackQualityRange('tiny', 'tiny');
          if (typeof p.setPlaybackQuality === 'function') p.setPlaybackQuality('tiny');
        } else {
          if (typeof p.setPlaybackQualityRange === 'function') p.setPlaybackQualityRange('tiny', 'hd1080');
        }
      } catch (_) {}
    }
    if (videoMode.forceAudioOnly) {
      try {
        const av = document.querySelector('ytmusic-av-toggle');
        if (av) {
          const songBtn = av.querySelector('.song-button, [aria-label="Song"]');
          if (songBtn && songBtn.getAttribute('aria-pressed') !== 'true') {
            songBtn.click();
          }
        }
      } catch (_) {}
      window.__ytmdApplyCss('audio-only', '#song-video, ytmusic-player #song-video video { opacity: 0 !important; pointer-events: none !important; }');
    } else {
      window.__ytmdApplyCss('audio-only', '');
    }
  };

  window.__ytmdSetLowPower = (low) => {
    lowPower = Boolean(low);
    applyVideoOptimizations();
  };

  window.__ytmdSetVideoMode = (opts) => {
    if (opts && typeof opts === 'object') {
      videoMode = {
        lowVideoRam: opts.lowVideoRam !== false,
        forceAudioOnly: Boolean(opts.forceAudioOnly)
      };
      applyVideoOptimizations();
    }
  };

  setInterval(applyVideoOptimizations, 3000);

  // ---- Audio Graph (10-band EQ + Playback Speed + 32-band Visualizer)
  const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const EQ_PRESETS = {
    flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
    vocal: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
    electronic: [5, 4, 1, 0, -1, 1, 2, 4, 5, 4],
    rock: [4, 3, 1, -1, -1, 1, 3, 4, 4, 3]
  };
  let audioCtx = null;
  let eqFilters = [];
  let analyser = null;
  let vizTimer = null;
  let audioConfig = { eqEnabled: false, eqPreset: 'flat', speed: 1.0, vizEnabled: false };

  const ensureAudioGraph = () => {
    const v = getVideo();
    if (!v) return;
    if (audioConfig.speed && v.playbackRate !== audioConfig.speed) {
      v.playbackRate = audioConfig.speed;
    }
    if (!audioConfig.eqEnabled && !audioConfig.vizEnabled) return;
    if (!audioCtx) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
        const src = audioCtx.createMediaElementSource(v);
        let prev = src;
        eqFilters = EQ_FREQS.map((freq) => {
          const f = audioCtx.createBiquadFilter();
          f.type = 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1.4;
          f.gain.value = 0;
          prev.connect(f);
          prev = f;
          return f;
        });
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        prev.connect(analyser);
        analyser.connect(audioCtx.destination);
      } catch (_) {}
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    const gains = audioConfig.eqEnabled ? (EQ_PRESETS[audioConfig.eqPreset] || EQ_PRESETS.flat) : EQ_PRESETS.flat;
    eqFilters.forEach((f, i) => {
      f.gain.value = gains[i] || 0;
    });
  };

  const syncVizLoop = () => {
    if (audioConfig.vizEnabled && !vizTimer) {
      vizTimer = setInterval(() => {
        if (!analyser || !audioConfig.vizEnabled) return;
        const buf = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(buf);
        const bands = [];
        for (let i = 0; i < 32; i++) {
          bands.push(buf[i * 2] || 0);
        }
        post('viz', bands);
      }, 33);
    } else if (!audioConfig.vizEnabled && vizTimer) {
      clearInterval(vizTimer);
      vizTimer = null;
    }
  };

  window.__ytmdSetAudio = (cfg) => {
    if (cfg && typeof cfg === 'object') {
      audioConfig = { ...audioConfig, ...cfg };
      ensureAudioGraph();
      syncVizLoop();
    }
  };

  // Dismiss "Video paused. Continue watching?" idle prompts
  setInterval(() => {
    const dlg = document.querySelector('ytmusic-you-there-renderer button, tp-yt-paper-dialog #confirm-button');
    if (dlg) dlg.click();
  }, 4000);
})();
