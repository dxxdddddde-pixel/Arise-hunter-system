(function () {
  "use strict";
  const D = window.SystemData, S = window.FitnessScores, UI = window.SystemUI;
  const $ = s => document.querySelector(s);
  const esc = UI.escape;
  let ctx;
  const names = {
    recovery: "Recovery", sleep: "Sleep", strain: "Strain", stress: "Stress", energy: "Energy Bank",
    bank: "Sleep Bank", needed: "Sleep Needed", cardio: "Cardio load", strength: "Muscular load",
    acute: "Acute load", chronic: "Chronic load", hrr: "Heart rate recovery",
    hrv_ms: "HRV · RMSSD", rhr_bpm: "Resting HR", quiet_hr_bpm: "Quiet HR", quiet_hrv_ms: "Quiet RMSSD",
    temp_delta_c: "Temperature change", spo2_pct: "Blood oxygen", resp_per_min: "Respiratory rate",
    duration: "Duration", efficiency: "Efficiency", deep_min: "Deep sleep", rem_min: "REM sleep"
  };
  const units = { hrv_ms: " ms", rhr_bpm: " bpm", quiet_hr_bpm: " bpm", quiet_hrv_ms: " ms",
    temp_delta_c: " °C", spo2_pct: "%", resp_per_min: " /min", hrr: " bpm" };
  const tiles = ["stress", "energy", "bank", "needed", "cardio", "strength", "acute", "chronic", "hrr", "hrv_ms", "rhr_bpm"];
  const num = (n, unit = "", digits = 1) => Number.isFinite(n) ? Number(n.toFixed(digits)).toLocaleString("en-US") + unit : "—";
  const line = (label, text) => `<div><span>${esc(label)}</span><strong>${esc(text)}</strong></div>`;
  const note = text => `<p class="model-note">${esc(text)}</p>`;
  function time(minutes) {
    if (!Number.isFinite(minutes)) return "—";
    const n = Math.abs(Math.round(minutes));
    return (minutes < 0 ? "−" : "") + (n >= 60 ? `${Math.floor(n / 60)}h ` : "") + `${n % 60}m`;
  }
  function reading(data, key, date) {
    const r = data.history.results[date];
    if (!r) return null;
    if (S.TARGETS.includes(key)) return window.HealthModel.value(ctx.getState(), date, key);
    if (key === "bank") return r.sleep.bank_min;
    if (key === "needed") return r.sleep.target_min;
    if (key === "hrr") return (data.groups.get(date) || []).filter(w => w.hrr != null).at(-1)?.hrr ?? null;
    if (key === "acute" || key === "chronic") return r.training.windows[key === "acute" ? 7 : 42].daily_mean?.total ?? null;
    if (key === "cardio" || key === "strength") return r.training.session_load?.[key] ?? null;
    return data.inputs[date]?.[key] ?? null;
  }
  function format(key, value) {
    if (key === "bank" || key === "needed") return time(value);
    if (S.TARGETS.includes(key)) return num(value, "%", 0);
    return num(value, units[key] || " AU");
  }
  function render(dash) {
    window.DailyCoach.render(ctx.getState(), dash.today);
    window.Nutrition.render(ctx.getState(), dash.today);
    window.FitnessProfile.render(ctx.getState());
    const data = dash.modelData, date = dash.activeKey, result = data.history.results[date];
    $("#fitnessMetrics").innerHTML = tiles.map(key => {
      const v = reading(data, key, date);
      const status = key === "bank" && v == null ? `${result?.sleep.prior_nights ?? 0}/7 nights` :
        key === "stress" && v == null && result?.baselines.quiet_hr_bpm && result.baselines.quiet_hrv_ms ? "Calibrating" :
        (key === "acute" || key === "chronic") && v == null && result ?
          `${result.training.windows[key === "acute" ? 7 : 42].days}/${key === "acute" ? 7 : 42} days` : format(key, v);
      return `<button data-metric-detail="${key}" aria-haspopup="dialog"><span>${names[key]}</span><strong>${status}</strong></button>`;
    }).join("") + `<button data-metric-detail="strain" aria-haspopup="dialog"><span>Training effort</span><strong>Review ›</strong></button>`;
    const label = dash.archive?.filename === "demo-archive.json" ? "Simulation · " : "";
    $("#fitnessNote").textContent = `${label}${D.fmtFull(date)} · ${date === dash.today ? "Today’s load is provisional. " : ""}${data.issues[date] || "Tap any metric for trends and contributors."}`;
  }

  function contributors(key, r, input) {
    const score = r[key];
    let html = line("Weight coverage", num(score.weight_coverage * 100, "%"));
    for (const [k, weight] of Object.entries(S.WEIGHTS[key])) {
      const v = score.components[k], b = r.baselines[k];
      const status = v == null ? b ? `${b.days}/7 prior days` : "Missing" : num(v, " / 100");
      html += line(`${names[k]} · ${weight * 100}%`, status);
      if (b) html += line(`${num(input[k], units[k])} · baseline`, b.median == null ?
        "Calibrating" : `${num(b.median, units[k])} · ${b.days} days`);
    }
    return html + note("Coverage is the share of configured weights available, not confidence. Missing inputs are excluded.");
  }
  function training(data, date, r) {
    const list = data.groups.get(date) || [], t = r?.training, load = t?.session_load;
    let html = date === D.todayKey() ? note("Provisional until the day ends.") : "";
    if (data.issues[date]) html += note(data.issues[date]);
    if (list.length) {
      for (const [i, w] of list.entries()) {
        html += `<button class="effort-row" data-rate="${i}"><span>${esc(w.name)} · ${num(w.minutes, " min")}</span>
          <strong>${w.rpe == null ? "Add effort" : `${num(w.rpe)} / 10`} ›</strong></button>`;
        if (w.zones) html += line("Zones 1–5 · min", w.zones.map(v => num(v)).join(" / "));
        if (w.hrr != null) html += line(`Recovery at ${num(w.seconds, "s")}`, `${num(w.peak)} → ${num(w.after)} bpm · ${num(w.hrr, " bpm")}`);
      }
    } else {
      html += `<button id="restDay" class="link-btn">${load ? "Undo confirmed rest" : "Confirm rest day"}</button>`;
    }
    if (t) {
      html += line("Session load", num(load?.total, " AU")) + line("Cardio", num(load?.cardio, " AU")) +
        line("Muscular", num(load?.strength, " AU")) + line("Other", num(load?.other, " AU")) +
        line("Edwards TRIMP · separate", num(load?.edwards_trimp)) +
        line(`Reference · ${t.prior_active_days} active days`, num(t.reference_load, " AU"));
      for (const [size, label] of [[7, "Acute"], [42, "Chronic"]]) {
        const { days, daily_mean: avg } = t.windows[size];
        html += line(`${label} · ${days}/${size} days`, num(avg?.total, " AU/day"));
        if (avg) html += line("Cardio / muscular", `${num(avg.cardio)} / ${num(avg.strength)} AU`);
      }
      html += line("Acute : chronic", num(t.ratios?.total, "×", 3)) +
        line("Cardio / muscular ratios", `${num(t.ratios?.cardio, "×", 3)} / ${num(t.ratios?.strength, "×", 3)}`);
    }
    return html + note("Load = minutes × perceived effort (0–10). Strain uses the median active load from the prior 42 days, or 300 AU until five active days. Complete windows include confirmed rest days. Ratios describe workload, not injury risk.");
  }
  function details(data, key, date) {
    const r = data.history.results[date], input = data.inputs[date];
    let html = line(D.fmtFull(date), format(key, reading(data, key, date)));
    const info = data.history.report?.date === date && data.history.report.scores[key];
    if (info?.method === "calibrated") html += line("Reference adjustment · base", num(info.base, "%")) +
      note("Only the latest date is adjusted. Earlier points and the contributors below show the independent model.");
    if (["strain", "cardio", "strength", "acute", "chronic", "hrr"].includes(key)) {
      if (key === "hrr") html += note("Last qualifying workout: zone 4–5 peak minus the last measured HR within 120 seconds. Set your measured maximum HR under Calibration. Zones start at 50, 60, 70, 80 and 90% of maximum HR.");
      return html + training(data, date, r);
    }
    if (!r) return html + note("No measurements for this date.");
    if (["sleep", "bank", "needed"].includes(key)) {
      const s = r.sleep;
      return html + line("Sleep goal", time(data.history.sleepGoalMin)) + line("Time asleep", time(input.sleep_min)) +
        line("In bed", time(input.bed_min)) +
        line("Overnight HR dip", input.awake_nonexercise_bpm && input.sleep_bpm ?
          num(S.rules.heartRateDipPct(input.awake_nonexercise_bpm, input.sleep_bpm), "%") : "—") +
        line(`Sleep Bank · ${s.prior_nights}/7 prior nights`, time(s.bank_min)) +
        line("Sleep Needed", time(s.target_min)) + line("Deep · actual / target", `${time(input.deep_min)} / ${time(s.deep_target_min)}`) +
        line("REM · actual / target", `${time(input.rem_min)} / ${time(.2 * s.target_min)}`) +
        note("Negative bank means sleep debt. One quarter is added to the goal, up to 90 minutes. Without seven prior nights the goal is used.") +
        contributors("sleep", r, input);
    }
    if (key === "energy") {
      return html + line("Recovery", num(r.recovery.score, "%")) + line("Hours since waking", num(input.awake_hours, " h")) +
        line("Stress", num(r.stress.score)) + line("Strain", num(r.training.strain, "%")) +
        note("This snapshot needs all four readings. Recovery minus awake hours × (1.5 + 0.025 × stress), minus 20% of strain.");
    }
    const stress = key === "stress";
    return html + note(stress ? "Physiological stress needs both stationary, awake, non-exercise measurements. It does not measure mood." :
      "Recovery needs calibrated nightly RMSSD or resting heart rate. Apple’s separate SDNN value is not used.") +
      note("Each baseline uses at least 7 measurements from the previous 28 calendar days.") +
      contributors(stress ? "stress" : "recovery", r, input);
  }

  function open(key, selected, range = 7) {
    const state = ctx.getState(), dash = D.computeDashboard(state), data = dash.modelData;
    const today = D.todayKey();
    let date = selected || dash.activeKey, end = date;
    UI.openModal({
      eyebrow: "Score breakdown", title: names[key],
      body: `<div class="score-detail" data-score="${key}">
        <div class="segmented" id="trendRange" role="group" aria-label="Trend length">
          ${[7, 28, 180].map(n => `<button data-range="${n}">${n} days</button>`).join("")}
        </div>
        <div class="trend-heading" id="trendStats"></div><div id="trendPlot"></div>
        <div class="metric-date"><button class="icon-btn" id="priorDay" aria-label="Previous day">‹</button>
          <input type="date" aria-label="Measurement date" id="metricDate" max="${today}" value="${date}">
          <button class="icon-btn" id="nextDay" aria-label="Next day">›</button></div>
        <div id="selectedScore" aria-live="polite"></div></div>`,
      actions: [{ label: "Calibration", onClick: settings }, { label: "Done", kind: "primary" }]
    });
    function select(next) {
      date = next;
      $("#metricDate").value = date;
      $("#nextDay").disabled = date >= today;
      document.querySelectorAll("#trendPlot button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.date === date)));
      $("#selectedScore").innerHTML = details(data, key, date);
      if ($("#restDay")) $("#restDay").onclick = () => {
        const s = ctx.getState().scoring;
        s.rest ||= {};
        if (s.rest[date]) delete s.rest[date]; else s.rest[date] = true;
        if (ctx.commit("scoring")) open(key, date, range);
      };
      document.querySelectorAll("[data-rate]").forEach(b => b.onclick = () => {
        rate(data.groups.get(date)[Number(b.dataset.rate)], () => open(key, date, range));
      });
    }
    function draw() {
      const days = Array.from({ length: range }, (_, i) => D.keyAdd(end, i + 1 - range));
      const values = days.map(d => reading(data, key, d)), present = values.filter(Number.isFinite);
      const average = present.length ? present.reduce((a, b) => a + b, 0) / present.length : null;
      document.querySelectorAll("#trendRange button").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.range === range)));
      $("#trendStats").innerHTML = `<span>${D.fmtShort(days[0])} – ${D.fmtShort(end)}</span><span>Avg ${format(key, average)}</span>`;
      const hi = Math.max(S.TARGETS.includes(key) ? 100 : 1, ...present), lo = Math.min(0, ...present);
      const y = n => 100 * (hi - n) / (hi - lo);
      if (range === 7) {
        $("#trendPlot").innerHTML = `<div class="score-week">${values.map((v, i) => {
          const d = days[i], weekday = D.parseKey(d).toLocaleDateString("en", { weekday: "short" });
          const height = v == null ? 0 : Math.max(2, Math.abs(y(v) - y(0)));
          return `<button data-date="${d}" aria-label="${d}, ${format(key, v)}">${num(v, "", 0)}
            <span aria-hidden="true"><i style="height:${height}%;bottom:${100 - Math.max(y(0), y(v))}%"></i></span>${weekday}</button>`;
        }).join("")}</div>`;
        document.querySelectorAll(".score-week button").forEach(b => b.onclick = () => { select(b.dataset.date); UI.haptic(); });
      } else {
        const bars = values.map((v, i) => v == null ? "" :
          `<line x1="${i + .5}" x2="${i + .5}" y1="${y(0)}" y2="${y(v) === y(0) ? y(0) - 1 : y(v)}"><title>${days[i]} · ${format(key, v)}</title></line>`).join("");
        $("#trendPlot").innerHTML = `<svg class="metric-plot" role="img" aria-label="${present.length} of ${range} days recorded" viewBox="0 0 ${range} 102" preserveAspectRatio="none">
          <path d="M0 ${y(0)}H${range}" stroke="var(--border)"/>${bars}</svg>
          <p>${present.length} of ${range} days recorded · gaps are unavailable</p>`;
        $(".metric-plot").onclick = e => {
          const box = e.currentTarget.getBoundingClientRect();
          select(days[Math.max(0, Math.min(range - 1, Math.floor((e.clientX - box.left) / box.width * range)))]);
        };
      }
      select(date);
    }
    const move = d => {
      if (!d || d > today) return;
      if (d < D.keyAdd(end, 1 - range) || d > end) { end = date = d; draw(); } else select(d);
    };
    $("#metricDate").onchange = e => move(e.target.value);
    $("#priorDay").onclick = () => move(D.keyAdd(date, -1));
    $("#nextDay").onclick = () => move(D.keyAdd(date, 1));
    $("#trendRange").onclick = e => { if (e.target.dataset.range) { range = +e.target.dataset.range; end = date; draw(); } };
    draw();
    $(".score-week [aria-pressed=true]")?.focus({ preventScroll: true });
  }

  function rate(w, back) {
    UI.openModal({
      title: w.name, eyebrow: `${D.fmtFull(w.date)} · ${num(w.minutes, " min")}`,
      body: `<label class="train-field"><span>Session type</span><select id="effortType">
        ${["strength", "cardio", "other"].map(k => `<option value="${k}" ${w.kind === k ? "selected" : ""}>${k}</option>`).join("")}
        </select></label><label class="train-field"><span>Perceived effort · 0–10</span>
        <input id="effortValue" type="number" min="0" max="10" step="any" inputmode="decimal" required value="${esc(w.rpe ?? "")}"></label>
        <p>0 is no effort. 10 is maximal. This rating stays in ALTAR.</p>`,
      actions: [{ label: "Back", onClick: back }, { label: "Save effort", kind: "primary", onClick: () => {
        const input = $("#effortValue");
        if (!input.reportValidity()) return true;
        const s = ctx.getState().scoring;
        s.efforts ||= {};
        s.efforts[w.id] = { rpe: input.valueAsNumber, kind: $("#effortType").value };
        if (!ctx.commit("scoring")) return true;
        back();
      }}]
    });
  }

  function settings() {
    const state = ctx.getState(), prefs = state.scoring;
    const { history, inputs, groups } = window.HealthModel.update(state);
    const count = Object.keys(prefs.references || {}).length;
    const report = history.report?.scores;
    const diagnostics = report ? S.TARGETS.map(k => {
      const r = report[k];
      return `<details><summary>${names[k]} · ${r.paired_prior_days} pairs</summary>
        ${note(r.more_pairs_needed ? `${r.more_pairs_needed} more matched prior dates needed.` :
          `Method: ${r.method}. Training: ${r.train_days} days. Validation: ${r.validation_days} days. Mean absolute error (base / candidate): ${num(r.validation_mae.base)} / ${num(r.validation_mae.candidate)}.`)}
        ${r.test ? note(`Held out ${r.test.start} to ${r.test.end}. MAE ${num(r.test.base.mae)} / ${num(r.test.candidate.mae)} · RMSE ${num(r.test.base.rmse)} / ${num(r.test.candidate.rmse)} · bias ${num(r.test.base.bias)} / ${num(r.test.candidate.bias)}.`) : ""}
      </details>`;
    }).join("") : "";
    const days = Object.keys(inputs).filter(d => d >= D.keyAdd(D.todayKey(), -41) && d <= D.todayKey() && !groups.has(d) && inputs[d].workouts == null);
    let references = prefs.references, pending = false;
    UI.openModal({
      eyebrow: `Local model · ${S.VERSION}`, title: "Calibration",
      body: `<p>Personal baselines learn automatically. These weights are estimates and need real-world validation.</p>
        <label class="train-field"><span>Sleep goal · minutes</span>
          <input id="sleepGoalMin" type="number" inputmode="numeric" required min="240" max="840" value="${history.sleepGoalMin}"></label>
        <label class="train-field"><span>Measured maximum HR · bpm</span>
          <input id="measuredMax" type="number" inputmode="numeric" min="80" max="240" value="${esc(prefs.maxHR ?? "")}" placeholder="Optional · zones and HR recovery"></label>
        ${days.length ? `<details><summary>Review ${days.length} unknown days · past 6 weeks</summary>
          <p>Select only dates you know were rest days. Missing workouts otherwise remain unknown.</p>
          <div class="rest-checks">${days.reverse().map(d => `<label><input type="checkbox" data-rest-date="${d}"> ${D.fmtFull(d)}</label>`).join("")}</div></details>` : ""}
        <details ${count ? "open" : ""}><summary>Optional reference scores</summary>
          <p>Import your own CSV with date and any of recovery, sleep, strain, stress, energy. Use YYYY-MM-DD and whole score units. Leave unknowns blank. Import replaces the saved reference file when you save.</p>
          <input aria-label="Reference scores CSV" id="referenceCSV" type="file" accept=".csv,text/csv,text/plain">
          <p id="referenceStatus" role="status">${count} dates saved. Each score needs 60 earlier pairs and a validation improvement above 0.5 points.</p>
          ${count ? `<button class="link-btn" id="removeReferences">Remove references</button>` : ""}
          ${diagnostics}</details>`,
      actions: [{ label: "Cancel" }, { label: "Save", kind: "primary", onClick: () => {
        const goal = $("#sleepGoalMin"), max = $("#measuredMax");
        if (pending || !goal.reportValidity() || !max.reportValidity()) return true;
        const s = ctx.getState().scoring;
        s.sleepGoalMin = goal.valueAsNumber;
        s.maxHR = max.value ? max.valueAsNumber : null;
        s.references = references;
        s.rest ||= {};
        document.querySelectorAll("[data-rest-date]:checked").forEach(box => { s.rest[box.dataset.restDate] = true; });
        if (!ctx.commit("scoring")) return true;
        UI.toast("success", "Scores updated", "Recalculated from your recorded history.");
      }}]
    });
    const file = $("#referenceCSV"), message = $("#referenceStatus");
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) return;
      pending = file.disabled = true;
      try {
        if (selected.size > 1024 * 1024) throw Error("Choose a CSV smaller than 1 MB.");
        const parsed = S.readScores(await selected.text());
        if (!Object.values(parsed).some(row => Object.keys(row).length)) throw Error("No reference scores found. Add dated rows first.");
        references = parsed;
        message.textContent = `${Object.keys(parsed).length} reference dates ready. Save to evaluate them.`;
      } catch (e) {
        references = prefs.references;
        file.value = "";
        message.textContent = e.message;
      } finally { pending = file.disabled = false; }
    };
    if ($("#removeReferences")) $("#removeReferences").onclick = () => {
      if (pending) return;
      references = undefined;
      file.value = "";
      message.textContent = "Save to remove reference scores and return to independent estimates.";
    };
  }
  function mount(context) {
    ctx = context;
    $("#coachLog").onclick = () => window.DailyCoach.checkIn(ctx);
    window.Nutrition.mount(ctx);
    window.FitnessProfile.mount(ctx);
    window.DailyCoach.mountAssistant(ctx);
    $("#scoreSettings").onclick = settings;
    $("#fitnessMetrics").onclick = e => {
      const b = e.target.closest("[data-metric-detail]");
      if (b) open(b.dataset.metricDetail);
    };
  }
  window.ScoreDetails = { mount, render, open };
})();
