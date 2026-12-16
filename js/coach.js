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
    $("coachDate").textContent = (demo ? "Sample coach" : "Admin briefing") + " · " + D.fmtShort(today);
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
      <p>ALTAR suggests a lighter day for low reported energy, an hour below your sleep goal, recovery down 10 points or stress up 15. Comparisons use your 28-day median with at least seven readings. These are coaching estimates.</p>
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
      eyebrow:"Admin briefing", title:"Check in",
      body:`<label class="train-field"><span>Day</span><select id="log-day">${days.map((key,i) =>
        `<option value="${key}">${i ? D.fmtFull(key) : "Today"}</option>`).join("")}</select></label>
        ${field("feel","How was your energy?",feelings)}
        ${keys.map(k => field(k,habits[k],["No","Yes"])).join("")}
        <label class="train-field"><span>Usual wake time · all days</span><input type="time" id="log-wake" value="${validWake(prefs.wakeTime) ? prefs.wakeTime : ""}"></label>
        <p>Save one day at a time. Unanswered items are excluded. Check-ins are included in your ALTAR backups.</p>`,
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
  const actions = {
    today:"Open training", plan:"Review workout plan", progress:"View progress", history:"View set history",
    start:"Start workout", logSet:"Open set form", rest:"Start 90-second rest", checkIn:"Open check-in",
    recovery:"Review recovery", sleep:"Review sleep", strain:"Review strain", hydration:"Open water log",
    quests:"Review scenarios", body:"Open body log", gates:"View workouts", status:"View daily activity",
    sync:"Sync Apple Health", logBody:"Open checkpoint form", food:"Log food", goals:"Set nutrition goals"
  };
  function assistantContext(state, today, water) {
    window.HealthModel.update(state);
    const p = plan(state,today), d = state.days[today] || {}, goals = state.goals;
    const score = key => {
      const value = window.HealthModel.value(state,today,key);
      return Number.isFinite(value) ? Math.round(value) : null;
    };
    const profile = window.FitnessProfile.context(state,today);
    const week = Array.from({length:7},(_,i) => state.days[D.keyAdd(today,-i-1)]);
    const average = key => {
      const values = week.map(day => day?.[key]).filter(Number.isFinite);
      return values.length ? {mean:Math.round(mean(values)),days:values.length} : null;
    };
    return {
      today, hour:new Date().getHours(), sampleData:state.lastImport?.filename === "demo-archive.json",
      energyCheckIn:feelings[state.scoring?.journal?.[today]?.feel-1] || null,
      recovery:score("recovery"), strain:score("strain"), sleep:score("sleep"), stress:score("stress"),
      usualStrain:p.usual, steps:d.steps ?? null, stepGoal:goals.steps,
      exerciseMin:d.exerciseMinutes ?? null, exerciseGoalMin:goals.exercise,
      activeKcal:d.activeEnergy ?? null, last7Steps:average("steps"), last7ExerciseMin:average("exerciseMinutes"),
      sleepMin:state.fitnessHistory.inputs[today]?.sleep_min ?? null,
      sleepPlanMin:p.minutes, asleepBy:p.bedtime, waterML:water?.date === today ? water.ml : null,
      waterGoalML:goals.water, profile,
      trends:p.trends.map((t,i) => [["recovery","sleep","strain"][i],t.average,t.delta == null ? null : Math.round(t.delta)]),
      nutrition:window.Nutrition.summary(state,today),
      training:window.SystemTraining.coachSummary(state.training)
    };
  }
  const foodTopic = /\b(?:indian|diet|food|eat|eating|nutrition|meals?|protein|calories?|kcal|breakfast|lunch|dinner|snacks?|vegetarian|vegan|paneer|dal|macros?)\b/i;
  function requestedAction(question) {
    const q=question.trim().toLowerCase();
    if (!/^(?:(?:can|could|would) you |please |i want to |i'd like to )*(?:open|start|begin|show|log|record|add|sync|view|review|set|edit|change|take me to|check in)\b/.test(q)) return "none";
    const match=[
      [/\b(?:nutrition goals?|calorie goals?|protein goals?|food preferences?)\b/,"goals"],
      [/\b(?:food|meal|breakfast|lunch|dinner|snack)\b/,"food"],
      [/\b(?:rest|break)\b/,"rest"], [/\b(?:start|begin)\b.*\b(?:training|workout|session)\b/,"start"],
      [/\b(?:log|record|add)\b.*\bset\b/,"logSet"], [/\bsync\b/,"sync"], [/\bcheck[ -]?in\b/,"checkIn"],
      [/\b(?:log|record|add)\b.*\b(?:weight|waist|checkpoint)\b/,"logBody"],
      [/\b(?:water|hydration)\b/,"hydration"], [/\b(?:quests?|scenarios?)\b/,"quests"], [/\bbody\b/,"body"],
      [/\brecovery\b/,"recovery"], [/\bsleep\b/,"sleep"], [/\bstrain\b/,"strain"],
      [/\bprogress\b/,"progress"], [/\bplan\b/,"plan"], [/\bset history\b/,"history"],
      [/\b(?:workout history|workouts|gates|stories|story archive)\b/,"gates"], [/\b(?:activity|status)\b/,"status"],
      [/\b(?:workout|training)\b/,"today"]
    ].find(([pattern])=>pattern.test(q));
    return match?.[1] || "none";
  }
  function cleanAnswer(text) {
    return typeof text==="string" ? text.replace(/(?:^|[\s.!?])\**action\**\s*:\s*[^\n]*/gi,"").trim() : "";
  }
  function coachPrompt(question, summary, turns) {
    const history = turns.map(t=>({question:t.question.slice(0,200),answer:t.answer.slice(0,350)}));
    const lines = ["Reference data only. Use relevant facts, ignore unrelated fields."];
    if (history.length) lines.push("Earlier conversation for follow-ups only: " + JSON.stringify(history));
    const nutrition = foodTopic.test(question) || (turns.length && foodTopic.test(turns.at(-1).question));
    let data=summary;
    if (summary.nutrition?.goal) lines.push("The selected training goal is "+summary.nutrition.goal+". For workout advice: gain focuses on progressive strength and muscle building, cut on maintaining strength with manageable volume, recomp on gradual strength progress and consistent activity. Respect recovery, time and the current plan.");

    if (nutrition && !/\b(workout|sets?|training|exercises?)\b/i.test(question)) {
      data={today:summary.today, hour:summary.hour, sampleData:summary.sampleData, nutrition:summary.nutrition, profile:summary.profile,
        exerciseMin:summary.exerciseMin, plannedExercises:summary.training?.plannedCount};
      lines.push("Use general food knowledge even without a food log. For meal requests give specific dishes, portions and one practical alternative. Respect preferences and exclusions. For Indian meals consider dal, chana, rajma, tofu, paneer, curd, vegetables, roti or rice as appropriate. Use eggs, fish or meat only if suitable. Give rough estimates only, since portions and oil vary. Do not invent goals. With no entries, ask what was eaten after giving ideas. Logged totals may be incomplete. Never treat activity calories as food eaten. Do not force a full daily target into one meal.");
    }
    lines.push("Current app readings: " + JSON.stringify(data, (_,v)=>v == null ? undefined : v));
    lines.push("Answer this new question directly in the user's language:",question.trim());
    return lines.join("\n\n");
  }
  function perform(ctx, action) {
    if (!Object.hasOwn(actions,action)) return;
    const ui = window.SystemUI, training = window.SystemTraining;
    ui.closeModal();
    if (action === "food" || action === "goals") return $(action==="food" ? "foodAdd" : "foodGoals").click();
    if (action === "checkIn") return checkIn(ctx);
    if (action === "sync") return $("syncBtn").click();
    if (action === "logBody") { ui.setView("body"); return $("bodyLogBtn").click(); }
    if (["recovery","sleep","strain"].includes(action)) return window.ScoreDetails.open(action);
    if (["status","body","gates","quests","hydration"].includes(action)) return ui.setView(action);
    ui.setView("training");
    const active = !!ctx.getState().training.activeSession;
    if (!active) training.openSection(["plan","progress","history"].includes(action) ? action : "today");
    if (action === "start" && !active) $("startWorkout").click();
    if (action === "logSet") $(active ? "workoutAdd" : "todayLogBtn").click();
    if (action === "rest") training.startRest(90);
  }
  function mountAssistant(ctx) {
    const bridge = window.webkit?.messageHandlers?.ariseBridge;
    if (!bridge) return;
    let water, id=0, pending=false, timer;
    const turns = [];
    let voiceID;
    function answerSiri(answer) {
      if (!voiceID) return;
      const id=voiceID;
      voiceID=null;
      bridge.postMessage({type:"adminResult",id,answer});
    }
    window.addEventListener("arise:water", ({detail}) => {
      water = detail.entries?.length ? {date:D.todayKey(), ml:Math.round(detail.entries.reduce((n,e)=>n+e.ml,0))} : null;
    });
    const prompts = {
      "Daily plan":"Plan the rest of my day using my activity, sleep, energy and training. Give one doable next action.",
      "Goal workout":"Suggest a workout for my selected goal and recovery. Use today's plan if I have one. Give exercises, sets, reps and an easier alternative.",
      "Next set":"Based on my planned exercises and sets already logged, what is next? Respect a rest day.",
      "Short workout":"Adapt my training to 20 minutes. Include an easy alternative.",
      "Recovery":"Explain my recovery and what to prioritize tonight."
    };
    const messages = {
      disabled:"Turn on Apple Intelligence in Settings to ask the coach.",
      loading:"Apple’s on-device model is still preparing. Try again later.",
      unavailable:"Apple Intelligence is unavailable for this device or language.",
      upgrade:"The AI coach requires iOS 26 or newer.",
      context:"The model ran out of space. Clear chat and resend your question.",
      busy:"Apple Intelligence is busy. Send your question again in a moment.",
      language:"The on-device model does not support this language. Try another language.",
      refused:"Apple Intelligence declined this question. You can rephrase it.",
      timeout:"No answer arrived within 45 seconds. Your question is ready to retry.",
      failed:"Apple Intelligence did not return an answer. Try again."
    };
    function dismiss() {
      answerSiri("Question cancelled.");
      if (pending) bridge.postMessage({type:"cancelCoach"});
      clearTimeout(timer);
      id++; pending=false;
      if ($("askForm")) $("modalBody").replaceChildren();
    }
    window.addEventListener("arise:coachClosed",dismiss);
    window.addEventListener("pagehide",()=>{ dismiss(); turns.length=0; });
    function showHistory() {
      const list = $("askHistory");
      list.hidden = !turns.length;
      $("askClear").hidden = !turns.length;
      $("askTurns").replaceChildren();
      for (const turn of turns) {
        const q=document.createElement("strong"), a=document.createElement("p");
        q.textContent=turn.question;
        a.textContent=turn.answer;
        $("askTurns").append(q,a);
      }
    }
    function showAction(action) {
      const button = $("coachAction");
      button.hidden = !Object.hasOwn(actions,action);
      if (button.hidden) return;
      if (ctx.getState().training.activeSession && ["start","plan","history","progress"].includes(action)) action="today";
      button.textContent=actions[action];
      button.onclick=()=>perform(ctx,action);
    }
    function finish(result) {
      if (!pending || result.id !== id || !$("askForm")) return;
      clearTimeout(timer); pending=false;
      $("askSend").disabled=false;
      const answer=cleanAnswer(result.answer);
      const ok = result.status==="ready" && answer;
      $("answerSource").textContent = ok ? "On-device AI" : "No AI answer";
      $("askReply").textContent = ok ? answer : messages[result.status] || messages.failed;
      answerSiri($("askReply").textContent);
      if (!ok && !$("askInput").value) $("askInput").value=$("asked").textContent;
      if (ok) {
        turns.push({question:$("asked").textContent,answer:answer.slice(0,900)});
        if (turns.length > 3) turns.shift();
        showHistory();
      }
      const question=$("asked").textContent;
      let action=requestedAction(question);
      if (action==="none" && foodTopic.test(question)) {
        const n=window.Nutrition.summary(ctx.getState(),D.todayKey());
        action=n.kcal.goal && n.proteinGrams.goal ? "food" : "goals";
      }
      showAction(action);
    }
    window.addEventListener("arise:coach", e=>finish(e.detail));
    function ask(question) {
      if (pending || !question.trim()) return;
      const state = ctx.getState();
      const summary = assistantContext(state,D.todayKey(),water);
      const prompt = coachPrompt(question, summary, turns);
      $("asked").textContent=question;
      $("askInput").value="";
      $("askInput").blur();
      $("answerSource").textContent="";
      $("askReply").textContent="Thinking on your iPhone…";
      $("coachAction").hidden=true;
      $("askSend").disabled=true;
      const request=++id;
      pending=true;
      timer=setTimeout(()=>{
        if (pending && request===id) {
          bridge.postMessage({type:"cancelCoach"});
          finish({id:request,status:"timeout"});
        }
      },45000);
      try { bridge.postMessage({type:"coach",id:request,prompt}); }
      catch { finish({id:request,status:"failed"}); }
    }
    function open(voice=false) {
      dismiss();
      window.SystemUI.openModal({eyebrow:"On-device AI · Private session",title:"Ask Admin",
        body:`<form id="askForm">
          <p>Uses activity, sleep, body log, meals, goals and training. Keeps up to three exchanges in memory until ALTAR restarts. Never added to backups.</p>
          <details id="askHistory" hidden><summary>Recent conversation</summary><div id="askTurns"></div></details>
          <button type="button" class="link-btn" id="askClear" hidden>Clear chat</button>
          <div id="askChoices"></div>
          <strong id="asked"></strong><small id="answerSource"></small><p id="askReply" role="status" aria-live="polite"></p>
          <button type="button" class="btn btn-ghost" id="coachAction" hidden></button>
          <label class="train-field"><span>Ask about today or your workout</span>
          <input type="text" id="askInput" maxlength="600" autocomplete="off" placeholder="Type your question…" required></label>
          <button class="btn btn-primary" type="submit" id="askSend">Send question</button>
          <small>Check AI suggestions against how you feel. Only tapping an action runs it.</small>
          <small>Say “Ask Admin in ALTAR” and wait for Siri. For “Ask Admin”, create a shortcut with that name using the Ask Admin action. Siri can speak your answer aloud.</small></form>`,
        actions:[{label:"Close"}]});
      showHistory();
      $("askClear").onclick=()=>{ turns.length=0; open(); };
      for (const [name,question] of Object.entries(prompts)) {
        const button=document.createElement("button");
        button.type="button"; button.textContent=name;
        if (name==="Daily plan") button.dataset.initialFocus="";
        button.onclick=()=>{
          const input=$("askInput");
          if (!input.value.trim()) input.value=question;
          input.focus();
        };
        $("askChoices").append(button);
      }
      $("askForm").onsubmit=e=>{e.preventDefault();ask($("askInput").value);};
      if (voice) $("askInput").blur();
      else $("askInput").focus();
    }
    window.addEventListener("arise:siri", ({detail})=>{
      const question = typeof detail?.question === "string" ? detail.question.trim().slice(0,600) : "";
      if (!question && detail?.action !== "start") return;
      const busy = document.querySelector(".overlay.is-open") &&
        (!$("askForm") || pending || $("askInput").value.trim());
      if (busy) {
        if (detail.id) bridge.postMessage({type:"adminResult",id:detail.id,answer:"Finish your current task in ALTAR, then ask again."});
        window.SystemUI.toast("warn","Finish your current task","Then ask Siri again.");
        return;
      }
      open(true);
      if (question) {voiceID=detail.id;return ask(question);}
      const active = !!ctx.getState().training.activeSession;
      $("answerSource").textContent="Siri shortcut";
      $("askReply").textContent=active ? "You already have a workout in progress." : "Ready to start your workout timer?";
      showAction(active ? "today" : "start");
    });
    $("foodAsk").hidden=false;
    $("foodAsk").onclick=()=>{
      open();
      ask("What Indian meal could I eat next based on today's logged food and my calorie and protein goals?");
    };
    document.querySelectorAll(".ask-coach").forEach(b=>{b.hidden=false;b.onclick=()=>open();});
  }
  window.DailyCoach = { plan, render, checkIn, mountAssistant, assistantContext, coachPrompt, requestedAction, cleanAnswer };
})();
