// Shared by the content script (page badge) and the popup.
// Figures: OpenAI, "Inference Water and Energy Use" (Dec 9, 2026), July 2026 data.
// Low  = median query.  High = mean query (includes heavy tasks).
// Indirect water is the U.S. power-grid estimate (low excludes hydropower, high includes it).
// These are published company estimates, not measurements of your own messages.
(function (root) {
  "use strict";

  const PER_QUERY_ML = {
    direct: { low: 0.002, high: 0.97 },
    indirect: { low: 0.55, high: 11 },
  };
  const TEASPOON_ML = 4.93;
  const BOTTLE_ML = 500;
  const SITE_LABELS = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini" };
  const KEEP_DAYS = 60; // older days are folded into one total to stay under the sync quota

  function estimateMl(queries, includeIndirect) {
    const low = PER_QUERY_ML.direct.low + (includeIndirect ? PER_QUERY_ML.indirect.low : 0);
    const high = PER_QUERY_ML.direct.high + (includeIndirect ? PER_QUERY_ML.indirect.high : 0);
    return { low: queries * low, high: queries * high };
  }

  function formatMl(ml) {
    if (ml <= 0) return "0 mL";
    if (ml < 0.01) return "<0.01 mL";
    if (ml < 10) return Number(ml.toFixed(2)) + " mL";
    if (ml < 100) return Number(ml.toFixed(1)) + " mL";
    if (ml < 1000) return Math.round(ml) + " mL";
    return Number((ml / 1000).toFixed(2)) + " L";
  }

  function formatRange(low, high) {
    return formatMl(low) + " to " + formatMl(high);
  }

  function describe(ml) {
    if (ml < 0.05) return "less than a drop";
    if (ml < TEASPOON_ML) return "under a teaspoon";
    if (ml < BOTTLE_ML) {
      const t = Math.round(ml / TEASPOON_ML);
      return "about " + t + (t === 1 ? " teaspoon" : " teaspoons");
    }
    const b = ml / BOTTLE_ML;
    return "about " + (b < 10 ? b.toFixed(1) : Math.round(b)) + " water bottles";
  }

  function dateKey(d) {
    d = d || new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function sumLastDays(counts, n) {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      total += counts[dateKey(d)] || 0;
    }
    return total;
  }

  // ---- Storage -------------------------------------------------------------
  // Counts and settings live in chrome.storage.sync, so the browser account
  // (Chrome or Edge sync) backs them up and carries them to your other devices.
  // Each device writes only its own keys ("d:<date>:<device>"), so two devices
  // never overwrite each other; totals are summed when read.

  const DAY_KEY = /^d:(\d{4}-\d{2}-\d{2}):([^:]+)(?::([^:]+))?$/;
  let migration = null;

  async function deviceId() {
    const r = await chrome.storage.local.get({ wm_device: null });
    if (r.wm_device) return r.wm_device;
    const id = Math.random().toString(36).slice(2, 8);
    await chrome.storage.local.set({ wm_device: id });
    return id;
  }

  // v0.1 kept counts in local storage. Move them into sync once per device.
  function migrate() {
    if (!migration) {
      migration = (async () => {
        const loc = await chrome.storage.local.get({ wm_counts: null, wm_prefs: null, wm_migrated: false });
        if (loc.wm_migrated) return;
        await chrome.storage.local.set({ wm_migrated: true });
        const dev = await deviceId();
        const items = {};
        if (loc.wm_counts) {
          for (const [day, n] of Object.entries(loc.wm_counts)) {
            if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(n) && n > 0) items["d:" + day + ":" + dev + ":chatgpt"] = n;
          }
        }
        if (loc.wm_prefs) {
          const existing = await chrome.storage.sync.get({ wm_prefs: null });
          if (!existing.wm_prefs) items.wm_prefs = loc.wm_prefs;
        }
        if (Object.keys(items).length) await chrome.storage.sync.set(items);
        await chrome.storage.local.remove(["wm_counts", "wm_prefs"]);
      })().catch(() => { migration = null; });
    }
    return migration;
  }

  async function loadCounts() {
    await migrate();
    const all = await chrome.storage.sync.get(null);
    const counts = {};
    for (const [k, v] of Object.entries(all)) {
      const m = DAY_KEY.exec(k);
      if (m) counts[m[1]] = (counts[m[1]] || 0) + v;
      else if (k.startsWith("a:")) counts.archived = (counts.archived || 0) + v;
    }
    return counts;
  }

  async function loadTodayBySite() {
    await migrate();
    const all = await chrome.storage.sync.get(null);
    const today = dateKey();
    const bySite = {};
    for (const [k, v] of Object.entries(all)) {
      const m = DAY_KEY.exec(k);
      if (m && m[1] === today) {
        const site = m[3] || "chatgpt";
        bySite[site] = (bySite[site] || 0) + v;
      }
    }
    return bySite;
  }

  async function pruneOwn(dev) {
    const all = await chrome.storage.sync.get(null);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - KEEP_DAYS);
    const cutKey = dateKey(cutoff);
    let moved = 0;
    const remove = [];
    for (const [k, v] of Object.entries(all)) {
      const m = DAY_KEY.exec(k);
      if (m && m[2] === dev && m[1] < cutKey) { moved += v; remove.push(k); }
    }
    if (!remove.length) return;
    const ak = "a:" + dev;
    await chrome.storage.sync.set({ [ak]: (all[ak] || 0) + moved });
    await chrome.storage.sync.remove(remove);
  }

  async function addQueries(n, site) {
    await migrate();
    const dev = await deviceId();
    const key = "d:" + dateKey() + ":" + dev + ":" + (site || "chatgpt");
    const cur = await chrome.storage.sync.get(key);
    await chrome.storage.sync.set({ [key]: (cur[key] || 0) + n });
    await pruneOwn(dev);
  }

  async function resetCounts() {
    const all = await chrome.storage.sync.get(null);
    const remove = Object.keys(all).filter((k) => DAY_KEY.test(k) || k.startsWith("a:"));
    if (remove.length) await chrome.storage.sync.remove(remove);
  }

  async function loadPrefs() {
    await migrate();
    const r = await chrome.storage.sync.get({ wm_prefs: {} });
    return Object.assign({ includeIndirect: true, showBadge: true }, r.wm_prefs);
  }

  async function savePrefs(prefs) {
    await chrome.storage.sync.set({ wm_prefs: prefs });
  }


  // ---- Break mode ----------------------------------------------------------
  // One synced key holds everything the page overlay and the popup need:
  //   hist:   daily limit changes, [{from: "YYYY-MM-DD", n}] (n = 0 means off), oldest first
  //   until:  when the current break ends (ms since epoch), 0 = no break
  //   bypass: days on which "I need it now" was used, {"YYYY-MM-DD": true}
  // Lowering the limit (or turning it on from off) applies today. Raising or
  // turning it off applies from tomorrow, so the limit cannot be dodged after
  // it is reached. "I need it now" is the emergency exit.
  const BREAK_KEY = "wm_break";
  const BREAK_MS = 20 * 60 * 1000;
  const MAX_LIMIT = 1000;

  function tomorrowKey() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return dateKey(d);
  }

  async function loadBreak() {
    const r = await chrome.storage.sync.get({ [BREAK_KEY]: null });
    const b = Object.assign({ until: 0, bypass: {}, hist: [], rewardedUntil: 0 }, r[BREAK_KEY] || {});
    if (!Array.isArray(b.hist)) b.hist = [];
    if (typeof b.bypass !== "object" || !b.bypass) b.bypass = {};
    return b;
  }

  async function saveBreak(b) {
    // keep the record small: about two weeks of bypass days and 20 limit changes
    const cut = new Date();
    cut.setDate(cut.getDate() - 14);
    const cutKey = dateKey(cut);
    Object.keys(b.bypass).forEach((k) => { if (k < cutKey) delete b.bypass[k]; });
    b.hist.sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : 0));
    if (b.hist.length > 20) b.hist = b.hist.slice(-20);
    await chrome.storage.sync.set({ [BREAK_KEY]: b });
  }

  // The daily limit that applies on a given day (0 = off).
  function limitFor(b, day) {
    let n = 0;
    for (const e of b.hist) if (e.from <= day) n = e.n;
    return n;
  }

  // The change waiting for tomorrow, if any: {from, n} or null.
  function pendingLimit(b) {
    const today = dateKey();
    return b.hist.find((e) => e.from > today) || null;
  }

  // Returns {applies: "today" | "tomorrow" | "same"}.
  async function setBreakLimit(n) {
    n = Math.max(0, Math.min(MAX_LIMIT, Math.floor(Number(n)) || 0));
    const b = await loadBreak();
    const today = dateKey();
    b.hist = b.hist.filter((e) => e.from <= today); // a new choice replaces anything pending
    const cur = limitFor(b, today);
    if (n === cur) { await saveBreak(b); return { applies: "same" }; }
    const startsToday = n > 0 && (cur === 0 || n < cur);
    const from = startsToday ? today : tomorrowKey();
    b.hist = b.hist.filter((e) => e.from !== from);
    b.hist.push({ from, n });
    if (startsToday && cur === 0) b.until = 0;
    await saveBreak(b);
    return { applies: startsToday ? "today" : "tomorrow" };
  }

  async function startBreak() {
    const b = await loadBreak();
    b.until = Date.now() + BREAK_MS;
    await saveBreak(b);
    return b.until;
  }

  // "I need it now": ends the break and marks today as bypassed (no coins, streak resets).
  async function bypassBreak() {
    const b = await loadBreak();
    b.bypass[dateKey()] = true;
    b.until = 0;
    await saveBreak(b);
  }

  // Award the break-completion bonus once for each completed 20-minute break.
  // The existing AQUA state is updated locally/synced; no message text is accessed.
  async function claimBreakReward(completedUntil) {
    const b = await loadBreak();
    const target = Number(completedUntil || b.until);
    if (!target || target > Date.now() || b.rewardedUntil === target) return 0;
    const stored = await chrome.storage.sync.get({ aqua_state: null });
    const state = stored.aqua_state || {};
    state.coins = Math.max(0, Number(state.coins) || 0) + 10;
    b.rewardedUntil = target;
    await chrome.storage.sync.set({ aqua_state: state, [BREAK_KEY]: b });
    return 10;
  }

  root.WaterMeter = {
    PER_QUERY_ML, TEASPOON_ML, BOTTLE_ML, SITE_LABELS,
    estimateMl, formatMl, formatRange, describe,
    dateKey, sumLastDays,
    loadCounts, loadTodayBySite, addQueries, resetCounts, loadPrefs, savePrefs,
    BREAK_KEY, BREAK_MS, MAX_LIMIT, loadBreak, limitFor, pendingLimit, setBreakLimit, startBreak, bypassBreak, claimBreakReward,
  };
})(globalThis);
