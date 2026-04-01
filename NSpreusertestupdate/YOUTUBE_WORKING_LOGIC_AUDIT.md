# YouTube Working Logic Audit

This document audits the **current working YouTube implementation** as it exists now, with no behavior changes.

## A. Files Involved

- `content/youtube.js`  
  Primary implementation for YouTube Shorts blocking, overlay lifecycle, playback lock, Focus Mode handling, and unblock flow.
- `content/shared.js`  
  Shared safety helpers used by YouTube logic:
  - `NS_SHARED.safePauseVideo()`
  - `NS_SHARED.safePlayVideo()`
  - `NS_SHARED.safeSetMuted()`
  - `NS_SHARED.safeSetCurrentTime()`
  - `NS_SHARED.safeRuntimeSendMessage()`
  - overlay/focus CSS helpers used by YouTube
- `lib/features.js` (read indirectly)  
  Optional feature values (`NoScrollFeatures`) for effective message and reveal delay.
- `manifest.json`  
  Wires script load order: `lib/features.js`, `content/shared.js`, then `content/youtube.js`.

## B. Entry Points

Main triggers that start or refresh YouTube blocking logic:

1. **Initial load** (`chrome.storage.local.get(...)`)
   - Calls `checkAndBlock()` and `runHideLoop()` when enabled.
2. **Settings changes** (`chrome.storage.onChanged`)
   - Re-evaluates and re-runs `checkAndBlock()` depending on toggles.
3. **SPA/navigation hooks**
   - `history.pushState` wrapper
   - `popstate`
   - `yt-navigate-finish`
   - `yt-page-data-updated`
   - URL poll (`setInterval` every 400ms)
   - All feed into `onNav()`.
4. **Playback event hook**
   - Capture `document.addEventListener('play', ..., true)` to re-enforce blocked pause/mute during blocked states.

## C. Active Target Resolution

Current active Short resolution is intentionally simple:

- `isShortUrl()` gates Shorts context: pathname `/shorts` or `/shorts/...`.
- `getActiveShortVideo()` resolves current target via `document.querySelector('video')` and requires `isConnected`.
- `waitForActiveShortVideo(onReady)` retries up to 20 times, every 100ms, to avoid attaching too early before Shorts media mounts.
- `syncBlockedShortPlaybackLock()` uses that resolver and then starts lock on resolved video.

Important: there is **no separate container resolver/shield target** in the current version; target is the active `video` element.

## D. Overlay Lifecycle

### Non-Focus Mode (Shorts friction overlay)

- `checkAndBlock()` -> if Shorts and not focus mode and no active overlay -> `showBlockedOverlay()`.
- `showBlockedOverlay()`:
  - sets `overlayActive = true`
  - syncs playback lock immediately
  - sends block event (`BLOCK_EVENT`)
  - schedules overlay DOM insert after 400ms
  - inserts `#ns-overlay` into `document.body`
  - wires buttons:
    - Back (`#ns-back`)
    - Close (`#ns-close`)
    - Unblock (`#ns-continue`)

### Focus Mode (Creator Mode overlay)

- `checkAndBlock()` and `onNav()` call `showFocusModeOverlay()` on Shorts in focus mode.
- If `#ns-focus-overlay` already exists, it re-syncs playback lock on current Short and returns.
- Focus overlay is inserted into `document.body` as full-screen element `#ns-focus-overlay`.

Re-show/avoid re-show conditions:

- `overlayActive` prevents duplicate `#ns-overlay`.
- Existing DOM check prevents duplicate `#ns-focus-overlay`.

## E. Playback Control Lifecycle

Core playback suppression primitives:

- State:
  - `currentBlockedShortVideo`
  - `shortPlaybackLockInterval`
- Functions:
  - `enforceBlockedShortPlayback()`
  - `startBlockedShortPlaybackLock(video)`
  - `stopBlockedShortPlaybackLock()`
  - `syncBlockedShortPlaybackLock()`

Behavior details:

1. `enforceBlockedShortPlayback()` applies:
   - `NS_SHARED.safeSetMuted(video, true)`
   - `NS_SHARED.safePauseVideo(video)`
2. In non-focus + friction overlay mode (`#ns-overlay` present), it also iterates all connected `video` nodes and applies mute/pause to prevent background audio leakage.
3. `startBlockedShortPlaybackLock(video)`:
   - sets tracked blocked video
   - applies immediate enforcement
   - starts single 250ms interval (if not already running)
   - each tick:
     - requires overlay to still exist (`#ns-overlay` or `#ns-focus-overlay`)
     - requires Shorts URL
     - re-resolves active video if stale
     - re-applies enforcement
4. Capture `play` listener re-applies enforcement when video tries to auto-resume while blocked.

What made it reliable in this implementation:

