(function () {
  "use strict";
  const WM = globalThis.WaterMeter;
  const A = globalThis.Aqua;
  const NS = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);

  let state = A.defaultState();
  let counts = {};
  let prefs = { includeIndirect: true };
  let haze = 0;
  let selected = null;
  let view = "lobby";
  let shared = null;
  let toastTimer = null;
  let resetArmed = false;
  let resetTimer = null;

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const NSV = "http://www.w3.org/2000/svg";
  function svgEl(name, attrs, text) {
    const e = document.createElementNS(NSV, name);
    Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k]));
    if (text != null) e.textContent = text;
    return e;
  }

  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
  }

  // ---- globe ----
  const G = globalThis.Globe;
  const canvas = $("planet");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const off = document.createElement("canvas");
  off.width = off.height = W;
  const octx = off.getContext("2d");
  const img = octx.createImageData(W, W);
  const EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  const reduced = !!(globalThis.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const world = G.makeWorld();
  let tex = null;
  let rot = 0.9, tilt = 0.32, cloudRot = 0, targetRot = null;
  let hover = false, dragging = false, dragX = 0, dragMoved = 0, dirty = true, lastT = 0;

  const stars = document.createElement("canvas");
  stars.width = stars.height = W;
  (function drawStars() {
    const s = stars.getContext("2d");
    for (let i = 0; i < 90; i++) {
      const x = (i * 97 + (i * i) % 53) % W, y = (i * 61 + (i * 7) % 89) % W;
      s.globalAlpha = 0.35 + ((i * 13) % 6) / 10;
      s.fillStyle = i % 9 === 0 ? "#ffe9b8" : "#d6ecf2";
      s.beginPath();
      s.arc(x, y, 0.5 + (i % 4) * 0.35, 0, 6.2832);
      s.fill();
    }
  })();

  function angDiff(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  }

  function activeStage() { return view === "ours" && shared ? shared.stage.n : A.stageFor(state.earned).n; }
  function activePlaced() { return view === "ours" && shared ? shared.placed : state.placed; }

  function drawPlots() {
    const R = W / 2 / 1.08;
    for (let i = 0; i < A.SLOT_COUNT; i++) {
      const v = G.project(i, rot, tilt);
      if (v[2] < 0.1) continue;
      const x = W / 2 + v[0] * R, y = W / 2 - v[1] * R, s = 0.5 + 0.5 * v[2];
      const type = activePlaced()[i], sel = selected === i;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (v[2] - 0.1) * 3);
      ctx.beginPath();
      ctx.arc(x, y, 16 * s, 0, 6.2832);
      ctx.fillStyle = type ? "rgba(8,22,29,.3)" : "rgba(255,255,255,.14)";
      ctx.fill();
      ctx.lineWidth = sel ? 3 : 1.5;
      ctx.strokeStyle = sel ? "#e8c98a" : "rgba(255,255,255,.75)";
      if (!type) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (type) {
        ctx.font = Math.round(24 * s) + "px " + EMOJI;
        ctx.fillText(A.ITEMS[type].icon, x, y + 1);
      } else {
        ctx.font = "600 " + Math.round(12 * s) + "px system-ui, sans-serif";
        ctx.fillStyle = "rgba(255,255,255,.9)";
        ctx.fillText(String(i + 1), x, y + 1);
      }
      ctx.restore();
    }
  }

  function draw() {
    if (!tex) return;
    G.renderSphere(img.data, W, W, tex, world, { rot, tilt, cloudRot, haze: view === "mine" ? haze : 0, stage: activeStage() });
    octx.putImageData(img, 0, 0);
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(stars, 0, 0);
    ctx.drawImage(off, 0, 0);
    drawPlots();
  }

  function frame(t) {
    requestAnimationFrame(frame);
    if (view === "lobby") return;
    if (t - lastT < 45) return; // about 20 frames per second
    const dt = Math.min(0.1, (t - lastT) / 1000);
    lastT = t;
    let changed = dirty;
    if (targetRot !== null) {
      const d = angDiff(targetRot, rot);
      if (Math.abs(d) < 0.004) { rot = targetRot; targetRot = null; }
      else rot += d * Math.min(1, dt * 6);
      changed = true;
    } else if (!reduced && !hover && !dragging && selected === null && !document.hidden) {
      rot += dt * 0.11;
      cloudRot += dt * 0.14;
      changed = true;
    }
    if (changed) { dirty = false; draw(); }
  }

  function plotAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const sx = W / (rect.width || W);
    const x = (clientX - rect.left) * sx, y = (clientY - rect.top) * sx, R = W / 2 / 1.08;
    let best = -1, bestD = 26;
    for (let i = 0; i < A.SLOT_COUNT; i++) {
      const v = G.project(i, rot, tilt);
      if (v[2] < 0.1) continue;
      const d = Math.hypot(W / 2 + v[0] * R - x, W / 2 - v[1] * R - y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  canvas.addEventListener("pointerdown", (e) => { dragging = true; dragX = e.clientX; dragMoved = 0; targetRot = null; try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not needed for clicks */ } });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragX;
    dragX = e.clientX;
    dragMoved += Math.abs(dx);
    rot += dx * 0.009;
    dirty = true;
  });
  canvas.addEventListener("pointerup", (e) => {
    const wasClick = dragging && dragMoved < 5;
    dragging = false;
    if (!wasClick) return;
    const i = plotAt(e.clientX, e.clientY);
    if (i >= 0) {
      selectSlot(i);
      const coords = G.PLOT_COORDS[i];
      const cityName = G.plotName(i) || "Selected globe location";
      openStreetAt(coords[0], coords[1], cityName + " · plot " + (i + 1));
      return;
    }
    const rect = canvas.getBoundingClientRect(), scale = W / (rect.width || W), radius = W / 2 / 1.08;
    const ll = G.unproject(((e.clientX - rect.left) * scale - W / 2) / radius,
      (W / 2 - (e.clientY - rect.top) * scale) / radius, rot, tilt);
    if (ll && G.countryAt(ll[0], ll[1])) {
      const country = G.countryAt(ll[0], ll[1]);
      openStreetAt(ll[0], ll[1], country + " · globe selection");
    } else if (ll) {
      toast("Choose a land location to explore Street View.");
    }
  });
  canvas.addEventListener("pointercancel", () => { dragging = false; });
  function whereIs(e) {
    const rect = canvas.getBoundingClientRect(), s = W / (rect.width || W), R = W / 2 / 1.08;
    const ll = G.unproject(((e.clientX - rect.left) * s - W / 2) / R, (W / 2 - (e.clientY - rect.top) * s) / R, rot, tilt);
    if (!ll) { $("where").textContent = "Move over the planet to see which country is below."; return; }
    const name = G.countryAt(ll[0], ll[1]);
    $("where").textContent = name ? name : "Open ocean";
  }
  canvas.addEventListener("pointermove", (e) => { if (!dragging) whereIs(e); });
  canvas.addEventListener("pointerenter", () => { hover = true; });
  canvas.addEventListener("pointerleave", () => { hover = false; dragging = false; });

  function renderPlots() {
    const list = $("plotList");
    list.textContent = "";
    for (let i = 0; i < A.SLOT_COUNT; i++) {
      const type = state.placed[i];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "plot" + (selected === i ? " sel" : "");
      b.textContent = type ? A.ITEMS[type].icon : String(i + 1);
      b.title = G.plotName(i);
      b.setAttribute("aria-label", "Plot " + (i + 1) + ", " + G.plotName(i) + ", " + (type ? A.ITEMS[type].label : "empty"));
      b.setAttribute("aria-pressed", selected === i ? "true" : "false");
      b.addEventListener("click", () => selectSlot(i));
      list.appendChild(b);
    }
  }

  function renderStatus() {
    $("pts").textContent = state.points;
    $("coins").textContent = state.coins;
    if (view === "ours" && shared) {
      $("stageName").textContent = "Our Earth, Stage " + shared.stage.n + ": " + shared.stage.name;
      $("stageText").textContent = shared.stage.text;
      const span = shared.next ? shared.next.at - shared.at : 1;
      $("stageFill").style.width = (shared.next ? Math.round(((shared.total - shared.at) / span) * 100) : 100) + "%";
      $("stageNext").textContent = shared.next
        ? (shared.next.at - shared.total) + " more contribution points to Stage " + shared.next.n + " (" + shared.next.name + "). Local preview only until a community server is connected."
        : "Our Earth preview is in full bloom.";
      return;
    }
    const st = A.stageFor(state.earned), nx = A.nextStage(state.earned);
    $("stageName").textContent = "Stage " + st.n + ": " + st.name;
    $("stageText").textContent = st.text;
    const pct = nx ? Math.round(((state.earned - st.at) / (nx.at - st.at)) * 100) : 100;
    $("stageFill").style.width = pct + "%";
    $("stageNext").textContent = nx
      ? (nx.at - state.earned) + " more points to Stage " + nx.n + " (" + nx.name + ")"
      : "Your planet is in full bloom. More areas will arrive in later versions.";
  }

  function renderTray() {
    const tray = $("tray");
    tray.textContent = "";
    const stage = A.stageFor(state.earned).n;
    Object.keys(A.ITEMS).forEach((type) => {
      const it = A.ITEMS[type];
      const check = selected === null ? { ok: false, reason: "Select a plot on the planet first." } : A.canPlace(state, selected, type);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn";
      b.dataset.item = type;
      b.disabled = !check.ok;
      b.title = check.ok ? "Place " + it.label : check.reason;
      b.appendChild(document.createTextNode(it.icon + " " + it.label));
      const sub = document.createElement("span");
      sub.className = "sub";
      sub.textContent = stage < it.stage ? "Unlocks at Stage " + it.stage : it.cost + " points";
      b.appendChild(sub);
      b.addEventListener("click", () => act(() => A.place(state, selected, type)));
      tray.appendChild(b);
    });
    const rm = $("removeBtn");
    const placed = selected !== null && state.placed[selected];
    rm.hidden = !placed;
    if (placed) rm.textContent = "Remove " + A.ITEMS[placed].label + " (get " + A.ITEMS[placed].cost + " points back)";
    $("hint").textContent = selected === null
      ? "Select a plot on the planet, then choose what to place."
      : placed ? "Plot " + (selected + 1) + " (" + G.plotName(selected) + ") is in use." : "Plot " + (selected + 1) + " (" + G.plotName(selected) + ") selected. Choose what to place.";
  }

  function renderLearn() {
    const key = WM.dateKey();
    const f = A.factFor(key);
    $("factText").textContent = f.text;
    $("factSrc").textContent = "Source: " + f.source;
    const done = state.lastLearn === key;
    $("learnBtn").disabled = done;
    $("learnBtn").textContent = done ? "Read today. Come back tomorrow." : "I read it (+5 points)";
  }

  const STREET_CITIES = {
    "new-delhi": { name: "New Delhi", country: "India", lat: 28.6139, lng: 77.2090 },
    tokyo: { name: "Tokyo", country: "Japan", lat: 35.6762, lng: 139.6503 },
    london: { name: "London", country: "United Kingdom", lat: 51.5072, lng: -0.1276 },
    "new-york": { name: "New York", country: "United States", lat: 40.7128, lng: -74.0060 },
    paris: { name: "Paris", country: "France", lat: 48.8566, lng: 2.3522 },
    "sao-paulo": { name: "São Paulo", country: "Brazil", lat: -23.5505, lng: -46.6333 },
  };
  const STREET_KEY = "aqua_living_streets_v1";
  let streetState = { personal: {}, communityPreview: {} };
  let selectedCity = "new-delhi";
  let activeStreetLocation = { lat: STREET_CITIES["new-delhi"].lat, lng: STREET_CITIES["new-delhi"].lng, label: "New Delhi, India" };
  const STREET_API_KEY_KEY = "aqua_google_maps_embed_key";

  async function loadStreetState() {
    const got = await chrome.storage.sync.get({ [STREET_KEY]: null });
    streetState = Object.assign({ personal: {}, communityPreview: {} }, got[STREET_KEY] || {});
  }
  async function saveStreetState() { await chrome.storage.sync.set({ [STREET_KEY]: streetState }); }

  function renderImpact() {
    const today = WM.dateKey();
    const todayN = counts[today] || 0;
    const weekN = WM.sumLastDays(counts, 7);
    const todayMl = WM.estimateMl(todayN, prefs.includeIndirect);
    const weekMl = WM.estimateMl(weekN, prefs.includeIndirect);
    $("impactTodayMessages").textContent = todayN.toLocaleString();
    $("impactTodayWater").textContent = todayN ? WM.formatRange(todayMl.low, todayMl.high) : "0 mL";
    $("impactWeekMessages").textContent = weekN.toLocaleString();
    $("impactWeekWater").textContent = weekN ? WM.formatRange(weekMl.low, weekMl.high) : "0 mL";
    const prior = WM.sumLastDays(counts, 14) - weekN;
    const delta = prior ? Math.round(((weekN - prior) / prior) * 100) : null;
    $("impactTrend").textContent = delta === null
      ? "Keep using AQUA to build a week-over-week comparison."
      : delta < 0 ? "Your counted messages are " + Math.abs(delta) + "% lower than the previous 7 days."
      : delta > 0 ? "Your counted messages are " + delta + "% higher than the previous 7 days."
      : "Your counted messages match the previous 7 days.";
  }

  async function loadStreetApiKey() {
    const saved = await chrome.storage.sync.get({ [STREET_API_KEY_KEY]: "" });
    const key = saved[STREET_API_KEY_KEY] || "";
    $("streetApiKey").value = key;
    $("streetKeyStatus").textContent = key
      ? "API key saved. Street View can be displayed inside AQUA."
      : "No key configured. You can still open the selected location in Google Maps.";
  }

  function openStreetAt(lat, lng, label) {
    activeStreetLocation = { lat, lng, label: label || (lat.toFixed(4) + ", " + lng.toFixed(4)) };
    $("streetName").textContent = activeStreetLocation.label;
    $("streetCoords").textContent = lat.toFixed(5) + ", " + lng.toFixed(5);
    $("streetViewTitle").textContent = "Google Street View · " + activeStreetLocation.label;
    $("streetViewToggle").checked = true;
    $("streetViewPanel").hidden = false;
    const key = $("streetApiKey").value.trim();
    if (!key) {
      $("streetKeyStatus").textContent = "Add a Google Maps Platform API key above to embed the live viewer. Opening Google Maps instead.";
      const url = "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=" + encodeURIComponent(lat + "," + lng);
      window.open(url, "_blank", "noopener,noreferrer");
      $("streetViewToggle").checked = false;
      $("streetViewPanel").hidden = true;
      return;
    }
    const url = "https://www.google.com/maps/embed/v1/streetview?key=" + encodeURIComponent(key) +
      "&location=" + encodeURIComponent(lat + "," + lng) + "&heading=0&pitch=0&fov=90";
    $("streetViewFrame").src = url;
    $("streetViewPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function closeStreetViewer() {
    $("streetViewToggle").checked = false;
    $("streetViewPanel").hidden = true;
    $("streetViewFrame").removeAttribute("src");
  }

  function renderStreet() {
    const city = STREET_CITIES[selectedCity];
    const planted = streetState.personal[selectedCity] || 0;
    $("streetName").textContent = city.name + ", " + city.country;
    $("streetCoords").textContent = city.lat.toFixed(4) + ", " + city.lng.toFixed(4);
    $("streetUpgradeStatus").textContent = planted
      ? planted + " virtual street tree" + (planted === 1 ? "" : "s") + " planted in your personal " + city.name + " world."
      : "No virtual trees planted here yet.";
    const preview = $("streetPreview");
    preview.textContent = "";
    const trees = Math.min(12, planted);
    for (let i = 0; i < Math.max(2, trees); i++) {
      const span = document.createElement("span"); span.className = "streettree"; span.textContent = i < trees ? "🌳" : "🌿"; preview.appendChild(span);
    }
    const building = document.createElement("span"); building.className = "streetbuilding"; building.textContent = planted >= 5 ? "🏡" : "🏙️"; preview.appendChild(building);
    const caption = document.createElement("span"); caption.className = "small"; caption.textContent = "AQUA virtual upgrade preview · " + planted + " trees"; preview.appendChild(caption);
    $("plantStreetTree").disabled = state.coins < 10;
    $("plantStreetTree").textContent = state.coins < 10 ? "Need 10 coins to plant" : "Plant a virtual street tree · 10 coins";
  }

  function renderWater() {
    const n = counts[WM.dateKey()] || 0;
    const e = WM.estimateMl(n, prefs.includeIndirect);
    $("waterRange").textContent = n ? WM.formatRange(e.low, e.high) : "0 mL";
    $("waterNote").textContent = n
      ? n + (n === 1 ? " message" : " messages") + " counted today, up to " + WM.describe(e.high) + ". An estimate, not a measurement."
      : "No messages counted yet today. The counter runs on ChatGPT, Claude, and Gemini.";
  }

  function renderChallenge() {
    const sel = $("rivalSel"), on = $("duelOn");
    if (!sel.options.length) {
      Object.keys(A.RIVALS).forEach((id) => {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = A.RIVALS[id].name + (id === "past" ? "" : " (AI)") + ": " + A.RIVALS[id].blurb;
        sel.appendChild(o);
      });
      const u = document.createElement("option");
      u.value = "users";
      u.disabled = true;
      u.textContent = "Real users (needs online mode, coming in V1.2)";
      sel.appendChild(u);
    }
    sel.value = state.duel.rival;
    sel.disabled = !state.duel.enabled;
    on.checked = state.duel.enabled;
    $("coins").textContent = state.coins;
    const now = new Date();
    const st = A.duelStatus(state, counts, WM.dateKey(), A.dayProgress(now.getHours() + now.getMinutes() / 60));
    const line = $("duelStatus");
    line.className = "status " + (st.state || "");
    if (!st.enabled) {
      line.textContent = "Challenge is off.";
      $("duelDetail").textContent = "Turn it on to compete for coins.";
    } else if (st.state === "unavailable") {
      line.textContent = "Not ready yet.";
      $("duelDetail").textContent = st.message;
    } else {
      line.textContent = st.message;
      $("duelDetail").textContent = "You: " + st.you + (st.you === 1 ? " message. " : " messages. ") + st.rivalName + ": " + st.rival + " so far today. Fewer is better.";
    }
    const days = Object.keys(state.results).sort();
    const last = days.length ? days[days.length - 1] : null;
    $("lastResult").textContent = last
      ? "Last settled day (" + last + "): " + (state.results[last].won ? "you won, +" + state.results[last].coins + " coins" : "you lost") + " (" + state.results[last].you + " vs " + state.results[last].rival + ")."
      : "No settled days yet. A day settles after it ends, if you opened your planet that day.";
  }

  function renderHealth(h) {
    [["o2", h.o2, "Oxygen"], ["atm", h.atmosphere, "Atmosphere"], ["wat", h.water, "Water"]].forEach((m) => {
      $(m[0] + "Bar").style.width = m[1] + "%";
      $(m[0] + "Val").textContent = m[1] + "% " + A.levelWord(m[1]);
    });
  }

  function renderCharts() {
    const today = WM.dateKey();
    const t = A.trend(counts, today);
    $("trendText").textContent = t.pct === null
      ? "This week: " + t.thisWeek + " messages. Not enough earlier data to compare yet."
      : "This week: " + t.thisWeek + " messages, last week: " + t.lastWeek + ". " + (t.pct < 0 ? "Down " + Math.abs(t.pct) + "%, nice progress." : t.pct > 0 ? "Up " + t.pct + "%." : "No change.");

    // messages per day
    const root = $("chartMsgs");
    root.textContent = "";
    const days = [];
    for (let i = 13; i >= 0; i--) days.push(A.shiftDate(today, -i));
    const vals = days.map((d) => counts[d] || 0);
    const max = Math.max(5, Math.max.apply(null, vals), Math.max.apply(null, days.map((d) => (state.results[d] ? state.results[d].rival : 0))));
    const L = 26, T = 8, B = 20, WD = 320, HT = 140, pw = WD - L - 6, ph = HT - T - B, bw = pw / 14;
    root.appendChild(svgEl("line", { class: "axis", x1: L, y1: T + ph, x2: WD - 6, y2: T + ph }));
    root.appendChild(svgEl("text", { class: "lbl", x: 2, y: T + 8 }, String(max)));
    root.appendChild(svgEl("text", { class: "lbl", x: 2, y: T + ph }, "0"));
    root.appendChild(svgEl("text", { class: "lbl", x: L, y: HT - 5 }, days[0].slice(5)));
    root.appendChild(svgEl("text", { class: "lbl", x: WD - 6, y: HT - 5, "text-anchor": "end" }, days[13].slice(5)));
    days.forEach((d, i) => {
      const v = vals[i], h = (v / max) * ph, x = L + i * bw + bw * 0.15, res = state.results[d];
      const bar = svgEl("rect", { class: "bar" + (res ? (res.won ? " win" : " loss") : ""), x, y: T + ph - h, width: bw * 0.7, height: v ? Math.max(h, 1) : 0 });
      bar.appendChild(svgEl("title", {}, d + ": " + v + (v === 1 ? " message" : " messages") + (res ? ", opponent " + res.rival : "")));
      root.appendChild(bar);
      if (res) {
        const y = T + ph - (res.rival / max) * ph;
        root.appendChild(svgEl("line", { class: "tick", x1: x - 1, y1: y, x2: x + bw * 0.7 + 1, y2: y }));
      }
    });
    root.setAttribute("aria-label", "Messages per day over the last 14 days. Most recent: " + vals[13] + " today.");

    // planet health history
    const hr = $("chartHealth");
    hr.textContent = "";
    const hist = state.history.slice(-14);
    hr.appendChild(svgEl("line", { class: "axis", x1: L, y1: T + ph, x2: WD - 6, y2: T + ph }));
    hr.appendChild(svgEl("text", { class: "lbl", x: 2, y: T + 8 }, "100"));
    hr.appendChild(svgEl("text", { class: "lbl", x: 2, y: T + ph }, "0"));
    if (hist.length < 2) {
      hr.appendChild(svgEl("text", { class: "lbl", x: WD / 2, y: HT / 2, "text-anchor": "middle" }, "Come back tomorrow to see your history."));
      return;
    }
    [["o2", "o2"], ["atm", "atm"], ["wat", "water"]].forEach((s) => {
      const pts = hist.map((e, i) => (L + (i / (hist.length - 1)) * pw).toFixed(1) + "," + (T + ph - (e[s[1]] / 100) * ph).toFixed(1)).join(" ");
      hr.appendChild(svgEl("polyline", { class: "line " + s[0], points: pts }));
    });
    hr.appendChild(svgEl("text", { class: "lbl", x: L, y: HT - 5 }, hist[0].d.slice(5)));
    hr.appendChild(svgEl("text", { class: "lbl", x: WD - 6, y: HT - 5, "text-anchor": "end" }, hist[hist.length - 1].d.slice(5)));
  }

  // Reloads counts and your saved planet, then redraws everything that depends on them.
  async function refreshData() {
    try {
      const got = await Promise.all([WM.loadCounts(), WM.loadPrefs(), A.load()]);
      counts = got[0]; prefs = got[1]; state = got[2];
    } catch (e) { counts = {}; }
    const today = WM.dateKey();
    const h = A.health(state, counts, today);
    haze = clamp01((80 - h.atmosphere) / 60);
    if (A.snapshot(state, h, today)) { try { await A.save(state); } catch (e) { /* ignore */ } }
    renderWater(); renderChallenge(); renderWeekly(); renderHealth(h); renderCharts();
    renderStatus(); renderLobby(); renderImpact(); renderStreet(); renderShared();
    dirty = true;
  }

  function renderWeekly() {
    const wp = A.weeklyProgress(counts, WM.dateKey()), t = A.weeklyText(wp);
    $("weekStatus").textContent = t.status;
    $("weekDetail").textContent = t.detail;
    $("weekFill").style.width = t.pct + "%";
    const wk = Object.keys(state.weekly).sort(), last = wk.length ? wk[wk.length - 1] : null;
    $("weekLast").textContent = last
      ? "Last settled week (from " + last + "): " + (state.weekly[last].won ? "goal reached, +" + state.weekly[last].coins + " coins" : "goal not reached") + " (" + state.weekly[last].total + " vs " + state.weekly[last].base + " the week before)."
      : "No settled weeks yet. A week settles after Sunday, if you opened your planet that week.";
  }

  function renderShared() {
    if (!shared) return;
    $("sharedLine").textContent = "Community world preview · no remote players are connected yet.";
    $("sharedYou").textContent = "Your contribution: " + shared.you + " points. Preview total: " + shared.total + " points.";
    const communityTrees = Number(streetState.communityPreview.trees || 0);
    $("sharedTrees").textContent = communityTrees + " community-preview trees contributed from this browser sync account.";
    $("communityTreeBtn").disabled = state.coins < 10;
    $("communityTreeBtn").textContent = state.coins < 10 ? "Need 10 coins to contribute" : "Contribute a community tree · 10 coins";
    const ol = $("board");
    ol.textContent = "";
    shared.board.slice(0, 5).forEach((pl) => {
      const li = document.createElement("li");
      li.textContent = pl.name + (pl.ai ? " (AI)" : " (you)") + ": " + pl.points + " points";
      ol.appendChild(li);
    });
    $("boardYou").textContent = "This preview is not a live global leaderboard.";
  }

  function renderLobby() {
    if (!shared) return;
    $("lobbyMine").textContent = "Stage " + A.stageFor(state.earned).n + ", " + state.earned + " points, " + state.coins + " coins.";
    $("lobbyOurs").textContent = "Community preview · Stage " + shared.stage.n + " (" + shared.stage.name + "). Online community sync is not connected yet.";
  }

  function setView(v) {
    view = v;
    selected = null;
    document.body.dataset.view = v;
    $("lobbyBtn").hidden = v === "lobby";
    document.title = "Project AQUA: " + (v === "lobby" ? "Lobby" : v === "mine" ? "My Earth" : "Our Earth");
    renderAll();
  }

  function renderAll() {
    shared = A.sharedState(state, WM.dateKey());
    tex = G.paintTexture(world, activeStage(), activePlaced());
    dirty = true;
    renderStatus(); renderPlots(); renderTray(); renderLearn(); renderShared(); renderLobby(); renderImpact(); renderStreet();
  }

  function selectSlot(i) {
    if (view !== "mine") return;
    selected = i;
    targetRot = -G.plotLon(i);
    dirty = true;
    renderPlots(); renderTray();
  }

  async function act(fn) {
    state = await A.load();
    const before = A.stageFor(state.earned).n;
    const res = fn();
    if (res && res.message) toast(res.message);
    await A.save(state);
    const after = A.stageFor(state.earned);
    if (after.n > before) toast("Your planet reached Stage " + after.n + ": " + after.name + "!");
    renderAll();
    refreshData();
  }

  $("streetCity").addEventListener("change", (e) => {
    selectedCity = e.target.value;
    const c = STREET_CITIES[selectedCity];
    activeStreetLocation = { lat: c.lat, lng: c.lng, label: c.name + ", " + c.country };
    renderStreet();
  });
  $("openStreetView").addEventListener("click", () => {
    openStreetAt(activeStreetLocation.lat, activeStreetLocation.lng, activeStreetLocation.label);
  });
  $("streetViewToggle").addEventListener("change", () => {
    if ($("streetViewToggle").checked) {
      openStreetAt(activeStreetLocation.lat, activeStreetLocation.lng, activeStreetLocation.label);
    } else closeStreetViewer();
  });
  $("closeStreetView").addEventListener("click", closeStreetViewer);
  $("saveStreetApiKey").addEventListener("click", async () => {
    const key = $("streetApiKey").value.trim();
    await chrome.storage.sync.set({ [STREET_API_KEY_KEY]: key });
    $("streetKeyStatus").textContent = key
      ? "API key saved. Select a location or click the globe to open its live Street View."
      : "API key cleared. Street View will open in Google Maps instead.";
    if (key && $("streetViewToggle").checked) openStreetAt(activeStreetLocation.lat, activeStreetLocation.lng, activeStreetLocation.label);
  });
  $("communityTreeBtn").addEventListener("click", async () => {
    state = await A.load();
    if (state.coins < 10) { toast("You need 10 coins to contribute."); renderAll(); return; }
    state.coins -= 10;
    await A.save(state);
    streetState.communityPreview.trees = (Number(streetState.communityPreview.trees) || 0) + 1;
    await saveStreetState();
    renderAll();
    toast("Community-preview tree contributed. Global sharing activates with the online service.");
  });
  $("plantStreetTree").addEventListener("click", async () => {
    state = await A.load();
    if (state.coins < 10) { toast("You need 10 coins to plant a tree."); renderAll(); return; }
    state.coins -= 10;
    await A.save(state);
    streetState.personal[selectedCity] = (streetState.personal[selectedCity] || 0) + 1;
    await saveStreetState();
    renderAll();
    toast("A virtual tree was planted in your " + STREET_CITIES[selectedCity].name + " world!");
  });

  $("goMine").addEventListener("click", () => setView("mine"));
  $("goOurs").addEventListener("click", () => setView("ours"));
  $("lobbyBtn").addEventListener("click", () => setView("lobby"));
  $("removeBtn").addEventListener("click", () => { if (selected !== null) act(() => A.removeAt(state, selected)); });
  $("learnBtn").addEventListener("click", () => act(() => {
    const g = A.claimLearn(state, WM.dateKey());
    return { message: g ? "+" + g + " points for reading today's fact." : "Already collected today." };
  }));
  $("rivalSel").addEventListener("change", async () => {
    state = await A.load();
    state.duel.rival = $("rivalSel").value;
    await A.save(state);
    refreshData();
  });
  $("duelOn").addEventListener("change", async () => {
    state = await A.load();
    state.duel.enabled = $("duelOn").checked;
    await A.save(state);
    refreshData();
  });
  $("resetBtn").addEventListener("click", async () => {
    const btn = $("resetBtn");
    if (!resetArmed) {
      resetArmed = true;
      btn.textContent = "Click again to erase your planet";
      btn.classList.add("armed");
      resetTimer = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    await A.reset();
    state = A.defaultState();
    selected = null;
    renderAll();
    refreshData();
    toast("Planet reset.");
  });
  function disarm() {
    resetArmed = false;
    clearTimeout(resetTimer);
    $("resetBtn").textContent = "Reset my planet";
    $("resetBtn").classList.remove("armed");
  }

  chrome.storage.onChanged.addListener(async (changes) => {
    if (changes[STREET_KEY]) { streetState = Object.assign({ personal: {}, communityPreview: {} }, changes[STREET_KEY].newValue || {}); renderStreet(); }
    if (changes[A.KEY]) { state = await A.load(); renderAll(); }
    refreshData();
  });
  setInterval(() => { if (!document.hidden) renderChallenge(); }, 60000);

  (async function init() {
    try { state = await A.load(); } catch (e) { toast("Could not load your planet."); }
    try { counts = await WM.loadCounts(); } catch (e) { counts = {}; }
    try { prefs = await WM.loadPrefs(); } catch (e) { prefs = { includeIndirect: true }; }
    try { await loadStreetState(); } catch (e) { streetState = { personal: {}, communityPreview: {} }; }
    const today = WM.dateKey();
    const gain = A.claimVisit(state, today);
    const settled = A.settleDuels(state, counts, today);
    const weeks = A.settleWeeks(state, counts, today);
    let limitDays = [];
    try { limitDays = A.settleLimits(state, counts, await WM.loadBreak(), today); } catch (e) { /* break data not available */ }
    if (gain || settled.length || weeks.length || limitDays.length) { try { await A.save(state); } catch (e) { /* shown below */ } }
    if (settled.length) {
      const wins = settled.filter((r) => r.won).length;
      toast(settled.length === 1
        ? (wins ? "You won " + settled[0].date + "'s challenge! +" + A.COIN_WIN + " coins." : "You lost " + settled[0].date + "'s challenge. Try again today!")
        : "Settled " + settled.length + " days: " + wins + " won, +" + wins * A.COIN_WIN + " coins.");
    } else if (limitDays.some((r) => r.coins > 0)) {
      const earned = limitDays.reduce((a, r) => a + r.coins, 0);
      toast("You stayed under your daily limit! +" + earned + " coins.");
    } else if (weeks.some((w) => w.won)) {
      toast("Weekly goal reached! You cut your AI messages by half or more. +" + A.WEEKLY_COINS + " coins.");
    } else if (gain) {
      toast("Welcome back! +" + gain + " points for today's visit.");
    }
    renderAll();
    await refreshData();
    requestAnimationFrame(frame);
  })();
})();
