# Reddit Games — left sidebar DOM audit

**Purpose:** Capture the **real** DOM for the visible **“Games on Reddit”** block so the correct wrapper can be targeted. This file is filled from **debug output** (no guessing).

## How to run (debug only)

1. Load Reddit (`reddit.com`) with NoScroll’s Reddit content script active.
2. Open DevTools → **Console**.
3. Run:

```js
window.__NS_DEBUG_REDDIT_GAMES_SIDEBAR__()
```

4. Copy the **JSON** block printed under `Full JSON (copy for REDDIT_GAMES_SIDEBAR_AUDIT.md)` into **Section B** below (or attach the console log).

**Note:** This helper **does not** remove, hide, or change navigation — it only logs.

---

## A. Exact visible Games heading match found

*(Paste from `headingText`, `heading`, `headingDomPath`, and `headingOuterHTMLTrimmed` in the JSON output.)*

- **Normalized heading text:**
- **Tag / attributes:**
- **DOM path:**
- **Outer HTML (trimmed):**

---

## B. Exact wrapper candidates

*(Paste from `wrapperCandidates` in the JSON — each level from the heading upward.)*

| Depth | Tag | id | data-testid | role | aria-label | Path (summary) |
|-------|-----|-----|-------------|------|------------|----------------|
| | | | | | | |

---

## C. Best removal target recommendation

*(Paste from `recommendedRemovalTarget` and `recommendedRemovalPath` — this mirrors `resolveLeftSidebarGamesSectionWrapper` for comparison.)*

- **Recommended node:**
- **Path:**
- **Rationale:** Remove the **smallest** node that still contains the heading row, any expand/collapse row, and all game links under that section (verify with `childHrefsUnderRecommended`).

---

## D. Why previous removal likely failed

*(Generic causes — tick what matches your captured DOM.)*

- [ ] **Heading not found:** Copy differs from exact `Games on Reddit` (extra spaces, different casing, or icon-only / visually hidden label).
- [ ] **Wrong tree:** Section lives under a **shadow root**; `document.querySelector` never sees inner nodes.
- [ ] **Wrapper too small:** Removal targeted a **row** only; list items lived in a **sibling** subtree.
- [ ] **Wrapper too large / aborted:** Heuristic treated the block as “whole nav column” (`Custom Feeds` + long text) and skipped.
- [ ] **Re-render:** Reddit replaced the subtree after removal; no persistent observer hit the new nodes (less likely if observer runs).
- [ ] **Different container:** Games block is not under `aside` / `left-nav-container` in your layout (A/B test or new layout).

*Add specifics from your JSON after you run the audit.*

---

## E. Safest next removal strategy

*(Fill after reviewing B + C.)*

1. Prefer a **single** selector or `data-testid` on the **section wrapper** if present.
2. If not, remove **`recommendedRemovalPath`** node from audit JSON after confirming it **does not** include `Custom Feeds` / `Recent` / `Communities` text in the same subtree.
3. If the section is **shadow-hosted**, target the **shadow host** or inject cleanup **inside** the shadow root (content script can use `queryAllIncludingShadow` patterns).
4. Re-test after Reddit navigation; keep cleanup idempotent on `MutationObserver` **childList**.

---

## Console summary (short)

When the helper runs, the console also prints a **Short summary** with:

- Heading text and tag / `data-testid`
- Whether the node sits under `aside`, `left-nav-container`, `shreddit-sidebar`, etc.
- The **best programmatic wrapper** path used by current `resolveLeftSidebarGamesSectionWrapper`

Use that block for a quick glance while testing.
