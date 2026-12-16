/* Translate ARISE archives into validated daily model inputs. Never infer effort from calories,
   interpret HealthKit SDNN as RMSSD, or equate missing workout permission with a rest day. */
(function () {
  "use strict";
  const S = window.FitnessScores;
  const valid = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  const fields = { ...S.METRICS, ...S.EXTRA, age_years: [0, 120] };
  function measurements(src) {
    const row = {};
    const minutes = hours => Number.isFinite(hours) ? hours * 60 : undefined;
    const raw = {
      hrv_ms: src.rmssd, rhr_bpm: src.rhr, resp_per_min: src.respiratory, spo2_pct: src.spo2,
      sleep_min: minutes(src.sleepHours), bed_min: minutes(src.bedHours), deep_min: minutes(src.deepHours),
      rem_min: minutes(src.remHours), quiet_hr_bpm: src.quietHR, quiet_hrv_ms: src.quietRMSSD,
      temp_delta_c: src.tempDelta, awake_hours: src.elapsedAwake, awakenings: src.interruptions,
      sleep_bpm: src.sleepBPM, awake_nonexercise_bpm: src.awakeBPM, quiet_minutes: src.quietMinutes,
      nonworkout_steps: src.nonworkoutSteps, age_years: src.ageYears, ...src.measurements
    };
    for (const [k, range] of Object.entries(fields)) if (valid(raw[k], ...range)) row[k] = raw[k];
    const sex = raw.biological_sex ?? src.biologicalSex;
    if (["male", "female"].includes(sex)) row.biological_sex = sex;
    if (row.sleep_min == null || row.bed_min < row.sleep_min) delete row.bed_min;
    if (row.sleep_min == null || (row.deep_min ?? 0) + (row.rem_min ?? 0) > row.sleep_min) {
      delete row.deep_min;
      delete row.rem_min;
    }
    return row;
  }
  function legacy(day) {
    // Older ARISE saves padded unmeasured stages and sleep with zeros.
    const src = { ...day };
    for (const k of ["sleepHours", "deepHours", "remHours"]) if (!src[k]) delete src[k];
    return measurements(src);
  }
  const zone = (bpm, max) => [.5, .6, .7, .8, .9].filter(f => bpm >= f * max).length;
  function exercise(w, settings, local) {
    const start = local ? w.startedAt : Date.parse(w.start);
    const minutes = local ? (w.endedAt - start) / 60000 : w.minutes ?? w.duration;
    const end = local ? w.endedAt : Date.parse(w.end) || start + minutes * 60000;
    const override = settings.efforts?.[w.id];
    const kind = override?.kind ?? w.kind ?? (local ? "strength" : w.type);
    const session = { id: w.id, start, end, date: w.date, minutes, local,
      name: local ? "ARISE workout" : w.raw, kind: ["strength", "cardio"].includes(kind) ? kind : "other",
      rpe: override?.rpe ?? w.rpe, peak: w.peak, after: w.after, seconds: w.secondsAfter };
    if (Array.isArray(w.zones_min)) session.zones = w.zones_min;
    if (valid(settings.maxHR, 80, 240)) {
      if (valid(w.peak, 20, 240)) session.zone = zone(w.peak, settings.maxHR);
      if (w.pulseSeconds && typeof w.pulseSeconds === "object") {
        const z = [0, 0, 0, 0, 0];
        let covered = 0;
        for (const [bpm, seconds] of Object.entries(w.pulseSeconds)) {
          if (!valid(+bpm, 20, 240) || !valid(seconds, 0, 86400)) continue;
          const band = zone(+bpm, settings.maxHR);
          if (band) z[band - 1] += seconds / 60;
          covered += seconds / 60;
        }
        // Sparse pulse samples do not establish five zone totals.
        if (covered >= .9 * minutes && covered <= minutes + 1e-6) session.zones = z;
      }
    }
    session.hrr = S.rules.heartRateRecovery(session.zone, session.peak, session.after, session.seconds);
    return session;
  }
  function sessions(state, settings) {
    const records = (state.workouts || []).map(w => exercise(w, settings, false));
    for (const s of state.training?.sessions || []) records.push(exercise(s, settings, true));
    // Keep device timing and pulse coverage. A linked local session can supply its effort.
    records.sort((a, b) => Number(a.local) - Number(b.local) ||
      Number(Number.isFinite(b.rpe)) - Number(Number.isFinite(a.rpe)) || b.minutes - a.minutes);
    const unique = [];
    for (const w of records) {
      const match = unique.find(x => w.start < x.end && w.end > x.start);
      if (!match) unique.push(w);
      else if (w.local && !match.local && !Number.isFinite(match.rpe) && Number.isFinite(w.rpe)) {
        const overlap = Math.min(match.end, w.end) - Math.max(match.start, w.start);
        if (overlap >= .5 * Math.max(match.end - match.start, w.end - w.start)) {
          match.rpe = w.rpe;
          match.kind = w.kind;
        }
      }
    }
    return unique.sort((a, b) => a.start - b.start);
  }

  const cache = new WeakMap();
  function update(state) {
    const settings = state.scoring || {};
    const signature = JSON.stringify([state.days, state.workouts, state.training?.sessions, settings, state.lastImport?.filename]);
    const existing = cache.get(state);
    if (existing?.signature === signature && existing.history === state.fitnessHistory) return existing;
    const goal = valid(settings.sleepGoalMin, 240, 840) ? settings.sleepGoalMin : 480;
    const groups = new Map();
    for (const w of sessions(state, settings)) {
      if (!groups.has(w.date)) groups.set(w.date, []);
      groups.get(w.date).push(w);
    }
    const dates = new Set([...Object.keys(state.days || {}), ...groups.keys(), ...Object.keys(settings.rest || {})]);
    const temperatures = new Map(), inputs = {}, issues = {};
    for (const date of [...dates].sort()) {
      let dayNumber;
      try { dayNumber = S.ordinal(date); } catch { continue; }
      const day = state.days?.[date] || {};
      const row = { date, ...(day.measurements ? measurements({ measurements: day.measurements }) : legacy(day)) };
      if (valid(day.wristTemp, 20, 45)) {
        const prior = [];
        for (let i = 1; i <= 28; i++) if (temperatures.has(dayNumber - i)) prior.push(temperatures.get(dayNumber - i));
        if (prior.length >= 7 && row.temp_delta_c == null) {
          const delta = day.wristTemp - S.median(prior);
          if (Math.abs(delta) <= 10) row.temp_delta_c = delta;
        }
        temperatures.set(dayNumber, day.wristTemp);
      }
      const list = groups.get(date) || [];
      if (list.length) {
        const items = list.map(w => {
          const item = { kind: w.kind, minutes: w.minutes, rpe: w.rpe };
          if (w.zones) {
            try { S.workouts([{ ...item, zones_min: w.zones }]); item.zones_min = w.zones; } catch { /* optional */ }
          }
          return item;
        });
        try { S.workouts(items); row.workouts = items; }
        catch { issues[date] = items.some(w => !valid(w.rpe, 0, 10)) ? "Rate each workout to calculate load." : "Check workout durations."; }
      } else if (day.confirmedRest || settings.rest?.[date] === true) row.workouts = [];
      else issues[date] = "No confirmed workout or rest record.";
      inputs[date] = row;
    }
    const days = Object.values(inputs);
    const results = days.length ? S.scoreWithExtras(days, goal) : [];
    const references = settings.references;
    const report = results.length && references && Object.keys(references).length && state.lastImport?.filename !== "demo-archive.json" ?
      S.calibrate(days, references, goal, results) : null;
    const history = state.fitnessHistory = { version: S.VERSION, sleepGoalMin: goal, report, inputs,
      results: Object.fromEntries(results.map(r => [r.date, r])) };
    const entry = { signature, history, groups, inputs, issues };
    cache.set(state, entry);
    return entry;
  }
  function value(state, date, key) {
    const history = state.fitnessHistory;
    const r = history?.results[date];
    if (!r) return null;
    return history.report?.date === date ? history.report.scores[key].estimate : S.value(r, key);
  }
  window.HealthModel = { measurements, update, value };
})();
