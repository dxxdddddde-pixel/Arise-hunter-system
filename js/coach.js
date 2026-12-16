(function () {
  "use strict";
  const D = window.SystemData, S = window.FitnessScores;
  const $ = id => document.getElementById(id);
  const habits = { caffeine: "Late caffeine", walk: "Evening walk", screen: "Screens before bed" };
  const feelings = ["Drained", "Low", "Okay", "Good", "Great"];
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const signed = n => (Math.round(n) > 0 ? "+" : "") + Math.round(n);
  const validWake = t => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  function clock(minutes) {
    const m = (minutes + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2,"0")}:${String(m % 60).padStart(2,"0")}`;
  }
  function plan(state, today) {
    const { inputs, sleepGoalMin } = state.fitnessHistory;
    const prefs = state.scoring || {}, journal = prefs.journal || {};
    const dates = Array.from({length: 91}, (_, i) => D.keyAdd(today, -i));
    const scores = key => dates.map(date => window.HealthModel.value(state, date, key));
    const recovery = scores("recovery"), sleep = scores("sleep"), strain = scores("strain");
    const previous = recovery.slice(1,29).filter(Number.isFinite);
    const baseline = previous.length >= 7 ? S.median(previous) : null;
    const active = strain.slice(1,43).filter(x => x > 0);
    const usual = active.length >= 5 ? Math.round(S.median(active)) : null;
    const feel = journal[today]?.feel;
    const reasons = [];
    if (feel === 1 || feel === 2) reasons.push("You logged low energy.");
    const stress = scores("stress"), priorStress = stress.slice(1,29).filter(Number.isFinite);
    if (priorStress.length >= 7 && Number.isFinite(stress[0])) {
      const rise = Math.round(stress[0] - S.median(priorStress));
      if (rise >= 15) reasons.push("Stress is " + rise + " points above your recent median.");
    }
    if (baseline != null && recovery[0] != null && recovery[0] <= baseline - 10)
      reasons.push(`Recovery is ${Math.round(baseline - recovery[0])} points below your usual level.`);
    const slept = inputs[today]?.sleep_min;
    if (Number.isFinite(slept) && slept <= sleepGoalMin - 60)
      reasons.push(`You slept ${Math.round(sleepGoalMin - slept)} minutes less than your goal.`);
    let title = "Building your baseline";
    if (reasons.length) {
      title = "Keep today light";
      reasons.push("Consider an easy walk or a rest day.");
    }
    else if (usual != null && strain[0] >= usual) {
      title = "You’ve reached your usual load";
      reasons.push("Today’s strain matches or exceeds your median training day. No need to chase a higher score.");
    } else if (baseline != null && recovery[0] != null) {
      title = "Follow your usual routine";
      reasons.push(`Recovery is ${Math.round(recovery[0])}% against a ${Math.round(baseline)}% median over ${previous.length} readings in the past 28 days.`);
    } else if (recovery[0] == null) {
      title = "Waiting for today’s recovery";
      reasons.push("Sync Apple Health for today’s readings. Check in to record how you feel.");
    } else reasons.push(`${previous.length}/7 prior recovery readings. Missing days don’t count as rest.`);

    // Tonight's seven nights include this morning, unlike today's retrospective sleep score.
    const nights = dates.slice(0,7).map((date,i) => ({age:i+1, row:inputs[date] || {}}));
    const minutes = Math.round(S.sleepPlan(nights, sleepGoalMin).target);
    let bedtime = null;
    if (validWake(prefs.wakeTime)) {
      const [h,m] = prefs.wakeTime.split(":").map(Number);
      bedtime = clock(h*60 + m - minutes);
    }
    const trends = [recovery,sleep,strain].map(series => {
      const recent = series.slice(1,8).filter(Number.isFinite);
      const prior = series.slice(8,15).filter(Number.isFinite);
      return { count:recent.length, average:recent.length ? Math.round(mean(recent)) : null,
        delta:recent.length >= 4 && prior.length >= 4 ? mean(recent)-mean(prior) : null };
    });
    const insights = Object.keys(habits).map(key => {
      const pairs = [recovery,sleep].map(series => {
        const groups = [[],[]];
        for (let i=1; i<=90; i++) {
          const answer = journal[dates[i]]?.[key], score = series[i-1];
          if (typeof answer === "boolean" && Number.isFinite(score)) groups[Number(answer)].push(score);
        }
        const [no,yes] = groups;
        return { yes:yes.length, no:no.length,
          delta:Math.min(no.length,yes.length) >= 5 ? mean(yes)-mean(no) : null };
      });
      return {key,pairs};
    });
    return { title, reason:reasons.join(" "), usual, bedtime, minutes, trends, insights,
      nights:nights.filter(n => Number.isFinite(n.row.sleep_min)).length };
  }

  function render(state,today) {
    const p = plan(state,today);
    const demo = state.lastImport?.filename === "demo-archive.json";
    $("coachDate").textContent = (demo ? "Sample coach" : "Daily coach") + " · " + D.fmtShort(today);
    $("coachLog").textContent = state.scoring?.journal?.[today] ? "Edit check-in" : "Check in";
    $("coachTitle").textContent = p.title;
    $("coachReason").textContent = p.reason;
    const cell = (label,value,hint) => `<div><span>${label}</span><strong>${value}</strong><small>${hint}</small></div>`;
    $("coachPlan").innerHTML = cell("Usual strain",p.usual == null ? "—" : p.usual+"%","Training days") +
      cell("Sleep plan",`${Math.floor(p.minutes/60)}h ${p.minutes%60}m`,p.nights===7 ? "Adjusted goal" : "Base goal") +
      cell("Asleep by",p.bedtime || "—",p.bedtime ? "Wake "+state.scoring.wakeTime : "Set wake time");
    $("coachInsights").innerHTML = `<p>Last 7 complete days compared with the previous 7. Changes need four readings per week.</p>
      <div class="coach-week">${p.trends.map((t,i) => cell(["Recovery","Sleep","Strain"][i],
        t.average == null ? "—" : t.average+"%", t.delta == null ? t.count+"/7 days" : signed(t.delta)+" pts")).join("")}</div>
      <p>Usual strain uses the median of at least five active days in six weeks. Your sleep plan adjusts after seven recorded nights.</p>
      <p>ARISE suggests a lighter day for low reported energy, an hour below your sleep goal, recovery down 10 points or stress up 15. Comparisons use your 28-day median with at least seven readings. These are coaching estimates.</p>
      <h4>Next-day patterns · 90 days</h4>${p.insights.map(({key,pairs}) =>
        `<div class="coach-habit"><strong>${habits[key]}</strong>${pairs.map((pair,i) =>
          `<span>${i ? "Sleep" : "Recovery"} · ${pair.delta == null ? "" : signed(pair.delta)+" pts · "}${pair.yes} yes / ${pair.no} no</span>`).join("")}</div>`).join("")}
      <p>Scores compare mornings after “yes” and “no” days. Each group needs five matching mornings. These are associations, not proof of cause.</p>`;
  }

  function checkIn(ctx) {
    const today = D.todayKey(), prefs = ctx.getState().scoring;
    const days = Array.from({length: 7}, (_,i) => D.keyAdd(today,-i));
    const field = (key,label,options) => `<label class="train-field"><span>${label}</span>
      <select id="log-${key}"><option value="">Unanswered</option>${options.map((name,i) =>
        `<option value="${i}">${name}</option>`).join("")}</select></label>`;
    const keys = Object.keys(habits);
    let date = today;
    function load() {
      const entry = prefs.journal?.[date] || {};
      $("log-feel").value = Number.isInteger(entry.feel) ? String(entry.feel-1) : "";
      for (const k of keys) $("log-"+k).value = typeof entry[k] === "boolean" ? String(Number(entry[k])) : "";
    }
    window.SystemUI.openModal({
      eyebrow:"Daily coach", title:"Check in",
      body:`<label class="train-field"><span>Day</span><select id="log-day">${days.map((key,i) =>
        `<option value="${key}">${i ? D.fmtFull(key) : "Today"}</option>`).join("")}</select></label>
        ${field("feel","How was your energy?",feelings)}
        ${keys.map(k => field(k,habits[k],["No","Yes"])).join("")}
        <label class="train-field"><span>Usual wake time · all days</span><input type="time" id="log-wake" value="${validWake(prefs.wakeTime) ? prefs.wakeTime : ""}"></label>
        <p>Save one day at a time. Unanswered items are excluded. Check-ins are included in your ARISE backups.</p>`,
      actions:[{label:"Cancel"},{label:"Save",kind:"primary",onClick:() => {
        const s = ctx.getState().scoring, entry = {};
        if ($("log-feel").value) entry.feel = Number($("log-feel").value)+1;
        for (const k of keys) {
          const v = $("log-"+k).value;
          if (v !== "") entry[k] = v === "1";
        }
        const wake = $("log-wake");
        if (!wake.reportValidity()) return true;
        s.wakeTime = wake.value;
        if (!s.journal || typeof s.journal !== "object" || Array.isArray(s.journal)) s.journal = {};
        if (Object.keys(entry).length) s.journal[date] = entry;
        else delete s.journal[date];
        if (!ctx.commit("scoring")) return true;
      }}]
    });
    $("log-day").onchange = e => { date = e.target.value; load(); };
    for (const key of ["feel", ...keys]) $("log-"+key).onchange = () => {
      $("log-day").disabled = true;
    };
    load();
  }
  window.DailyCoach = { plan, render, checkIn };
})();