- **bounded retry attach** (`waitForActiveShortVideo`) + **continuous lock interval** + **play-event re-enforcement**.

## F. Reveal Lifecycle

Unblock flow is in `showBlockedOverlay()` for `#ns-continue`:

1. Runs reveal countdown via `NS_SHARED.createRevealCountdown(...)`.
2. On completion:
   - resolves reveal target (`currentBlockedShortVideo` if connected, else current active video)
   - stops blocked playback lock
   - removes friction overlay
   - calls `resumeUnblockedShortVideo(revealVideo)`
   - fallback one-time retry at 120ms if first resume fails
3. `resumeUnblockedShortVideo(...)` does:
   - `safeSetCurrentTime(video, 0)`
   - `safeSetMuted(video, false)`
   - `safePlayVideo(video)`

This is what ensures video stays blocked until Unblock, then resumes intentionally.

## G. Route / Visibility / Stale Node Handling

Current handling present:

- **SPA route handling**: `onNav()` called from pushState/popstate/YouTube events + 400ms URL poll.
- **Shorts exit cleanup**: if not Shorts URL, `stopBlockedShortPlaybackLock()`.
- **Stale node handling**: lock interval checks `isConnected` and attempts to rebind to current active video.
- **Overlay lifecycle cleanup**:
  - `removeOverlay()` can stop lock when focus overlay is absent.
  - `disableFocusMode()` always stops lock.
  - focus overlay Return/Close handlers stop lock.

Current handling not present:

- No `visibilitychange` or explicit `window.focus` hook in this current version.

## H. Reusable Cross-Platform Pattern

Recommended platform-agnostic pattern derived from working YouTube code:

1. **Detect blocked context**
   - URL/page mode + ownership exceptions.
2. **Resolve active media safely**
   - small bounded retry helper; require connected target.
3. **Attach overlay**
   - append once, keep idempotent.
4. **Suppress blocked playback/viewability**
   - immediate mute+pause on target
   - maintain via one interval while blocked
   - optional `play` capture hook to re-apply when platform auto-resumes
5. **Maintain blocked state**
   - keep one tracked media reference + one interval only
   - refresh reference if stale.
6. **Restore on unblock**
   - stop lock first
   - remove overlay
   - restore media state intentionally (seek 0, unmute, play)
   - one short retry for transient remount timing.
7. **Clear stale state on nav/mode change**
   - centralized stop/cleanup on route exit and mode toggles.

## I. Platform-Specific Warnings

YouTube-specific pieces that should **not** be copied blindly:

- YouTube event hooks:
  - `yt-navigate-finish`
  - `yt-page-data-updated`
  - pushState interception used in this file.
- Shorts URL matcher is YouTube-specific (`/shorts`).
- Own-content detection logic uses YouTube channel/profile DOM/url shapes.
- Focus Mode overlay copy and YouTube return routes:
  - `https://www.youtube.com/feed/you`
  - `https://www.youtube.com/feed/subscriptions`
- Sidebar/home/feed selectors in `injectShortsCSS`, `hideShortElements`, `enableFocusMode`.

## J. Suggested Reuse Order

Safest reuse sequence on other platforms:

1. **Shared safe media helpers** (`safeSetMuted`, `safePauseVideo`, `safePlayVideo`, `safeSetCurrentTime`).
2. **One-target + one-interval blocked lock model**.
3. **Bounded active-target retry helper** before starting lock.
4. **Capture play-event re-enforcement** if platform auto-resumes media.
5. **Unblock resume contract** (stop lock -> remove overlay -> seek/unmute/play + short retry).
6. Then add platform-specific detection and route hooks.

## Implementation Map (Current)

### State
- `overlayActive`
- `currentBlockedShortVideo`
- `shortPlaybackLockInterval`
- `focusMode`
- `isEnabled`, `platformEnabled`

### Core Shorts Blocking (Non-Focus)
- `checkAndBlock()`
- `showBlockedOverlay()`
- `removeOverlay()`
- `getShortDuration()`

### Playback Lock / Attach Timing
- `getActiveShortVideo()`
- `waitForActiveShortVideo(onReady)`
- `syncBlockedShortPlaybackLock()`
- `startBlockedShortPlaybackLock(video)`
- `enforceBlockedShortPlayback()`
- `stopBlockedShortPlaybackLock()`
- `document.addEventListener('play', ..., true)`

### Reveal / Restore
- `resumeUnblockedShortVideo(preferredVideo)`
- `#ns-continue` handler in `showBlockedOverlay()`

### Focus Mode Path
- `showFocusModeOverlay()`
- `enableFocusMode()`
- `disableFocusMode()`
- `isAllowedPage()`

### Navigation / Lifecycle
- `onNav()`
- pushState wrapper + `popstate` + `yt-navigate-finish` + `yt-page-data-updated` + URL polling interval
