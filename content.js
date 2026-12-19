// Counts the messages you send on supported chatbots (never the text of them)
// and shows a small dismissible badge with today's estimated water range.
(function () {
  "use strict";
  const WM = globalThis.WaterMeter;
  if (!WM || !globalThis.chrome || !chrome.storage) return;

  // Where each chatbot marks the messages YOU send. If a site changes its page,
  // update its selector here. To add a chatbot: add an entry here, add its address
  // to "matches" in manifest.json, and add a label in SITE_LABELS (estimate.js).
  const SITES = [
    {
      id: "chatgpt",
      hosts: ["chatgpt.com", "chat.openai.com"],
      selector: '[data-message-author-role="user"]',
      stableId: (el) => {
        const own = el.getAttribute("data-message-id");
        if (own) return own;
        const parent = el.closest("[data-message-id]");
        return parent ? parent.getAttribute("data-message-id") : null;
      },
    },
    // Claude keeps only the messages near the screen in the page (scrolling re-creates old ones),
    // so counting from the page would over-count. It counts when you press send instead.
    { id: "claude", hosts: ["claude.ai"], selector: '[data-testid="user-message"]', pageCounting: false },
    { id: "gemini", hosts: ["gemini.google.com"], selector: "user-query" },
  ];

  const site = SITES.find((s) => s.hosts.indexOf(location.hostname) !== -1);
  if (!site) return;

  console.info("[AI Water Meter] running on " + site.id);

  const seenIds = new Set();
  const seenNodes = new WeakSet();
  let lastUrl = location.href;
  let settleUntil = Date.now() + 3000; // ignore history that loads with the page
  let timer = null;
  let host = null;
  let labelEl = null;
  let lastDomCount = 0; // when the page-reading method last counted something
  let breakUntil = 0;   // when the break shown on this page ends (ms), 0 = none
  let breakHost = null; // the break overlay
  let breakTick = null;

  // True the first time this message is seen. Sites without a message ID are tracked by page element.
  function markIfNew(el) {
    if (site.stableId) {
      const id = site.stableId(el);
      if (!id || seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    }
    if (seenNodes.has(el)) return false;
    seenNodes.add(el);
    return true;
  }

  async function scan() {
    if (site.pageCounting === false) return;
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      settleUntil = Date.now() + 2500; // switched chats: old messages are not new queries
    }
    const settling = Date.now() < settleUntil;
    let fresh = 0;
    document.querySelectorAll(site.selector).forEach((el) => {
      if (markIfNew(el)) fresh++;
    });
    // More than two new messages at once means a chat history loaded, not new queries.
    if (settling || fresh === 0 || fresh > 2) return;
    lastDomCount = Date.now();
    await record(fresh, "page");
  }

  async function record(n, how) {
    try {
      await WM.addQueries(n, site.id);
      console.info("[AI Water Meter] counted " + n + " message(s) via " + how);
    } catch (e) {
      console.warn("[AI Water Meter] could not save the count:", e);
      return;
    }
    await maybeStartBreak();
  }

  // ---- Break mode ----
  // Reaching the daily limit starts a 20-minute break. Every further message after a break
  // ends starts another one. The overlay only covers the page; nothing is logged out or deleted.
  async function maybeStartBreak() {
    try {
      const [b, counts] = await Promise.all([WM.loadBreak(), WM.loadCounts()]);
      const today = WM.dateKey();
      const limit = WM.limitFor(b, today);
      if (!limit || b.bypass[today] || b.until > Date.now()) return;
      if ((counts[today] || 0) >= limit) await WM.startBreak();
    } catch (e) {
      console.warn("[AI Water Meter] break check failed:", e);
    }
  }

  function fmtClock(ms) {
    const t = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    const two = (x) => String(x).padStart(2, "0");
    return h > 0 ? h + ":" + two(m) + ":" + two(sec) : two(m) + ":" + two(sec);
  }

  function hideBreak() {
    clearInterval(breakTick);
    breakTick = null;
    breakUntil = 0;
    if (breakHost) { breakHost.remove(); breakHost = null; }
    if (document.body) document.body.inert = false;
  }

  async function showBreak(until) {
    breakUntil = until;
    if (breakHost) return;
    let prefs = { includeIndirect: true };
    let used = 0, limit = 0;
    try {
      prefs = await WM.loadPrefs();
      const [b, counts] = await Promise.all([WM.loadBreak(), WM.loadCounts()]);
      limit = WM.limitFor(b, WM.dateKey());
      used = counts[WM.dateKey()] || 0;
    } catch (e) { /* show the break anyway */ }

    breakHost = document.createElement("div");
    breakHost.id = "ai-water-meter-break";
    const root = breakHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent =
      ":host{all:initial}" +
      ".wrap{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;" +
      "background:rgba(8,32,42,.94);color:#eaf6f5;font:15px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;padding:24px}" +
      ".card{max-width:420px;width:100%;text-align:center}" +
      "h1{margin:0 0 8px;font:600 22px/1.25 Georgia,'Times New Roman',serif}" +
      ".clock{margin:14px 0;font:600 44px/1.1 Georgia,'Times New Roman',serif;font-variant-numeric:tabular-nums}" +
      "p{margin:6px 0}.dim{color:#b9d6dc;font-size:13px}" +
      "button{font:inherit;cursor:pointer;margin-top:18px;padding:8px 14px;border-radius:8px;border:1px solid #5fb3d1;" +
      "background:transparent;color:#eaf6f5}" +
      "button:hover{background:rgba(255,255,255,.1)}button.armed{border-color:#e0846f;color:#ffd2c8}" +
      "button:focus-visible{outline:2px solid #8fd0e6;outline-offset:2px}";
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-labelledby", "bt");
    wrap.tabIndex = -1;
    const card = document.createElement("div");
    card.className = "card";
    const h = document.createElement("h1");
    h.id = "bt";
    h.textContent = "ちょっと休憩しよう！ Let's take a break.";
    const why = document.createElement("p");
    why.textContent = limit
      ? "You\u2019ve reached today\u2019s limit of " + limit + (limit === 1 ? " message." : " messages.")
      : "You\u2019ve reached today\u2019s limit.";
    why.textContent += " 20分だけ休憩しよう。";
    const clock = document.createElement("div");
    clock.className = "clock";
    clock.setAttribute("role", "timer");
    const left = document.createElement("p");
    left.className = "dim";
    left.textContent = "休憩したら、コインもらえる！ Take a 20-minute break to earn 10 coins.";
    const water = document.createElement("p");
    water.className = "dim";
    const e = WM.estimateMl(used, prefs.includeIndirect);
    water.textContent = "Today: " + used + (used === 1 ? " message" : " messages") + " \u2248 " + WM.formatRange(e.low, e.high) + " of water (an estimate).";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "I need it now / 今すぐ続ける";
    const warn = document.createElement("p");
    warn.className = "dim";
    let armed = false, armTimer = null;
    btn.addEventListener("click", async () => {
      if (!armed) {
        armed = true;
        btn.classList.add("armed");
        btn.textContent = "Confirm: skip the break / 休憩をスキップ";
        warn.textContent = "Skipping means no break-completion coins. 休憩をスキップするとコインはもらえません。";
        armTimer = setTimeout(() => { armed = false; btn.classList.remove("armed"); btn.textContent = "I need it now / 今すぐ続ける"; warn.textContent = ""; }, 6000);
        return;
      }
      clearTimeout(armTimer);
      try { await WM.bypassBreak(); } catch (err) { console.warn("[AI Water Meter] could not skip the break:", err); }
      hideBreak();
    });
    card.append(h, why, clock, left, water, btn, warn);
    wrap.appendChild(card);
    root.append(style, wrap);
    document.documentElement.appendChild(breakHost);
    if (document.body) { document.body.inert = true; if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
    wrap.focus();

    const tick = async () => {
      const ms = breakUntil - Date.now();
      if (ms <= 0) {
        clearInterval(breakTick);
        breakTick = null;
        let reward = 0;
        try { reward = await WM.claimBreakReward(breakUntil); } catch (err) { console.warn("[AI Water Meter] reward claim failed:", err); }
        h.textContent = "おかえりなさい！ Welcome back!";
        why.textContent = "休憩完了！ You completed your break.";
        clock.textContent = reward ? "+10 🪙" : "休憩完了！";
        left.textContent = reward ? "コインを獲得しました！ You earned 10 AQUA coins." : "You're ready to continue.";
        water.textContent = "次の休憩まで、無理せず自分のペースで。";
        btn.hidden = true;
        warn.textContent = "";
        setTimeout(hideBreak, 5500);
        return;
      }
      clock.textContent = fmtClock(ms);
    };
    tick();
    breakTick = setInterval(tick, 1000);
  }

  async function checkBreak() {
    try {
      const b = await WM.loadBreak();
      const today = WM.dateKey();
      const on = b.until > Date.now() && WM.limitFor(b, today) > 0 && !b.bypass[today];
      if (on) { if (!breakHost || breakUntil !== b.until) { hideBreak(); await showBreak(b.until); } }
      else {
        if (b.until && b.until <= Date.now()) {
          try { await WM.claimBreakReward(b.until); } catch (err) { console.warn("[AI Water Meter] reward recovery failed:", err); }
        }
        if (breakHost) hideBreak();
      }
    } catch (e) {
      console.warn("[AI Water Meter] could not read break mode:", e);
    }
  }

  // Backup method: notice the moment you press send. It only counts when the
  // page-reading method above has NOT counted the same message, so nothing is counted twice.
  function inputHasText(target) {
    const box = target && target.closest && target.closest('textarea, [contenteditable="true"], [role="textbox"]');
    if (!box) return false;
    const text = "value" in box ? box.value : box.textContent;
    return !!(text && text.trim());
  }

  function onSend() {
    console.info("[AI Water Meter] send detected");
    const t = Date.now();
    setTimeout(() => {
      if (lastDomCount < t) {
        lastDomCount = Date.now();
        record(1, "send action");
      }
    }, 2500);
  }

  // During a break, Enter must not send anything (the page is also made inert while the overlay shows).
  document.addEventListener("keydown", (e) => {
    if (breakUntil > Date.now() && e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  document.addEventListener("keydown", (e) => {
    // Ignore Shift+Enter (new line) and Enter that only confirms Japanese/Chinese/Korean input.
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    if (inputHasText(e.target)) onSend();
  }, true);

  document.addEventListener("click", (e) => {
    const b = e.target && e.target.closest && e.target.closest("button");
    if (!b) return;
    const label = b.getAttribute("aria-label") || "";
    const testId = b.getAttribute("data-testid") || "";
    if (/send/i.test(testId) || /send (message|prompt)|^send$|\u9001\u4fe1/i.test(label)) onSend();
  }, true);

  // Lets the toolbar popup check that this page is connected.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "wm-status") {
      sendResponse({ site: site.id, seen: document.querySelectorAll(site.selector).length, pageCounting: site.pageCounting !== false });
    }
  });

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(scan, 400);
  }

  function buildBadge() {
    host = document.createElement("div");
    host.id = "ai-water-meter-badge";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent =
      ".pill{position:fixed;right:16px;bottom:84px;z-index:2147483000;display:flex;align-items:center;gap:6px;" +
      "padding:6px 6px 6px 12px;border-radius:999px;background:#0e4a63;color:#eaf6f5;" +
      "font:12px/1.2 system-ui,-apple-system,'Segoe UI',sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25)}" +
      "button{all:unset;cursor:pointer;width:20px;height:20px;text-align:center;line-height:20px;border-radius:50%}" +
      "button:hover{background:rgba(255,255,255,.18)}button:focus-visible{outline:2px solid #8fd0e6}";
    const pill = document.createElement("div");
    pill.className = "pill";
    labelEl = document.createElement("span");
    labelEl.textContent = "\uD83D\uDCA7 Water Meter on";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-label", "Hide water badge");
    btn.textContent = "\u00d7";
    btn.addEventListener("click", async () => {
      const prefs = await WM.loadPrefs();
      prefs.showBadge = false;
      await WM.savePrefs(prefs);
    });
    pill.appendChild(labelEl);
    pill.appendChild(btn);
    root.appendChild(style);
    root.appendChild(pill);
  }

  async function refresh() {
    let prefs = { includeIndirect: true, showBadge: true };
    try { prefs = await WM.loadPrefs(); } catch (err) { console.warn("[AI Water Meter] could not read settings:", err); }
    if (!prefs.showBadge) {
      if (host) { host.remove(); host = null; labelEl = null; }
      return;
    }
    try {
      if (!host) buildBadge();
      if (!host.isConnected) document.documentElement.appendChild(host);
    } catch (err) {
      console.warn("[AI Water Meter] could not show the badge:", err);
      return;
    }
    try {
      const counts = await WM.loadCounts();
      const n = counts[WM.dateKey()] || 0;
      const e = WM.estimateMl(n, prefs.includeIndirect);
      labelEl.textContent = n === 0
        ? "\uD83D\uDCA7 No messages counted today"
        : "\uD83D\uDCA7 " + WM.formatRange(e.low, e.high) + " today";
    } catch (err) {
      labelEl.textContent = "\uD83D\uDCA7 Water Meter on (could not read counts)";
      console.warn("[AI Water Meter] could not read counts:", err);
    }
  }

  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  chrome.storage.onChanged.addListener(() => { refresh(); checkBreak(); });
  setTimeout(scan, 1500);
  refresh();
  checkBreak();
})();
