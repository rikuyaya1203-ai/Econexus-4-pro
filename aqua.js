// Project AQUA game logic (local only). No network, no message text.
(function (root) {
  "use strict";

  const KEY = "aqua_state";
  const SLOT_COUNT = 12;
  const VISIT_POINTS = 5;
  const LEARN_POINTS = 5;
  const COIN_WIN = 20;
  const WEEKLY_COINS = 50, WEEKLY_CUT = 0.5, WEEKLY_MIN_BASE = 10;
  // Break mode: coins only for days you stayed UNDER your own limit. Each extra day in a row
  // multiplies the pay by STREAK_STEP, up to STREAK_CAP. Change the three numbers to tune it.
  const LIMIT_COINS = 5, STREAK_STEP = 1.2, STREAK_CAP = 3;
  const SHARED_TARGET = 50;
  const SHARED_AT = [0, 6000, 12000, 20000];

  const STAGES = [
    { n: 1, name: "Awakening", at: 0, text: "The first plants appear on your planet." },
    { n: 2, name: "Growing", at: 50, text: "Forests and lakes spread across the land." },
    { n: 3, name: "Thriving", at: 150, text: "Animals and richer nature arrive." },
    { n: 4, name: "Paradise", at: 300, text: "Special nature areas are unlocked." },
  ];

  const ITEMS = {
    forest: { label: "Forest", cost: 10, stage: 1, icon: "\uD83C\uDF32" },
    lake: { label: "Lake", cost: 20, stage: 1, icon: "\uD83D\uDCA7" },
    waterfall: { label: "Waterfall", cost: 40, stage: 2, icon: "\uD83C\uDFDE\uFE0F" },
    creatures: { label: "Creatures", cost: 15, stage: 3, icon: "\uD83E\uDD8C" },
  };

  // Simulated AI opponents. They are not real people. "base" is their average messages per day.
  const RIVALS = {
    drizzle: { name: "Drizzle", base: 4, blurb: "A very light AI user. Hard to beat." },
    tide: { name: "Tide", base: 12, blurb: "A steady AI user. A fair match." },
    flood: { name: "Flood", base: 28, blurb: "A heavy AI user. Easier to beat." },
    past: { name: "Past you", base: null, blurb: "Your own daily average from the last 7 days." },
  };

  // Facts come from OpenAI, "Inference Water and Energy Use" (Dec 9, 2026). Company estimates, not measurements of you.
  const SOURCE = "OpenAI, Inference Water and Energy Use (Dec 2026)";
  const FACTS = [
    { text: "A typical (median) ChatGPT or Codex query used about 0.002 mL of cooling water at the data center, roughly the size of a sesame seed.", source: SOURCE },
    { text: "The average query uses far more onsite water, about 0.97 mL, because some people run long, heavy tasks.", source: SOURCE },
    { text: "Making the electricity for a query also uses water at power plants. For a typical query the paper estimates about 0.55 to 0.91 mL, much more than the cooling water.", source: SOURCE },
    { text: "Closed-loop cooling recirculates water and uses almost none day to day, but it can use more electricity, which can raise water use at power plants. The best choice depends on how short of water a place is.", source: SOURCE },
    { text: "Hydropower counts water evaporating from reservoirs as water use, so much of the indirect figure comes from hydro. Experts disagree on how to count it, so the true value is probably between the two reported numbers.", source: SOURCE },
    { text: "From March to July 2026, OpenAI reports that average energy per query fell 27% and onsite water fell 49%.", source: SOURCE },
    { text: "These are company estimates covering about 27% of OpenAI's inference capacity in a single month. An outside reviewer checked the method but not the data.", source: SOURCE },
  ];

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

  function defaultState() {
    return {
      points: 0, earned: 0, coins: 0, placed: {}, lastVisit: null, lastLearn: null,
      duel: { enabled: true, rival: "tide" }, results: {}, weekly: {}, visitDays: [], history: [],
      limitDays: {}, limitStreak: { last: null, n: 0 },
    };
  }

  function pad(n) { return String(n).padStart(2, "0"); }
  function shiftDate(key, days) {
    const p = key.split("-").map(Number);
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  }

  function stageFor(earned) {
    let st = STAGES[0];
    STAGES.forEach((s) => { if (earned >= s.at) st = s; });
    return st;
  }
  function nextStage(earned) { return STAGES.find((s) => s.at > earned) || null; }

  function factFor(dateKey) {
    const p = dateKey.split("-").map(Number);
    const day = Math.floor(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
    return FACTS[day % FACTS.length];
  }

  function claimVisit(state, today) {
    if (state.lastVisit === today) return 0;
    state.lastVisit = today;
    state.points += VISIT_POINTS;
    state.earned += VISIT_POINTS;
    if (state.visitDays.indexOf(today) === -1) state.visitDays.push(today);
    state.visitDays = state.visitDays.slice(-28);
    return VISIT_POINTS;
  }

  function claimLearn(state, today) {
    if (state.lastLearn === today) return 0;
    state.lastLearn = today;
    state.points += LEARN_POINTS;
    state.earned += LEARN_POINTS;
    return LEARN_POINTS;
  }

  function canPlace(state, slot, type) {
    const it = ITEMS[type];
    if (!it) return { ok: false, reason: "Unknown item." };
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return { ok: false, reason: "Choose a plot first." };
    if (state.placed[slot]) return { ok: false, reason: "That plot is already used." };
    if (stageFor(state.earned).n < it.stage) return { ok: false, reason: it.label + " unlocks at Stage " + it.stage + "." };
    if (state.points < it.cost) return { ok: false, reason: "You need " + (it.cost - state.points) + " more points." };
    return { ok: true };
  }

  function place(state, slot, type) {
    const c = canPlace(state, slot, type);
    if (!c.ok) return { ok: false, message: c.reason };
    state.points -= ITEMS[type].cost;
    state.placed[slot] = type;
    return { ok: true, message: ITEMS[type].label + " placed." };
  }

  function removeAt(state, slot) {
    const type = state.placed[slot];
    if (!type) return { ok: false, message: "Nothing to remove." };
    state.points += ITEMS[type].cost; // full refund: points only come from learning and visiting
    delete state.placed[slot];
    return { ok: true, message: ITEMS[type].label + " removed. Points returned." };
  }

  // ---- Challenge: you against one opponent, lower AI use wins the day ----
  function seeded(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 10000) / 10000;
  }

  // The opponent's total messages for a whole day. null = not available yet.
  function rivalTotal(id, dateKey, counts) {
    const r = RIVALS[id];
    if (!r) return null;
    if (id === "past") {
      let sum = 0, days = 0;
      for (let i = 1; i <= 7; i++) { const n = counts[shiftDate(dateKey, -i)] || 0; sum += n; if (n > 0) days++; }
      if (days < 3) return null;
      return Math.round(sum / 7);
    }
    return Math.max(1, Math.round(r.base * (0.6 + 0.8 * seeded(id + dateKey))));
  }

  // progress: how much of today's day has passed for the opponent, 0..1 (they "use" it from 7:00 to 23:00)
  function dayProgress(hourOfDay) { return clamp01((hourOfDay - 7) / 16); }

  function duelStatus(state, counts, today, progress) {
    const d = state.duel;
    if (!d || !d.enabled) return { enabled: false };
    const r = RIVALS[d.rival];
    const total = rivalTotal(d.rival, today, counts);
    const you = counts[today] || 0;
    if (!r || total === null) {
      return { enabled: true, state: "unavailable", rivalName: r ? r.name : "?", you, message: "Past you needs 3 days of counted messages before it can play." };
    }
    const so = Math.floor(total * progress);
    let st = "tied", message;
    if (you < so) { st = "winning"; message = "You are winning!"; }
    else if (you > so) { st = "losing"; message = "You are losing!"; }
    else message = "Neck and neck.";
    return { enabled: true, state: st, rivalId: d.rival, rivalName: r.name, you, rival: so, message };
  }

  // Settle finished days (up to a week back). Only days you opened your planet count, and each day pays once.
  function settleDuels(state, counts, today) {
    const out = [];
    if (!state.duel || !state.duel.enabled) return out;
    for (let n = 7; n >= 1; n--) {
      const d = shiftDate(today, -n);
      if (state.results[d] || state.visitDays.indexOf(d) === -1) continue;
      const rv = rivalTotal(state.duel.rival, d, counts);
      if (rv === null) continue;
      const you = counts[d] || 0;
      const won = you < rv;
      const res = { won, you, rival: rv, rivalId: state.duel.rival, coins: won ? COIN_WIN : 0 };
      state.results[d] = res;
      if (won) state.coins += COIN_WIN;
      out.push(Object.assign({ date: d }, res));
    }
    const cutoff = shiftDate(today, -30);
    Object.keys(state.results).forEach((k) => { if (k < cutoff) delete state.results[k]; });
    return out;
  }

  // ---- Planet health: game indicators (not scientific measurements) ----
  function health(state, counts, today) {
    const stage = stageFor(state.earned).n;
    let forests = 0, lakes = 0;
    Object.keys(state.placed).forEach((k) => {
      const t = state.placed[k];
      if (t === "forest") forests++;
      else if (t === "lake" || t === "waterfall") lakes++;
    });
    let sum = 0, wins = 0;
    for (let i = 0; i < 7; i++) sum += counts[shiftDate(today, -i)] || 0;
    for (let i = 1; i <= 7; i++) { const r = state.results[shiftDate(today, -i)]; if (r && r.won) wins++; }
    const avg = sum / 7;
    const usageScore = clamp01(1 - avg / 30);
    return {
      avg7: avg,
      o2: Math.min(100, Math.round(25 + 5 * forests + 7 * (stage - 1))),
      atmosphere: Math.min(100, Math.round(35 + 35 * usageScore + 7 * (stage - 1) + 3 * wins)),
      water: Math.min(100, Math.round(25 + 7 * lakes + 30 * usageScore + 4 * (stage - 1))),
    };
  }

  function levelWord(v) { return v >= 80 ? "Thriving" : v >= 60 ? "Healthy" : v >= 40 ? "Fragile" : "Struggling"; }

  // Returns true if the history changed.
  function snapshot(state, h, today) {
    const cur = { d: today, o2: h.o2, atm: h.atmosphere, water: h.water };
    const i = state.history.findIndex((e) => e.d === today);
    if (i >= 0) {
      const e = state.history[i];
      if (e.o2 === cur.o2 && e.atm === cur.atm && e.water === cur.water) return false;
      state.history[i] = cur;
    } else state.history.push(cur);
    state.history.sort((a, b) => (a.d < b.d ? -1 : 1));
    state.history = state.history.slice(-30);
    return true;
  }

  function trend(counts, today) {
    let thisWeek = 0, lastWeek = 0;
    for (let i = 0; i < 7; i++) { thisWeek += counts[shiftDate(today, -i)] || 0; lastWeek += counts[shiftDate(today, -7 - i)] || 0; }
    return { thisWeek, lastWeek, pct: lastWeek > 0 ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : null };
  }

  // ---- Weekly goal: cut your AI messages by 50% compared with the week before ----
  function dayDiff(a, b) {
    const p = a.split("-").map(Number), q = b.split("-").map(Number);
    return Math.round((Date.UTC(q[0], q[1] - 1, q[2]) - Date.UTC(p[0], p[1] - 1, p[2])) / 86400000);
  }
  function weekStart(key) {
    const p = key.split("-").map(Number);
    const dow = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); // 0 = Sunday
    return shiftDate(key, -((dow + 6) % 7)); // weeks run Monday to Sunday
  }
  function sumDays(counts, startKey, n) {
    let s = 0;
    for (let i = 0; i < n; i++) s += counts[shiftDate(startKey, i)] || 0;
    return s;
  }
  // Week so far compared with the same days of the previous week.
  function weeklyProgress(counts, today) {
    const ws = weekStart(today), days = dayDiff(ws, today) + 1, prev = shiftDate(ws, -7);
    const thisSoFar = sumDays(counts, ws, days), lastSame = sumDays(counts, prev, days), baseFull = sumDays(counts, prev, 7);
    const eligible = baseFull >= WEEKLY_MIN_BASE;
    const cut = lastSame > 0 ? (lastSame - thisSoFar) / lastSame : null;
    return { weekStart: ws, days, thisSoFar, lastSame, baseFull, eligible, cut, reached: eligible && cut !== null && cut >= WEEKLY_CUT };
  }
  function weeklyText(p) {
    if (!p.eligible) return { status: "Not ready yet.", detail: "This goal starts after a week with at least " + WEEKLY_MIN_BASE + " counted messages. Last week: " + p.baseFull + ".", pct: 0 };
    if (p.cut === null) return { status: "Too early to compare.", detail: "You used no messages on these days last week.", pct: 0 };
    const c = Math.round(p.cut * 100);
    const status = p.reached ? "On track! Down " + c + "%." : c >= 0 ? "Down " + c + "% so far." : "Up " + Math.abs(c) + "% so far.";
    return { status, detail: "This week so far: " + p.thisSoFar + " messages. Same days last week: " + p.lastSame + ".", pct: Math.max(0, Math.min(100, (p.cut / WEEKLY_CUT) * 100)) };
  }
  // Pay for finished weeks (the last two). Only weeks in which you opened your planet count, and each week pays once.
  function settleWeeks(state, counts, today) {
    const out = [], ws = weekStart(today);
    for (let k = 2; k >= 1; k--) {
      const s = shiftDate(ws, -7 * k), prev = shiftDate(s, -7);
      if (state.weekly[s]) continue;
      let visited = false;
      for (let i = 0; i < 7; i++) if (state.visitDays.indexOf(shiftDate(s, i)) !== -1) visited = true;
      if (!visited) continue;
      const total = sumDays(counts, s, 7), base = sumDays(counts, prev, 7);
      const won = base >= WEEKLY_MIN_BASE && total <= base * (1 - WEEKLY_CUT);
      state.weekly[s] = { won, total, base, coins: won ? WEEKLY_COINS : 0 };
      if (won) state.coins += WEEKLY_COINS;
      out.push(Object.assign({ week: s }, state.weekly[s]));
    }
    const keys = Object.keys(state.weekly).sort();
    while (keys.length > 8) delete state.weekly[keys.shift()];
    return out;
  }


  // ---- Break mode: coins for staying under your own daily limit ----
  // multiplier for the n-th day in a row: 1, 1.2, 1.44 ... capped at STREAK_CAP
  function streakMult(n) { return n <= 0 ? 1 : Math.min(STREAK_CAP, Math.pow(STREAK_STEP, n - 1)); }
  function limitCoins(n) { return Math.round(LIMIT_COINS * streakMult(n)); }

  // brk = WaterMeter.loadBreak(). A finished day pays once, only if a limit was on that day,
  // you stayed under it (fewer messages than the limit), and you did not use "I need it now".
  // Days with the limit off neither pay nor break the streak by themselves, but a gap does.
  function settleLimits(state, counts, brk, today) {
    const out = [];
    const limitFor = (d) => { let n = 0; (brk.hist || []).forEach((e) => { if (e.from <= d) n = e.n; }); return n; };
    for (let n = 7; n >= 1; n--) {
      const d = shiftDate(today, -n);
      if (d in state.limitDays) continue;
      const lim = limitFor(d);
      if (!lim) continue;
      const used = counts[d] || 0;
      const bypassed = !!(brk.bypass && brk.bypass[d]);
      const kept = !bypassed && used < lim;
      let coins = 0, streak = 0;
      if (kept) {
        streak = state.limitStreak.last === shiftDate(d, -1) ? state.limitStreak.n + 1 : 1;
        coins = limitCoins(streak);
        state.coins += coins;
      }
      state.limitStreak = { last: d, n: streak };
      state.limitDays[d] = coins;
      out.push({ date: d, kept, bypassed, used, limit: lim, streak, coins });
    }
    const cutoff = shiftDate(today, -30);
    Object.keys(state.limitDays).forEach((k) => { if (k < cutoff) delete state.limitDays[k]; });
    return out;
  }

  // What the popup and planet show for today.
  function limitStatus(state, counts, brk, today) {
    let lim = 0;
    (brk.hist || []).forEach((e) => { if (e.from <= today) lim = e.n; });
    const pending = (brk.hist || []).find((e) => e.from > today) || null;
    const used = counts[today] || 0;
    const bypassed = !!(brk.bypass && brk.bypass[today]);
    const ls = state.limitStreak || { last: null, n: 0 };
    const yesterday = shiftDate(today, -1);
    const streakNow = ls.last === yesterday ? ls.n : 0; // days in a row already banked
    const nextStreak = streakNow + 1;
    return {
      on: lim > 0, limit: lim, used, bypassed, pending,
      kept: lim > 0 && !bypassed && used < lim,
      streakNow, nextStreak, nextMult: streakMult(nextStreak), nextCoins: limitCoins(nextStreak),
    };
  }

  // ---- Our Earth (demo): you plus simulated AI players, until 50 real players exist ----
  const ADJ = ["Brisk", "Calm", "Quiet", "Swift", "Bright", "Gentle", "Bold"];
  const NOUN = ["Otter", "Reed", "Brook", "Heron", "Fern", "Cloud", "Pebble"];
  function aiPlayers(today) {
    const days = Math.max(0, dayDiff("2026-12-01", today)), out = [];
    for (let i = 0; i < SHARED_TARGET - 1; i++) {
      const name = ADJ[i % 7] + " " + NOUN[Math.floor(i / 7)];
      out.push({ name, ai: true, points: 20 + Math.floor(seeded(name) * 180) + days * (1 + Math.floor(seeded(name + "r") * 5)) });
    }
    return out;
  }
  function sharedItems(total, stageN) {
    const n = Math.min(SLOT_COUNT, Math.floor(total / 700));
    const cycle = stageN >= 3 ? ["forest", "lake", "creatures", "forest", "waterfall"] : stageN >= 2 ? ["forest", "lake", "forest", "waterfall"] : ["forest", "forest", "lake"];
    const placed = {};
    for (let i = 0; i < n; i++) placed[i] = cycle[i % cycle.length];
    return placed;
  }
  // Community mode is intentionally honest: without an online backend there are no remote users.
  // This local preview reflects the current user's contribution only; it is not multiplayer.
  function sharedState(state, today) {
    const you = state.earned;
    const stage = stageFor(you);
    return {
      total: you, you, stage, at: stage.at,
      next: nextStage(you) ? { n: nextStage(you).n, at: nextStage(you).at, name: nextStage(you).name } : null,
      aiCount: 0, players: 1, board: [{ name: "You", ai: false, points: you }], rank: 1,
      placed: state.placed || {},
    };
  }

  async function load() {
    const r = await chrome.storage.sync.get({ [KEY]: null });
    const s = Object.assign(defaultState(), r[KEY] || {});
    s.duel = Object.assign({ enabled: true, rival: "tide" }, s.duel);
    return s;
  }
  async function save(state) { await chrome.storage.sync.set({ [KEY]: state }); }
  async function reset() { await chrome.storage.sync.remove(KEY); }

  root.Aqua = {
    KEY, SLOT_COUNT, COIN_WIN, WEEKLY_COINS, LIMIT_COINS, STREAK_STEP, STREAK_CAP, SHARED_AT, SHARED_TARGET, STAGES, ITEMS, FACTS, RIVALS,
    defaultState, shiftDate, stageFor, nextStage, factFor,
    claimVisit, claimLearn, canPlace, place, removeAt,
    rivalTotal, dayProgress, duelStatus, settleDuels, health, levelWord, snapshot, trend,
    weekStart, weeklyProgress, weeklyText, settleWeeks, streakMult, limitCoins, settleLimits, limitStatus, aiPlayers, sharedState,
    load, save, reset,
  };
})(globalThis);
