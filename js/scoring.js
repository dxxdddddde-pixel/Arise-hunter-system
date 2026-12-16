/* Personal fitness scores 1.1.0. Pure functions shared by WKWebView, JavaScriptCore and Node. */
(function (root) {
  "use strict";
  const VERSION = "1.1.0";
  const METRICS = {
    hrv_ms: [1, 1000, .10], rhr_bpm: [20, 240, 3], resp_per_min: [3, 80, 1],
    spo2_pct: [1, 100, 1], temp_delta_c: [-10, 10, .3],
    quiet_hr_bpm: [20, 240, 4], quiet_hrv_ms: [1, 1000, .12],
    passive_load: [0, 5000, null],
    sleep_min: [0, 1440], bed_min: [1, 1440], deep_min: [0, 1440],
    rem_min: [0, 1440], awake_hours: [0, 24]
  };
  const EXTRA = { awake_nonexercise_bpm: [20, 240], sleep_bpm: [20, 240],
    awakenings: [0, 500], nonworkout_steps: [0, 200000], quiet_minutes: [0, 1440] };
  const WEIGHTS = {
    sleep: { duration: .60, efficiency: .20, deep_min: .10, rem_min: .10 },
    recovery: { hrv_ms: .45, rhr_bpm: .30, sleep: .15, resp_per_min: .05, temp_delta_c: .025, spo2_pct: .025 },
    stress: { quiet_hr_bpm: .5, quiet_hrv_ms: .5 }
  };
  const TARGETS = ["recovery", "sleep", "strain", "stress", "energy"];
  const kinds = ["cardio", "strength", "other"];
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const sum = a => a.reduce((s, v) => s + v, 0);
  const mean = a => sum(a) / a.length;
  function median(a) {
    const v = [...a].sort((x, y) => x - y), i = Math.floor(v.length / 2);
    return v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2;
  }
  const bound = (x, max = 100) => Math.min(max, Math.max(0, x));
  const clip = x => Math.max(-3, Math.min(3, x));
  const record = x => x && typeof x === "object" && !Array.isArray(x);
  const check = (ok, message) => { if (!ok) throw new RangeError(message); };
  function number(value, name, lo, hi) {
    check(Number.isFinite(value) && value >= lo && value <= hi, `${name} must be in [${lo}, ${hi}]`);
    return value;
  }
  // The date is a local calendar label, not an instant. UTC arithmetic avoids DST shifts.
  function ordinal(date) {
    const stamp = Date.parse(date + "T00:00:00Z");
    check(typeof date === "string" && date >= "0001-01-01" && /^\d{4}-\d\d-\d\d$/.test(date) &&
      Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === date, "Expected YYYY-MM-DD");
    return stamp / 86400000;
  }
  function round3(x) {
    if (Number.isInteger(x)) return x;
    // Python round uses ties-to-even on exact binary halfway values.
    if (Number.isInteger(x * 16) && Math.abs(x * 16) % 2 === 1) return Math.round(x * 500) / 500;
    return Number(x.toFixed(3));
  }
  function rounded(x) {
    if (typeof x === "number") return round3(x);
    if (record(x)) for (const k of Object.keys(x)) x[k] = rounded(x[k]);
    return x;
  }
  const rules = {
    rmssdMs(rr) {
      check(rr.length >= 2 && rr.every(v => Number.isFinite(v) && v > 0), "Expected clean contiguous RR intervals");
      return Math.sqrt(mean(rr.slice(1).map((v, i) => (v - rr[i]) ** 2)));
    },
    heartRateDipPct(awake, asleep) {
      check(awake > 0 && asleep > 0, "Expected positive heart rates");
      return 100 * (awake - asleep) / awake;
    },
    heartRateRecovery(zone, peak, after, seconds) {
      return [4, 5].includes(zone) && seconds > 0 && seconds <= 120 &&
        Number.isFinite(peak) && Number.isFinite(after) ? peak - after : null;
    },
    sleepEfficiencyPct(asleep, bed) {
      check(bed > 0 && asleep >= 0 && asleep <= bed, "Invalid sleep interval");
      return 100 * asleep / bed;
    },
    sleepBand(score) {
      number(score, "score", 0, 100);
      return score < 70 ? "poor" : score <= 85 ? "normal" : "excellent";
    },
    volume: sets => sum(sets.map(([weight, reps]) => weight * reps)),
    estimated1RM(weight, reps, rpe) {
      check(weight >= 0 && Number.isInteger(reps) && reps >= 1 && rpe >= 1 && rpe <= 10, "Invalid set");
      if (reps <= 12 && rpe >= 7) throw new Error("RPE adjustment table unknown");
      return weight * (1 + reps / 30);
    },
    journalUnlocked(values, hydration = false) {
      let yes = 0, no = 0;
      for (const v of values.slice(-90)) {
        if (v == null) continue;
        check(v >= 0, "Negative entry");
        if (hydration ? v >= 1 : v > 0) yes++; else no++;
      }
      return yes >= 5 && no >= 5;
    }
  };

  function workouts(items, passive = 0) {
    check(Array.isArray(items), "Omit workouts if unknown");
    const loads = { cardio: 0, strength: 0, other: 0, passive: Number(passive) || 0 };
    let trimp = 0, minutes = 0, complete = true;
    for (const w of items) {
      check(record(w) && Object.keys(w).every(k => ["kind", "minutes", "rpe", "zones_min"].includes(k)) &&
        kinds.includes(w.kind), "Invalid workout");
      const duration = number(w.minutes, "minutes", .01, 1440);
      minutes += duration;
      check(minutes <= 1440, "Workouts exceed one day");
      loads[w.kind] += duration * number(w.rpe, "rpe", 0, 10);
      if (own(w, "zones_min")) {
        const z = w.zones_min;
        check(Array.isArray(z) && z.length === 5, "Expected five zones");
        trimp += sum(z.map((v, i) => (i + 1) * number(v, "zone minutes", 0, duration)));
        check(sum(z) <= duration + 1e-6, "Zones exceed duration");
      } else complete = false;
    }
    return { ...loads, total: sum(Object.values(loads)), edwards_trimp: complete ? trimp : null };
  }
  function validate(row, extras) {
    check(record(row), "Expected a daily record");
    const day = ordinal(row.date);
    for (const k of Object.keys(row)) {
      if (k === "date" || k === "workouts") continue;
      if (k === "age_years") number(row[k], k, 0, 120);
      else if (k === "biological_sex") check(["male", "female"].includes(row[k]), "Invalid biological sex");
      else {
        const range = own(METRICS, k) ? METRICS[k] : extras && own(EXTRA, k) && EXTRA[k];
        check(range, `Unknown input: ${k}`);
        number(row[k], k, ...range);
      }
    }
    if (["bed_min", "deep_min", "rem_min"].some(k => own(row, k))) {
      check((row.deep_min ?? 0) + (row.rem_min ?? 0) <= row.sleep_min &&
        row.sleep_min <= (row.bed_min ?? 1440), "Require deep + REM <= sleep <= time in bed");
    }
    return { day, row, load: own(row, "workouts") ? workouts(row.workouts, row.passive_load) : null };
  }
  function baseline(k, row, prior) {
    const transform = k.includes("hrv") ? Math.log : Number;
    const values = prior.filter(p => p.age <= 28 && own(p.row, k)).map(p => transform(p.row[k]));
    const out = { days: values.length, z: null };
    if (values.length >= 7) {
      const center = median(values);
      const scale = Math.max(METRICS[k][2], 1.4826 * median(values.map(v => Math.abs(v - center))));
      out.median = k.includes("hrv") ? Math.exp(center) : center;
      out.z = clip((transform(row[k]) - center) / scale);
    }
    return out;
  }
  function blend(components, weights, requires, gate = true) {
    const keys = Object.keys(components), mass = sum(keys.map(k => weights[k]));
    return { score: mass && gate ? sum(keys.map(k => components[k] * weights[k])) / mass : null,
      components, weight_coverage: mass, missing: Object.keys(weights).filter(k => !own(components, k)).sort(), requires };
  }
  function sleepPlan(prior, goal) {
    const nights = prior.filter(p => p.age <= 7 && own(p.row, "sleep_min"));
    const weights = nights.map(p => .8 ** (p.age - 1));
    const bank = nights.length === 7 ? 7 * sum(nights.map((p, i) => weights[i] * (p.row.sleep_min - goal))) / sum(weights) : null;
    const target = goal + (bank == null ? 0 : Math.min(90, Math.max(0, -bank) / 4));
    return { bank, target, nights };
  }
  function sleepScore(row, prior, goal) {
    const { bank, target, nights } = sleepPlan(prior, goal);
    const deep = row.age_years >= 30 && row.biological_sex ?
      (row.biological_sex === "male" ? .13 : .14) - .001 * (Math.min(row.age_years, 70) - 30) : .125;
    const c = {};
    if (own(row, "sleep_min")) {
      c.duration = bound(100 * row.sleep_min / target);
      if (own(row, "bed_min")) c.efficiency = bound(rules.sleepEfficiencyPct(row.sleep_min, row.bed_min) / .90);
      if (own(row, "deep_min")) c.deep_min = bound(100 * row.deep_min / (deep * target));
      if (own(row, "rem_min")) c.rem_min = bound(100 * row.rem_min / (.20 * target));
    }
    return { ...blend(c, WEIGHTS.sleep, "sleep_min"), bank_min: bank, prior_nights: nights.length,
      target_min: target, deep_target_min: deep * target };
  }
  function trainingScore(load, prior) {
    const windows = {};
    for (const size of [7, 42]) {
      const records = [load, ...prior.filter(p => p.age < size).map(p => p.load)].filter(Boolean);
      const daily = records.length === size ? {} : null;
      if (daily) for (const k of ["total", ...kinds, "passive"]) daily[k] = mean(records.map(r => r[k]));
      windows[size] = { days: records.length, daily_mean: daily };
    }
    const chronic = windows[42].daily_mean, ratios = chronic ? {} : null;
    if (chronic) for (const k of Object.keys(chronic)) ratios[k] = chronic[k] ? windows[7].daily_mean[k] / chronic[k] : null;
    const active = prior.map(p => p.load?.total).filter(v => v > 0);
    const reference = load ? (active.length >= 5 ? median(active) : 300) : null;
    return { session_load: load && { ...load }, strain: load ? bound(50 * Math.log2(1 + load.total / reference)) : null,
      reference_load: reference, windows, ratios, prior_active_days: active.length };
  }
  function calculate(days, goal, extras) {
    number(goal, "sleep_goal_min", 240, 840);
    check(Array.isArray(days) && days.length, "Expected nonempty days");
    const data = new Map();
    for (const row of days) {
      const entry = validate(row, extras);
      check(!data.has(entry.day), `Duplicate date: ${row.date}`);
      data.set(entry.day, entry);
    }
    return [...data.values()].sort((a, b) => a.day - b.day).map(({ day, row, load }) => {
      const prior = [];
      for (let age = 1; age <= 42; age++) {
        const p = data.get(day - age);
        if (p) prior.push({ age, row: p.row, load: p.load });
      }
      const baselines = {}, z = {};
      for (const k of Object.keys(row)) if (METRICS[k]?.[2] != null) {
        const b = baselines[k] = baseline(k, row, prior);
        if (b.z != null) z[k] = b.z;
      }
      const sleep = sleepScore(row, prior, goal), training = trainingScore(load, prior);
      const parts = {};
      if (own(z, "hrv_ms")) parts.hrv_ms = bound(70 + 16 * z.hrv_ms);
      if (own(z, "rhr_bpm")) parts.rhr_bpm = bound(70 - 16 * z.rhr_bpm);
      if (sleep.score != null) parts.sleep = sleep.score;
      for (const k of ["resp_per_min", "temp_delta_c", "spo2_pct"]) if (own(z, k)) {
        parts[k] = bound(70 - 18 * (k === "spo2_pct" ? Math.max(0, -z[k]) : Math.abs(z[k])));
      }
      const recovery = blend(parts, WEIGHTS.recovery, "calibrated HRV or resting HR", own(z, "hrv_ms") || own(z, "rhr_bpm"));
      const quiet = {};
      if (own(z, "quiet_hr_bpm")) quiet.quiet_hr_bpm = bound(35 + 18 * z.quiet_hr_bpm);
      if (own(z, "quiet_hrv_ms")) quiet.quiet_hrv_ms = bound(35 - 18 * z.quiet_hrv_ms);
      const stress = blend(quiet, WEIGHTS.stress, "both calibrated quiet measurements", Object.keys(quiet).length === 2);
      const energy = [row.awake_hours, recovery.score, stress.score, training.strain].every(Number.isFinite) ?
        bound(recovery.score - row.awake_hours * (1.5 + .025 * stress.score) - .20 * training.strain) : null;
      return rounded({ date: row.date, version: VERSION, baselines, sleep, recovery, training, stress, energy });
    });
  }
  const scoreDays = (days, goal = 480) => calculate(days, goal, false);

  function readScores(csv) {
    const lines = csv.replace(/^\uFEFF/, "").split(/\r\n?|\n/).filter(Boolean);
    const cells = line => line.split(",").map(v => v.replace(/^"([^"]*)"$/, "$1"));
    const names = cells(lines.shift() || "");
    check(names.length >= 2 && names.includes("date") && new Set(names).size === names.length &&
      names.every(k => k === "date" || TARGETS.includes(k)), "Expected date and unique score columns");
    const out = {};
    for (const line of lines) {
      const values = cells(line);
      check(values.length <= names.length, "Unexpected CSV columns");
      const date = values[names.indexOf("date")];
      ordinal(date);
      check(!own(out, date), `Duplicate date: ${date}`);
      const row = out[date] = {};
      names.forEach((k, i) => {
        const v = values[i]?.trim();
        if (k === "date" || !v) return;
        check(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v), `Invalid ${k} on ${date}`);
        row[k] = number(Number(v), k, 0, k === "strain" ? 1000 : 100);
      });
    }
    return out;
  }
  const value = (r, k) => k === "strain" ? r.training.strain : k === "energy" ? r.energy : r[k].score;
  function features(days, scores) {
    const raw = new Map(days.map(r => [ordinal(r.date), r]));
    return scores.map(r => {
      const day = ordinal(r.date), row = raw.get(day), f = {};
      for (const k of ["recovery", "sleep", "stress"]) f[k] = { ...r[k].components };
      for (const k of ["hrv_ms", "rhr_bpm"]) {
        const prior = [];
        for (let age = 1; age <= 60; age++) {
          const v = raw.get(day - age)?.[k];
          if (v != null) prior.push(v);
        }
        if (own(row, k) && prior.length >= 14) f.recovery[k + "_log_ratio_60d"] = Math.log(row[k] / median(prior));
      }
      if (own(row, "sleep_min")) f.sleep.minutes = row.sleep_min;
      if (own(row, "awakenings")) f.sleep.awakenings = row.awakenings;
      if (row.awake_nonexercise_bpm && row.sleep_bpm) f.sleep.hr_dip = 1 - row.sleep_bpm / row.awake_nonexercise_bpm;
      if (own(row, "quiet_minutes")) f.stress.quiet_minutes = row.quiet_minutes;
      f.strain = {};
      const load = r.training.session_load;
      for (const k of ["cardio", "strength", "edwards_trimp"]) if (load?.[k] != null) f.strain[k] = Math.log1p(load[k]);
      if (own(row, "nonworkout_steps")) f.strain.steps = Math.log1p(row.nonworkout_steps);
      f.energy = { hours: row.awake_hours, strain: r.training.strain, stress: r.stress.score, recovery: r.recovery.score };
      const x = {};
      for (const k of TARGETS) if (value(r, k) != null) x[k] = { base: value(r, k), ...f[k] };
      return { date: r.date, x };
    });
  }
  function fit(samples) {
    const residual = samples.map(({ x, y }) => y - x.base), bias = mean(residual);
    for (let i = 0; i < residual.length; i++) residual[i] -= bias;
    const columns = [];
    for (const k of [...new Set(samples.flatMap(s => Object.keys(s.x)))].sort()) {
      const values = samples.filter(s => own(s.x, k)).map(s => s.x[k]);
      if (values.length < .8 * samples.length) continue;
      const center = mean(values), scale = Math.sqrt(mean(values.map(v => (v - center) ** 2)));
      if (scale < 1e-6) continue;
      const normalize = x => ((x[k] ?? center) - center) / scale;
      const z = samples.map(s => normalize(s.x));
      columns.push({ normalize, z, denom: sum(z.map(v => v * v)) + 12, weight: 0 });
    }
    for (let pass = 0; pass < 100; pass++) {
      let change = 0;
      for (const col of columns) {
        const delta = (col.z.reduce((s, v, i) => s + v * residual[i], 0) - 12 * col.weight) / col.denom;
        col.weight += delta;
        for (let i = 0; i < residual.length; i++) residual[i] -= delta * col.z[i];
        change = Math.max(change, Math.abs(delta));
      }
      if (change < 1e-7) break;
    }
    return x => x.base + columns.reduce((c, col) => c + col.weight * clip(col.normalize(x)), bias);
  }
  function errors(samples, predict) {
    const e = samples.map(({ x, y }) => predict(x) - y);
    return { mae: mean(e.map(Math.abs)), rmse: Math.sqrt(mean(e.map(v => v * v))), bias: mean(e) };
  }
  function calibrate(days, references, goal = 480, results = calculate(days, goal, true)) {
    const rows = features(days, results), latest = rows.at(-1);
    const report = { date: latest.date, scores: {} };
    for (const k of TARGETS) {
      const paired = rows.filter(r => r.date < latest.date && r.x[k] && Number.isFinite(references[r.date]?.[k]))
        .map(r => ({ date: r.date, x: r.x[k], y: references[r.date][k] }));
      const n = paired.length, current = latest.x[k], base = current?.base ?? null;
      const info = report.scores[k] = { paired_prior_days: n, base, estimate: base, method: current ? "base" : "unavailable" };
      if (n < 60) { info.more_pairs_needed = 60 - n; continue; }
      const size = Math.floor(n / 5), train = paired.slice(0, -2 * size);
      const validation = paired.slice(-2 * size, -size), test = paired.slice(-size);
      const original = x => x.base, fitted = fit(train);
      const candidate = x => bound(fitted(x), k === "strain" ? 1000 : 100);
      const validation_mae = { base: errors(validation, original).mae, candidate: errors(validation, candidate).mae };
      const use = validation_mae.candidate + .5 < validation_mae.base;
      Object.assign(info, { train_days: train.length, validation_days: size, validation_mae,
        selected: use ? "calibrated" : "base", test: { start: test[0].date, end: test.at(-1).date,
          days: size, base: errors(test, original), candidate: errors(test, candidate) } });
      if (use && current) Object.assign(info, { method: "calibrated", estimate: round3(candidate(current)) });
    }
    return report;
  }
  root.FitnessScores = { VERSION, METRICS, EXTRA, WEIGHTS, TARGETS, rules, median, ordinal, workouts,
    sleepPlan, scoreDays, readScores, calibrate, value, scoreWithExtras: (days, goal = 480) => calculate(days, goal, true) };
})(typeof window === "undefined" ? globalThis : window);
