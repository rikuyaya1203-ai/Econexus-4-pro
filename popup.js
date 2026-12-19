(function () {
  "use strict";
  const WM = globalThis.WaterMeter;
  const A = globalThis.Aqua;
  const $ = (id) => document.getElementById(id);
  let armed = false;
  let armTimer = null;

  const plural = (n) => n + (n === 1 ? " message" : " messages");

  async function render() {
    const [counts, prefs, bySite] = await Promise.all([WM.loadCounts(), WM.loadPrefs(), WM.loadTodayBySite()]);
    const today = counts[WM.dateKey()] || 0;
    const week = WM.sumLastDays(counts, 7);
    const all = Object.values(counts).reduce((a, b) => a + b, 0);
    const t = WM.estimateMl(today, prefs.includeIndirect);
    const w = WM.estimateMl(week, prefs.includeIndirect);
    const a = WM.estimateMl(all, prefs.includeIndirect);

    $("todayRange").textContent = today ? WM.formatRange(t.low, t.high) : "0 mL";
    $("todayNote").textContent = today
      ? plural(today) + ", up to " + WM.describe(t.high)
      : "No messages counted yet. Send one on ChatGPT, Claude, or Gemini.";

    $("siteNote").textContent = Object.entries(bySite)
      .filter((e) => e[1] > 0)
      .sort((a, b) => b[1] - a[1])
      .map((e) => (WM.SITE_LABELS[e[0]] || e[0]) + " " + e[1])
      .join(", ");

    const lowPct = Math.min(100, (t.low / WM.BOTTLE_ML) * 100);
    const highPct = Math.min(100, (t.high / WM.BOTTLE_ML) * 100);
    $("barLow").style.width = (today ? Math.max(lowPct, 1.5) : 0) + "%";
    $("barHigh").style.width = highPct + "%";
    $("barCap").textContent = !today
      ? "Compared with a 500 mL water bottle"
      : t.high >= WM.BOTTLE_ML
        ? "At the high estimate, more than a 500 mL bottle"
        : "At most " + Math.max(1, Math.round(highPct)) + "% of a 500 mL bottle";

    $("weekCount").textContent = "(" + plural(week) + ")";
    $("weekRange").textContent = week ? WM.formatRange(w.low, w.high) : "0 mL";
    $("allCount").textContent = "(" + plural(all) + ")";
    $("allRange").textContent = all ? WM.formatRange(a.low, a.high) : "0 mL";

    $("optIndirect").checked = prefs.includeIndirect;
    $("optBadge").checked = prefs.showBadge;
  }

  async function onPref() {
    await WM.savePrefs({ includeIndirect: $("optIndirect").checked, showBadge: $("optBadge").checked });
  }

  $("optIndirect").addEventListener("change", onPref);
  $("optBadge").addEventListener("change", onPref);

  $("reset").addEventListener("click", async () => {
    const btn = $("reset");
    if (!armed) {
      armed = true;
      btn.textContent = "Click again to erase counts everywhere";
      btn.classList.add("armed");
      armTimer = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    await WM.resetCounts();
  });

  function disarm() {
    armed = false;
    clearTimeout(armTimer);
    $("reset").textContent = "Reset counts on all devices";
    $("reset").classList.remove("armed");
  }

  async function renderDuel() {
    try {
      const got = await Promise.all([A.load(), WM.loadCounts()]);
      const state = got[0], counts = got[1], now = new Date();
      const sel = $("rivalSel");
      if (!sel.options.length) {
        Object.keys(A.RIVALS).forEach((id) => {
          const o = document.createElement("option");
          o.value = id;
          o.textContent = A.RIVALS[id].name + (id === "past" ? "" : " (AI)");
          sel.appendChild(o);
        });
        const u = document.createElement("option");
        u.value = "users"; u.disabled = true; u.textContent = "Real users (coming soon)";
        sel.appendChild(u);
      }
      sel.value = state.duel.rival;
      sel.disabled = !state.duel.enabled;
      $("duelOn").checked = state.duel.enabled;
      const brk = await WM.loadBreak();
      if (A.settleLimits(state, counts, brk, WM.dateKey()).length) await A.save(state);
      const st = A.duelStatus(state, counts, WM.dateKey(), A.dayProgress(now.getHours() + now.getMinutes() / 60));
      const line = $("duelLine");
      line.className = "duelline " + (st.state || "");
      line.textContent = !st.enabled ? "Challenge is off."
        : st.state === "unavailable" ? st.message
        : st.message + " You " + st.you + ", " + st.rivalName + " " + st.rival + " so far.";
      const wt = A.weeklyText(A.weeklyProgress(counts, WM.dateKey()));
      $("weekLine").textContent = "Weekly goal (cut 50% for +" + A.WEEKLY_COINS + " coins): " + wt.status;
      $("coinsLine").textContent = "Coins: " + state.coins + ". Win a day against your opponent for +" + A.COIN_WIN + ".";
    } catch (e) { /* planet data not available */ }
  }

  $("duelOn").addEventListener("change", async () => {
    const s = await A.load();
    s.duel.enabled = $("duelOn").checked;
    await A.save(s);
  });
  $("rivalSel").addEventListener("change", async () => {
    const s = await A.load();
    s.duel.rival = $("rivalSel").value;
    await A.save(s);
  });


  // ---- Break mode ----
  function limitInput() {
    const n = Math.floor(Number($("brkN").value));
    return Number.isFinite(n) && n >= 1 ? Math.min(n, WM.MAX_LIMIT) : 0;
  }

  async function renderBreak() {
    try {
      const [b, counts, state] = await Promise.all([WM.loadBreak(), WM.loadCounts(), A.load()]);
      const today = WM.dateKey();
      const st = A.limitStatus(state, counts, b, today);
      const latest = b.hist.length ? b.hist[b.hist.length - 1].n : 0; // what the user last chose
      const inp = $("brkN");
      $("brkOn").checked = latest > 0;
      if (document.activeElement !== inp && latest > 0) inp.value = latest;

      const shown = latest > 0 ? latest : limitInput();
      if (shown > 0) {
        const e = WM.estimateMl(shown, true);
        $("brkEq").textContent = shown + (shown === 1 ? " message" : " messages") + " \u2248 " + WM.formatRange(e.low, e.high) + " of water (an estimate)";
      } else $("brkEq").textContent = "";

      const line = $("brkLine");
      line.className = "coins";
      if (!st.on) {
        line.textContent = st.pending ? "Starts tomorrow." : "Off. Turn it on to get a 20-minute break when you reach your limit.";
      } else if (b.until > Date.now() && !st.bypassed) {
        line.className = "coins warn";
        line.textContent = "On a break until " + new Date(b.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ".";
      } else if (st.bypassed) {
        line.className = "coins warn";
        line.textContent = "You skipped the break today: no coins or streak for today.";
      } else if (!st.kept) {
        line.className = "coins warn";
        line.textContent = "Limit reached (" + st.used + " of " + st.limit + "): no coins today.";
      } else {
        line.className = "coins ok";
        line.textContent = "Today: " + st.used + " of " + st.limit + ". Stay under " + st.limit + " to earn " + st.nextCoins + " coins (streak day " + st.nextStreak + ", \u00d7" + Number(st.nextMult.toFixed(2)) + ", max \u00d7" + A.STREAK_CAP + ").";
      }

      const note = [];
      if (st.pending) note.push("Changing to " + (st.pending.n || "off") + " starts tomorrow.");
      note.push("Raising or turning off the limit applies from tomorrow. In an emergency use \u201cI need it now\u201d on the break screen.");
      $("brkNote").textContent = note.join(" ");
    } catch (e) { /* break data not available */ }
  }

  async function applyLimit() {
    const n = $("brkOn").checked ? limitInput() : 0;
    if ($("brkOn").checked && n === 0) { $("brkOn").checked = false; return; }
    await WM.setBreakLimit(n);
    renderBreak();
  }
  $("brkOn").addEventListener("change", applyLimit);
  $("brkN").addEventListener("change", () => { if ($("brkOn").checked) applyLimit(); else renderBreak(); });
  $("brkN").addEventListener("input", renderBreak);

  async function checkPage() {
    const el = $("pageStatus");
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const res = await chrome.tabs.sendMessage(tabs[0].id, { type: "wm-status" });
      if (!res) throw new Error("no reply");
      const label = WM.SITE_LABELS[res.site] || res.site;
      const how = res.pageCounting ? "" : " Messages are counted when you press send.";
      el.textContent = res.seen > 0
        ? label + ": connected. I can see " + res.seen + " of your messages on this page." + how
        : label + ": connected, but I can't find any of your messages on this page yet. I will still count a message when you press send." + how;
    } catch (e) {
      el.textContent = "Not running on this tab. Open ChatGPT, Claude, or Gemini, then reload the tab.";
    }
  }

  $("openPlanet").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("planet.html") });
    window.close();
  });

  chrome.storage.onChanged.addListener(() => { render(); renderDuel(); renderBreak(); });
  render();
  renderDuel();
  renderBreak();
  checkPage();
})();
