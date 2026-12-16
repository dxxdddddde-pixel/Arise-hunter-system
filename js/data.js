/* =========================================================
   ALTAR // data core
   Storage, health data parsing, scoring and game systems.
   Runs entirely client-side. No data leaves the browser.
   ========================================================= */
(function () {
  "use strict";

  const STORAGE_KEY = "arise-hunter-system-v1";
  const model = window.HealthModel;
  const DAY_MS = 86400000;

  /* ---------------------------------------------------------
     constants
     --------------------------------------------------------- */
  const RANKS = [
    { min: 1, key: "E", name: "FIRST READER" },
    { min: 5, key: "D", name: "INCARNATION" },
    { min: 10, key: "C", name: "WANDERER" },
    { min: 16, key: "B", name: "PROPHET" },
    { min: 24, key: "A", name: "STORY WEAVER" },
    { min: 34, key: "S", name: "CONSTELLATION" },
    { min: 50, key: "N", name: "NEBULA" },
    { min: 70, key: "M", name: "OLDEST DREAM" }
  ];

  const SHADOWS = [
    { id: "igris", name: "Keeper of the Last Page", epithet: "Constellation I", level: 5, sigil: "I", role: "Records the first chapter of your training." },
    { id: "iron", name: "Torch of the Eastern Line", epithet: "Constellation II", level: 8, sigil: "II", role: "Carries the light of a consistent routine." },
    { id: "tusk", name: "The Midnight Librarian", epithet: "Constellation III", level: 12, sigil: "III", role: "Keeps watch over your nights of rest." },
    { id: "kaisel", name: "Traveller of the First Station", epithet: "Constellation IV", level: 16, sigil: "IV", role: "Follows your path through the city." },
    { id: "beru", name: "The Silent Navigator", epithet: "Constellation V", level: 20, sigil: "V", role: "Marks the distance between milestones." },
    { id: "greed", name: "Watcher of the Fourth Wall", epithet: "Constellation VI", level: 25, sigil: "VI", role: "Remembers each day you returned." },
    { id: "bellion", name: "Master of the Unread Map", epithet: "Constellation VII", level: 30, sigil: "VII", role: "Charts your progress through every scenario." },
    { id: "kamish", name: "The Bronze Messenger", epithet: "Constellation VIII", level: 40, sigil: "VIII", role: "Carries news of a personal best." },
    { id: "tank", name: "Keeper of a Thousand Steps", epithet: "Constellation IX", level: 44, sigil: "IX", role: "Follows your footsteps across the Star Stream." },
    { id: "cerberus", name: "The Unbroken Compass", epithet: "Constellation X", level: 48, sigil: "X", role: "Points the way back after a missed day." },
    { id: "naberius", name: "Cartographer of Dusk", epithet: "Constellation XI", level: 52, sigil: "XI", role: "Records quiet evenings and early starts." },
    { id: "baran", name: "Witness of the Empty Throne", epithet: "Constellation XII", level: 56, sigil: "XII", role: "Witnesses your longest training streak." },
    { id: "valtan", name: "The Patient Sword", epithet: "Constellation XIII", level: 62, sigil: "XIII", role: "Honours careful technique before heavier loads." },
    { id: "rakan", name: "Morning Star of Seoul", epithet: "Constellation XIV", level: 68, sigil: "XIV", role: "Greets the opening of a new chapter." },
    { id: "yogumunt", name: "Scribe of the Unwritten End", epithet: "Constellation XV", level: 76, sigil: "XV", role: "Writes down the small gains between records." },
    { id: "levia", name: "Ferryman of the Milky Way", epithet: "Constellation XVI", level: 84, sigil: "XVI", role: "Follows your journey across the night sky." },
    { id: "terak", name: "Guardian of the Final Platform", epithet: "Constellation XVII", level: 90, sigil: "XVII", role: "Keeps your place at the end of the line." },
    { id: "eternal", name: "The Oldest Dream", epithet: "Constellation XVIII", level: 96, sigil: "XVIII", role: "Remembers the whole story, from the first page." }
  ];

  const METRIC_LABELS = {
    steps: "Steps",
    activeEnergy: "Active Energy",
    basalEnergy: "Basal Energy",
    exerciseMinutes: "Exercise",
    sleepHours: "Sleep",
    hrv: "HRV (SDNN)",
    rmssd: "Nightly RMSSD",
    quietRMSSD: "Quiet RMSSD",
    quietHR: "Stationary heart rate",
    rhr: "Resting HR",
    respiratory: "Respiratory",
    vo2max: "VO2 Max",
    wristTemp: "Wrist Temp",
    heartRate: "Heart Rate",
    workouts: "Workouts"
  };

  const GATE_NAMES = [
    { test: /run|jog|track|sprint/i, name: "The First Station", type: "cardio" },
    { test: /walk/i, name: "Whispering Path", type: "cardio" },
    { test: /cycl|bike|spin/i, name: "Windward Chapter", type: "cardio" },
    { test: /swim/i, name: "Abyssal Basin", type: "cardio" },
    { test: /strength|weight|core|function/i, name: "Iron Hold", type: "strength" },
    { test: /hiit|cross|circuit|jump/i, name: "Crimson Furnace", type: "strength" },
    { test: /yoga|pilates|mind|flex|cooldown|stretch/i, name: "Sanctum of Breath", type: "recovery" },
    { test: /hik/i, name: "Frostvein Pass", type: "cardio" },
    { test: /row/i, name: "Tidebreaker Hall", type: "cardio" },
    { test: /elliptical|stair|climb/i, name: "Spire of Ascent", type: "cardio" },
    { test: /box|kick|martial|combat/i, name: "Blood Ring", type: "strength" },
    { test: /tennis|squash|pickle|badminton/i, name: "Twin Moon Court", type: "cardio" },
    { test: /basket|soccer|football|sport|volley|hockey/i, name: "Skybound Arena", type: "cardio" },
    { test: /dance/i, name: "Mirror Hall", type: "cardio" }
  ];

  const isStrengthType = (t) => /strength|weight|hiit|cross|circuit|box|kick|martial/i.test(t || "");
  const isCardioType = (t) => /run|jog|cycl|bike|swim|hik|walk|row|elliptical|stair|tennis|basket|soccer|football|sport|dance|cardio/i.test(t || "");

  /* ---------------------------------------------------------
     small helpers
     --------------------------------------------------------- */
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const round = (n, digits) => {
    const p = Math.pow(10, digits || 0);
    return Math.round((Number(n) || 0) * p) / p;
  };
  const mean = (arr) => {
    const vals = arr.filter((v) => typeof v === "number" && isFinite(v));
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
  const num = (v) => {
    if (v === null || v === undefined) return 0;
    if (typeof v === "number") return isFinite(v) ? v : 0;
    if (typeof v === "object") {
      if (v.qty !== undefined) return num(v.qty);
      if (v.value !== undefined) return num(v.value);
      if (v.Avg !== undefined) return num(v.Avg);
      if (v.avg !== undefined) return num(v.avg);
    }
    const n = parseFloat(String(v).replace(/,/g, "."));
    return isFinite(n) ? n : 0;
  };

  function keyOf(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function parseKey(key) {
    const parts = String(key).split("-").map(Number);
    return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
  }

  function keyAdd(key, delta) {
    const d = parseKey(key);
    d.setDate(d.getDate() + delta);
    return keyOf(d);
  }

  function todayKey() {
    return keyOf(new Date());
  }

  function lastNDaysEnding(endKey, n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(keyAdd(endKey, -i));
    return out;
  }

  function parseDate(raw) {
    if (!raw) return null;
    let s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const p = s.split("-").map(Number);
      return new Date(p[0], p[1] - 1, p[2]);
    }
    // 2024-01-01 07:00:00 +0200  ->  2024-01-01T07:00:00+02:00
    s = s.replace(
      /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/,
      function (m, d, t, z) {
        if (!z) return d + "T" + t;
        if (z === "Z") return d + "T" + t + "Z";
        z = z.replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
        return d + "T" + t + z;
      }
    );
    const dt = new Date(s);
    return isNaN(dt.getTime()) ? null : dt;
  }

  function fmtShort(key) {
    const d = parseKey(key);
    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    return String(d.getDate()).padStart(2, "0") + " " + months[d.getMonth()];
  }

  function fmtFull(key) {
    const d = parseKey(key);
    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    return String(d.getDate()).padStart(2, "0") + " " + months[d.getMonth()] + " " + d.getFullYear();
  }

  function fmtDateTime(iso) {
    if (!iso) return "NEVER";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "NEVER";
    const time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    return fmtShort(keyOf(d)) + " " + d.getFullYear() + " · " + time;
  }

  const fmtNum = (n) => Number(n || 0).toLocaleString("en-US");

  /* ---------------------------------------------------------
     state
     --------------------------------------------------------- */
  function defaultState() {
    return {
      version: 1,
      hunter: { name: "READER 01" },
      sound: true,
      notifications: true,
      appearance: "dark",
      dock: [],
      bonusXp: 0,
      days: {},
      workouts: [],
      claimed: {},
      lastSync: null,
      lastImport: null,
      goals: { steps: 10000, exercise: 30, sleep: 7.5, water: 2500 },
      meals: [],
      scoring: {},
      training: null,
      body: {
        entries: [],
        reminder: { enabled: true, nextAt: null, lastPromptAt: null }
      },
      strength: { entries: [] },
      cloud: {
        uid: null,
        email: null,
        lastSyncAt: null,
        remoteUpdatedAt: null,
        dirty: false,
        syncing: false,
        lastError: null
      },
      deleted: {
        meals: {},
        trainingLogs: {},
        trainingSessions: {},
        bodyEntries: {},
        strengthEntries: {}
      },
      sync: {
        deviceId: "",
        sections: {}
      }
    };
  }

  function normalizeState(s) {
    const base = defaultState();
    if (!s || typeof s !== "object") return base;
    // Retain imported metrics, but discard retired provider account settings.
    const { health, fit, imports, ...saved } = s;
    const water = s.goals?.water;
    return {
      ...base,
      ...saved,
      meals: Array.isArray(s.meals) ? s.meals.filter(m => m && typeof m.id === "string" &&
        /^[a-zA-Z0-9-]{8,80}$/.test(m.id) && /^\d{4}-\d{2}-\d{2}$/.test(m.date) &&
        typeof m.name === "string" && m.name.length <= 80 &&
        Number.isInteger(m.kcal) && m.kcal >= 0 && m.kcal <= 99999 &&
        Number.isFinite(m.protein) && m.protein >= 0 && m.protein <= 9999) : [],
      hunter: { ...base.hunter, ...(s.hunter || {}), name: s.hunter?.name === "SUNG JIN-WOO" ? base.hunter.name : (s.hunter?.name || base.hunter.name) },
      goals: { ...base.goals, ...(s.goals || {}),
        water: Number.isInteger(water) && water >= 100 && water <= 10000 ? water : base.goals.water },
      notifications: s.notifications !== false,
      appearance: s.appearance === "light" ? "light" : "dark",
      dock: Array.isArray(s.dock) ? s.dock.filter(id => typeof id === "string").slice(0, 3) : [],
      training: s.training && typeof s.training === "object" ? s.training : null,
      scoring: s.scoring && typeof s.scoring === "object" ? s.scoring : {},
      body: s.body && typeof s.body === "object" ? s.body : base.body,
      strength: s.strength && typeof s.strength === "object" ? s.strength : base.strength,
      cloud: s.cloud && typeof s.cloud === "object" ? { ...base.cloud, ...s.cloud } : base.cloud,
      days: s.days && typeof s.days === "object" ? s.days : {},
      workouts: Array.isArray(s.workouts) ? s.workouts : [],
      claimed: s.claimed && typeof s.claimed === "object" ? s.claimed : {},
      deleted: {
        meals: s.deleted?.meals && typeof s.deleted.meals === "object" && !Array.isArray(s.deleted.meals) ? s.deleted.meals : {},
        trainingLogs: s.deleted && s.deleted.trainingLogs && typeof s.deleted.trainingLogs === "object" ? s.deleted.trainingLogs : {},
        trainingSessions: s.deleted?.trainingSessions && typeof s.deleted.trainingSessions === "object" ? s.deleted.trainingSessions : {},
        bodyEntries: s.deleted && s.deleted.bodyEntries && typeof s.deleted.bodyEntries === "object" ? s.deleted.bodyEntries : {},
        strengthEntries: s.deleted && s.deleted.strengthEntries && typeof s.deleted.strengthEntries === "object" ? s.deleted.strengthEntries : {}
      },
      sync: {
        deviceId: s.sync && typeof s.sync.deviceId === "string" && s.sync.deviceId
          ? s.sync.deviceId
          : "dev-" + uid(),
        sections: s.sync && s.sync.sections && typeof s.sync.sections === "object" ? s.sync.sections : {}
      }
    };
  }

  let lastSave;
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const loaded = normalizeState(JSON.parse(raw));
        lastSave = raw;
        return loaded;
      }
    } catch (err) {
      window.ariseReadFailed = true;
      console.warn("ALTAR: could not read save data", err);
    }
    return defaultState();
  }

  function saveState(state) {
    try {
      model.update(state);
      const data = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, data);
      lastSave = data;
      window.SystemHealth?.saveNative?.(data, state);
      return true;
    } catch (err) {
      console.warn("ALTAR: could not persist save data", err);
      return false;
    }
  }

  // Mutating editors share the state object. Restore the last committed snapshot
  // on quota failures so subsequent edits cannot include a failed mutation.
  function rollback() {
    return lastSave ? normalizeState(JSON.parse(lastSave)) : defaultState();
  }

  function clearState() {
    try {
      localStorage.removeItem(STORAGE_KEY);
      lastSave = null;
    } catch (err) {
      /* ignore */
    }
  }

  /* ---------------------------------------------------------
     scoring
     --------------------------------------------------------- */
  function baselineBefore(state, key, metric, n) {
    const days = state.days;
    const keys = Object.keys(days).filter((k) => k < key).sort().slice(-(n || 28));
    const vals = keys.map((k) => days[k][metric]).filter((v) => typeof v === "number" && v > 0);
    return vals.length >= 2 ? mean(vals) : null;
  }

  function scoreBand(key, value) {
    if (!Number.isFinite(value)) return "No data";
    switch (key) {
      case "strain": return value >= 86 ? "Overdrive" : value >= 62 ? "High" : value >= 33 ? "Moderate" : "Light";
      case "recovery": return value >= 80 ? "Prime" : value >= 65 ? "Optimal" : value >= 45 ? "Moderate" : "Depleted";
      case "sleep": return value > 85 ? "Excellent" : value >= 70 ? "Normal" : "Poor";
      default: return "Estimate";
    }
  }

  const recoveryForDay = (state, key) => model.value(state, key, "recovery");
  const sleepForDay = (state, key) => model.value(state, key, "sleep");
  const strainForDay = (state, key) => model.value(state, key, "strain");

  function workoutsByDate(state) {
    const map = {};
    (state.workouts || []).forEach((w) => {
      if (!w || !w.date) return;
      (map[w.date] = map[w.date] || []).push(w);
    });
    return map;
  }

  function xpForDay(day, workouts) {
    if (!day) return 0;
    let xp = 0;
    xp += Math.min(120, (day.steps || 0) / 80);
    xp += Math.min(90, (day.exerciseMinutes || 0) * 1.7);
    xp += Math.min(80, (day.activeEnergy || 0) / 15);
    if ((day.sleepHours || 0) >= 7) xp += 35;
    else if (day.sleepHours > 0) xp += 15;
    xp += (workouts ? workouts.length : 0) * 30;
    return Math.round(xp);
  }

  function baseXp(state) {
    const map = workoutsByDate(state);
    return Object.keys(state.days).reduce((sum, key) => sum + xpForDay(state.days[key], map[key] || []), 0);
  }

  function totalXp(state) {
    return baseXp(state) + (state.bonusXp || 0);
  }

  function rankInfo(level) {
    let current = RANKS[0];
    for (const r of RANKS) if (level >= r.min) current = r;
    let next = null;
    for (const r of RANKS) {
      if (r.min > level) { next = r; break; }
    }
    const span = next ? next.min - current.min : 1;
    const progress = next ? clamp((level - current.min) / span, 0, 1) : 1;
    return { ...current, next: next ? next.key : null, nextName: next ? next.name : "APEX", nextLevel: next ? next.min : null, progress };
  }

  function levelInfo(xp) {
    let level = 1;
    let need = 400;
    let acc = 0;
    while (level < 100 && xp >= acc + need) {
      acc += need;
      level++;
      need = Math.round(400 + (level - 1) * 120);
    }
    const into = Math.max(0, xp - acc);
    const percent = clamp(Math.round((into / need) * 100), 0, 100);
    return {
      level,
      rank: rankInfo(level),
      xpInLevel: into,
      xpNeeded: need,
      xpToNext: Math.max(0, acc + need - xp),
      totalXp: xp,
      percent
    };
  }

  function computeStreak(state) {
    const map = workoutsByDate(state);
    const isActive = (key) => {
      const d = state.days[key];
      if (!d) return false;
      return (d.steps || 0) > 0 || (d.exerciseMinutes || 0) > 0 || ((map[key] || []).length > 0);
    };
    let key = todayKey();
    if (!isActive(key)) key = keyAdd(key, -1);
    let count = 0;
    while (isActive(key) && count < 2000) {
      count++;
      key = keyAdd(key, -1);
    }
    return count;
  }

  function computeStats(state, activeKey, scores) {
    const map = workoutsByDate(state);
    const keys14 = lastNDaysEnding(activeKey, 14);
    if (!state.days[activeKey]) {
      return { STR: 10, AGI: 10, VIT: 10, INT: 10, PER: 10 };
    }
    const val = (metric) => mean(keys14.map((k) => (state.days[k] ? state.days[k][metric] : null)));
    const avgSteps = val("steps") || 0;
    const avgEnergy = val("activeEnergy") || 0;
    const avgHrv = val("hrv");
    const avgRhr = val("rhr");
    const recSeries = keys14.map((k) => recoveryForDay(state, k)).filter((v) => v !== null);
    const sleepSeries = keys14.map((k) => sleepForDay(state, k)).filter((v) => v !== null);

    const workouts14 = (state.workouts || []).filter((w) => w.date >= keys14[0] && w.date <= keys14[13]);
    const strengthCount = workouts14.filter((w) => isStrengthType(w.raw || w.name)).length;
    const cardioCount = workouts14.filter((w) => isCardioType(w.raw || w.name)).length;

    const days30 = lastNDaysEnding(activeKey, 30);
    const activeDays = days30.filter((k) => state.days[k] && ((state.days[k].steps || 0) > 0 || (state.days[k].sleepHours || 0) > 0)).length;
    const consistency = (activeDays / 30) * 100;

    const hrvBase = baselineBefore(state, activeKey, "hrv");
    const rhrBase = baselineBefore(state, activeKey, "rhr");

    let STR = 10 + avgEnergy / 13 + strengthCount * 1.15;
    let AGI = 10 + avgSteps / 210 + cardioCount * 1.25;
    let VIT = 10 + ((mean(recSeries) || 45) * 0.6) + ((mean(sleepSeries) || 50) * 0.25);
    let INT = 12 + consistency * 0.45 + Math.min(20, (avgHrv || 50) / 5) + Math.min(16, computeStreak(state) * 1.8);
    let PER = 50;
    if (avgHrv && hrvBase) PER += clamp((avgHrv / hrvBase - 1) * 70, -25, 25);
    if (avgRhr && rhrBase) PER += clamp((rhrBase - avgRhr) * 2.2, -15, 15);
    if (mean(recSeries)) PER += ((mean(recSeries) - 55) / 45) * 12;

    const clean = (n) => Math.round(clamp(n, 8, 99));
    return {
      STR: clean(STR),
      AGI: clean(AGI),
      VIT: clean(VIT),
      INT: clean(INT),
      PER: clean(PER)
    };
  }

  function buildInsights(state, dash) {
    const out = [];
    const s = dash.scores;
    if (!dash.hasData) {
      out.push({ tone: "", text: "<strong>Waiting for readings.</strong> Connect Apple Health to see your daily trends." });
      return out;
    }
    if (dash.activeKey !== dash.today) {
      return [{ tone: "", text: "<strong>Showing your last recorded day.</strong> Refresh your archive for today's scores and quests." }];
    }
    const lowRecovery = s.recovery != null && s.recovery < 45;
    const lowSleep = s.sleep != null && s.sleep < 55;
    if (s.strain >= 72) {
      out.push({ tone: "warn", text: `<strong>High load · ${s.strain}% strain.</strong> Allow time for recovery before another hard session.` });
    } else if (lowRecovery || lowSleep) {
      out.push({ tone: "warn", text: `<strong>${lowRecovery ? "Recovery" : "Sleep"} is low.</strong> Consider a lighter session or a rest day.` });
    } else if (s.recovery >= 78) {
      out.push({ tone: "good", text: `<strong>${s.recovery}% recovery.</strong> Check how you feel during your warm-up before increasing the load.` });
    }
    const recent = dash.series.sleep.slice(0, -1).filter(Number.isFinite);
    if (s.sleep != null && recent.length >= 3) {
      const delta = Math.round(s.sleep - mean(recent));
      out.push({ tone: delta >= 5 ? "good" : "", text: `<strong>Sleep trend.</strong> ${delta ? `${Math.abs(delta)} points ${delta > 0 ? "above" : "below"}` : "Level with"} your average over the previous ${recent.length} readings.` });
    }
    if (dash.streak >= 7) {
      out.push({ tone: "good", text: "<strong>" + dash.streak + "-day streak confirmed.</strong> Consistency is compounding. The Star Stream recognizes your discipline." });
    }
    if (dash.hrvDelta !== null && dash.hrvDelta >= 0.15) {
      out.push({ tone: "", text: "<strong>Heart rate variability.</strong> HRV is " + Math.round(dash.hrvDelta * 100) + "% above your recent baseline." });
    }
    if (!out.length) {
      out.push({ tone: "", text: "<strong>Track your baseline.</strong> Sync after waking to compare sleep and recovery over time." });
    }
    return out.slice(0, 3);
  }

  /* ---------------------------------------------------------
     quests
     --------------------------------------------------------- */
  function questKey(quest) {
    const daily = quest.type === "daily";
    const period = daily ? todayKey() : weekStartKey(todayKey());
    return period + "|" + quest.type + "|" + quest.id;
  }

  const QUEST_XP = {
    daily: { steps: 60, exercise: 60, gate: 80, sleep: 60, recovery: 70 },
    weekly: { gates5: 160, steps50: 180, recovery5: 200, move300: 180 }
  };

  function questXp(key) {
    const parts = String(key || "").split("|");
    const table = QUEST_XP[parts[1]];
    return table && table[parts[2]] ? table[parts[2]] : 0;
  }

  function weekStartKey(key) {
    const d = parseKey(key);
    const day = (d.getDay() + 6) % 7; // monday = 0
    d.setDate(d.getDate() - day);
    return keyOf(d);
  }

  function buildQuests(state, today) {
    // A stale archive can still show its latest scores, but cannot earn today's rewards.
    const day = state.days[today] || {};
    const map = workoutsByDate(state);
    const todayWorkouts = map[today] || [];
    const dataAvailable = !!state.days[today];
    const recovery = recoveryForDay(state, today);
    const daily = [
      {
        id: "steps", type: "daily", title: "Path of Ten Thousand Steps",
        desc: "Walk 10,000 steps", target: 10000, value: day.steps || 0, unit: "steps", xp: 60,
        available: dataAvailable
      },
      {
        id: "exercise", type: "daily", title: "Tempering the Body",
        desc: "Log 30 exercise minutes", target: 30, value: day.exerciseMinutes || 0, unit: "min", xp: 60,
        available: dataAvailable
      },
      {
        id: "gate", type: "daily", title: "Complete a Chapter",
        desc: "Complete a workout", target: 1, value: todayWorkouts.length, unit: "", xp: 80,
        available: dataAvailable
      },
      {
        id: "sleep", type: "daily", title: "A Quiet Chapter",
        desc: "Sleep at least 7 hours", target: 7, value: day.sleepHours || 0, unit: "h", xp: 60,
        available: dataAvailable
      },
      {
        id: "recovery", type: "daily", title: "Readiness Protocol",
        desc: "Reach a 60 recovery score", target: 60, value: Math.round(recovery ?? 0), unit: "",
        xp: 70, available: dataAvailable && recovery != null
      }
    ];

    const weekKeys = lastNDaysEnding(today, 7);
    const weekStart = weekKeys[0];
    const weekEnd = weekKeys[weekKeys.length - 1];
    const weekWorkouts = (state.workouts || []).filter((w) => w.date >= weekStart && w.date <= weekEnd);
    const weekSteps = weekKeys.reduce((s, k) => s + ((state.days[k] && state.days[k].steps) || 0), 0);
    const weekExercise = weekKeys.reduce((s, k) => s + ((state.days[k] && state.days[k].exerciseMinutes) || 0), 0);
    const recoveryDays = weekKeys.filter((k) => {
      const r = recoveryForDay(state, k);
      return r !== null && r >= 60;
    }).length;

    const weekly = [
      {
        id: "gates5", type: "weekly", title: "A Week of Stories",
        desc: "Complete 5 workouts this week", target: 5, value: weekWorkouts.length, unit: "gates", xp: 160
      },
      {
        id: "steps50", type: "weekly", title: "Territory Survey",
        desc: "Accumulate 50,000 steps", target: 50000, value: weekSteps, unit: "steps", xp: 180
      },
      {
        id: "recovery5", type: "weekly", title: "Restoration Doctrine",
        desc: "5 days above 60 recovery", target: 5, value: recoveryDays, unit: "days", xp: 200
      },
      {
        id: "move300", type: "weekly", title: "Forge Endurance",
        desc: "Log 300 exercise minutes", target: 300, value: weekExercise, unit: "min", xp: 180
      }
    ];
    const hasWeek = weekKeys.some(k => state.days[k]);
    weekly.forEach((q) => { q.available = hasWeek; });

    const prep = (q) => {
      const available = q.available !== false;
      const value = q.value || 0;
      const complete = available && value >= q.target;
      const progress = available ? clamp(value / q.target, 0, 1) : 0;
      const claimed = !!state.claimed[questKey(q)];
      return { ...q, available, value, complete, progress, claimed };
    };

    const dailyOut = daily.map(prep);
    const weeklyOut = weekly.map(prep);
    const ready = [...dailyOut, ...weeklyOut].filter(q => q.complete && !q.claimed);
    return {
      daily: dailyOut,
      weekly: weeklyOut,
      ready,
      rewardXP: ready.reduce((sum, q) => sum + q.xp, 0),
      dailyDone: dailyOut.filter((q) => q.complete).length,
      dailyAvailable: dailyOut.filter((q) => q.available).length,
      weeklyDone: weeklyOut.filter((q) => q.complete).length,
      weeklyAvailable: weeklyOut.filter(q => q.available).length
    };
  }

  // Only display data goes to the widget. Claims remain owned by the app.
  function questSummary(state, today = todayKey()) {
    if (state.lastImport?.filename === "demo-archive.json") return null;
    model.update(state);
    const q = buildQuests(state, today);
    if (!q.dailyAvailable && !q.weeklyAvailable) return null;
    const next = q.daily.filter(item => item.available && !item.complete && !item.claimed)
      .sort((a, b) => b.progress - a.progress)[0];
    return {
      dailyDone: q.dailyDone, dailyAvailable: q.dailyAvailable,
      weeklyDone: q.weeklyDone, weeklyAvailable: q.weeklyAvailable,
      ready: q.ready.length, xp: q.rewardXP, next: next?.desc ?? null
    };
  }

  /* ---------------------------------------------------------
     dashboard
     --------------------------------------------------------- */
  function computeDashboard(state) {
    const today = todayKey();
    const modelData = model.update(state);
    const keys = Object.keys(modelData.inputs).filter(k => k <= today);
    const hasData = Object.keys(state.days).length > 0;
    const activeKey = keys.at(-1) || today;
    const day = state.days[activeKey] || null;
    const map = workoutsByDate(state);
    const workouts = (state.workouts || []).slice().sort((a, b) => (b.start || "").localeCompare(a.start || ""));
    const workoutsToday = map[activeKey] || [];

    const baselines = modelData.history.results[activeKey]?.baselines || {};
    const scores = {}, series = {};
    const seriesKeys = lastNDaysEnding(activeKey, 7);
    for (const key of window.FitnessScores.TARGETS) {
      series[key] = seriesKeys.map(date => model.value(state, date, key));
      const latest = series[key].at(-1);
      scores[key] = latest == null ? null : Math.round(latest);
    }

    const xp = totalXp(state);
    const level = levelInfo(xp);
    const streak = computeStreak(state);
    const stats = computeStats(state, activeKey, scores);

    let hrvDelta = null;
    if (baselines.hrv_ms?.median) hrvDelta = modelData.inputs[activeKey].hrv_ms / baselines.hrv_ms.median - 1;

    const heat = [];
    const heatStart = keyAdd(today, -34);
    const heatKeys = [];
    for (let i = 0; i < 35; i++) heatKeys.push(keyAdd(heatStart, i));
    heatKeys.forEach((k) => {
      const d = state.days[k];
      const steps = d ? d.steps || 0 : 0;
      let level = 0;
      if (steps >= 12000) level = 4;
      else if (steps >= 9000) level = 3;
      else if (steps >= 6000) level = 2;
      else if (steps >= 3000) level = 1;
      heat.push({ key: k, steps, level, isToday: k === today, recorded: !!d });
    });

    const dash = {
      today,
      activeKey,
      day,
      hasData,
      baselines,
      modelData,
      scores,
      series,
      level,
      streak,
      stats,
      hrvDelta,
      workouts,
      workoutsToday,
      heat,
      totalXp: xp,
      baseXp: baseXp(state),
      archive: state.lastImport || null
    };

    dash.quests = buildQuests(state, today);
    dash.insights = buildInsights(state, dash);

    const last30 = (state.workouts || []).filter((w) => w.date >= keyAdd(today, -30));
    dash.gateStats = {
      count30: last30.length,
      time30: last30.reduce((s, w) => s + (w.duration || 0), 0),
      topRank: last30.reduce((top, w) => {
        const order = "EDCBAS";
        return order.indexOf(w.rank) > order.indexOf(top) ? w.rank : top;
      }, "E")
    };

    return dash;
  }

  /* ---------------------------------------------------------
     accumulator / import pipeline
     --------------------------------------------------------- */
  function createAcc() {
    return { days: {}, workouts: [], counts: {}, recordCount: 0 };
  }

  function accDay(acc, key) {
    let d = acc.days[key];
    if (!d) {
      d = {
        steps: 0, activeEnergy: 0, basalEnergy: 0, exerciseMinutes: 0,
        sleepHours: 0, deepHours: 0, remHours: 0, coreHours: 0, awakeHours: 0,
        hrv: null, rhr: null, respiratory: null, vo2max: null, wristTemp: null,
        hrAvg: null, hrMin: null, hrMax: null, workouts: 0,
        _avg: {}
      };
      acc.days[key] = d;
    }
    return d;
  }

  function addAvg(day, metric, value) {
    if (!(value > 0)) return;
    if (!day._avg[metric]) day._avg[metric] = { sum: 0, count: 0 };
    day._avg[metric].sum += value;
    day._avg[metric].count++;
  }

  function bumpCount(acc, metric) {
    acc.counts[metric] = (acc.counts[metric] || 0) + 1;
  }

  function gateNameFor(raw) {
    const found = GATE_NAMES.find((g) => g.test.test(raw || ""));
    return found || { name: "Uncharted Gate", type: "other" };
  }

  function gateRank(duration, energy) {
    const load = (duration || 0) * 2 + (energy || 0) * 0.55;
    if (load >= 700) return "S";
    if (load >= 520) return "A";
    if (load >= 380) return "B";
    if (load >= 260) return "C";
    if (load >= 150) return "D";
    return "E";
  }

  function gateXp(duration, energy, rank) {
    const bonus = { E: 3, D: 8, C: 15, B: 25, A: 40, S: 60 }[rank] || 0;
    return Math.round((duration || 0) * 1.1 + (energy || 0) / 14 + bonus);
  }

  function addWorkout(acc, data) {
    const start = parseDate(data.start);
    if (!start) return;
    const date = keyOf(start);
    const raw = String(data.rawName || data.name || "Workout");
    const gate = gateNameFor(raw);
    let duration = data.duration;
    if (!(duration > 0) && data.end) {
      const end = parseDate(data.end);
      if (end) duration = (end.getTime() - start.getTime()) / 60000;
    }
    duration = clamp(duration || 0, 0, 1440);
    const energy = clamp(data.energy || 0, 0, 5000);
    const rank = gateRank(duration, energy);
    const workout = {
      id: data.id || start.toISOString() + ":" + raw,
      raw,
      name: gate.name,
      type: gate.type,
      date,
      start: start.toISOString(),
      end: data.end ? (parseDate(data.end) || start).toISOString() : null,
      duration: round(duration, 1),
      energy: Math.round(energy),
      rank,
      xp: gateXp(duration, energy, rank),
      minutes: duration,
      kind: data.kind, rpe: data.rpe, zones_min: data.zones_min,
      peak: data.peak, after: data.after, secondsAfter: data.secondsAfter, pulseSeconds: data.pulseSeconds,
      source: data.source || ""
    };
    acc.workouts.push(workout);
    const day = accDay(acc, date);
    day.workouts++;
    acc.recordCount++;
    bumpCount(acc, "workouts");
  }

  function finalizeAcc(acc) {
    const map = {};
    acc.workouts.forEach((w) => {
      (map[w.date] = map[w.date] || []).push(w);
    });

    Object.keys(acc.days).forEach((key) => {
      const d = acc.days[key];

      if (d._avg.hrv && d._avg.hrv.count) d.hrv = Math.round(d._avg.hrv.sum / d._avg.hrv.count);
      if (d._avg.rhr && d._avg.rhr.count) d.rhr = Math.round(d._avg.rhr.sum / d._avg.rhr.count);
      if (d._avg.respiratory && d._avg.respiratory.count) d.respiratory = round(d._avg.respiratory.sum / d._avg.respiratory.count, 1);
      if (d._avg.vo2max && d._avg.vo2max.count) d.vo2max = round(d._avg.vo2max.sum / d._avg.vo2max.count, 1);
      if (d._avg.wristTemp && d._avg.wristTemp.count) d.wristTemp = round(d._avg.wristTemp.sum / d._avg.wristTemp.count, 2);
      if (d._avg.hrAvg && d._avg.hrAvg.count) d.hrAvg = Math.round(d._avg.hrAvg.sum / d._avg.hrAvg.count);
      delete d._avg;

      const staged = (d.deepHours || 0) + (d.remHours || 0) + (d.coreHours || 0);
      if (staged > 0) d.sleepHours = Math.max(d.sleepHours || 0, staged);

      if (!(d.exerciseMinutes > 0) && map[key] && map[key].length) {
        d.exerciseMinutes = Math.round(map[key].reduce((s, w) => s + w.duration, 0));
      }

      ["steps", "activeEnergy", "basalEnergy", "exerciseMinutes"].forEach((m) => { d[m] = Math.round(d[m] || 0); });
      ["sleepHours", "deepHours", "remHours", "coreHours", "awakeHours"].forEach((m) => { d[m] = round(d[m] || 0, 2); });

      const meaningful = d.steps || d.activeEnergy || d.exerciseMinutes || d.sleepHours || d.hrv || d.rhr || d.respiratory || d.vo2max || d.wristTemp || d.spo2 || d.zoneLoad || d.hrAvg || d.workouts;
      if (!meaningful && !Object.keys(d.measurements || {}).length && !d.confirmedRest) delete acc.days[key];
    });

    acc.workouts.sort((a, b) => (b.start || "").localeCompare(a.start || ""));
  }

  function buildResult(acc, source, filename) {
    finalizeAcc(acc);
    const keys = Object.keys(acc.days).sort();
    if (!keys.length && !acc.workouts.length) {
      throw new Error("No supported health records were found in this data.");
    }
    const metrics = Object.keys(acc.counts).filter((k) => acc.counts[k] > 0);
    return {
      days: acc.days,
      workouts: acc.workouts,
      meta: {
        source,
        filename,
        days: keys.length,
        workouts: acc.workouts.length,
        records: acc.recordCount,
        rangeStart: keys[0] || null,
        rangeEnd: keys[keys.length - 1] || null,
        metrics
      }
    };
  }

  /* ---------------------------------------------------------
     apply import
     --------------------------------------------------------- */
  function buildLiveResult(snapshot) {
    if (!snapshot || typeof snapshot !== "object") {
      throw new Error("Invalid live health snapshot.");
    }
    const acc = createAcc();
    const dayMap = snapshot.days || {};
    const fields = [
      "steps", "activeEnergy", "basalEnergy", "exerciseMinutes",
      "sleepHours", "deepHours", "remHours", "coreHours", "awakeHours",
      "hrv", "rhr", "respiratory", "vo2max", "wristTemp",
      "hrAvg", "hrMin", "hrMax", "spo2", "rmssd", "quietRMSSD", "quietHR"
    ];

    Object.keys(dayMap).forEach((key) => {
      const src = dayMap[key] || {};
      const d = accDay(acc, key);
      d.measurements = model.measurements(src);
      if (src.confirmedRest === true) d.confirmedRest = true;
      if (Number.isFinite(src.interruptions) && src.interruptions >= 0) d.interruptions = src.interruptions;
      if (Number.isFinite(src.hrDip)) d.hrDip = src.hrDip;
      fields.forEach((metric) => {
        const value = src[metric];
        if (typeof value === "number" && isFinite(value) && value > 0) d[metric] = value;
      });
    });

    (snapshot.workouts || []).forEach((w) => {
      addWorkout(acc, {
        ...w,
        rawName: w.rawName || w.name || "Workout",
        start: w.start,
        end: w.end || null,
        duration: w.duration,
        energy: w.energy,
        source: w.source || "Apple Health"
      });
    });

    acc.recordCount = Math.max(acc.recordCount, Number(snapshot.records) || 0);
    if (Array.isArray(snapshot.metrics) && snapshot.metrics.length) {
      snapshot.metrics.forEach((m) => bumpCount(acc, m));
    } else {
      fields.forEach((metric) => {
        if (Object.keys(acc.days).some((k) => acc.days[k][metric] > 0)) bumpCount(acc, metric);
      });
    }

    const result = buildResult(
      acc,
      snapshot.source || "Apple Health",
      snapshot.filename || "healthkit-live"
    );
    result.meta.windowStart = snapshot.windowStart;
    result.meta.windowDays = snapshot.windowDays;
    return result;
  }

  function applyImport(state, result) {
    const meta = result.meta;
    let days = result.days, workouts = result.workouts;
    if (meta.filename === "healthkit-live" && state.lastImport?.filename === meta.filename && meta.windowStart) {
      // Incremental refreshes replace only the queried interval. Older measurements remain available.
      const previous = Object.entries(state.days).filter(([date]) => date < meta.windowStart);
      days = { ...Object.fromEntries(previous), ...days };
      workouts = workouts.concat(state.workouts.filter(w => w.date < meta.windowStart));
    }
    return {
      ...state,
      days, workouts,
      lastSync: new Date().toISOString(),
      lastImport: {
        source: meta.source,
        filename: meta.filename,
        days: Object.keys(days).length,
        workouts: workouts.length,
        records: meta.records,
        rangeStart: Object.keys(days).sort()[0] || meta.rangeStart,
        rangeEnd: meta.rangeEnd,
        metrics: meta.metrics,
        windowStart: meta.windowStart,
        fullSyncDay: meta.windowDays >= 240 ? todayKey() : state.lastImport?.fullSyncDay
      }
    };
  }

  /* ---------------------------------------------------------
     demo archive
     --------------------------------------------------------- */
  function generateDemo() {
    const acc = createAcc();
    const today = todayKey();
    const rnd = (min, max) => min + Math.random() * (max - min);
    const r1 = (n) => Math.round(n * 10) / 10;

    const workoutPool = [
      { raw: "Outdoor Run", min: 24, max: 52, kcal: 300, kcalRange: 180 },
      { raw: "Traditional Strength Training", min: 35, max: 65, kcal: 340, kcalRange: 180 },
      { raw: "Indoor Cycling", min: 30, max: 70, kcal: 380, kcalRange: 220 },
      { raw: "Functional Strength Training", min: 28, max: 50, kcal: 290, kcalRange: 140 },
      { raw: "Hiking", min: 50, max: 110, kcal: 430, kcalRange: 260 },
      { raw: "Yoga", min: 25, max: 45, kcal: 140, kcalRange: 90 },
      { raw: "HIIT", min: 20, max: 40, kcal: 320, kcalRange: 150 },
      { raw: "Swimming", min: 30, max: 55, kcal: 360, kcalRange: 160 },
      { raw: "Rowing", min: 20, max: 45, kcal: 310, kcalRange: 140 }
    ];

    for (let offset = 39; offset >= 0; offset--) {
      const key = keyAdd(today, -offset);
      const date = parseKey(key);
      const weekend = date.getDay() === 0 || date.getDay() === 6;
      const recency = (39 - offset) / 39;
      const day = accDay(acc, key);

      if (offset === 0) {
        day.steps = 10420;
        day.activeEnergy = 612;
        day.basalEnergy = 1710;
        day.exerciseMinutes = 46;
        day.sleepHours = 7.9;
        day.deepHours = 1.72;
        day.remHours = 2.04;
        day.coreHours = 4.14;
        day.awakeHours = 0.32;
        day.hrv = 71;
        day.rhr = 51;
        day.respiratory = 14.6;
        day.vo2max = 49.2;
        day.wristTemp = 36.12;
        day.hrAvg = 64;
        acc.counts.steps = (acc.counts.steps || 0) + 1;
        acc.counts.activeEnergy = (acc.counts.activeEnergy || 0) + 1;
        acc.counts.exerciseMinutes = (acc.counts.exerciseMinutes || 0) + 1;
        acc.counts.sleepHours = (acc.counts.sleepHours || 0) + 1;
        acc.counts.hrv = (acc.counts.hrv || 0) + 1;
        acc.counts.rhr = (acc.counts.rhr || 0) + 1;
        acc.counts.respiratory = (acc.counts.respiratory || 0) + 1;
        acc.counts.vo2max = (acc.counts.vo2max || 0) + 1;
        acc.counts.wristTemp = (acc.counts.wristTemp || 0) + 1;
        acc.counts.heartRate = (acc.counts.heartRate || 0) + 1;

        addWorkout(acc, {
          rawName: "Traditional Strength Training",
          start: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 18, 10).toISOString(),
          duration: 52,
          energy: 392,
          source: "Demo"
        });
        continue;
      }

      const sleep = r1(rnd(6.0, 8.5) + recency * 0.2);
      const deepShare = rnd(0.16, 0.24);
      const remShare = rnd(0.19, 0.27);
      day.steps = Math.round(rnd(4300, 11800) + (weekend ? 1900 : 0) + recency * 500);
      day.activeEnergy = Math.max(120, Math.round(day.steps * rnd(0.042, 0.055) + rnd(-40, 70)));
      day.basalEnergy = Math.round(rnd(1620, 1780));
      day.exerciseMinutes = Math.round(Math.max(0, rnd(6, 48) + (weekend ? 10 : 0)));
      day.sleepHours = sleep;
      day.deepHours = r1(sleep * deepShare);
      day.remHours = r1(sleep * remShare);
      day.coreHours = r1(sleep - day.deepHours - day.remHours);
      day.awakeHours = r1(rnd(0.08, 0.55));
      day.hrv = Math.round(rnd(43, 79) + (sleep - 7) * 6 + recency * 4);
      day.rhr = Math.round(rnd(48, 60) - (sleep - 7) * 2);
      day.respiratory = r1(rnd(13.0, 16.3));
      day.vo2max = r1(rnd(47.0, 50.2));
      day.wristTemp = Math.round(rnd(35.9, 36.35) * 100) / 100;
      day.hrAvg = Math.round(rnd(58, 75));
      acc.counts.steps = (acc.counts.steps || 0) + 1;
      acc.counts.activeEnergy = (acc.counts.activeEnergy || 0) + 1;
      acc.counts.exerciseMinutes = (acc.counts.exerciseMinutes || 0) + 1;
      acc.counts.sleepHours = (acc.counts.sleepHours || 0) + 1;
      acc.counts.hrv = (acc.counts.hrv || 0) + 1;
      acc.counts.rhr = (acc.counts.rhr || 0) + 1;
      acc.counts.respiratory = (acc.counts.respiratory || 0) + 1;
      acc.counts.vo2max = (acc.counts.vo2max || 0) + 1;
      acc.counts.wristTemp = (acc.counts.wristTemp || 0) + 1;
      acc.counts.heartRate = (acc.counts.heartRate || 0) + 1;

      const chance = offset % 7 === 0 ? 0.25 : (weekend ? 0.72 : 0.55);
      if (Math.random() < chance) {
        const pick = workoutPool[Math.floor(Math.random() * workoutPool.length)];
        const duration = Math.round(rnd(pick.min, pick.max));
        const energy = Math.round(pick.kcal + rnd(-pick.kcalRange / 2, pick.kcalRange / 2));
        const hour = weekend ? Math.round(rnd(9, 17)) : Math.round(rnd(17, 20));
        const startDate = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, 15);
        addWorkout(acc, {
          rawName: pick.raw,
          start: startDate.toISOString(),
          duration,
          energy,
          source: "Demo"
        });
        if (Math.random() < 0.18) {
          const second = workoutPool[Math.floor(Math.random() * workoutPool.length)];
          const dur2 = Math.round(rnd(second.min * 0.7, second.max * 0.8));
          addWorkout(acc, {
            rawName: second.raw,
            start: new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour + 1, 30).toISOString(),
            duration: dur2,
            energy: Math.round(second.kcal * 0.6),
            source: "Demo"
          });
        }
      }
      acc.recordCount++;
    }

    const result = buildResult(acc, "Simulated Health Archive", "demo-archive.json");
    result.meta.days = Object.keys(acc.days).length;
    return result;
  }

  /* ---------------------------------------------------------
     export / public API
     --------------------------------------------------------- */
  const api = {
    STORAGE_KEY, rollback,
    RANKS,
    SHADOWS,
    METRIC_LABELS,
    defaultState,
    loadState,
    saveState,
    clearState,
    normalizeState,
    computeDashboard,
    levelInfo,
    rankInfo,
    totalXp,
    buildLiveResult,
    applyImport,
    generateDemo,
    questKey,
    questXp,
    questSummary,
    weekStartKey,
    todayKey,
    keyAdd,
    keyOf,
    parseKey,
    fmtShort,
    fmtFull,
    fmtDateTime,
    fmtNum,
    scoreBand,
    recoveryForDay: (s, d) => { model.update(s); return recoveryForDay(s, d); },
    strainForDay: (s, d) => { model.update(s); return strainForDay(s, d); },
    sleepForDay: (s, d) => { model.update(s); return sleepForDay(s, d); },
    TABLES: { RANKS, SHADOWS, METRIC_LABELS }
  };

  window.SystemData = api;
})();
