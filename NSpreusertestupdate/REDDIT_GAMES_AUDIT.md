# Reddit Games — structure audit (debug only)

**Date:** 2026-04-01  
**Scope:** Documentation and codebase analysis only. **No behavior changes** were made for this audit.

**Important limitation:** This file was produced from **static analysis of this repo’s `content/reddit.js`** plus **public product/developer documentation**. **Exact live DOM selectors, hierarchy, and routes must be confirmed in Chrome DevTools** on `https://www.reddit.com` (see **Manual verification checklist** at the end). Where live data is unknown, sections are marked **VERIFY IN BROWSER**.

---

## Executive summary (for implementers)

| Question | Answer |
|----------|--------|
| **Why Games is often not “blocked” like normal media** | NoScroll Reddit targets **`IMG`** (with a **narrow redd.it CDN allowlist**), **`VIDEO`**, and **`SHREDDIT-PLAYER`**. Reddit Games / Devvit experiences are often **`iframe`**, **canvas/WebGL**, or **custom embeds** without those tags or URLs — so they never enter `processMedia` / `blockMedia`. |
| **Safest future fix path** | Add a **separate, explicit Games/Devvit detection path** (route + `data-testid` / host tag names) and apply **contained** blocking (same “small box” rules as media), **after** DevTools confirms stable selectors. Avoid reusing broad `shreddit-post` overlays for interactive surfaces. |
| **Skip Games-specific blocking for now?** | **Reasonable to defer** until selectors and embed types are confirmed on real pages; otherwise risk breaking **navigation**, **sidebar**, or **in-iframe** Reddit UI. |

---

## A. Left sidebar — Games section / items

**VERIFY IN BROWSER:** Inspect the left rail on the home feed and note:

- Outer container (e.g. `aside`, `nav`, `[data-testid="..."]`).
- How “Games” is labeled (visible text, `aria-label`, icon-only).
- Whether items are `<a href="...">`, buttons, or custom elements (`faceplate-*`, `shreddit-*`).

**Inferred (non-authoritative):**

- Reddit often places secondary navigation in a **sidebar** region; Focus Mode in this extension already references **`[data-testid="frontpage-sidebar"]`** (see `enableFocusMode` injected CSS in `content/reddit.js`). Games entries may live **inside** or **outside** that subtree depending on layout experiments.
- Sidebar Games links are **navigation**, not “post media”; the current **media blocker** does not scan for “Games” text — it only reacts to **video / shreddit-player / qualifying images**.

**Code touchpoint (sidebar visibility only, not Games-specific):** `enableFocusMode()` — CSS selector `[data-testid="frontpage-sidebar"]`.

---

## B. In-feed — Games posts / cards

**VERIFY IN BROWSER:** On the main feed, find at least one **Games** card/post and record:

- Root element tag name (e.g. `shreddit-post`, `article`, custom element).
- Whether the playable area is an **`iframe`**, **`canvas`**, shadow-rooted **`video`**, or something else.
- Any **`data-testid`**, **`data-click-id`**, or class substrings containing `game`, `devvit`, `play`, `embed`, `interactive`.
- Whether a **preview image** uses `i.redd.it` / `preview.redd.it` or a **different CDN** (e.g. static assets, third-party game art).

**Public context (product, not DOM):**

