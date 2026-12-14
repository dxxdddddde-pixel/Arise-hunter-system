/* =========================================================
   ARISE // UI renderer
   ========================================================= */
(function () {
  "use strict";

  const D = window.SystemData;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));

  let gateFilter = "week";
  let armyFilter = "all";
  let selectedDay;
  let dashboard, archive;
  let currentView = "status";
  const scrollPositions = new Map();

  const monthNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  /* ---------------------------------------------------------
     small view helpers
     --------------------------------------------------------- */
  function haptic(kind = "selection") {
    window.webkit?.messageHandlers?.ariseBridge?.postMessage({ type: "haptic", kind });
  }

  function applyAppearance(state) {
    const light = state.appearance === "light";
    document.documentElement.dataset.mode = light ? "light" : "dark";
    $('meta[name="theme-color"]').content = light ? "#f1f5fb" : "#080f1d";
    $("#appearance").setAttribute("aria-pressed", String(light));
    $("#appearance").title = `Switch to ${light ? "dark" : "light"} mode`;
    $("#soundToggle").classList.toggle("is-muted", !state.sound);
    $("#soundToggle").setAttribute("aria-pressed", String(!!state.sound));
    $("#soundToggle").title = state.sound ? "Mute system audio" : "Enable system audio";
  }

  function sparkline(values, color, max) {
    const nums = (values || []).map((v) => (v === null || v === undefined ? null : Number(v)));
    const w = 120;
    const h = 30;
    const pad = 3;
    const n = nums.length || 1;
    const high = max || Math.max.apply(null, nums.filter((v) => v !== null).concat([1]));
    const x = (i) => (n === 1 ? w / 2 : (i / (n - 1)) * w);
    const y = (v) => h - pad - (Math.max(0, Math.min(high, v)) / high) * (h - pad * 2);

    let segments = [];
    let cur = [];
    nums.forEach((v, i) => {
      if (v === null) {
        if (cur.length) segments.push(cur);
        cur = [];
      } else {
        cur.push([x(i), y(v)]);
      }
    });
    if (cur.length) segments.push(cur);

    const lines = segments
      .map((seg) => {
        const pts = seg.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
        let out = `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/>`;
        if (seg.length > 1) {
          const area = `M${seg[0][0].toFixed(1)},${h} L${pts.replace(/ /g, " L")} L${seg[seg.length - 1][0].toFixed(1)},${h} Z`;
          out = `<path d="${area}" fill="${color}" fill-opacity=".08"/>` + out;
        }
        const last = seg[seg.length - 1];
        out += `<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="1.8" fill="${color}"/>`;
        return out;
      })
      .join("");

    const baseline = `<line x1="0" y1="${h - 0.5}" x2="${w}" y2="${h - 0.5}" stroke="rgba(120,180,240,.14)" stroke-width="1"/>`;
    if (!segments.length) {
      return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${baseline}<line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="${color}" stroke-opacity=".25" stroke-dasharray="3 4"/></svg>`;
    }
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${baseline}${lines}</svg>`;
  }

  function radarSVG(stats) {
    const cx = 130;
    const cy = 104;
    const r = 64;
    const keys = ["STR", "AGI", "VIT", "INT", "PER"];
    const labels = ["STR", "AGI", "VIT", "INT", "PER"];
    const angle = (i) => -Math.PI / 2 + (i * Math.PI * 2) / keys.length;
    const pt = (i, scale) => [
      cx + Math.cos(angle(i)) * r * scale,
      cy + Math.sin(angle(i)) * r * scale
    ];

    let grid = "";
    [0.25, 0.5, 0.75, 1].forEach((scale) => {
      const pts = keys.map((_, i) => pt(i, scale).map((n) => n.toFixed(1)).join(",")).join(" ");
      grid += `<polygon class="radar-grid" points="${pts}"/>`;
    });

    const axes = keys
      .map((_, i) => {
        const p = pt(i, 1);
        return `<line class="radar-axis" x1="${cx}" y1="${cy}" x2="${p[0].toFixed(1)}" y2="${p[1].toFixed(1)}"/>`;
      })
      .join("");

    const shapePts = keys
      .map((k, i) => {
        const p = pt(i, Math.max(0.06, (stats[k] || 0) / 100));
        return p.map((n) => n.toFixed(1)).join(",");
      })
      .join(" ");

    const dots = keys
      .map((k, i) => {
        const p = pt(i, Math.max(0.06, (stats[k] || 0) / 100));
        return `<circle class="radar-dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2"/>`;
      })
      .join("");

    const labelsOut = keys
      .map((k, i) => {
        const p = pt(i, 1.34);
        let anchor = "middle";
        if (p[0] > cx + 4) anchor = "start";
        else if (p[0] < cx - 4) anchor = "end";
        return `<text class="radar-label" x="${p[0].toFixed(1)}" y="${(p[1] + 3).toFixed(1)}" text-anchor="${anchor}">${labels[i]} <tspan class="radar-value">${stats[k]}</tspan></text>`;
      })
      .join("");

    return `<svg viewBox="0 0 260 220" role="img" aria-label="Hunter attribute chart">
      ${grid}${axes}
      <polygon class="radar-shape" points="${shapePts}"/>
      ${dots}${labelsOut}
    </svg>`;
  }

  /* ---------------------------------------------------------
     profile
     --------------------------------------------------------- */
  function renderProfile(state, dash) {
    const lvl = dash.level;
    const rank = lvl.rank;
    document.body.dataset.rank = rank.key;

    const nameEl = $("#hunterName");
    if (nameEl) nameEl.textContent = state.hunter.name || "UNKNOWN HUNTER";
    const lv = $("#levelNum");
    if (lv) lv.textContent = String(lvl.level);
    const letter = $("#rankLetter");
    if (letter) letter.textContent = rank.key;
    const rn = $("#rankName");
    if (rn) rn.textContent = rank.name;
    const xpFill = $("#xpFill");
    if (xpFill) xpFill.style.width = lvl.percent + "%";
    const xpText = $("#xpText");
    if (xpText) xpText.textContent = D.fmtNum(lvl.xpInLevel) + " / " + D.fmtNum(lvl.xpNeeded) + " XP";
    const xpPct = $("#xpPercent");
    if (xpPct) xpPct.textContent = lvl.percent + "%";

    const streak = $("#streakVal");
    if (streak) streak.textContent = String(dash.streak);
    const total = $("#totalXpVal");
    if (total) total.textContent = D.fmtNum(lvl.totalXp);

    const nextName = $("#nextRankName");
    if (nextName) nextName.textContent = rank.next || "APEX";
    const rankFill = $("#rankFill");
    if (rankFill) rankFill.style.width = Math.round(rank.progress * 100) + "%";
    const nextText = $("#nextRankText");
    if (nextText) {
      nextText.textContent = rank.nextLevel
        ? "Reach LV. " + rank.nextLevel + " to ascend to " + rank.nextName + "."
        : "The Monarch ceiling is yours. Continue to compound power.";
    }

    const left = Math.max(0, dash.quests.dailyAvailable - dash.quests.dailyDone);
    const daily = dash.quests.daily.filter(q => q.available);
    const rewards = [...dash.quests.daily, ...dash.quests.weekly].filter(q => q.complete && !q.claimed);
    const ready = rewards.length;
    const reward = rewards.reduce((sum, q) => sum + q.xp, 0);
    $(".quest-brief").hidden = !daily.length && !ready;
    $("#briefProgress").textContent = daily.length ? `${dash.quests.dailyDone} of ${daily.length} complete` : "Weekly rewards available";
    $("#questActions").hidden = !ready;
    $("#claimSummary").textContent = `${ready} ${ready === 1 ? "reward" : "rewards"} ready`;
    $("#claimAll").textContent = `Claim all · +${reward} XP`;
    $("#briefReward").textContent = reward ? `${reward} XP ready` : left ? "View quests" : "All claimed";
    $$(".quest-badge").forEach((badge) => {
      badge.textContent = String(ready);
      badge.hidden = !ready;
    });
    const badge = $(".dock-badge");
    badge.hidden = !ready;
    badge.textContent = String(ready);
    badge.parentElement.setAttribute("aria-label", (badge.parentElement.id ? "More" : "Quests") +
      (ready ? `, ${ready} rewards ready` : ""));

    const statCode = $("#statCode");
    if (statCode) statCode.textContent = "SYS-" + rank.key + String(lvl.level).padStart(2, "0");
  }

  /* ---------------------------------------------------------
     scores
     --------------------------------------------------------- */
  const scoreTypes = {
    strain: {
      name: "Strain", icon: "M14 2 4 14h7l-1 8 10-13h-7Z",
      note: "Strain measures effort from movement, exercise, workouts and heart rate zones. Heavy days can exceed 100%.",
      metrics: [["activeEnergy", "Active energy", "kcal"], ["exerciseMinutes", "Exercise", "min"], ["steps", "Steps", ""]]
    },
    recovery: {
      name: "Recovery", icon: "M3 12h5l3-9 3 18 3-9h4",
      note: "Recovery combines sleep with available vitals. Heart rate variability and resting heart rate are compared with your personal baseline.",
      metrics: [["hrv", "Heart rate variability", "ms"], ["rhr", "Resting heart rate", "bpm"], ["sleepHours", "Sleep", "h"]]
    },
    sleep: {
      name: "Sleep", icon: "M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z",
      note: "Sleep compares time asleep with an 8-hour target. Stages, interruptions and overnight heart rate changes count when available.",
      metrics: [["sleepHours", "Time asleep", "h"], ["deepHours", "Deep sleep", "h"], ["remHours", "REM sleep", "h"]]
    }
  };

  function renderScores(dash) {
    for (const card of $$(".score-card")) {
      const key = card.dataset.score;
      const { name, icon } = scoreTypes[key];
      const value = dash.scores[key];
      const series = dash.series[key];
      const label = D.scoreBand(key, value);
      if (!$(".score-ring", card)) {
        card.innerHTML = `<span class="score-name">${name}<span aria-hidden="true">›</span></span>
          <span class="score-ring">
            <svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
              <circle cx="50" cy="50" r="41" stroke="var(--track)" stroke-width="7"/>
              <circle class="ring-arc" cx="50" cy="50" r="41" transform="rotate(-90 50 50)"
                pathLength="100" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-dasharray="100 100"/>
            </svg>
            <svg class="score-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
              stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icon}"/></svg>
            <strong id="${key}Val"></strong>
          </span>
          <span class="score-tag"></span><span class="spark" aria-hidden="true"></span>`;
      }
      card.classList.toggle("is-empty", value == null);
      card.setAttribute("aria-label", `${name}: ${value == null ? label : value + "% · " + label}. View seven-day breakdown`);
      $(".ring-arc", card).style.strokeDashoffset = 100 - Math.min(100, value || 0);
      $("strong", card).textContent = value == null ? "—" : String(value);
      $(".score-tag", card).textContent = label;
      $(".spark", card).innerHTML = sparkline(series, "currentColor", Math.max(100, ...series));
    }
  }

  function openScore(state, card) {
    const dash = D.computeDashboard(state);
    const key = card.dataset.score;
    const type = scoreTypes[key];
    const series = dash.series[key];
    const readings = series.filter(Number.isFinite);
    const average = readings.length ? Math.round(readings.reduce((a, b) => a + b) / readings.length) + "%" : "—";
    const max = Math.max(100, ...readings);
    const dates = series.map((_, i) => D.keyAdd(dash.activeKey, i - 6));
    const chart = series.map((v, i) => {
      const weekday = D.parseKey(dates[i]).toLocaleDateString("en", { weekday: "short" });
      return `<button title="${D.fmtFull(dates[i])}">
        ${v ?? "—"}<span aria-hidden="true"><i style="height:${100 * (v || 0) / max}%"></i></span>${weekday}<small class="sr-only">, ${D.fmtFull(dates[i])}, ${v == null ? "no data" : v + " percent"}</small></button>`;
    }).join("");
    openModal({
      eyebrow: "Score breakdown",
      title: type.name,
      body: `<div class="score-detail" data-score="${key}">
        <div class="trend-heading"><span>Last 7 days</span><span>Average ${average}</span></div>
        <div class="score-week">${chart}</div>
        <div id="selectedScore" aria-live="polite"></div>
        <p>${type.note}</p></div>`,
      actions: readings.length ? [{ label: "DONE", kind: "primary" }] :
        [{ label: "CLOSE" }, { label: "DATA LINK", kind: "primary", onClick: () => setView("link") }]
    });
    const buttons = $$(".score-week button");
    function select(i) {
      buttons.forEach((b, j) => b.setAttribute("aria-pressed", String(i === j)));
      const v = series[i];
      const day = state.days[dates[i]] || {};
      const rows = type.metrics.map(([metric, label, unit]) => {
        const n = day[metric];
        const minutes = Math.round(n * 60);
        const text = !Number.isFinite(n) ? "—" : unit === "h" ?
          `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${n.toLocaleString()} ${unit}`;
        return `<div><span>${label}</span><strong>${text}</strong></div>`;
      });
      $("#selectedScore").innerHTML = `<div><span>${D.fmtFull(dates[i])}</span>
        <strong>${v == null ? "No data" : `${v}% · ${D.scoreBand(key, v)}`}</strong></div>${rows.join("")}`;
    }
    buttons.forEach((b, i) => b.onclick = () => { select(i); haptic(); });
    select(6);
    buttons[6].focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------
     stats + vitals
     --------------------------------------------------------- */
  function renderStats(dash) {
    const stats = dash.stats;
    $("#statRadar").innerHTML = radarSVG(stats);
    const names = { STR: "STRENGTH", AGI: "AGILITY", VIT: "VITALITY", INT: "INTELLECT", PER: "PERCEPTION" };
    $("#statBars").innerHTML = ["STR", "AGI", "VIT", "INT", "PER"].map((k) => `
      <div class="stat-row" title="${names[k]}">
        <span class="stat-name">${k}</span>
        <div class="stat-track"><i style="width:${stats[k]}%"></i></div>
        <span class="stat-val">${stats[k]}</span>
      </div>
    `).join("");
  }

  function renderVitals(dash) {
    const day = dash.day || {};
    const rows = {
      hrv: { value: day.hrv, unit: "ms", max: 120, fmt: (v) => Math.round(v) },
      rhr: { value: day.rhr, unit: "bpm", max: 100, fmt: (v) => Math.round(v) },
      sleep: { value: day.sleepHours, unit: "h", max: 9, fmt: (v) => v.toFixed(1) },
      energy: { value: day.activeEnergy, unit: "kcal", max: 1000, fmt: (v) => D.fmtNum(v) },
      steps: { value: day.steps, unit: "", max: 15000, fmt: (v) => D.fmtNum(v) },
      exercise: { value: day.exerciseMinutes, unit: "min", max: 90, fmt: (v) => Math.round(v) },
      resp: { value: day.respiratory, unit: "brpm", max: 25, fmt: (v) => v.toFixed(1) },
      vo2: { value: day.vo2max, unit: "ml/kg", max: 65, fmt: (v) => v.toFixed(1) }
    };

    $$("#vitals .vital").forEach((el) => {
      const key = el.dataset.metric;
      const cfg = rows[key];
      const strong = el.querySelector("strong");
      const bar = el.querySelector(".vital-bar i");
      if (!cfg || !Number.isFinite(cfg.value) || cfg.value === 0) {
        strong.innerHTML = "--";
        bar.style.width = "0%";
        return;
      }
      strong.innerHTML = cfg.fmt(cfg.value) + (cfg.unit ? " <em>" + cfg.unit + "</em>" : "");
      bar.style.width = Math.max(2, Math.min(100, (cfg.value / cfg.max) * 100)) + "%";
    });

    const vd = $("#vitalsDate");
    if (vd) vd.textContent = dash.activeKey === dash.today ? "TODAY" : D.fmtShort(dash.activeKey);
  }

  /* ---------------------------------------------------------
     heatmap + insights
     --------------------------------------------------------- */
  function renderHeatmap(dash) {
    const grid = $("#heatmap");
    grid.innerHTML = dash.heat.map(cell => {
      const label = D.fmtFull(cell.key).replace(/^0/, "") + " · " + (cell.recorded ? D.fmtNum(cell.steps) + " steps" : "No readings");
      return `<button class="heat-cell" data-day="${cell.key}" data-level="${cell.level}" aria-label="${esc(label)}"
        title="${esc(label)}">${Number(cell.key.slice(-2))}</button>`;
    }).join("");
    const days = $$("button", grid);
    const inspect = button => {
      selectedDay = button.dataset.day;
      for (const day of days) {
        day.tabIndex = day === button ? 0 : -1;
        day.setAttribute("aria-pressed", String(day === button));
      }
      const data = archive.days[selectedDay];
      const metric = n => Number.isFinite(n) ? D.fmtNum(Math.round(n)) : "—";
      const details = data ? `${metric(data.steps)} steps · ${metric(data.exerciseMinutes)} min · ${metric(data.activeEnergy)} kcal` : "No readings for this day";
      $("#heatDetail").textContent = `${D.fmtShort(selectedDay)}  ·  ${details}`;
    };
    grid.onclick = e => { if (days.includes(e.target)) inspect(e.target); };
    grid.onkeydown = e => {
      const offset = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-7, ArrowDown:7}[e.key];
      if (!offset) return;
      e.preventDefault();
      const next = days[days.indexOf(e.target) + offset];
      if (next) { inspect(next); next.focus({preventScroll:true}); }
    };
    inspect(days.find(day => day.dataset.day === (selectedDay || dash.activeKey)) || days.at(-1));
  }

  function renderInsights(dash) {
    const focus = $("#dayFocus");
    focus.hidden = !dash.hasData;
    const first = dash.insights[0];
    focus.dataset.tone = first.tone;
    focus.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true"><path d="m10 3 2.8 6.2L19 12l-6.2 2.8L10 21l-2.8-6.2L1 12l6.2-2.8zM19 1v6m-3-3h6"/></svg><p>${first.text}</p>`;
    $("#insights").innerHTML = dash.insights.slice(1).map((i) => {
      const mark = i.tone === "warn" ? "!" : i.tone === "good" ? "✓" : "◆";
      return `<div class="insight" data-tone="${i.tone || ""}">
        <span class="insight-mark">${mark}</span>
        <p>${i.text}</p>
      </div>`;
    }).join("");

    const recent = dash.workouts.slice(0, 4);
    if (!recent.length) {
      $("#recentGates").innerHTML = `<div class="recent-gates-title"><span class="eyebrow">RECENT CLEARANCE</span></div>
        <p class="empty-list">Sync a workout from Apple Health to see your first cleared gate.</p>`;
      return;
    }
    $("#recentGates").innerHTML = `<div class="recent-gates-title">
        <span class="eyebrow">RECENT CLEARANCE</span>
        <button class="link-btn" data-view="gates" id="allGates">View all</button>
      </div>` + recent.map((w) => `<div class="recent-gate">
        <span class="mini-rank rank-${esc(w.rank)}">${esc(w.rank)}</span>
        <span class="recent-gate-name">${esc(w.name)}</span>
        <span class="recent-gate-xp">+${esc(w.xp)} XP</span>
      </div>`).join("");
  }

  /* ---------------------------------------------------------
     gates
     --------------------------------------------------------- */
  function gateCutoff(filter) {
    const today = D.todayKey();
    if (filter === "week") return D.keyAdd(today, -6);
    if (filter === "month") return D.keyAdd(today, -29);
    return "0000-00-00";
  }

  function renderGates(dash) {
    $$("#gateFilters button").forEach(b => {
      b.setAttribute("aria-pressed", String(b.dataset.filter === gateFilter));
      b.classList.toggle("is-active", b.dataset.filter === gateFilter);
    });
    const cutoff = gateCutoff(gateFilter);
    const query = $("#gateSearch").value.trim().toLowerCase();
    const sort = $("#gateSort").value;
    const list = dash.workouts.filter(w => w.date >= cutoff &&
      `${w.name} ${w.raw} ${w.type} ${w.date}`.toLowerCase().includes(query));
    if (sort !== "new") list.sort((a, b) => b[sort] - a[sort]);

    $("#gatesCleared").textContent = String(list.length);
    $("#gatesLoad").textContent = String(Math.round(list.reduce((s, w) => s + (w.strain || 0), 0) * 10) / 10);
    const top = list.reduce((t, w) => ("EDCBAS".indexOf(w.rank) > "EDCBAS".indexOf(t) ? w.rank : t), "E");
    $("#gatesRank").textContent = list.length ? top : "--";
    const mins = list.reduce((s, w) => s + (w.duration || 0), 0);
    $("#gatesTime").textContent = mins >= 60 ? (mins / 60).toFixed(1) + "h" : Math.round(mins) + "m";
    $("#gateCount").textContent = list.length + (list.length === 1 ? " record" : " records");

    if (!list.length) {
      $("#gateList").innerHTML = dash.workouts.length ?
        `<div class="empty-list">No matching workouts.<br><button class="link-btn">Show all workouts</button></div>` :
        `<div class="empty-list">Workouts from Apple Health appear here.<br><button class="link-btn" data-view="link">Open Data Link</button></div>`;
      if (dash.workouts.length) $("#gateList button").onclick = () => {
        $("#gateSearch").value = "";
        setGateFilter("all");
        $("#gateSearch").focus();
      };
      return;
    }

    $("#gateList").innerHTML = list.map((w) => `
      <div class="gate-row">
        <div class="gate-badge rank-${esc(w.rank)}">${esc(w.rank)}</div>
        <div class="gate-info">
          <div class="gate-name">${esc(w.name)}</div>
          <div class="gate-meta">${D.fmtShort(w.date)} · ${esc(w.raw)}</div>
        </div>
        <div class="gate-stat gate-time"><strong>${Math.round(w.duration)}m</strong><span>duration</span></div>
        <div class="gate-stat gate-energy"><strong>${D.fmtNum(w.energy)}</strong><span>kcal</span></div>
        <div class="gate-xp">+${esc(w.xp)} XP</div>
      </div>
    `).join("");
  }

  /* ---------------------------------------------------------
     quests
     --------------------------------------------------------- */
  function questValue(q) {
    const v = q.value || 0;
    if (!q.available) return "NO DATA";
    if (q.id === "steps" || q.id === "steps50") return D.fmtNum(v) + " / " + D.fmtNum(q.target);
    if (q.id === "sleep") return v.toFixed(1) + "h / " + q.target + "h";
    if (q.id === "recovery") return Math.round(v) + " / " + q.target;
    if (q.id === "recovery5") return Math.round(v) + " / " + q.target + " days";
    if (q.id === "exercise" || q.id === "move300") return Math.round(v) + " / " + q.target + " min";
    if (q.id === "gates5") return Math.round(v) + " / " + q.target;
    return Math.round(v) + " / " + q.target;
  }

  function questRow(q, index) {
    const cls = "quest" + (q.complete ? " is-done" : "") + (q.claimed ? " is-claimed" : "");
    let action;
    if (q.claimed) {
      action = `<span class="quest-reward">CLAIMED +${q.xp} XP</span>`;
    } else if (q.complete) {
      action = `<button class="quest-claim" aria-label="Claim +${q.xp} XP · ${esc(q.title)}" data-claim="${q.type}:${q.id}">Claim +${q.xp}</button>`;
    } else {
      action = `<span class="quest-reward">+${q.xp} XP</span>`;
    }
    return `<div class="${cls}">
      <div class="quest-sigil">${String(index + 1).padStart(2, "0")}</div>
      <div class="quest-body">
        <div class="quest-title">${esc(q.title)}</div>
        <div class="quest-desc">${esc(q.desc)}</div>
        <div class="quest-progress">
          <div class="quest-track"><i style="width:${Math.round(q.progress * 100)}%"></i></div>
          <span class="quest-count">${questValue(q)}</span>
        </div>
      </div>
      ${action}
    </div>`;
  }

  function renderQuests(state, dash) {
    $("#dailyQuests").innerHTML = dash.quests.daily.map(questRow).join("");
    $("#weeklyQuests").innerHTML = dash.quests.weekly.map(questRow).join("");
    $("#dailyProgress").textContent = dash.quests.dailyAvailable ? dash.quests.dailyDone + " / " + dash.quests.dailyAvailable : "Awaiting sync";
    $("#weeklyProgress").textContent = dash.quests.weeklyAvailable ? dash.quests.weeklyDone + " / " + dash.quests.weeklyAvailable : "Awaiting sync";
    $("#questStreak").textContent = String(dash.streak);
    $("#questClaimedXp").textContent = D.fmtNum(state.bonusXp || 0);
    $("#questMiniCount").textContent = $("#dailyProgress").textContent;

    $("#miniQuests").innerHTML = dash.quests.daily.map((q) => `
      <div class="mini-quest${q.complete ? " is-done" : ""}">
        <span class="mini-check"></span>
        <span class="mini-quest-title">${esc(q.title)}</span>
        <span class="mini-quest-val">${q.available ? (q.complete ? "CLEAR" : Math.min(99, Math.round(q.progress * 100)) + "%") : "—"}</span>
      </div>
    `).join("");
  }

  /* ---------------------------------------------------------
     army
     --------------------------------------------------------- */
  function renderArmy(dash) {
    const level = dash.level.level;
    const unlocked = D.SHADOWS.filter((s) => level >= s.level);
    $("#armyCount").textContent = unlocked.length + " / " + D.SHADOWS.length + " SUMMONED";
    const visible = D.SHADOWS.filter(s => armyFilter === "all" || (level >= s.level) === (armyFilter === "unlocked"));
    $("#armyGrid").innerHTML = visible.map((s) => {
      const open = level >= s.level;
      return `<article class="shadow-card ${open ? "is-unlocked" : "is-locked"}">
        ${open ? "" : `<span class="shadow-lock">LOCKED</span>`}
        <div class="shadow-sigil"><span>${esc(s.sigil)}</span></div>
        <div class="shadow-name">${esc(s.name)}</div>
        <div class="shadow-epithet">${esc(s.epithet)}</div>
        <p class="shadow-role">${open ? esc(s.role) : "An unknown presence waits beyond your current limit."}</p>
        <div class="shadow-status">${open ? "BOUND TO YOUR SHADOW" : "REQUIRES LV. " + s.level}</div>
      </article>`;
    }).join("") || `<p class="empty-list">${armyFilter === "locked" ? "Every shadow has been summoned." : "Reach level 5 to summon your first shadow."}</p>`;
  }

  function filterArmy(filter) {
    armyFilter = filter;
    $$("#armyFilters button").forEach(b => b.setAttribute("aria-pressed", String(filter === b.dataset.army)));
    renderArmy(dashboard);
  }

  /* ---------------------------------------------------------
     link / connection
     --------------------------------------------------------- */
  function renderLink(state, dash) {
    const imp = state.lastImport;
    const health = window.SystemHealth ? window.SystemHealth.status() : null;
    if (health) window.SystemHealth.render();
    const live = !!imp && !health?.lastError;
    const chip = $("#linkChip");
    const syncChip = $("#syncChip");
    const stateEl = $("#linkState");
    const linkChipText = $("#linkChipText");
    const syncChipText = $("#syncChipText");
    const label = $("#linkLabel");

    [chip, syncChip, stateEl].forEach((el) => {
      if (el) el.classList.toggle("is-live", live);
    });
    const signal = health?.syncing ? "HEALTH SYNCING" : health?.lastError ? "CHECK ACCESS"
      : health?.lastSyncAt ? "APPLE HEALTH SYNCED" : live ? "ARCHIVE LINKED" : "";
    if (linkChipText) linkChipText.textContent = signal || "AWAITING SYNC";
    if (syncChipText) syncChipText.textContent = health?.syncing ? "SYNCING" : health?.lastError ? "ACCESS"
      : health?.lastSyncAt ? "SYNCED" : live ? "ARCHIVE" : "LINK";
    if (label) label.textContent = signal || "Ready to connect";
    $("#syncBtn").setAttribute("aria-busy", String(!!health?.syncing));
    $("#syncBtn span").textContent = health?.syncing ? "Syncing" : "Sync";
    $(".score-grid").classList.toggle("loading", !!health?.syncing && !dash.hasData);
    $(".score-grid").setAttribute("aria-busy", String(!!health?.syncing));

    $("#linkStatusText").textContent = health && health.syncing ? "SYNCING"
      : health && health.lastError ? "ERROR"
      : live ? "SYNCED" : "STANDBY";
    $("#lastSyncText").textContent = D.fmtDateTime(state.lastSync);
    $("#linkSourceText").textContent = imp ? imp.source : "—";
    $("#linkSourceText").title = imp ? imp.filename : "";
    $("#archiveRange").textContent = imp && imp.rangeStart && imp.rangeEnd
      ? (imp.rangeStart === imp.rangeEnd
        ? D.fmtFull(imp.rangeStart)
        : D.fmtShort(imp.rangeStart) + " — " + D.fmtFull(imp.rangeEnd))
      : "—";

    const bars = $(".signal-bars");
    if (bars) bars.classList.toggle("is-live", live);

    const status = $("#importStatus");
    if (status) {
      status.classList.toggle("is-live", live);
      if (health?.apple) {
        const title = health.syncing ? "READING APPLE HEALTH" : health.lastError ? "APPLE HEALTH"
          : imp ? "ARCHIVE ACTIVE" : "CONNECT APPLE HEALTH";
        const detail = health.lastError || (imp ? `${imp.source} · ${imp.days} days · ${imp.workouts} workouts`
          : "Connect Apple Health to import your iPhone health records.");
        status.innerHTML = `<div class="import-status-mark">${health.lastError ? "!" : imp ? "✓" : "·"}</div>
          <div><strong>${title}</strong><p>${esc(detail)}</p></div>`;
      } else if (imp) {
        status.innerHTML = `<div class="import-status-mark">✓</div><div>
             <strong>ARCHIVE ACTIVE · ${esc(imp.days)} DAYS · ${esc(imp.workouts)} GATES</strong>
             <p>${esc(imp.filename || "health archive")} processed locally. Scores recalculated from ${D.fmtShort(imp.rangeStart || dash.activeKey)}${imp.rangeEnd ? " – " + D.fmtShort(imp.rangeEnd) : ""}.</p>
           </div>`;
      } else {
        status.innerHTML = `<div class="import-status-mark">!</div><div>
             <strong>NO ARCHIVE DETECTED</strong>
              <p>Import a backup or load the demo to initialize scores, stats and quests.</p>
           </div>`;
      }
    }

    const metrics = imp && imp.metrics ? imp.metrics : [];
    $("#detectedMetrics").innerHTML = metrics.length
      ? metrics.map((m) => `<span class="metric-chip"><i></i>${esc(D.METRIC_LABELS[m] || m)}</span>`).join("")
      : `<span class="metric-chip is-empty">NO METRICS DETECTED</span>`;

    const banner = $("#emptyBanner");
    if (banner) banner.hidden = dash.hasData;
    $("#statusMetrics").hidden = $("#statusHistory").hidden = !dash.hasData;
    if (!dash.hasData && health?.apple) {
      $("#welcomeCopy").textContent = health.lastError || (health.syncing ? "Reading your activity, sleep and recovery data…" :
        "Connect Apple Health to see your scores. Choose what to share, or start a workout without connecting.");
    }
  }

  /* ---------------------------------------------------------
     log
     --------------------------------------------------------- */
  function renderLog(state) {
    const logs = state.logs || [];
    if (!logs.length) {
      $("#systemLog").innerHTML = `<div class="log-item"><span class="log-time">SYS</span><span class="log-msg"><strong>System online.</strong> Awaiting a biometric archive.</span></div>`;
      return;
    }
    $("#systemLog").innerHTML = logs.map((l) => {
      const d = new Date(l.at);
      const time = isNaN(d.getTime()) ? "SYS" : String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
      return `<div class="log-item" data-tone="${esc(l.type || "")}"><span class="log-time">${time}</span><span class="log-msg">${esc(l.msg)}</span></div>`;
    }).join("");
  }

  function addLog(state, type, msg, source) {
    state.logs = state.logs || [];
    state.logs.unshift({ at: new Date().toISOString(), type, msg });
    state.logs = state.logs.slice(0, 36);
    D.saveState(state);
    renderLog(state);
    if (typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("arise:state-changed", {
        detail: { source: source || "local", at: Date.now() }
      }));
    }
  }

  /* ---------------------------------------------------------
     master render
     --------------------------------------------------------- */
  function render(state) {
    const dash = D.computeDashboard(state);
    archive = state;
    dashboard = dash;
    applyAppearance(state);
    renderDock(state);
    renderProfile(state, dash);
    renderScores(dash);
    renderStats(dash);
    renderVitals(dash);
    renderHeatmap(dash);
    renderInsights(dash);
    renderQuests(state, dash);
    renderSection();
    if (window.SystemCloud) window.SystemCloud.render(state);
    renderLink(state, dash);
    renderLog(state);

    const statusDate = $("#statusDate");
    if (statusDate) {
      statusDate.textContent = (dash.activeKey === dash.today ? "TODAY" : "LATEST") + " · " + D.fmtFull(dash.activeKey);
    }
    renderClock();
    return dash;
  }

  // Defer long lists and training analysis until their screen is open.
  function renderSection() {
    if (currentView === "training") window.SystemTraining?.render(archive);
    const focused = currentView === "training" && !!archive.training?.activeSession;
    if (document.body.classList.contains("in-workout") !== focused) {
      document.body.classList.toggle("in-workout", focused);
      window.dispatchEvent(new CustomEvent("arise:workoutFocus", { detail: focused }));
    }
    if (currentView === "gates") renderGates(dashboard);
    if (currentView === "army") renderArmy(dashboard);
    if (currentView === "body" || currentView === "link") window.SystemBody?.render(archive);
  }

  function renderClock() {
    const now = new Date();
    const el = $("#topDate");
    if (el) {
      el.textContent = String(now.getDate()).padStart(2, "0") + " " + monthNames[now.getMonth()] + " " +
        now.getFullYear() + " · " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    }
  }

  /* ---------------------------------------------------------
     mobile command deck
     --------------------------------------------------------- */
  // Keep destinations stable between visits. Only the three middle tabs are editable.
  const destinations = {
    status: ["Status", "Status", "Hunter vitals"],
    hydration: ["Water", "Hydration", "Log water and set your target"],
    training: ["Train", "Training Grounds", "Workouts and sets"],
    quests: ["Quests", "Quests", "Daily and weekly rewards"],
    body: ["Body", "Body Log", "Checkpoints and strength"],
    gates: ["Gates", "Gate Log", "Workout history"],
    army: ["Army", "Shadow Army", "Unlocked allies"],
    link: ["Link", "Data Link", "Apple Health and backups"]
  };

  function shortcuts() {
    return Object.keys(destinations).filter(id => id !== "status" && $("#view-" + id));
  }

  function dockTabs(saved) {
    const available = shortcuts();
    const defaults = [available.includes("hydration") ? "hydration" : "gates", "training", "quests"];
    if (!Array.isArray(saved) || saved.length !== 3 || new Set(saved).size !== 3) return defaults;
    // Keep valid shortcuts in their original positions when a screen is retired.
    const replacements = defaults.filter(id => !saved.includes(id));
    return saved.map(id => available.includes(id) ? id : replacements.shift());
  }

  function navIcon(id) {
    return $(`.nav-btn[data-view="${id}"] svg`).outerHTML;
  }

  function highlightTab() {
    const more = $("#mobileMore");
    const inMore = !!$(`.sheet-link[data-view="${currentView}"]`);
    $$(".dock-btn, .sheet-link, .nav-btn").forEach(button => {
      const selected = button === more ? inMore : button.dataset.view === currentView;
      button.classList.toggle("is-active", selected);
      if (selected) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function renderDock(state) {
    const tabs = dockTabs(state.dock);
    const dock = $(".dock-inner");
    if (dock.dataset.tabs === tabs.join()) return;
    dock.dataset.tabs = tabs.join();
    $$(".dock-btn[data-view], .dock-badge").forEach(b => b.remove());
    $("#mobileMore").setAttribute("aria-label", "More");
    $("#mobileMore").insertAdjacentHTML("beforebegin", ["status", ...tabs].map(id =>
      `<button class="dock-btn" data-view="${id}" aria-label="${destinations[id][0]}">
         <span class="dock-icon">${navIcon(id)}</span><span class="dock-label">${destinations[id][0]}</span>
       </button>`).join(""));
    ($('.dock-btn[data-view="quests"]') || $("#mobileMore")).insertAdjacentHTML("beforeend",
      '<span class="dock-badge" aria-hidden="true" hidden></span>');
    $(".sheet-links").innerHTML = shortcuts().filter(id => !tabs.includes(id)).map(id =>
      `<button class="sheet-link" data-view="${id}">${navIcon(id)}
        <span><strong>${destinations[id][1]}</strong> <small>${destinations[id][2]}</small></span>
        <span class="sheet-arrow" aria-hidden="true">›</span></button>`).join("");
    highlightTab();
  }

  function editDock(saved, save) {
    const tabs = dockTabs(saved);
    const choices = shortcuts();
    let selected = 0;
    closeMobileSheet();
    openModal({
      eyebrow: "Navigation",
      title: "Customize tabs",
      body: `<p>Choose a position, then tap a shortcut. The rest stay in More.</p>
        <div class="dock-slots" role="group" aria-label="Middle tab positions"></div>
        <div class="dock-options">${choices.map(id =>
          `<button>${navIcon(id)}<span>${destinations[id][1]}</span></button>`).join("")}</div>
        <button class="link-btn" id="dockReset">RESTORE DEFAULTS</button>`,
      actions: [{ label: "CANCEL" }, { label: "SAVE TABS", kind: "primary", onClick: () => !save(tabs) }]
    });
    function update() {
      $(".dock-slots").innerHTML = tabs.map((id, i) =>
        `<button aria-pressed="${i === selected}" aria-label="${destinations[id][0]}, position ${i + 1}">
          ${navIcon(id)}${destinations[id][0]}</button>`).join("");
      $$(".dock-slots button").forEach((btn, i) => btn.onclick = () => {
        selected = i;
        update();
        $$(".dock-slots button")[i].focus({ preventScroll: true });
      });
      $$(".dock-options button").forEach((btn, i) => {
        const id = choices[i];
        btn.setAttribute("aria-pressed", String(id === tabs[selected]));
        btn.onclick = () => {
          const other = tabs.indexOf(id);
          if (other >= 0) tabs[other] = tabs[selected];
          tabs[selected] = id;
          update();
          haptic();
        };
      });
    }
    $("#dockReset").onclick = () => { tabs.splice(0, 3, ...dockTabs()); update(); };
    update();
  }

  function toggleMobileSheet(force) {
    const sheet = $("#mobileSheet");
    const scrim = $("#mobileSheetScrim");
    const more = $("#mobileMore");
    if (!sheet || !scrim) return;
    const open = typeof force === "boolean" ? force : !sheet.classList.contains("is-open");
    sheet.classList.toggle("is-open", open);
    sheet.setAttribute("aria-hidden", open ? "false" : "true");
    scrim.hidden = !open;
    if (more) more.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) enterDialog(sheet, $("#mobileSheetClose"));
    else leaveDialog(sheet);
  }

  function closeMobileSheet() {
    toggleMobileSheet(false);
  }

  /* ---------------------------------------------------------
     views
     --------------------------------------------------------- */
  function setView(view, resume = false) {
    if (!destinations[view] || !document.getElementById("view-" + view)) return;
    // Switching dock tabs resumes a long log; tapping the active tab returns to its top.
    const restoreY = resume && currentView !== view ? scrollPositions.get(view) : 0;
    scrollPositions.set(currentView, window.scrollY);
    currentView = view;
    document.body.dataset.screen = view;
    highlightTab();
    closeMobileSheet();
    $$(".view").forEach((v) => v.classList.toggle("is-active", v.id === "view-" + view));
    renderSection();
    if (location.hash !== "#" + view) {
      try { history.replaceState(null, "", "#" + view); } catch (err) { /* file protocol */ }
    }
    document.title = "ARISE // " + destinations[view][1];
    if (view === "hydration") window.dispatchEvent(new Event("arise:waterRefresh"));
    window.scrollTo(0, restoreY || 0);
  }

  function getView() {
    return currentView;
  }

  function setGateFilter(filter) {
    if (filter) gateFilter = filter;
    renderGates(dashboard);
  }

  /* ---------------------------------------------------------
     overlays / notifications
     --------------------------------------------------------- */
  function toast(type, title, message) {
    if ((type === "warn" || type === "error") && $("#modal.is-open")) {
      const alert = $("#modalAlert");
      alert.textContent = `${title}: ${message}`;
      alert.hidden = false;
      return;
    }
    const host = $("#toasts");
    if (!host) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.dataset.type = type || "info";
    const mark = type === "success" ? "✓" : type === "error" ? "!" : type === "warn" ? "!" : "i";
    el.innerHTML = `<span class="toast-mark">${mark}</span><div><strong></strong><p></p></div>`;
    el.querySelector("strong").textContent = title || "SYSTEM";
    el.querySelector("p").textContent = message || "";
    host.replaceChildren(el);
    const remove = () => {
      if (!el.isConnected) return;
      el.classList.add("is-out");
      setTimeout(() => el.remove(), 280);
    };
    setTimeout(remove, type === "success" ? 2900 : 5600);
  }

  function working(on, text) {
    const el = $("#working");
    if (!el) return;
    if (text) $("#workingText").textContent = text;
    el.classList.toggle("is-open", !!on);
    el.setAttribute("aria-hidden", on ? "false" : "true");
  }

  const dialogs = new Map();
  function updateLayers() {
    const top = Array.from(dialogs.keys()).at(-1);
    for (const element of $$("#app, #mobileDock, #mobileSheet, #modal, #levelup")) {
      element.inert = !!top && element !== top;
    }
    document.documentElement.classList.toggle("dialog-open", !!top);
  }

  function enterDialog(overlay, target) {
    if (!dialogs.has(overlay)) dialogs.set(overlay, document.activeElement);
    updateLayers();
    target.focus({preventScroll:true});
  }

  function leaveDialog(overlay) {
    if (!dialogs.has(overlay)) return;
    const previous = dialogs.get(overlay);
    dialogs.delete(overlay);
    updateLayers();
    if (previous?.isConnected && !previous.closest('[aria-hidden="true"], [inert]')) {
      previous.focus({preventScroll:true});
    }
  }

  document.addEventListener("keydown", event => {
    if (event.key !== "Tab" || !dialogs.size) return;
    const top = Array.from(dialogs.keys()).at(-1);
    const targets = $$("button:enabled, input:enabled, select:enabled, textarea:enabled, summary, a[href]", top)
      .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    const index = targets.indexOf(document.activeElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === targets.length - 1)) {
      event.preventDefault();
      targets.at(event.shiftKey ? -1 : 0)?.focus();
    }
  });

  function showLevelUp(info, newShadows) {
    const overlay = $("#levelup");
    if (!overlay) return;
    $("#luLevel").textContent = String(info.level);
    const rankName = info.rank.name === "NATIONAL LEVEL" ? "NATIONAL LEVEL HUNTER" :
      info.rank.name === "MONARCH" ? "SHADOW MONARCH" : info.rank.name + " HUNTER";
    $("#luRank").textContent = rankName;
    if (newShadows && newShadows.length) {
      const names = newShadows.map((s) => s.name).join(" · ");
      $("#luCopy").textContent = (newShadows.length === 1
        ? "A new shadow answers your call — " + names + ", " + newShadows[0].epithet + "."
        : "New shadows answer your call — " + names + ".");
    } else {
      $("#luCopy").textContent = "Your body has adapted. New strength is available to you.";
    }
    overlay.classList.add("is-open");
    overlay.setAttribute("aria-hidden", "false");
    enterDialog(overlay, $("#luClose"));
  }

  function hideLevelUp() {
    const overlay = $("#levelup");
    if (!overlay) return;
    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    leaveDialog(overlay);
  }

  function validFields(overlay) {
    for (const input of $$("input:enabled:not([readonly])", overlay)) {
      if (!input.getClientRects().length) continue;
      input.required = true;
      if (!input.reportValidity()) return false;
    }
    return true;
  }

  function openModal(opts) {
    const overlay = $("#modal");
    if (!overlay) return;
    $(".modal-card", overlay).scrollTop = 0;
    const alert = $("#modalAlert");
    alert.hidden = true;
    $("#toasts").replaceChildren();
    $(".modal-head .eyebrow", overlay).textContent = opts.eyebrow || "System prompt";
    $("#modalTitle").textContent = opts.title || "System Prompt";
    $("#modalBody").innerHTML = opts.body || "";
    const actions = $("#modalActions");
    actions.innerHTML = "";
    (opts.actions || []).forEach((a, i) => {
      const btn = document.createElement("button");
      btn.className = "btn " + (a.kind === "danger" ? "btn-danger" : a.kind === "primary" ? "btn-primary" : "btn-ghost");
      btn.textContent = a.label || "OK";
      btn.dataset.index = String(i);
      btn.addEventListener("click", () => {
        alert.hidden = true;
        const keep = a.onClick ? a.onClick(overlay) : false;
        if (keep !== true && !alert.hidden) {
          const message = alert.textContent;
          alert.hidden = true;
          queueMicrotask(() => toast("warn", message, ""));
        }
        if (btn.isConnected && a.close !== false && keep !== true) closeModal();
      });
      actions.appendChild(btn);
    });
    actions.prepend(alert);
    overlay.classList.add("is-open");
    overlay.setAttribute("aria-hidden", "false");
    const input = overlay.querySelector("input:not([type=date], [type=month], [type=checkbox], [type=hidden], [readonly]), textarea");
    const first = overlay.querySelector("[data-initial-focus]");
    const preset = input?.id === "logName" && input.value;
    enterDialog(overlay, first || (preset ? $("#modalActions .btn-primary") : input || $("#modalClose")));
    if (!first && !preset && input?.type === "text") input.select();
  }

  function closeModal() {
    const overlay = $("#modal");
    if (!overlay) return;
    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    leaveDialog(overlay);
  }

  window.SystemUI = {
    validFields,
    applyAppearance,
    filterArmy,
    haptic,
    editDock,
    openScore,
    render,
    renderClock,
    setView,
    getView,
    toggleMobileSheet,
    closeMobileSheet,
    setGateFilter,
    toast,
    working,
    addLog,
    renderLog,
    showLevelUp,
    hideLevelUp,
    openModal,
    closeModal,
    escape: esc
  };
})();
