// NoScroll - Reddit
// Intentional friction for media + Focus Mode
(function () {
  let isEnabled     = true;
  let focusMode     = false;
  let delaySeconds  = 1;
  let customMessage = "Take a moment — is this worth your time?";
  let lastUrl       = window.location.href;
  let ownUsername   = null;
  let platformEnabled = true;
  let showFocusIndicator = true;
  let isPro = false;

  const revealed    = new WeakSet();
  const blocked     = new WeakSet();
  const gamesFeatureBlocked = new WeakSet();
  const gamesFeatureRevealed = new WeakSet();
  const gamesSidebarSectionRevealed = new WeakSet();
  const gamesSidebarBlockEventSent = new WeakSet();

  chrome.storage.local.get(['enabled', 'customMessage', 'focusMode', 'delaySeconds', 'platformEnabled', 'showFocusModeIndicator', 'isPro'], (data) => {
    isEnabled     = data.enabled !== false;
    focusMode     = !!data.focusMode;
    isPro         = !!data.isPro;
    delaySeconds  = Math.min(10, Math.max(1, data.delaySeconds ?? 2));
    customMessage = (data.customMessage || '').trim() || "Take a moment — is this worth your time?";
    platformEnabled = data.platformEnabled?.reddit !== false;
    showFocusIndicator = data.showFocusModeIndicator !== false;
    /* Free mode: Reddit does nothing. Only Pro + platform enabled runs. */
    if (!isPro || !platformEnabled) return;
    detectOwnUsername();
    if (isEnabled) start();
    if (isEnabled && focusMode) enableFocusMode();
    onNav();
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) {
      isEnabled = changes.enabled.newValue !== false;
      if (!isEnabled || !platformEnabled || !isPro) { disableFocusMode(); removeAllOverlays(); }
      else { start(); if (focusMode) enableFocusMode(); onNav(); }
    }
    if (changes.customMessage) {
      customMessage = (changes.customMessage.newValue || '').trim() || "Take a moment — is this worth your time?";
    }
    if (changes.focusMode) {
      focusMode = !!changes.focusMode.newValue;
      if (focusMode && isEnabled && platformEnabled && isPro) {
        enableFocusMode();
        reapplyFocusModeForCurrentPage();
      } else disableFocusMode();
    }
    if (changes.showFocusModeIndicator) {
      showFocusIndicator = changes.showFocusModeIndicator.newValue !== false;
      if (focusMode && isEnabled && platformEnabled && isPro) updateFocusIndicator();
    }
    if (changes.delaySeconds) {
      delaySeconds = Math.min(10, Math.max(1, changes.delaySeconds.newValue ?? 1));
    }
    if (changes.platformEnabled) {
      platformEnabled = changes.platformEnabled.newValue?.reddit !== false;
      if (!platformEnabled) { disableFocusMode(); removeAllOverlays(); }
      else if (isEnabled && isPro) { start(); if (focusMode) enableFocusMode(); onNav(); }
    }
    if (changes.isPro) {
      isPro = !!changes.isPro.newValue;
      if (!isPro) { disableFocusMode(); removeAllOverlays(); }
      else if (isEnabled && platformEnabled) { start(); if (focusMode) enableFocusMode(); onNav(); }
    }
  });

  // ── Detect own username ──────────────────────────────────────────────────────
  function detectOwnUsername() {
    // Find from user dropdown/menu
    const userLink = document.querySelector('a[href^="/user/me"], a[data-click-id="user"]');
    if (userLink?.href) {
      const match = userLink.href.match(/\/user\/([^\/\?]+)/);
      if (match && match[1] !== 'me') ownUsername = match[1];
    }
    
    // Fallback: check the header profile button
    if (!ownUsername) {
      const profileEl = document.querySelector('#header-subreddit-dropdown-a, [id*="header"] a[href*="/user/"]');
      if (profileEl?.href) {
        const match = profileEl.href.match(/\/user\/([^\/\?]+)/);
        if (match && match[1] !== 'me') ownUsername = match[1];
      }
    }
    
    // Fallback: any /user/ link in header/nav (works on comments page)
    if (!ownUsername) {
      const navLinks = document.querySelectorAll('header a[href*="/user/"], [role="banner"] a[href*="/user/"], nav a[href*="/user/"]');
      for (const el of navLinks) {
        const match = (el.href || '').match(/\/user\/([^\/\?]+)/);
        if (match && match[1] !== 'me') {
          ownUsername = match[1];
          break;
        }
      }
    }
    
    // Fallback: current URL if on own profile
    if (!ownUsername && window.location.pathname.startsWith('/user/')) {
      const pathUser = window.location.pathname.split('/user/')[1]?.split('/')[0];
      if (pathUser && pathUser !== 'me') ownUsername = pathUser;
    }
  }

  // ── Check if viewing own content ────────────────────────────────────────────
  function isOwnContent() {
    const path = window.location.pathname;
    
    // On own profile page
    if (ownUsername && path.startsWith('/user/' + ownUsername)) {
      return true;
    }
    
    // On settings/submit
    if (path.startsWith('/settings') || path.startsWith('/submit')) {
      return true;
    }
    
    // On comments page – allow if viewing comments for own post
    if (isCommentsPage(path) && isViewingOwnPostComments()) {
      return true;
    }
    
    return false;
  }

  // ── Comments page: /r/subreddit/comments/postid/... ────────────────────────
  function isCommentsPage(path) {
    return /^\/r\/[^/]+\/comments\/[^/]+/.test(path);
  }

  // ── Query selector including shadow DOM (for Reddit web components) ───────────
  function queryAllIncludingShadow(root, selector) {
    const results = [];
    try {
      root.querySelectorAll(selector).forEach(el => results.push(el));
      root.querySelectorAll('*').forEach(host => {
        if (host.shadowRoot) {
          queryAllIncludingShadow(host.shadowRoot, selector).forEach(el => results.push(el));
        }
      });
    } catch (_) {}
    return results;
  }

  /**
   * Fragile area: Reddit has multiple video container variants (native video, shreddit-player, mux-player, shadow roots)
   * Fragile area: keep video target narrow and media-specific
   * Videos inside shadow DOM do not match document.querySelectorAll('video'); use queryAllIncludingShadow.
   * Inner <video>.closest(...) does not cross shadow boundaries; use the host (e.g. mux-player) for media/post context.
   */
  function getRedditVideoLightDomContext(el) {
    if (!el || el.nodeType !== 1) return el;
    if (el.tagName === 'VIDEO') {
      const rn = el.getRootNode();
      if (rn && rn.nodeType === 11 && rn.host) return rn.host;
    }
    return el;
  }

  function findRedditNestedVideoElement(playerOrVideo) {
    if (!playerOrVideo || playerOrVideo.nodeType !== 1) return null;
    if (playerOrVideo.tagName === 'VIDEO') return playerOrVideo;
    const inShadow = queryAllIncludingShadow(playerOrVideo, 'video');
    return inShadow[0] || playerOrVideo.querySelector?.('video') || null;
  }

  // ── Check if post is by own user (includes shadow DOM) ───────────────────────
  function isOwnPost(container) {
    if (!ownUsername) return false;
    const authorLinks = queryAllIncludingShadow(container, 'a[href*="/user/"], a[href*="/u/"]');
    for (const link of authorLinks) {
      const href = (link.getAttribute('href') || link.href || '');
      const user = href.match(/\/(?:user|u)\/([^\/\?&#]+)/)?.[1];
      if (user && (user === ownUsername || decodeURIComponent(user) === ownUsername)) return true;
    }
    return false;
  }

  // ── Check if the post on this comments page belongs to the signed-in user ─────
  function isViewingOwnPostComments() {
    if (!ownUsername) return false;
    // Multiple selectors for Reddit's varying DOM structure; prefer main post area
    const containers = [
      document.querySelector('shreddit-post'),
      document.querySelector('[id^="t3_"]'),
      document.querySelector('[id^="post-"]'),
      document.querySelector('[data-testid="post-container"]'),
      document.querySelector('article[data-testid]'),
      document.querySelector('article.Post'),
      document.querySelector('.Post'),
      document.querySelector('[slot="post"]')?.parentElement,
      document.querySelector('main')?.querySelector('article, [id^="t3_"], shreddit-post')
    ].filter(Boolean);
    for (const container of containers) {
      if (container && isOwnPost(container)) return true;
    }
    // Fallback: first post-like block in main (before comments) – search including shadow DOM
    const main = document.querySelector('main, [role="main"], #main-content');
    if (main) {
      const firstPost = main.querySelector('shreddit-post, article, [id^="t3_"]');
      if (firstPost && isOwnPost(firstPost)) return true;
    }
    return false;
  }

  // ── Get profile URL (FIXED: no more loops) ──────────────────────────────────
  function getProfileUrl() {
    // Always return a direct URL, not /user/me which can cause loops
    if (ownUsername) {
      return `https://www.reddit.com/user/${ownUsername}`;
    }
    // Fallback to settings page which always works and is allowed
    return 'https://www.reddit.com/settings';
  }

  // ── Navigation handling ─────────────────────────────────────────────────────
  const origPush = history.pushState.bind(history);
  history.pushState = (...a) => { origPush(...a); onNav(); };
  window.addEventListener('popstate', onNav);
  setInterval(() => { if (window.location.href !== lastUrl) { lastUrl = window.location.href; onNav(); } }, 500);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { onNav(); });
  } else {
    onNav();
  }

  function onNav() {
    if (!isPro || !platformEnabled) return;
    lastUrl = window.location.href;
    detectOwnUsername();
    if (!isEnabled) return;

    applyGamesRouteGuardOverlay();
    scheduleLeftSidebarGamesOverlay();
    applySafeZone();
  }

  /** Fragile area: direct Games route guard must remain Reddit-Games-specific */
  function isRedditGamesPagePath(pathname) {
    const p = pathname != null ? pathname : window.location.pathname;
    return p === '/games' || p.startsWith('/games/');
  }

  /** Fragile area: Reddit Games is a feature/route and should be blocked via entry/route handling, not generic media detection */
  function isRedditGamesNavigationHref(href) {
    if (!href || typeof href !== 'string') return false;
    const h = href.trim();
    if (h.startsWith('javascript:') || h.startsWith('#')) return false;
    try {
      const u = new URL(h, location.href);
      const hn = u.hostname.replace(/^www\./, '');
      const loc = location.hostname.replace(/^www\./, '');
      if (hn !== 'reddit.com' && hn !== loc) return false;
      const p = u.pathname;
      return p === '/games' || p.startsWith('/games/');
    } catch (_) {
      return false;
    }
  }

  /** Fragile area: pending Games navigation must only resume after explicit continue/unblock */
  let pendingGamesNav = null;

  function clearPendingGamesNavigation() {
    pendingGamesNav = null;
    document.getElementById('ns-reddit-games-pending-overlay')?.remove();
  }

  /**
   * Fragile area: Reddit Games is intercepted at click time instead of relying on media-style blocking
   * Reuses ns-item-* styles from injectStyles (same friction pattern as media overlays).
   */
  function showGamesClickInterceptOverlay(absoluteHref) {
    injectStyles();
    pendingGamesNav = { href: absoluteHref };
    document.getElementById('ns-reddit-games-pending-overlay')?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'ns-reddit-games-pending-overlay';
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(5,5,5,0.98);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);z-index:2147483644;display:flex;align-items:center;justify-content:center;font-family:\'Outfit\',-apple-system,sans-serif;';
    const effectiveMessage = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveMessage(customMessage, isPro) : customMessage;
    const previewText = NS_SHARED.formatTimePreviewWithWillAndPlus(15);
    overlay.innerHTML = `
      <div class="ns-item-inner">
        <span class="ns-item-logo">NoScroll</span>
        <p class="ns-item-msg">${effectiveMessage}</p>
        <p class="ns-item-preview">${previewText}</p>
        <p class="ns-item-msg" style="font-size:12px;color:#9CA3AF;margin-top:-4px">Reddit Games — continue or go back.</p>
        <button type="button" class="ns-item-btn" data-ns-games-continue>Continue to Games</button>
        <button type="button" class="ns-item-btn" data-ns-games-skip style="margin-top:10px;background:#111;color:#A1A1AA;border:1px solid #222">Go back</button>
      </div>`;
    document.body.appendChild(overlay);

    overlay.querySelector('[data-ns-games-continue]')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const url = pendingGamesNav && pendingGamesNav.href;
      clearPendingGamesNavigation();
      if (url) window.location.assign(url);
    });
    overlay.querySelector('[data-ns-games-skip]')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      clearPendingGamesNavigation();
    });
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) clearPendingGamesNavigation();
    });
  }

  /**
   * Full-page guard when user lands on /games (separate id from Focus Mode overlay).
   * Fragile area: Reddit Games route signals stay explicit (/games only)
   */
  function applyGamesRouteGuardOverlay() {
    if (!isPro || !platformEnabled || !isEnabled) {
      document.getElementById('ns-reddit-games-guard-overlay')?.remove();
      return;
    }
    if (!isRedditGamesPagePath()) {
      document.getElementById('ns-reddit-games-guard-overlay')?.remove();
      return;
    }
    if (document.getElementById('ns-reddit-games-guard-overlay')) return;

    NS_SHARED.removeFocusModeOverlay();

    const overlay = document.createElement('div');
    overlay.id = 'ns-reddit-games-guard-overlay';
    overlay.style.cssText =
      'position:fixed;inset:0;background:#050505;z-index:2147483645;display:flex;align-items:center;justify-content:center;font-family:\'Outfit\',-apple-system,sans-serif;';
    overlay.innerHTML = `
      <div style="text-align:center;max-width:400px;padding:40px;">
        <div style="font-size:11px;font-weight:700;color:#3B82F6;letter-spacing:0.25em;text-transform:uppercase;margin-bottom:24px;">NoScroll</div>
        <p style="font-size:18px;color:#EDEDED;line-height:1.5;margin-bottom:24px;">Reddit Games is blocked.</p>
        <button type="button" id="ns-reddit-games-guard-home" style="background:#3B82F6;color:#fff;border:none;padding:12px 28px;border-radius:99px;font-size:14px;font-weight:600;cursor:pointer;">Go to feed</button>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#ns-reddit-games-guard-home')?.addEventListener('click', () => {
      window.location.href = 'https://www.reddit.com/';
    });
  }

  /**
   * Fragile area: Reddit Focus Mode must re-evaluate current page immediately on OFF -> ON toggle
   * Fragile area: Focus overlay must take precedence over existing non-Focus blocked state
   * Fragile area: user should not remain in blocked Reddit areas after Focus Mode activates
   */
  function reapplyFocusModeForCurrentPage() {
    if (!isPro || !platformEnabled || !isEnabled || !focusMode) return;
    clearPendingGamesNavigation();
    document.querySelectorAll('.ns-overlay-item').forEach((o) => o.remove());
    detectOwnUsername();
    applySafeZone();
  }

  function applySafeZone() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    const path = window.location.pathname;
    const isBlockedPath = path === '/' || path.startsWith('/r/') || path.startsWith('/search');
    const allowed = isAllowedPage() || isOwnContent();

    document.body?.classList.toggle('ns-allowed-page', focusMode && allowed);

    if (focusMode && isBlockedPath) {
      // Comments page: post DOM loads async – retry before showing overlay
      if (isCommentsPage(path)) {
        const retryDelays = [0, 350, 750, 1200, 2000];
        retryDelays.forEach((delay) => {
          setTimeout(() => {
            if (!isPro || !platformEnabled || !isEnabled) return;
            detectOwnUsername();
            const allowedNow = isAllowedPage() || isOwnContent();
            document.body?.classList.toggle('ns-allowed-page', focusMode && allowedNow);
            if (allowedNow) {
              NS_SHARED.removeFocusModeOverlay();
            } else if (delay === retryDelays[retryDelays.length - 1]) {
              NS_SHARED.showFocusModeOverlay(getProfileUrl(), 'Return to profile');
            }
          }, delay);
        });
      } else {
        NS_SHARED.showFocusModeOverlay(getProfileUrl(), 'Return to profile');
      }
      return;
    }

    if (allowed || !isBlockedPath) {
      NS_SHARED.removeFocusModeOverlay();
    }
  }

  // ── Check if image is a post image ──────────────────────────────────────────
  function isRedditPostImage(img) {
    const src = img.src || '';
    return src.includes('i.redd.it') || 
           src.includes('preview.redd.it') || 
           src.includes('external-preview.redd.it');
  }

  /** True if node is (or wraps) Reddit top banner / search — never attach block overlay here. */
  function isRedditTopChromeOrSearchRegion(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.closest?.('[role="banner"]')) return true;
    if (node.closest?.('reddit-header, shreddit-header, #reddit-header, header[class*="reddit"]')) return true;
    if (node.closest?.('reddit-search-input, [data-testid="reddit-search"], faceplate-search-input')) return true;
    return false;
  }

  /**
   * Fragile area: Reddit comment UI must not be treated as blockable media
   * Fragile area: badges and metadata share containers with posts in some layouts
   */
  function shouldSkipMediaBlockForRedditUi(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest?.('faceplate-hovercard')) return true;

    const isVideo = el.tagName === 'VIDEO' || el.tagName === 'SHREDDIT-PLAYER';
    const isImg = el.tagName === 'IMG';

    const inMediaShell =
      !!el.closest('[slot="media"]') ||
      !!el.closest('shreddit-aspect-ratio') ||
      !!el.closest('[data-testid="post-media"]') ||
      !!el.closest('[data-testid="post-media-container"]') ||
      !!el.closest('shreddit-gallery') ||
      !!el.closest('shreddit-player') ||
      !!el.closest('mux-player') ||
      !!el.closest('faceplate-img');

    if (isImg) {
      const w = el.naturalWidth || el.width || 0;
      const h = el.naturalHeight || el.height || 0;
      if (!inMediaShell && w > 0 && h > 0 && w < 56 && h < 56) return true;
    }

    if (!inMediaShell && el.closest?.('[data-testid="post-header"]')) return true;
    if (!inMediaShell && el.closest?.('[data-testid="post-meta"]')) return true;

    const commentRoot = el.closest(
      'shreddit-comment, [data-testid="comment-tree"], [data-testid="comment"], [id^="comment-"]'
    );
    if (!commentRoot) return false;
    if (isVideo) return false;
    if (isImg && isRedditPostImage(el)) {
      const w = el.naturalWidth || el.width || 0;
      const h = el.naturalHeight || el.height || 0;
      if (w > 0 && h > 0 && w < 56 && h < 56) return true;
      return false;
    }
    return !inMediaShell;
  }

  /** When media is inside a comment thread, overlay target must sit inside that thread (not whole post). */
  function isMediaBlockContainerValidForElement(container, el) {
    if (!container || !el) return false;
    const commentRoot = el.closest(
      'shreddit-comment, [data-testid="comment-tree"], [data-testid="comment"], [id^="comment-"]'
    );
    if (!commentRoot) return true;
    if (container === commentRoot) return false;
    return commentRoot.contains(container);
  }

  function getRedditSearchChromeBottomPx() {
    const b =
      document.querySelector('[role="banner"]') ||
      document.querySelector('reddit-header') ||
      document.querySelector('shreddit-header') ||
      document.querySelector('header');
    if (!b) return 72;
    return b.getBoundingClientRect().bottom + 6;
  }

  /** True if rect overlaps the sticky header/search vertical band (blocked overlay must not sit here). */
  function rectOverlapsSearchOrHeaderBand(rect) {
    const bottom = getRedditSearchChromeBottomPx();
    return rect.top < bottom && rect.bottom > 0;
  }

  /**
   * Image-only: prefer tight media shells — never whole shreddit-post / broad post wrappers.
   * Fragile area: image media containers differ from video containers and should not reuse unsafe broad parents
   */
  function resolveRedditImageBlockContainer(img) {
    if (!img || img.tagName !== 'IMG') return null;

    const mediaFirst =
      img.closest('shreddit-aspect-ratio') ||
      img.closest('[slot="media"]') ||
      img.closest('faceplate-img') ||
      img.closest('shreddit-gallery') ||
      img.closest('[data-testid="post-media"]') ||
      img.closest('[data-testid="post-media-container"]') ||
      img.closest('figure');

    if (mediaFirst && !isRedditTopChromeOrSearchRegion(mediaFirst)) return mediaFirst;

    const link = img.closest('a[href*="redd.it"]');
    if (link && !isRedditTopChromeOrSearchRegion(link)) return link;

    const ir = img.getBoundingClientRect();
    let p = img.parentElement;
    for (let i = 0; i < 8 && p && p !== document.body; i++) {
      const tag = (p.tagName || '').toLowerCase();
      if (tag === 'shreddit-post' || tag === 'article' || (tag === 'div' && p.classList?.contains?.('Post'))) {
        break;
      }
      if (isRedditTopChromeOrSearchRegion(p)) {
        p = p.parentElement;
        continue;
      }
      const pr = p.getBoundingClientRect();
      if (pr.height <= ir.height * 1.3 && pr.width >= ir.width * 0.85 && pr.top >= ir.top - 6) return p;
      p = p.parentElement;
    }

    p = img.parentElement;
    if (p && !isRedditTopChromeOrSearchRegion(p)) {
      const pr = p.getBoundingClientRect();
      if (pr.height <= ir.height * 1.45) return p;
    }
    return null;
  }

  /**
   * Reject image overlay targets that are too tall or overlap sticky search/header — fall back to tighter media box.
   * Fragile area: Reddit image overlay must stay inside image media bounds
   */
  function finalizeRedditImageOverlayContainer(img, candidate) {
    if (!candidate || !img) return null;
    if (isRedditTopChromeOrSearchRegion(candidate)) return null;

    const ir = img.getBoundingClientRect();
    const chromeB = getRedditSearchChromeBottomPx();
    const maxH = Math.min(window.innerHeight * 0.58, 720);

    const score = (node) => {
      if (!node?.getBoundingClientRect) return null;
      const r = node.getBoundingClientRect();
      return { node, r };
    };

    const isUnsafe = (r) =>
      r.height > maxH ||
      r.height > ir.height * 1.42 ||
      r.top < ir.top - 12 ||
      (rectOverlapsSearchOrHeaderBand(r) && r.top < chromeB - 4);

    let s = score(candidate);
    if (!s) return null;
    if (!isUnsafe(s.r) && s.r.top >= chromeB - 6) return candidate;

    const tighter =
      img.closest('shreddit-aspect-ratio') ||
      img.closest('[slot="media"]') ||
      img.closest('faceplate-img') ||
      img.closest('shreddit-gallery') ||
      img.closest('[data-testid="post-media"]') ||
      img.closest('[data-testid="post-media-container"]') ||
      img.closest('figure') ||
      img.parentElement;

    if (tighter && tighter !== candidate && candidate.contains(tighter) && !isRedditTopChromeOrSearchRegion(tighter)) {
      const t = score(tighter);
      if (t && !isUnsafe(t.r) && t.r.top >= chromeB - 6) return tighter;
    }

    let p = img.parentElement;
    for (let i = 0; i < 6 && p; i++) {
      if ((p.tagName || '').toLowerCase() === 'shreddit-post') break;
      if (!isRedditTopChromeOrSearchRegion(p)) {
        const u = score(p);
        if (u && !isUnsafe(u.r) && u.r.top >= chromeB - 6) return p;
      }
      p = p.parentElement;
    }
    return null;
  }

  /**
   * Video path + legacy shared helpers — unchanged for video; images use resolveRedditImageBlockContainer instead.
   * Fragile area: Reddit blocked media layer must not cover top navigation/search UI
   */
  function resolveRedditMediaBlockContainer(el, isImg) {
    const mediaFirst =
      el.closest('shreddit-aspect-ratio') ||
      el.closest('[slot="media"]') ||
      el.closest('faceplate-img') ||
      el.closest('shreddit-gallery') ||
      el.closest('[data-testid="post-media"]') ||
      el.closest('[data-testid="post-media-container"]') ||
      (!isImg ? el.closest('shreddit-player') : null) ||
      (!isImg ? el.closest('mux-player') : null) ||
      (isImg ? el.closest('figure') : null);

    if (mediaFirst && !isRedditTopChromeOrSearchRegion(mediaFirst)) return mediaFirst;

    const postScoped =
      el.closest('shreddit-post') ||
      el.closest('[id^="post-"]') ||
      el.closest('[id^="t3_"]') ||
      el.closest('article[class*="Post"]') ||
      el.closest('.Post');

    if (postScoped && !isRedditTopChromeOrSearchRegion(postScoped)) {
      const inMultiPostArticle = postScoped.tagName === 'ARTICLE' &&
        postScoped.querySelectorAll('shreddit-post, [id^="t3_"]').length > 1;
      if (!inMultiPostArticle) return postScoped;
    }

    if (isImg) {
      const link = el.closest('a[href*="redd.it"]');
      if (link && !isRedditTopChromeOrSearchRegion(link)) return link;
    }

    let p = el.parentElement;
    for (let i = 0; i < 4 && p && p !== document.body; i++) {
      if (!isRedditTopChromeOrSearchRegion(p)) return p;
      p = p.parentElement;
    }
    return el.parentElement;
  }

  /** Fragile area: Games click interception must stay narrow and not catch unrelated links */
  let gamesNavClickBound = false;
  function onGamesNavigationClickCapture(e) {
    if (!isPro || !platformEnabled || !isEnabled) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    for (let i = 0; i < path.length; i++) {
      const n = path[i];
      if (!n || n.nodeType !== 1) continue;
      if (n.tagName === 'A' && n.hasAttribute('href')) {
        const href = n.getAttribute('href') || n.href || '';
        if (isRedditGamesNavigationHref(href)) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          try {
            const abs = new URL(href, location.href).href;
            showGamesClickInterceptOverlay(abs);
          } catch (_) {
            clearPendingGamesNavigation();
          }
          return;
        }
      }
    }
  }

  /**
   * Fragile area: target the left sidebar Games section wrapper only (overlay mask, not other sidebar sections)
   */
  const GAMES_ON_REDDIT_HEADING_TEXT = 'Games on Reddit';

  function isRedditLeftSidebarOnlyContext(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest?.('main, [role="main"], #main-content, [data-testid="post-container"], shreddit-post')) return false;
    return !!el.closest?.('aside, [data-testid="left-nav-container"], shreddit-sidebar, reddit-sidebar-nav');
  }

  function matchesLeftSidebarGamesOnRedditHeading(el) {
    if (!isRedditLeftSidebarOnlyContext(el)) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (!['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'p', 'div', 'button'].includes(tag)) return false;
    const t = el.textContent.replace(/\s+/g, ' ').trim();
    const al = (el.getAttribute?.('aria-label') || '').trim();
    if (t === GAMES_ON_REDDIT_HEADING_TEXT) return true;
    if (al === GAMES_ON_REDDIT_HEADING_TEXT) return true;
    return false;
  }

  function findLeftSidebarGamesOnRedditHeadingElements() {
    const found = [];
    document.querySelectorAll('aside, [data-testid="left-nav-container"], shreddit-sidebar, reddit-sidebar-nav').forEach((root) => {
      if (root.closest?.('main, [role="main"], #main-content')) return;
      root.querySelectorAll('h1,h2,h3,h4,h5,h6,span,p,div,button').forEach((el) => {
        if (matchesLeftSidebarGamesOnRedditHeading(el)) found.push(el);
      });
    });
    queryAllIncludingShadow(document, '[aria-label="Games on Reddit"]').forEach((el) => {
      if (el.nodeType === 1 && isRedditLeftSidebarOnlyContext(el)) found.push(el);
    });
    return found.filter((el) => !found.some((other) => other !== el && other.contains(el)));
  }

  function resolveLeftSidebarGamesSectionWrapper(headingEl) {
    if (!headingEl) return null;
    let cur = headingEl;
    for (let i = 0; i < 14; i++) {
      const p = cur.parentElement;
      if (!p || p === document.body) break;
      if (!isRedditLeftSidebarOnlyContext(p)) break;
      const txt = p.textContent.replace(/\s+/g, ' ');
      const hasHeading = txt.includes(GAMES_ON_REDDIT_HEADING_TEXT);
      const hasGamesChild =
        !!p.querySelector('a[href*="/games"]') ||
        !!p.querySelector('[data-testid="left-nav-games"]');
      const looksLikeWholeNavColumn =
        /custom feeds/i.test(txt) &&
        txt.includes(GAMES_ON_REDDIT_HEADING_TEXT) &&
        txt.length > 4000;
      if (
        hasHeading &&
        hasGamesChild &&
        !looksLikeWholeNavColumn &&
        p.tagName !== 'ASIDE' &&
        p.getAttribute?.('data-testid') !== 'left-nav-container' &&
        txt.length < 15000
      ) {
        return p;
      }
      if (p.tagName === 'ASIDE' || p.getAttribute?.('data-testid') === 'left-nav-container') {
        if (cur !== headingEl && cur.textContent && cur.textContent.length < 12000) {
          return cur;
        }
        break;
      }
      cur = p;
    }
    return headingEl.parentElement;
  }

  /**
   * TEMPORARY DEBUG ONLY — remove before shipping stable builds.
   * Inspects the visible left-sidebar “Games on Reddit” block; does not remove, hide, or intercept anything.
   */
  function debugAuditRedditGamesSidebar() {
    const trimHtml = (html, max = 2000) => {
      if (!html || typeof html !== 'string') return '';
      return html.length > max ? `${html.slice(0, max)}… [trimmed ${html.length - max} chars]` : html;
    };

    const describe = (el) => {
      if (!el || el.nodeType !== 1) return null;
      return {
        tag: el.tagName,
        id: el.id || null,
        className: el.className != null ? String(el.className).slice(0, 400) : null,
        dataTestid: el.getAttribute?.('data-testid') || null,
        role: el.getAttribute?.('role') || null,
        ariaLabel: el.getAttribute?.('aria-label') || null,
        slot: el.getAttribute?.('slot') || null,
        name: el.getAttribute?.('name') || null
      };
    };

    const domPath = (el) => {
      const parts = [];
      let cur = el;
      for (let i = 0; i < 16 && cur && cur.nodeType === 1; i++) {
        let bit = (cur.tagName || '?').toLowerCase();
        if (cur.id) {
          try {
            bit += `#${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(cur.id) : cur.id}`;
          } catch (_) {
            bit += `#${cur.id}`;
          }
        }
        const dt = cur.getAttribute?.('data-testid');
        if (dt) bit += `[data-testid="${dt}"]`;
        parts.unshift(bit);
        cur = cur.parentElement;
      }
      return parts.join(' › ');
    };

    const collectChildHrefs = (root) => {
      const out = [];
      if (!root || !root.querySelectorAll) return out;
      root.querySelectorAll('a[href], [role="link"][href]').forEach((a) => {
        const h = a.getAttribute('href') || a.href || '';
        if (h) out.push(h.slice(0, 300));
      });
      return [...new Set(out)].slice(0, 40);
    };

    const sidebarContainer = (el) => {
      if (!el) return null;
      return (
        el.closest('aside') ||
        el.closest('[data-testid="left-nav-container"]') ||
        el.closest('shreddit-sidebar') ||
        el.closest('reddit-sidebar-nav') ||
        null
      );
    };

    let headings = findLeftSidebarGamesOnRedditHeadingElements();

    if (headings.length === 0) {
      const loose = [];
      document.querySelectorAll('aside, [data-testid="left-nav-container"], shreddit-sidebar, reddit-sidebar-nav').forEach((root) => {
        if (root.closest?.('main, [role="main"], #main-content')) return;
        root.querySelectorAll('span, h1, h2, h3, h4, div, p, button').forEach((el) => {
          if (!isRedditLeftSidebarOnlyContext(el)) return;
          if (el.querySelectorAll('*').length > 40) return;
          const t = el.textContent.replace(/\s+/g, ' ').trim();
          if (t === GAMES_ON_REDDIT_HEADING_TEXT) loose.push(el);
        });
      });
      queryAllIncludingShadow(document, '[aria-label="Games on Reddit"]').forEach((el) => {
        if (el.nodeType === 1 && isRedditLeftSidebarOnlyContext(el)) loose.push(el);
      });
      headings = loose.filter((el) => !loose.some((o) => o !== el && o.contains(el)));
    }

    console.group('%c[NoScroll] Reddit Games sidebar — DEBUG AUDIT', 'color:#3B82F6;font-weight:bold');
    if (headings.length === 0) {
      console.warn('No “Games on Reddit” heading found in left sidebar (checked text + aria-label + loose match).');
      console.groupEnd();
      return {
        found: false,
        message: 'No heading match — section may be in shadow-only tree, iframe, or different copy.'
      };
    }

    const heading = headings[0];
    const headingText = heading.textContent.replace(/\s+/g, ' ').trim();
    const resolved = resolveLeftSidebarGamesSectionWrapper(heading);

    console.log('— Short summary —');
    console.log('Heading text:', headingText);
    console.log('Heading tag:', heading.tagName, '| data-testid:', heading.getAttribute?.('data-testid') || '(none)');
    console.log('Inside nav/aside/sidebar:', {
      aside: !!heading.closest('aside'),
      leftNavContainer: !!heading.closest('[data-testid="left-nav-container"]'),
      shredditSidebar: !!heading.closest('shreddit-sidebar'),
      redditSidebarNav: !!heading.closest('reddit-sidebar-nav'),
      nav: !!heading.closest('nav')
    });
    console.log('Best programmatic wrapper (same as resolveLeftSidebarGamesSectionWrapper):', describe(resolved), domPath(resolved));

    const wrapperCandidates = [];
    let w = heading;
    for (let d = 0; d < 8 && w; d++) {
      wrapperCandidates.push({
        depth: d,
        node: w,
        summary: describe(w),
        path: domPath(w),
        textLen: (w.textContent || '').length,
        childLinkCount: w.querySelectorAll?.('a[href]').length || 0
      });
      w = w.parentElement;
      if (!w || w === document.body) break;
    }

    console.log('— Heading node (outerHTML trimmed) —');
    console.log(trimHtml(heading.outerHTML));

    console.log('— Parent wrappers (inner → outer, 8 levels) —');
    wrapperCandidates.forEach((c) => {
      console.log(`depth ${c.depth}`, c.summary, '| path:', c.path);
    });

    console.log('— Child link hrefs under resolved wrapper (if any) —');
    if (resolved) {
      console.log(collectChildHrefs(resolved));
    }

    console.log('— Wrapper candidates smallest → safer larger (3 levels) —');
    console.log('1 smallest:', describe(wrapperCandidates[0]?.node), wrapperCandidates[0]?.path);
    console.log('2 medium:', describe(wrapperCandidates[Math.min(2, wrapperCandidates.length - 1)]?.node), wrapperCandidates[Math.min(2, wrapperCandidates.length - 1)]?.path);
    console.log('3 larger:', describe(wrapperCandidates[Math.min(4, wrapperCandidates.length - 1)]?.node), wrapperCandidates[Math.min(4, wrapperCandidates.length - 1)]?.path);

    const payload = {
      found: true,
      headingText,
      heading: describe(heading),
      headingOuterHTMLTrimmed: trimHtml(heading.outerHTML),
      headingDomPath: domPath(heading),
      sidebarContainerTag: describe(sidebarContainer(heading)),
      recommendedRemovalTarget: describe(resolved),
      recommendedRemovalPath: resolved ? domPath(resolved) : null,
      wrapperCandidates: wrapperCandidates.map((c) => ({
        depth: c.depth,
        ...c.summary,
        path: c.path,
        textLen: c.textLen,
        childLinkCount: c.childLinkCount
      })),
      childHrefsUnderRecommended: resolved ? collectChildHrefs(resolved) : []
    };

    console.log('— Full JSON (copy for REDDIT_GAMES_SIDEBAR_AUDIT.md) —');
    console.log(JSON.stringify(payload, null, 2));

    console.groupEnd();

    return payload;
  }

  try {
    window.__NS_DEBUG_REDDIT_GAMES_SIDEBAR__ = debugAuditRedditGamesSidebar;
  } catch (_) {}

  /**
   * Fragile area: left sidebar Games uses a black mask + standard unblock overlay (not DOM removal)
   */
  function attachLeftSidebarGamesOverlay(container) {
    if (!container || container.nodeType !== 1) return;
    if (!isRedditLeftSidebarOnlyContext(container)) return;
    if (gamesSidebarSectionRevealed.has(container)) return;
    if (container.querySelector('[data-ns-left-sidebar-games-overlay="1"]')) return;

    injectStyles();

    if (!gamesSidebarBlockEventSent.has(container)) {
      gamesSidebarBlockEventSent.add(container);
      NS_SHARED.safeRuntimeSendMessage({ type: 'BLOCK_EVENT', platform: 'reddit' });
    }

    const secs = 15;
    const previewText = NS_SHARED.formatTimePreviewWithWillAndPlus(secs);
    const effectiveMessage = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveMessage(customMessage, isPro) : customMessage;
    const effectiveDelay = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveDelaySeconds(delaySeconds, isPro) : delaySeconds;

    container.style.position = 'relative';
    container.style.overflow = 'hidden';

    NS_SHARED.observeScrollPast(container, {
      el: container,
      duration: secs,
      platform: 'reddit',
      isRevealed: () => gamesSidebarSectionRevealed.has(container)
    });

    const stack = document.createElement('div');
    stack.className = 'ns-left-sidebar-games-stack';
    stack.setAttribute('data-ns-left-sidebar-games-overlay', '1');
    stack.style.cssText =
      'position:absolute;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;pointer-events:auto;border-radius:inherit;';

    const backdrop = document.createElement('div');
    backdrop.className = 'ns-left-sidebar-games-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.style.cssText = 'position:absolute;inset:0;background:#000;z-index:0;';

    const overlay = document.createElement('div');
    overlay.className = 'ns-overlay-item';
    overlay.setAttribute('data-ns-left-sidebar-games-unblock', '1');
    overlay.style.cssText =
      'position:relative;z-index:1;background:transparent !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important;';
    overlay.innerHTML = buildOverlayHTML('Unblock Games', previewText, effectiveMessage);

    stack.appendChild(backdrop);
    stack.appendChild(overlay);
    container.prepend(stack);

    overlay.querySelector('[data-ns-reveal]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const btn = e.currentTarget;
      NS_SHARED.createRevealCountdown(btn, effectiveDelay, () => {
        gamesSidebarSectionRevealed.add(container);
        stack.remove();
        container.style.position = '';
        container.style.overflow = '';
      });
    });
  }

  let leftSidebarGamesOverlayTimer = null;
  function scheduleLeftSidebarGamesOverlay() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    clearTimeout(leftSidebarGamesOverlayTimer);
    leftSidebarGamesOverlayTimer = setTimeout(() => {
      applyLeftSidebarGamesOverlay();
    }, 80);
  }

  function applyLeftSidebarGamesOverlay() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    if (focusMode && (isAllowedPage() || isOwnContent())) return;

    const hosts = new Set();

    findLeftSidebarGamesOnRedditHeadingElements().forEach((headingEl) => {
      const wrap = resolveLeftSidebarGamesSectionWrapper(headingEl);
      if (wrap && isRedditLeftSidebarOnlyContext(wrap)) hosts.add(wrap);
    });

    queryAllIncludingShadow(document, '[data-testid="left-nav-games"], [data-testid="reddit-games"]').forEach((el) => {
      if (!isRedditLeftSidebarOnlyContext(el)) return;
      hosts.add(el);
    });

    const hostList = [...hosts];
    const outermost = hostList.filter((h) => !hostList.some((o) => o !== h && o.contains(h)));
    outermost.forEach((host) => attachLeftSidebarGamesOverlay(host));
  }

  let gamesFeatureScanTimer = null;
  function scheduleGamesFeatureScan() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    clearTimeout(gamesFeatureScanTimer);
    gamesFeatureScanTimer = setTimeout(() => {
      if (focusMode && (isAllowedPage() || isOwnContent())) return;
      if (isRedditGamesPagePath()) return;
      scanGamesFeatureContainers();
    }, 120);
  }

  function resolveGamesFeatureOverlayTarget(el) {
    if (!el) return null;
    if (el.tagName === 'SHREDDIT-POST') {
      const inner =
        el.querySelector('[slot="media"]') ||
        el.querySelector('[data-testid="post-media"]') ||
        el.querySelector('[data-testid="post-media-container"]') ||
        el.querySelector('shreddit-aspect-ratio');
      if (inner && !isRedditTopChromeOrSearchRegion(inner)) return inner;
    }
    if (!isRedditTopChromeOrSearchRegion(el)) return el;
    return null;
  }

  function blockGamesFeatureElement(el) {
    if (!isPro || !platformEnabled) return;
    if (gamesFeatureBlocked.has(el) || gamesFeatureRevealed.has(el)) return;
    if (isRedditGamesPagePath()) return;
    if (window.location.pathname.startsWith('/message') || window.location.pathname.startsWith('/chat')) return;
    if (focusMode && (isAllowedPage() || isOwnContent())) return;

    const post = el.tagName === 'SHREDDIT-POST' ? el : el.closest('shreddit-post');
    if (post && isOwnPost(post)) {
      gamesFeatureRevealed.add(el);
      return;
    }
    if (isOwnContent()) {
      gamesFeatureRevealed.add(el);
      return;
    }

    const container = resolveGamesFeatureOverlayTarget(el);
    if (!container) return;
    if (container.querySelector('.ns-overlay-item')) return;

    gamesFeatureBlocked.add(el);
    NS_SHARED.safeRuntimeSendMessage({ type: 'BLOCK_EVENT', platform: 'reddit' });

    const secs = 15;
    const previewText = NS_SHARED.formatTimePreviewWithWillAndPlus(secs);

    container.style.position = 'relative';
    container.style.overflow = 'hidden';

    NS_SHARED.observeScrollPast(container, {
      el,
      duration: secs,
      platform: 'reddit',
      isRevealed: (x) => gamesFeatureRevealed.has(x)
    });

    injectStyles();

    const overlay = document.createElement('div');
    overlay.className = 'ns-overlay-item';
    overlay.setAttribute('data-ns-games-feature', '1');
    const effectiveMessage = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveMessage(customMessage, isPro) : customMessage;
    const effectiveDelay = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveDelaySeconds(delaySeconds, isPro) : delaySeconds;
    overlay.innerHTML = buildOverlayHTML('Unblock Games', previewText, effectiveMessage);
    container.prepend(overlay);

    overlay.querySelector('[data-ns-reveal]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const btn = e.currentTarget;
      NS_SHARED.createRevealCountdown(btn, effectiveDelay, () => {
        gamesFeatureRevealed.add(el);
        overlay.remove();
        container.style.position = '';
        container.style.overflow = '';
      });
    });
  }

  function scanGamesFeatureContainers() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    if (focusMode && (isAllowedPage() || isOwnContent())) return;
    if (isRedditGamesPagePath()) return;

    const selectors = ['shreddit-post[data-post-type="game"]', '[data-testid="reddit-games"]'];
    selectors.forEach((sel) => {
      try {
        document.querySelectorAll(sel).forEach((node) => {
          if (gamesFeatureBlocked.has(node) || gamesFeatureRevealed.has(node)) return;
          blockGamesFeatureElement(node);
        });
      } catch (_) {}
    });
  }

  function startGamesNavigationGuards() {
    if (!isPro || !platformEnabled) return;
    applyLeftSidebarGamesOverlay();
    scheduleLeftSidebarGamesOverlay();
    if (!gamesNavClickBound) {
      gamesNavClickBound = true;
      document.addEventListener('click', onGamesNavigationClickCapture, true);
    }
    scheduleGamesFeatureScan();
  }

  // ── Main blocking logic ─────────────────────────────────────────────────────
  function start() {
    processMedia();
    startGamesNavigationGuards();

    const mo = new MutationObserver((muts) => {
      if (!isEnabled) return;
      
      muts.forEach(m => {
        if (m.type === 'childList') scheduleLeftSidebarGamesOverlay();
        if (m.type === 'attributes' && (m.attributeName === 'href' || m.attributeName === 'aria-label')) {
          scheduleLeftSidebarGamesOverlay();
        }

        // Watch for src changes
        if (m.type === 'attributes' && m.attributeName === 'src') {
          const el = m.target;
          if (el.tagName === 'IMG' && isRedditPostImage(el) && !blocked.has(el) && !revealed.has(el)) {
            setTimeout(() => blockMedia(el), 50);
          }
        }
        
        m.addedNodes.forEach(node => {
          if (node.nodeType !== 1) return;
          
          // Videos (include shadow-hosted <video>, e.g. mux-player)
          if ((node.tagName === 'VIDEO' || node.tagName === 'SHREDDIT-PLAYER') && !blocked.has(node) && !revealed.has(node)) {
            setTimeout(() => blockMedia(node), 50);
          }
          queryAllIncludingShadow(node, 'video').forEach((vel) => {
            if (!blocked.has(vel) && !revealed.has(vel)) setTimeout(() => blockMedia(vel), 50);
          });
          node.querySelectorAll?.('shreddit-player').forEach((sp) => {
            if (!blocked.has(sp) && !revealed.has(sp)) setTimeout(() => blockMedia(sp), 50);
          });
          
          // Images
          if (node.tagName === 'IMG' && isRedditPostImage(node) && !blocked.has(node) && !revealed.has(node)) {
            setTimeout(() => blockMedia(node), 60);
          }
          node.querySelectorAll?.('img').forEach(img => {
            if (isRedditPostImage(img) && !blocked.has(img) && !revealed.has(img)) setTimeout(() => blockMedia(img), 60);
          });

          scheduleGamesFeatureScan();
        });
      });

    });
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'href', 'aria-label']
    });
  }

  function processMedia() {
    if (!isPro || !platformEnabled || !isEnabled) return;
    if (window.location.pathname.startsWith('/message') || window.location.pathname.startsWith('/chat')) return;
    if (focusMode && (isAllowedPage() || isOwnContent())) return;
    if (isRedditGamesPagePath()) return;

    scheduleGamesFeatureScan();

    queryAllIncludingShadow(document, 'video').forEach((vel) => {
      if (!blocked.has(vel) && !revealed.has(vel)) blockMedia(vel);
    });
    document.querySelectorAll('shreddit-player').forEach((sp) => {
      if (!blocked.has(sp) && !revealed.has(sp)) blockMedia(sp);
    });
    document.querySelectorAll('img').forEach(img => {
      if (isRedditPostImage(img) && !blocked.has(img) && !revealed.has(img)) blockMedia(img);
    });
  }

  function blockMedia(el) {
    if (!isPro || !platformEnabled) return;
    if (blocked.has(el) || revealed.has(el)) return;
    if (window.location.pathname.startsWith('/message') || window.location.pathname.startsWith('/chat')) return;
    if (focusMode && (isAllowedPage() || isOwnContent())) return;

    const isVideo = el.tagName === 'VIDEO' || el.tagName === 'SHREDDIT-PLAYER';
    const isImg = el.tagName === 'IMG';
    const mediaContextEl = isVideo ? getRedditVideoLightDomContext(el) : el;
    const htmlVideo = isVideo ? findRedditNestedVideoElement(el) : null;

    // Find the post container (post-scoped only — avoid page-wide <article>)
    const postContainer = mediaContextEl.closest('shreddit-post') ||
                         mediaContextEl.closest('[id^="post-"]') ||
                         mediaContextEl.closest('[id^="t3_"]') ||
                         mediaContextEl.closest('article[class*="Post"]') ||
                         mediaContextEl.closest('.Post');
    
    // Skip if this is own content
    if (postContainer && isOwnPost(postContainer)) {
      revealed.add(el);
      return;
    }
    
    if (isOwnContent()) {
      revealed.add(el);
      return;
    }

    if (shouldSkipMediaBlockForRedditUi(isVideo ? mediaContextEl : el)) {
      revealed.add(el);
      return;
    }

    const rawImg = isImg ? resolveRedditImageBlockContainer(el) : null;
    const container = isImg
      ? finalizeRedditImageOverlayContainer(el, rawImg)
      : resolveRedditMediaBlockContainer(mediaContextEl, false);

    if (!container) return;
    if (container.querySelector('.ns-overlay-item')) return;
    if (!isMediaBlockContainerValidForElement(container, isVideo ? mediaContextEl : el)) {
      revealed.add(el);
      return;
    }

    blocked.add(el);
    NS_SHARED.safeRuntimeSendMessage({ type: 'BLOCK_EVENT', platform: 'reddit' });

    let duration = null;
    const vid = htmlVideo;
    if (isVideo && vid && vid.duration && isFinite(vid.duration)) duration = Math.round(vid.duration);
    const fallback = isVideo ? 15 : 15;
    const secs = duration != null ? duration : fallback;
    const previewText = NS_SHARED.formatTimePreviewWithWillAndPlus(secs);

    if (isVideo && vid && vid.tagName === 'VIDEO') {
      NS_SHARED.safePauseVideo(vid);
      vid.style.pointerEvents = 'none';
    }

    container.style.position = 'relative';
    if (isImg) container.style.overflow = 'hidden';

    NS_SHARED.observeScrollPast(container, {
      el,
      duration: secs,
      platform: 'reddit',
      isRevealed: (x) => revealed.has(x)
    });

    // Inject styles with FIXED button alignment
    injectStyles();

    const overlay = document.createElement('div');
    overlay.className = 'ns-overlay-item';
    const effectiveMessage = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveMessage(customMessage, isPro) : customMessage;
    const effectiveDelay = window.NoScrollFeatures ? NoScrollFeatures.getEffectiveDelaySeconds(delaySeconds, isPro) : delaySeconds;
    overlay.innerHTML = buildOverlayHTML(isImg ? 'Unblock Image' : 'Unblock Video', previewText, effectiveMessage);
    container.prepend(overlay);

    overlay.querySelector('[data-ns-reveal]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const btn = e.currentTarget;
      NS_SHARED.createRevealCountdown(btn, effectiveDelay, () => {
        revealed.add(el);
        overlay.remove();
        if (isVideo && vid && vid.tagName === 'VIDEO') {
          vid.style.pointerEvents = '';
          NS_SHARED.safePlayVideo(vid);
        }
        container.style.position = '';
        if (isImg) container.style.overflow = '';
      });
    });
  }

  // ── Build overlay HTML with proper centered layout ──────────────────────────
  function buildOverlayHTML(label, previewText = null, msg = null) {
    const preview = previewText ? `<p class="ns-item-preview">${previewText}</p>` : '';
    const message = msg != null ? msg : customMessage;
    return `<div class="ns-item-inner"><span class="ns-item-logo">NoScroll</span><p class="ns-item-msg">${message}</p>${preview}<button class="ns-item-btn" data-ns-reveal>${label}</button></div>`;
  }

  // ── Inject styles with FIXED alignment ──────────────────────────────────────
  function injectStyles() {
    if (document.getElementById('ns-item-styles')) return;
    const s = document.createElement('style');
    s.id = 'ns-item-styles';
    // Fixed: proper centering of content and button
    s.textContent = `
      .ns-overlay-item {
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
      .ns-item-inner {
        text-align: center;
        padding: 16px 20px;
        max-width: 260px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .ns-item-logo {
        display: block;
        font-size: 10px;
        font-weight: 700;
        color: #3B82F6;
        letter-spacing: 0.2em;
        text-transform: uppercase;
        margin-bottom: 10px;
      }
      .ns-item-msg {
        font-size: 13px;
        color: #EDEDED;
        line-height: 1.45;
        margin-bottom: 14px;
        text-align: center;
      }
      .ns-item-preview {
        font-size: 11px;
        color: #10B981;
        margin-bottom: 12px;
      }
      .ns-item-btn {
        background: #3B82F6;
        color: #fff;
        border: none;
        padding: 8px 20px;
        border-radius: 99px;
        font-size: 12px;
        font-family: inherit;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 0.2s;
        white-space: nowrap;
        margin: 0 auto;
      }
      .ns-item-btn:hover {
        background: #2563EB;
      }
      .ns-item-btn:disabled {
        opacity: 0.6;
        cursor: default;
      }
    `;
    document.head.appendChild(s);
  }

  function removeAllOverlays() {
    document.getElementById('ns-reddit-games-guard-overlay')?.remove();
    clearPendingGamesNavigation();
    document.querySelectorAll('[data-ns-left-sidebar-games-overlay="1"]').forEach((el) => el.remove());
    document.querySelectorAll('.ns-overlay-item').forEach(o => o.remove());
  }

  // ── Focus Mode (Profile pages and messages — safe zone) ─────────────────────────
  // Profile pages = ANY /user/ route (own or other users). Fully unblocked in Focus Mode ON.
  function isAllowedPage() {
    const path = window.location.pathname;
    // Any profile page: /user/username (posts, comments, saved, overview, etc.)
    if (path.startsWith('/user/')) return true;
    // Settings, submit, messages, chat, account
    return path.startsWith('/settings') ||
           path.startsWith('/submit') ||
           path.startsWith('/message') ||
           path.startsWith('/chat') ||
           path.startsWith('/account');
  }

  function updateFocusIndicator() {
    NS_SHARED.removeFocusIndicator();
    if (showFocusIndicator) NS_SHARED.addFocusIndicator();
  }

  function enableFocusMode() {
    if (!document.getElementById('ns-focus-css')) {
      const css = document.createElement('style');
      css.id = 'ns-focus-css';
      css.textContent = `
        /* Hide feeds only when NOT on safe zone (own profile, messages, etc.) */
        body:not(.ns-allowed-page) [data-testid="post-container"],
        body:not(.ns-allowed-page) shreddit-post,
        body:not(.ns-allowed-page) main .post,
        body:not(.ns-allowed-page) [data-testid="frontpage-sidebar"] {
          display: none !important;
        }
        /* Focus Mode popup buttons: override Reddit global styles for proper centering */
        #ns-focus-overlay button {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          line-height: 1 !important;
          box-sizing: border-box !important;
          font-family: 'Outfit', -apple-system, sans-serif !important;
        }
      `;
      document.head.appendChild(css);
    }
    const path = window.location.pathname;
    const isBlockedPath = path === '/' || path.startsWith('/r/') || path.startsWith('/search');
    const allowed = isAllowedPage() || isOwnContent();
    document.body?.classList.toggle('ns-allowed-page', focusMode && allowed);
    if (showFocusIndicator) NS_SHARED.addFocusIndicator();
  }

  function disableFocusMode() {
    document.getElementById('ns-focus-css')?.remove();
    document.body?.classList.remove('ns-allowed-page');
    NS_SHARED.removeFocusIndicator();
    NS_SHARED.removeFocusModeOverlay();
  }
})();