- Reddit’s **Devvit** / **Games on Reddit** stack allows **web games** (e.g. Devvit Web) that may not present as classic Reddit-hosted images/videos. See [Games on Reddit (developers)](https://developers.reddit.com/docs/introduction/intro-games).

**Why the current implementation likely misses these:**

From **`content/reddit.js`** (current tree):

1. **`isRedditPostImage(img)`** returns true only when `src` includes:
   - `i.redd.it`, `preview.redd.it`, or `external-preview.redd.it`  
   Game promos may use **other** image URLs → images **ignored**.
2. **`processMedia()`** only queries:
   - `document.querySelectorAll('video, shreddit-player')`
   - `document.querySelectorAll('img')` filtered by `isRedditPostImage`  
   **No** `iframe`, **no** `canvas`, **no** Devvit-specific hosts.
3. **`start()`** `MutationObserver` watches added nodes for the same tags; **no** iframe/canvas path.
4. **`resolveRedditMediaBlockContainer()`** resolves overlays to **post media** patterns (`shreddit-aspect-ratio`, `[slot="media"]`, `faceplate-img`, `shreddit-gallery`, post-media testids, `figure`, or `shreddit-post` / post ids). A **game embed** may use **different** wrappers or sit in an **iframe** with no redd.it `img` inside the same tree.

---

## C. Direct Games route / path patterns

**VERIFY IN BROWSER:** From the Games sidebar or a deep link, note the **pathname** (e.g. `/games`, `/r/.../...`, query params).

**Public references (routes not confirmed here):**

- Developer docs discuss **Games** and **Devvit** as products; **exact** consumer URLs change with A/B tests and regions.
- Community discovery mentions feeds like **Games Feed** / **Community Drawer** in **marketing/developer** copy — **not** a guaranteed stable path for extensions.

**This codebase:** `applySafeZone()` / `isAllowedPage()` / `isBlockedPath` **do not** mention `games`. Blocking scope is **not** route-aware for Games.

---

## D. Why current Reddit blocking likely misses Games

1. **Target mismatch:** Blocking is built around **`IMG` + redd.it-style URLs** and **`VIDEO` / `SHREDDIT-PLAYER`**. Games often **do not** expose that combination.
2. **Embeds:** **`iframe`**-hosted games are invisible to selectors that only list `video` / `img`.
3. **No Games-specific hooks:** There is **no** branch for `data-*` game markers, Devvit app ids, or pathname `/games` in **`processMedia`**, **`blockMedia`**, or **`isRedditPostImage`**.
4. **Container resolution:** **`resolveRedditMediaBlockContainer`** assumes **standard post media** structure; interactive game surfaces may not match `faceplate-img` / `shreddit-gallery` / `post-media` testids.
5. **Sidebar:** Games **navigation** is not “media” in the sense of `blockMedia`; hiding it would be a **different** feature (and overlaps **Focus Mode** sidebar hiding conceptually — still not Games-specific).

---

## E. Safest possible future blocking approach (design only)

1. **Confirm** stable signals in DevTools: **route prefix(es)**, **`data-testid`**, host tag names (`iframe` boundaries), and whether Reddit marks a post type as “game”.
2. **Prefer** blocking **inside the smallest interactive container** (e.g. iframe parent or Devvit root), **not** full `shreddit-post`, mirroring the extension’s media-overlay containment goals.
3. **Separate** “Games / interactive embed” from “image/video friction” so **title/metadata** can stay visible if desired (same product choice as current Reddit media behavior).
4. **Gate** on **pathname + element probes** before touching global selectors — reduces risk to **header/search** and **sidebar**.
5. **Test** scroll, SPA navigation, and **Reveal** flows so **pointer-events** and **z-index** do not break Reddit’s own game chrome.

---

## F. What should NOT be touched casually (breakage risk)

- **`reddit-header` / `shreddit-header` / `[role="banner"]`** — overlays here break **search** and **top nav** (this file’s `isRedditTopChromeOrSearchRegion` already treats these as hot zones).
- **Broad `document.body` or `main` hiding** — risks **full-page blackouts** and breaks non-feed pages.
- **Arbitrary `iframe` styling** inside third-party or Reddit-owned frames without a **known container** — can break **game input**, **audio**, or **Reddit’s own UI** inside the embed.
- **Focus Mode CSS** (`enableFocusMode`) — already hides large regions; **do not** mix Games experiments into Focus Mode without a **separate** flag and QA.
- **MutationObserver scope explosion** — observing every attribute on every node can hurt performance; any Games hook should stay **narrow**.

---

## G. Implementation map — `content/reddit.js` (future update points)

**No code was changed.** The following functions/selectors are the **natural** places to extend **after** live DOM verification:

| Area | Function / location | Role today | Likely future Games touch |
|------|---------------------|------------|---------------------------|
| Image allowlist | `isRedditPostImage` | Whitelists redd.it-style `src` | Only if Games thumbnails use **consistent** CDN patterns (avoid widening blindly) |
| Media scan | `processMedia` | Queries `video`, `shreddit-player`, `img` | Add **Games/Devvit** discovery (e.g. `iframe`, custom host, `queryAllIncludingShadow` if reintroduced) |
| DOM watch | `start()` → `MutationObserver` | Watches `video`, `shreddit-player`, `img` | Same as `processMedia` for new node types |
| Block entry | `blockMedia` | Pauses video, builds overlay, attaches to container | Possibly branch for **non-video** interactive targets (careful) |
| Container | `resolveRedditMediaBlockContainer` | Picks media/post shell for overlay | Add **game-specific** inner wrappers **only** if stable in DOM |
| Chrome guard | `isRedditTopChromeOrSearchRegion` | Excludes header/search | Reuse for any Games UI that might sit high on the page |
| Focus Mode | `enableFocusMode` | Hides feed + `[data-testid="frontpage-sidebar"]` | **Do not** conflate with Games without product spec |
| Safe zone paths | `applySafeZone` / `isBlockedPath` | `/`, `/r/`, `/search` | Optional **Games route** policy (product decision) |
| Allowed pages | `isAllowedPage` | `/user/`, settings, etc. | Optional: treat `/games` as allowed/blocked (product decision) |

**Selectors/strings currently tied to Reddit (non-Games-specific):**  
`shreddit-post`, `[id^="post-"]`, `[id^="t3_"]`, `[data-testid="post-container"]`, `[data-testid="frontpage-sidebar"]`, `shreddit-aspect-ratio`, `[slot="media"]`, `faceplate-img`, `shreddit-gallery`, `[data-testid="post-media"]`, `[data-testid="post-media-container"]`.

---

## Manual verification checklist (required to complete this audit)

Complete in **Chrome DevTools → Elements**, on a logged-in session:

1. **Sidebar:** Left rail → **Games** section → copy **outer HTML** snippet and **selector path** to the list container and one item.
2. **In-feed:** One **Games** card → note **root** element, **iframe/canvas/video/img** presence, and **data-* / class** hooks.
3. **Direct page:** Open **Games** from Reddit’s UI → record **full URL path** and repeat structure notes for **main content** vs feed.
4. **Console:** Note any **custom element** names (e.g. `shreddit-*`, `faceplate-*`) not listed above.

Paste findings into sections **A–C** (or attach screenshots + selector notes in your issue tracker).

---

## References

- [Games on Reddit — Reddit for Developers](https://developers.reddit.com/docs/introduction/intro-games) (product overview; not live DOM)
- Local codebase: `content/reddit.js` (this workspace snapshot)
