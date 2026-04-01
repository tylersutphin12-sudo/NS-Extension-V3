// NoScroll - Instagram
// Intentional friction for Reels + Focus Mode
(function () {
  let isEnabled     = true;
  let focusMode     = false;
  let delaySeconds  = 1;
  let customMessage = "Take a moment — is this worth your time?";
  let overlayActive = false;
  let lastUrl       = window.location.href;
  let ownUsername   = null;
  let platformEnabled = true;
  let showFocusIndicator = true;
  let isPro = false;

  const revealedIds  = new Set();
  const fallbackIdByElement = new WeakMap();
  const feedMediaRevealedIds = new Set();
  const feedMediaBlockedOnce = new WeakSet();
  let currentBlockedInstagramReelVideo = null;
  let instagramReelPlaybackLockInterval = null;

  chrome.storage.local.get(['enabled', 'customMessage', 'focusMode', 'delaySeconds', 'platformEnabled', 'showFocusModeIndicator', 'isPro'], (data) => {
    isEnabled     = data.enabled !== false;
    focusMode     = !!data.focusMode;
    isPro         = !!data.isPro;
    delaySeconds  = Math.min(10, Math.max(1, data.delaySeconds ?? 2));
    customMessage = (data.customMessage || '').trim() || "Take a moment — is this worth your time?";
    platformEnabled = data.platformEnabled?.instagram !== false;
    showFocusIndicator = data.showFocusModeIndicator !== false;
    /* Free mode: Instagram does nothing. Only Pro + platform enabled runs. */
    if (!isPro || !platformEnabled) return;
    detectOwnUsername();
    if (isEnabled) start();
    if (isEnabled && focusMode) enableFocusMode();
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) {
      isEnabled = changes.enabled.newValue !== false;
      if (!isEnabled || !platformEnabled || !isPro) { removeOverlay(); removeAllFeedMediaOverlays(); disableFocusMode(); }
      else { start(); if (focusMode) enableFocusMode(); }
    }
    if (changes.customMessage) {
      customMessage = (changes.customMessage.newValue || '').trim() || "Take a moment — is this worth your time?";
    }
    if (changes.focusMode) {
      focusMode = !!changes.focusMode.newValue;
      if (focusMode && isEnabled && platformEnabled && isPro) enableFocusMode();
      else disableFocusMode();
    }
    if (changes.showFocusModeIndicator) {
      showFocusIndicator = changes.showFocusModeIndicator.newValue !== false;
      if (focusMode && isEnabled && platformEnabled && isPro) updateFocusIndicator();
    }
    if (changes.delaySeconds) {
      delaySeconds = Math.min(10, Math.max(1, changes.delaySeconds.newValue ?? 1));
    }
    if (changes.platformEnabled) {
      platformEnabled = changes.platformEnabled.newValue?.instagram !== false;
      if (!platformEnabled) { removeOverlay(); removeAllFeedMediaOverlays(); disableFocusMode(); }
      else if (isEnabled && isPro) { start(); if (focusMode) enableFocusMode(); }
    }
    if (changes.isPro) {
      isPro = !!changes.isPro.newValue;
      if (!isPro) { removeOverlay(); removeAllFeedMediaOverlays(); disableFocusMode(); }
      else if (isEnabled && platformEnabled) { start(); if (focusMode) enableFocusMode(); }
    }
  });

  // ── Detect own username ──────────────────────────────────────────────────────
  function detectOwnUsername() {
    const path = window.location.pathname;
    const pathMatch = path.match(/^\/([a-zA-Z0-9._]+)\/?$/);

    // Method 1: When on own profile page, "Edit profile" link/button is visible
    if (pathMatch && !['explore', 'reels', 'direct', 'accounts', 'stories', 'p'].includes(pathMatch[1])) {
      const hasEditProfile = document.body?.innerText?.toLowerCase?.().includes('edit profile') ||
        Array.from(document.querySelectorAll('span, a, button')).some(el =>
          (el.textContent || '').trim().toLowerCase() === 'edit profile');
      if (hasEditProfile) {
        ownUsername = pathMatch[1];
        return;
      }
    }

    // Method 2: Find profile link in navigation (nav item with profile pic)
    const profileLinks = document.querySelectorAll('a[href^="/"][role="link"]');
    for (const link of profileLinks) {
      const href = link.getAttribute('href');
      if (href && href.match(/^\/[a-zA-Z0-9._]+\/?$/) &&
          !['/', '/explore/', '/reels/', '/direct/', '/accounts/', '/stories/'].some(p => href.startsWith(p))) {
        if (link.querySelector('img[alt*="profile"]') || link.querySelector('span[class*="avatar"]') ||
            link.closest('[role="navigation"]')) {
          ownUsername = href.replace(/^\/|\/$/g, '');
          return;
        }
      }
    }

    // Method 3: Last nav link that looks like a profile (Instagram often puts profile last)
    const navLinks = document.querySelectorAll('[role="navigation"] a[href^="/"]');
    for (const link of Array.from(navLinks).reverse()) {
      const href = link.getAttribute('href');
      if (href && href.match(/^\/[a-zA-Z0-9._]+\/?$/) &&
          !['/', '/explore/', '/reels/', '/direct/', '/accounts/', '/stories/'].some(p => href.startsWith(p))) {
        ownUsername = href.replace(/^\/|\/$/g, '');
        return;
      }
    }
  }

  // ── Check if viewing own content ────────────────────────────────────────────
  function isOwnContent() {
    const path = window.location.pathname;
    
    // On own profile page
    if (ownUsername && (path === '/' + ownUsername || path === '/' + ownUsername + '/')) {
      return true;
    }
    
    // On account settings/edit pages
    if (path.includes('/accounts/')) {
      return true;
    }
    
    // Check if current reel/post is from own account
    // This checks the author name on the current view
    const authorEl = document.querySelector('header a[href^="/"]:not([href="/explore/"]):not([href="/reels/"])');
    if (authorEl && ownUsername) {
      const href = authorEl.getAttribute('href')?.replace(/^\/|\/$/g, '');
      if (href === ownUsername) return true;
    }
    
    return false;
  }

  // ── Get profile URL (FIXED: no more loops) ──────────────────────────────────
  function getProfileUrl() {
    // Always return the direct profile URL, not the current page
    if (ownUsername) {
      return `https://www.instagram.com/${ownUsername}/`;
    }
    // Fallback to accounts page which always works
    return 'https://www.instagram.com/accounts/edit/';
  }

  // ── Navigation handling ─────────────────────────────────────────────────────
  const origPush = history.pushState.bind(history);
  history.pushState = (...a) => { origPush(...a); onNav(); };
  window.addEventListener('popstate', onNav);
  setInterval(() => { if (window.location.href !== lastUrl) { lastUrl = window.location.href; onNav(); } }, 500);

  function onNav() {
    if (!isPro || !platformEnabled) return;
    lastUrl = window.location.href;
    detectOwnUsername();
    if (!isEnabled) return;

    if (!isHomeFeedPage()) {
      removeAllFeedMediaOverlays();
    }

    // Deferred re-check: own profile may load "Edit profile" after DOM ready
    const pathMatch = window.location.pathname.match(/^\/([a-zA-Z0-9._]+)\/?$/);
    if (focusMode && !ownUsername && pathMatch && !['explore', 'reels', 'direct', 'accounts', 'stories', 'p'].includes(pathMatch[1])) {
      setTimeout(() => { detectOwnUsername(); onNav(); }, 800);
    }

    // In Focus Mode, show overlay on feed/explore/others' profiles
    if (focusMode && !isAllowedPage() && !isOwnContent()) {
      NS_SHARED.showFocusModeOverlay(getProfileUrl(), 'Return to Instagram');
      // Fragile area: Focus Mode must take precedence over friction overlay
      if (document.getElementById('ns-overlay')) removeOverlay();
      return;
    }

    // Remove focus overlay if navigating to allowed page
    if (isAllowedPage() || isOwnContent()) {
      NS_SHARED.removeFocusModeOverlay();
      if (!shouldKeepInstagramReelLockActive()) {
        stopBlockedInstagramReelPlaybackLock();
      } else {
        const v = resolveActiveInstagramReelVideo();
        if (v) {
          currentBlockedInstagramReelVideo = v;
          enforceBlockedInstagramReelPlayback();
        }
      }
    }
  }

  // ── Check if on reels page ──────────────────────────────────────────────────
  function isReelsPage() {
    return window.location.pathname.startsWith('/reels/') || window.location.pathname === '/reels';
  }

  function isHomeFeedPage() {
    const p = window.location.pathname;
    return p === '/' || p === '';
  }

  function removeAllFeedMediaOverlays() {
    document.querySelectorAll('.ns-overlay-item.ns-ig-feed-media').forEach((el) => el.remove());
  }

  function getFeedMediaId(el) {
    const src = el.src || el.currentSrc || el.getAttribute('src') || '';
    if (src.length > 24) return 'feed-' + src.slice(-80).replace(/[^a-zA-Z0-9]/g, '').slice(-40);
    if (!fallbackIdByElement.has(el)) {
      fallbackIdByElement.set(el, 'feed-' + Math.random().toString(36).slice(2, 14));
    }
    return fallbackIdByElement.get(el);
  }

  function isOwnFeedArticle(article) {
    if (!ownUsername || !article) return false;
    const un = ownUsername.toLowerCase();
    const links = article.querySelectorAll('header a[href^="/"]');
    for (const a of links) {
      const h = (a.getAttribute('href') || '').toLowerCase();
      if (h === '/' + un + '/' || h === '/' + un) return true;
    }
    return false;
  }

  function findFeedMediaContainer(el) {
    const article = el.closest('article');
    if (!article) return null;
    const link = el.closest('a[href*="/p/"], a[href*="/reel/"]');
    if (link) {
      const wrap = link.parentElement;
      if (wrap && wrap !== article) return wrap;
      return link;
    }
    const p = el.parentElement;
    if (p && p !== article) return p;
    return el.parentElement;
  }

  function injectInstagramFeedItemStyles() {
    if (document.getElementById('ns-ig-feed-item-styles')) return;
    const s = document.createElement('style');
    s.id = 'ns-ig-feed-item-styles';
    s.textContent = `
      .ns-overlay-item.ns-ig-feed-media {
        position: absolute;
        inset: 0;
        background: rgba(5,5,5,0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: inherit;
        font-family: 'Outfit', -apple-system, sans-serif;
      }
      .ns-overlay-item.ns-ig-feed-media .ns-item-inner {
        text-align: center;
        padding: 16px 20px;
        max-width: 260px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .ns-overlay-item.ns-ig-feed-media .ns-item-logo {
        display: block;
        font-size: 10px;
        font-weight: 700;
        color: #3B82F6;
        letter-spacing: 0.2em;
        text-transform: uppercase;
        margin-bottom: 10px;
      }
      .ns-overlay-item.ns-ig-feed-media .ns-item-msg {
        font-size: 13px;
        color: #EDEDED;
        line-height: 1.45;
        margin-bottom: 14px;
        text-align: center;
      }
      .ns-overlay-item.ns-ig-feed-media .ns-item-preview {
        font-size: 11px;
        color: #10B981;
        margin-bottom: 12px;
      }
      .ns-overlay-item.ns-ig-feed-media .ns-item-btn {
        background: #3B82F6;
        color: #fff;
        border: none;
        padding: 8px 20px;
        border-radius: 99px;
        font-size: 12px;
        font-family: inherit;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
    `;
    document.head.appendChild(s);
  }

  function buildInstagramFeedOverlayInner(label, previewText) {
    const preview = previewText ? `<p class="ns-item-preview">${previewText}</p>` : '';
    return `<div class="ns-item-inner"><span class="ns-item-logo">NoScroll</span><p class="ns-item-msg"></p>${preview}<button class="ns-item-btn" data-ns-reveal>${label}</button></div>`;
  }

  // Fragile area: Instagram feed media should be blocked without hiding captions/UI
  // Fragile area: media should be pre-blocked as early as possible to reduce flashes
  function blockFeedMedia(el) {
    if (!isPro || !platformEnabled || !isEnabled) return;
    if (focusMode) return;
    if (!isHomeFeedPage()) return;
    if (!el || !el.isConnected) return;
    const id = getFeedMediaId(el);
    if (feedMediaRevealedIds.has(id)) return;
    const article = el.closest('article');
    if (!article) return;
    if (isOwnFeedArticle(article)) {
      feedMediaRevealedIds.add(id);
      return;
    }
    const container = findFeedMediaContainer(el);
    if (!container) return;
    if (container.querySelector('.ns-overlay-item.ns-ig-feed-media')) return;
    if (feedMediaBlockedOnce.has(el)) return;

    const isVideo = el.tagName === 'VIDEO';
    NS_SHARED.safeRuntimeSendMessage({ type: 'BLOCK_EVENT', platform: 'instagram' });

    if (isVideo) {
      NS_SHARED.safePauseVideo(el);
      NS_SHARED.safeSetMuted(el, true);
      el.style.pointerEvents = 'none';
    }

    let secs = 15;
    if (isVideo && el.duration && isFinite(el.duration)) secs = Math.round(el.duration);
    const previewText = NS_SHARED.formatReturnToInstagramPreview(secs);
    const effectiveMessage = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveMessage(customMessage, isPro) : customMessage;
    const effectiveDelay = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveDelaySeconds(delaySeconds, isPro) : delaySeconds;
    const label = isVideo ? 'Unblock Video' : 'Unblock Image';

    container.style.position = 'relative';
    injectInstagramFeedItemStyles();

    const overlay = document.createElement('div');
    overlay.className = 'ns-overlay-item ns-ig-feed-media';
    overlay.innerHTML = buildInstagramFeedOverlayInner(label, previewText);
    const msgEl = overlay.querySelector('.ns-item-msg');
    if (msgEl) msgEl.textContent = effectiveMessage;
    container.prepend(overlay);
    feedMediaBlockedOnce.add(el);

    overlay.querySelector('[data-ns-reveal]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const btn = overlay.querySelector('[data-ns-reveal]');
      if (!btn) return;
      NS_SHARED.createRevealCountdown(btn, effectiveDelay, () => {
        feedMediaRevealedIds.add(id);
        overlay.remove();
        container.style.position = '';
        if (isVideo) {
          el.style.pointerEvents = '';
          NS_SHARED.safeSetMuted(el, false);
          NS_SHARED.safePlayVideo(el);
        }
      });
    });
  }

  function processFeedMedia() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    if (focusMode) return;
    if (isOwnContent()) return;
    if (window.location.pathname.startsWith('/direct')) return;
    if (!isHomeFeedPage()) return;

    document.querySelectorAll('article').forEach((article) => {
      if (isOwnFeedArticle(article)) return;
      article.querySelectorAll('video').forEach((video) => {
        blockFeedMedia(video);
      });
      article.querySelectorAll('img').forEach((img) => {
        if (img.closest('header')) return;
        if ((img.width > 0 && img.width < 64) || (img.naturalWidth > 0 && img.naturalWidth < 64)) return;
        blockFeedMedia(img);
      });
    });
  }

  // ── Get stable reel ID (survives DOM recycling) ──────────────────────────────
  /** Prefer the reel video most visible in the viewport; bounded fallback to first video. */
  function getCurrentVisibleReelVideo() {
    const videos = document.querySelectorAll('video');
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      if (v.offsetParent === null) continue;
      const r = v.getBoundingClientRect();
      const visibleH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const visibleW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const area = visibleH * visibleW;
      if (area > bestArea && area > vh * vw * 0.15) {
        bestArea = area;
        best = v;
      }
    }
    return best || document.querySelector('video');
  }

  function resolveActiveInstagramReelVideo() {
    const v = getCurrentVisibleReelVideo();
    return v && v.isConnected ? v : null;
  }

  function getReelId(video) {
    const src = video.src || video.currentSrc || '';
    if (src) {
      const hash = src.match(/([a-f0-9]{16,})/i);
      if (hash) return 'reel-' + hash[1].slice(0, 24);
      const idMatch = src.match(/[?&]id=([^&]+)/);
      if (idMatch) return 'reel-' + idMatch[1];
      if (src.length > 50) return 'reel-' + src.slice(-60).replace(/[^A-Za-z0-9]/g, '').slice(-24);
    }
    const container = video.closest('article') || video.closest('div[class*="reel"]') || video.parentElement;
    const link = container?.querySelector?.('a[href*="/reels/"]');
    if (link?.href) {
      const rm = link.href.match(/\/reels\/([^\/\?]+)/);
      if (rm) return 'reel-' + rm[1];
    }
    if (!fallbackIdByElement.has(video)) {
      fallbackIdByElement.set(video, 'reel-el-' + Math.random().toString(36).slice(2, 12));
    }
    return fallbackIdByElement.get(video);
  }

  // ── Main blocking logic ─────────────────────────────────────────────────────
  function start() {
    processVideos();
    
    const mo = new MutationObserver(() => {
      if (!isEnabled) return;
      processVideos();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    
    // Periodic check
    setInterval(() => {
      if (isEnabled) processVideos();
    }, 1000);
  }

  function processVideos() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    if (focusMode) return;
    if (isOwnContent()) return;
    if (window.location.pathname.startsWith('/direct')) return;

    if (isHomeFeedPage()) {
      processFeedMedia();
    }

    document.querySelectorAll('video').forEach(video => {
      const reelId = getReelId(video);
      if (revealedIds.has(reelId)) return;
      handleVideo(video);
    });
  }

  function handleVideo(video) {
    if (!isPro || !platformEnabled) return;
    if (focusMode) return;
    const reelId = getReelId(video);
    if (revealedIds.has(reelId) || overlayActive) return;
    if (window.location.pathname.startsWith('/direct')) return;
    if (isHomeFeedPage() && video.closest('article')) return;
    
    const io = new IntersectionObserver((entries, observer) => {
      entries.forEach(entry => {
        const id = getReelId(video);
        if (!entry.isIntersecting || !isEnabled || revealedIds.has(id)) return;
        if (focusMode) return;
        if (overlayActive || document.getElementById('ns-overlay')) return;
        observer.unobserve(entry.target);
        
        if (isOwnContent()) {
          revealedIds.add(id);
          return;
        }
        
        showBlockedOverlay(video);
      });
    }, { threshold: 0.5 });
    io.observe(video);
  }

  function getVideoDuration(v) {
    if (!v) return null;
    const d = v.duration;
    if (typeof d === 'number' && isFinite(d) && d > 0) return Math.round(d);
    return null;
  }

  function shouldKeepInstagramReelLockActive() {
    return !!(document.getElementById('ns-overlay') || document.getElementById('ns-focus-overlay'));
  }

  function enforceBlockedInstagramReelPlayback() {
    const v = currentBlockedInstagramReelVideo;
    if (!v || !v.isConnected) return;
    NS_SHARED.safePauseVideo(v);
    NS_SHARED.safeSetMuted(v, true);
  }

  function stopBlockedInstagramReelPlaybackLock() {
    if (instagramReelPlaybackLockInterval) {
      clearInterval(instagramReelPlaybackLockInterval);
      instagramReelPlaybackLockInterval = null;
    }
    currentBlockedInstagramReelVideo = null;
  }

  function startBlockedInstagramReelPlaybackLock(video) {
    if (!video || !video.isConnected) return;
    stopBlockedInstagramReelPlaybackLock();
    currentBlockedInstagramReelVideo = video;
    enforceBlockedInstagramReelPlayback();
    instagramReelPlaybackLockInterval = setInterval(() => {
      if (!shouldKeepInstagramReelLockActive()) {
        stopBlockedInstagramReelPlaybackLock();
        return;
      }
      if (!currentBlockedInstagramReelVideo || !currentBlockedInstagramReelVideo.isConnected) {
        const latest = resolveActiveInstagramReelVideo();
        if (latest) currentBlockedInstagramReelVideo = latest;
        else return;
      }
      enforceBlockedInstagramReelPlayback();
    }, 250);
  }

  function resumeUnblockedInstagramReelVideo(preferredVideo, attempt = 0) {
    // Fragile area: Instagram active reel video may remount during overlay/reveal
    const target =
      (preferredVideo && preferredVideo.isConnected) ? preferredVideo : resolveActiveInstagramReelVideo();
    if (!target) {
      if (attempt < 8) {
        setTimeout(() => { resumeUnblockedInstagramReelVideo(null, attempt + 1); }, 120);
      }
      return false;
    }
    NS_SHARED.safeSetCurrentTime(target, 0);
    NS_SHARED.safeSetMuted(target, false);
    NS_SHARED.safePlayVideo(target);
    if ((target.paused || target.muted) && attempt < 8) {
      setTimeout(() => { resumeUnblockedInstagramReelVideo(null, attempt + 1); }, 160);
    }
    return true;
  }

  document.addEventListener('play', (e) => {
    if (!isPro || !platformEnabled || !isEnabled) return;
    if (!document.getElementById('ns-overlay') && !document.getElementById('ns-focus-overlay')) return;
    if (!e || e.target?.tagName !== 'VIDEO') return;
    const v = e.target;
    if (!currentBlockedInstagramReelVideo || !currentBlockedInstagramReelVideo.isConnected) {
      const latest = resolveActiveInstagramReelVideo();
      if (latest) currentBlockedInstagramReelVideo = latest;
    }
    if (currentBlockedInstagramReelVideo && v === currentBlockedInstagramReelVideo) {
      enforceBlockedInstagramReelPlayback();
    }
  }, true);

  function showBlockedOverlay(video) {
    if (!isPro || !platformEnabled) return;
    if (focusMode) return;
    if (overlayActive || document.getElementById('ns-overlay')) return;
    if (!video || !video.isConnected) return;
    overlayActive = true;

    NS_SHARED.safePauseVideo(video);
    NS_SHARED.safeSetMuted(video, true);
    startBlockedInstagramReelPlaybackLock(video);
    NS_SHARED.safeRuntimeSendMessage({ type: 'BLOCK_EVENT', platform: 'instagram' });
    
    let dur = getVideoDuration(video);
    const fallback = 30;
    const getDisplayDuration = () => (dur != null && dur > 0) ? dur : fallback;
    let previewText = NS_SHARED.formatReturnToInstagramPreview(getDisplayDuration());
    if (dur == null && video) {
      video.addEventListener('loadedmetadata', () => {
        dur = getVideoDuration(video);
        if (dur != null) {
          const el = document.querySelector('#ns-overlay .ns-saved');
          if (el) el.textContent = NS_SHARED.formatReturnToInstagramPreview(dur);
        }
      }, { once: true });
      if (video.readyState >= 1) { dur = getVideoDuration(video); if (dur != null) previewText = NS_SHARED.formatReturnToInstagramPreview(dur); }
    }

    NS_SHARED.injectStyle('ns-styles', NS_SHARED.getOverlayCSS());

    const overlay = document.createElement('div');
    overlay.id = 'ns-overlay';
    overlay.innerHTML = `<div class="ns-container"><div class="ns-logo">NoScroll</div><div class="ns-circles"><div class="ns-circle ns-c1"></div><div class="ns-circle ns-c2"></div><div class="ns-circle ns-c3"></div></div><p class="ns-message" id="ns-message"></p><div class="ns-saved">${previewText}</div><div class="ns-btns" id="ns-btns"><button class="ns-btn-primary" id="ns-back">Return to Profile</button><button class="ns-btn-ghost" id="ns-continue">Unblock This Video</button><button class="ns-btn-dark" id="ns-close">Close This Tab</button></div></div>`;
    document.body.appendChild(overlay);
    const effectiveMessage = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveMessage(customMessage, isPro) : customMessage;
    const effectiveDelay = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveDelaySeconds(delaySeconds, isPro) : delaySeconds;
    overlay.querySelector('#ns-message').textContent = effectiveMessage;
    setTimeout(() => overlay.querySelector('.ns-btns')?.classList.add('ns-visible'), 1000);

    const sendTimeSavedOnSkip = () => {
      NS_SHARED.safeRuntimeSendMessage({ type: 'SAVE_TIME', platform: 'instagram', seconds: (dur != null ? dur : fallback) });
    };

    overlay.querySelector('#ns-back')?.addEventListener('click', (e) => {
      e.stopPropagation();
      sendTimeSavedOnSkip();
      window.location.href = getProfileUrl();
    });
    
    overlay.querySelector('#ns-continue')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = overlay.querySelector('#ns-continue');
      if (!btn) return;
      const reelId = getReelId(video);
      NS_SHARED.createRevealCountdown(btn, effectiveDelay, () => {
        // Fragile area: blocked state must stop fully on Unblock
        revealedIds.add(reelId);
        removeOverlay();
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resumeUnblockedInstagramReelVideo(null);
          });
        });
      });
    });
    
    overlay.querySelector('#ns-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      sendTimeSavedOnSkip();
      NS_SHARED.safeRuntimeSendMessage({ type: 'CLOSE_TAB' });
    });
  }

  function removeOverlay() {
    overlayActive = false;
    document.getElementById('ns-overlay')?.remove();
    document.getElementById('ns-styles')?.remove();
    // Fragile area: only one Instagram overlay may exist at a time — keep reel lock if Focus overlay remains
    if (!shouldKeepInstagramReelLockActive()) {
      stopBlockedInstagramReelPlaybackLock();
    } else {
      const v = resolveActiveInstagramReelVideo();
      if (v) {
        currentBlockedInstagramReelVideo = v;
        enforceBlockedInstagramReelPlayback();
      }
    }
  }

  // ── Focus Mode ──────────────────────────────────────────────────────────────
  function isAllowedPage() {
    const path = window.location.pathname;
    
    // Allow own profile
    if (ownUsername && (path === '/' + ownUsername || path.startsWith('/' + ownUsername + '/'))) {
      return true;
    }
    
    // Allow: accounts/settings, direct messages, create
    if (path.includes('/accounts/') || 
        path.startsWith('/direct/') ||
        path.includes('/create/') ||
        path.includes('/settings/')) {
      return true;
    }
    
    // Allow viewing individual posts on own profile
    if (path.match(/^\/p\/[^\/]+\/?$/)) {
      // Check if it's own post (would need to check author)
      return true; // Allow all individual posts for now
    }
    
    return false;
  }

  function updateFocusIndicator() {
    NS_SHARED.removeFocusIndicator();
    if (showFocusIndicator) NS_SHARED.addFocusIndicator();
  }

  function enableFocusMode() {
    if (!document.getElementById('ns-focus-css')) {
      if (!isAllowedPage() && !isOwnContent()) {
        NS_SHARED.showFocusModeOverlay(getProfileUrl(), 'Return to Instagram');
      }
      const css = document.createElement('style');
      css.id = 'ns-focus-css';
      css.textContent = `
        main[role="main"] > section > div:has(article),
        main[role="main"] div:has(> a[href*="/explore/"]),
        main[role="main"] div[style*="transform"]:has(video) {
          display: none !important;
        }
      `;
      document.head.appendChild(css);
    }
    if (showFocusIndicator) NS_SHARED.addFocusIndicator();
    // Fragile area: only one Instagram overlay may exist at a time — Focus wins; strip friction overlay
    if (focusMode && document.getElementById('ns-overlay')) {
      removeOverlay();
    }
  }

  function disableFocusMode() {
    document.getElementById('ns-focus-css')?.remove();
    NS_SHARED.removeFocusIndicator();
    NS_SHARED.removeFocusModeOverlay();
    if (!shouldKeepInstagramReelLockActive()) {
      stopBlockedInstagramReelPlaybackLock();
    } else {
      const v = resolveActiveInstagramReelVideo();
      if (v) {
        currentBlockedInstagramReelVideo = v;
        enforceBlockedInstagramReelPlayback();
      }
    }
  }
})();
