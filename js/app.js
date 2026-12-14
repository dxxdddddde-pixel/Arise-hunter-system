/* =========================================================
   ARISE // application controller
   ========================================================= */
(function () {
  "use strict";

  const D = window.SystemData;
  const UI = window.SystemUI;
  const T = window.SystemTraining;
  const B = window.SystemBody;
  const C = window.SystemCloud;
  const H = window.SystemHealth;
  const $ = (sel) => document.querySelector(sel);
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  let state = D.loadState();
  let busy = false;
  let audioCtx = null;

  const VIEWS = ["status", "gates", "quests", "training", "body", "army", "link"];
  if (H?.apple) VIEWS.push("hydration");

  /* ---------------------------------------------------------
     audio
     --------------------------------------------------------- */
  function ensureAudio() {
    if (!state.sound) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { audioCtx = new AC(); } catch (err) { return null; }
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function tone(freq, when, dur, type, gain) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const t0 = ctx.currentTime + (when || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.025, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  const sfx = {
    tick() { if (state.sound) tone(880, 0, 0.035, "triangle", 0.009); },
    confirm() { if (state.sound) { tone(660, 0, 0.07, "sine", 0.03); tone(990, 0.06, 0.12, "sine", 0.025); } },
    claim() { if (state.sound) { tone(523, 0, 0.1, "triangle", 0.025); tone(784, 0.08, 0.16, "triangle", 0.025); } },
    error() { if (state.sound) { tone(180, 0, 0.18, "sawtooth", 0.02); tone(140, 0.12, 0.22, "sawtooth", 0.018); } },
    fanfare() {
      if (!state.sound) return;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.13, 0.55, "triangle", 0.024));
      tone(261.63, 0, 0.8, "sine", 0.02);
    }
  };

  /* ---------------------------------------------------------
     persistence + level up
     --------------------------------------------------------- */
  function persist(source, section) {
    const priorStamp = state.sync?.sections?.[section];
    if (section && state.sync && typeof state.sync === "object") {
      state.sync.sections[section] = Date.now();
    }
    const ok = D.saveState(state);
    if (!ok) {
      if (section && state.sync?.sections) state.sync.sections[section] = priorStamp;
      UI.toast("error", "Changes not saved", "Check available storage and try again.");
    } else {
      window.dispatchEvent(new CustomEvent("arise:state-changed", {
        detail: { source: source || "local", section: section || "", at: Date.now() }
      }));
    }
    return ok;
  }

  function commit(section) {
    const ok = persist("local", section);
    if (!ok) state = D.rollback();
    UI.render(state);
    return ok;
  }

  function applyLiveSnapshot(snapshot, automatic = false) {
    let result;
    try {
      result = D.buildLiveResult(snapshot);
    } catch (err) {
      console.error("ARISE live snapshot failed", err);
      if (!automatic) UI.toast("error", "SNAPSHOT FAILED", err && err.message ? err.message : "Apple Health returned an unreadable snapshot.");
      return false;
    }
    if (!Object.keys(result.days).length && !result.workouts.length) {
      if (!automatic) UI.toast("warn", "NO NEW DATA", "Apple Health has no records for the requested window yet.");
      return false;
    }
    if (automatic) {
      if (state.lastImport?.filename !== "healthkit-live" || result.meta.filename !== "healthkit-live") return false;
      // Missing read access can look like an empty category. Never silently replace a
      // richer archive with a partial one, or interrupt a backup/restore prompt.
      const cutoff = result.meta.windowStart || D.keyAdd(D.todayKey(), -267);
      const byID = new Map(result.workouts.map(w => [w.id, w]));
      // A successful read can still hide a revoked category. Review before discarding
      // previously observed inputs, including linked effort. Awake time is a snapshot.
      if (Object.entries(state.days).some(([date, day]) => date >= cutoff &&
          Object.keys(day.measurements || {}).some(k => k !== "awake_hours" && result.days[date]?.measurements?.[k] == null)) ||
          state.workouts.some(w => w.date >= cutoff && ["rpe", "peak", "after", "pulseSeconds"].some(
            k => w[k] != null && byID.get(w.id)?.[k] == null))) return false;
      if (Object.keys(state.days).some(key => key >= cutoff && !result.days[key]) ||
          state.workouts.filter(w => w.date >= cutoff).length > result.workouts.length ||
          (state.lastImport.metrics || []).some(m => !(result.meta.metrics || []).includes(m) &&
            Object.keys(state.days).some(k => k >= cutoff && state.days[k][m] > 0))) return false;
      const previous = state;
      state = D.applyImport(state, result);
      if (!persist("health-auto-sync", "health")) {
        state = previous;
        return false;
      }
      UI.render(state);
      return true;
    }
    if (Object.keys(state.days).length > 0) {
      askReplace(result, (incoming) => commitResult(incoming, false, true));
      return false;
    }
    return commitResult(result, false, true);
  }

  function levelUpIfNeeded(before, sourceText, quiet) {
    const info = D.levelInfo(D.totalXp(state));
    if (info.level <= before) return false;
    const newShadows = D.SHADOWS.filter((s) => s.level > before && s.level <= info.level);
    if (quiet) {
      UI.addLog(state, "good", "Level up — LV. " + info.level + " " + info.rank.name + " reached" + (sourceText ? " via " + sourceText : "") + ".");
      return true;
    }
    setTimeout(() => {
      UI.showLevelUp(info, newShadows);
      sfx.fanfare();
    }, 520);
    UI.addLog(state, "good", "Level up — LV. " + info.level + " " + info.rank.name + " reached" + (sourceText ? " via " + sourceText : "") + ".");
    return true;
  }

  /* ---------------------------------------------------------
     import pipeline
     --------------------------------------------------------- */
  function summarize(result) {
    const m = result.meta;
    const range = m.rangeStart
      ? D.fmtShort(m.rangeStart) + (m.rangeEnd && m.rangeEnd !== m.rangeStart ? " – " + D.fmtFull(m.rangeEnd) : " " + D.fmtFull(m.rangeStart).split(" ").pop())
      : "unknown range";
    return { range, text: `${m.days} ${m.days === 1 ? "day" : "days"} · ${m.workouts} ${m.workouts === 1 ? "gate" : "gates"} · ${range}` };
  }

  function askReplace(result, onConfirm) {
    const oldDays = Object.keys(state.days).length;
    const oldGates = (state.workouts || []).length;
    const summary = summarize(result);
    const confirm = typeof onConfirm === "function" ? onConfirm : (incoming) => commitResult(incoming, false);
    UI.openModal({
      title: "Replace Active Archive?",
      body: `<p>An existing archive holds <strong>${oldDays} days</strong> and <strong>${oldGates} gates</strong>.</p>
             <p>The incoming archive <strong>${UI.escape(result.meta.source || "health archive")}</strong> contains <strong>${UI.escape(summary.text)}</strong>.</p>
             <p>Importing will overwrite movement, sleep and workout history. Your hunter identity, claimed quest XP and preferences are preserved.</p>`,
      actions: [
        { label: "CANCEL" },
        { label: "REPLACE ARCHIVE", kind: "primary", onClick: () => { confirm(result); } }
      ]
    });
  }

  function commitResult(result, demo, live) {
    const before = D.levelInfo(D.totalXp(state)).level;
    const previous = state;
    state = D.applyImport(state, result);
    if (!persist("health-sync", "health")) {
      state = previous;
      UI.render(state);
      return false;
    }
    UI.render(state);
    UI.setView("status");
    const summary = summarize(result);
    const source = String(result.meta.source || "Health archive");
    const label = demo ? "SIMULATION LOADED" : live ? source.toUpperCase() + " SYNCED" : "ARCHIVE SYNCED";
    UI.toast("success", label, summary.text + (demo ? " · demo data" : ""));
    UI.addLog(
      state,
      "good",
      (demo ? "Demo archive loaded" : source + " synced") +
        ": " + result.meta.days + " days, " + result.meta.workouts + " gates, " + result.meta.records + " records."
    );
    sfx.confirm();
    levelUpIfNeeded(before, demo ? "simulation" : source);
    return true;
  }

  async function runDemo() {
    if (busy) return;
    busy = true;
    UI.working(true, "SIMULATING HEALTH ARCHIVE");
    await delay(160);
    try {
      const result = D.generateDemo();
      UI.working(false);
      commitResult(result, true);
    } catch (err) {
      console.error("ARISE demo failed", err);
      UI.working(false);
      sfx.error();
      UI.toast("error", "SIMULATION FAILED", err.message || "Could not generate the demo archive.");
    } finally {
      busy = false;
    }
  }

  function startDemo() {
    if (Object.keys(state.days).length > 0) {
      UI.openModal({
        title: "Load Simulated Archive?",
        body: `<p>This loads 40 days of realistic health data so you can preview the full interface.</p>
               <p>Your current archive will be <strong>replaced</strong>. Identity and quest bonuses are preserved.</p>`,
        actions: [
          { label: "CANCEL" },
          { label: "LOAD DEMO", kind: "primary", onClick: () => runDemo() }
        ]
      });
      return;
    }
    runDemo();
  }

  /* ---------------------------------------------------------
     quests
     --------------------------------------------------------- */
  function claimQuests(type, id) {
    const dash = D.computeDashboard(state);
    const ready = [...dash.quests.daily, ...dash.quests.weekly].filter(q =>
      q.complete && !q.claimed && (!type || (q.type === type && q.id === id)));
    if (!ready.length) return;
    const before = D.levelInfo(D.totalXp(state)).level;
    const xp = ready.reduce((sum, q) => sum + q.xp, 0);
    const oldXp = state.bonusXp || 0;
    for (const q of ready) state.claimed[D.questKey(q)] = true;
    state.bonusXp = oldXp + xp;
    if (!persist("local", "claimed")) {
      state.bonusXp = oldXp;
      for (const q of ready) delete state.claimed[D.questKey(q)];
      return;
    }
    UI.render(state);
    const title = ready.length === 1 ? ready[0].title : ready.length + " quests";
    UI.toast("success", `+${xp} XP`, title + " claimed");
    UI.haptic("success");
    UI.addLog(state, "good", `${title} claimed (+${xp} XP).`);
    sfx.claim();
    levelUpIfNeeded(before, "quest clearance");
  }

  /* ---------------------------------------------------------
     identity / purge / backup
     --------------------------------------------------------- */
  function editName() {
    UI.openModal({
      title: "Edit Hunter Identifier",
      body: `<p>The System will address you by this designation.</p>
             <input class="modal-input" id="nameInput" maxlength="22" value="${UI.escape(state.hunter.name || "")}" aria-label="Hunter name" />`,
      actions: [
        { label: "CANCEL" },
        {
          label: "SAVE IDENTIFIER",
          kind: "primary",
          onClick: (overlay) => {
            const input = overlay.querySelector("#nameInput");
            const value = (input && input.value ? input.value : "").trim().toUpperCase();
            if (!value) {
              UI.toast("warn", "INVALID IDENTIFIER", "The System requires a name.");
              return true;
            }
            state.hunter.name = value.slice(0, 22);
            if (!commit("settings")) return true;
            UI.toast("success", "IDENTITY UPDATED", "The System will now address you as " + state.hunter.name + ".");
            UI.addLog(state, "good", "Hunter identifier updated to " + state.hunter.name + ".");
            sfx.confirm();
          }
        }
      ]
    });

    setTimeout(() => {
      const input = $("#nameInput");
      if (!input) return;
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const btn = $("#modalActions .btn-primary");
          if (btn) btn.click();
        }
      });
    }, 80);
  }

  function purgeData() {
    const days = Object.keys(state.days).length;
    UI.openModal({
      title: "Purge Hunter Archive?",
      body: `<p>This deletes <strong>${days} days</strong> of metrics and <strong>${(state.workouts || []).length} gates</strong>, along with score settings, references, quest claims and local history.</p>
             <p>Your identifier, audio preference, Training Grounds protocol, Body Log records and link settings are retained. This cannot be undone — export a backup first if you need one.</p>`,
      actions: [
        { label: "CANCEL" },
        {
          label: "PURGE ARCHIVE",
          kind: "danger",
          onClick: () => {
            state.sync.sections.scoring = Date.now();
            state = { ...state, days: {}, workouts: [], scoring: {}, lastSync: null, lastImport: null,
              claimed: {}, bonusXp: 0, logs: [] };
            if (!commit("health")) return true;
            UI.setView("status");
            UI.toast("warn", "ARCHIVE PURGED", "The status window has been reset. Awaiting a new sync.");
            UI.addLog(state, "bad", "Hunter archive purged by operator.");
            sfx.error();
          }
        }
      ]
    });
  }

  function exportBackup() {
    if (H?.exportBackup) {
      UI.openModal({
        title: "Save Hunter Backup?",
        body: `<p>This JSON file includes your progress, training, body records and imported Apple Health data. Anyone with access to the file can read it.</p>
               <p>Choose a private folder in Google Drive or save on this iPhone.</p>`,
        actions: [
          { label: "CANCEL" },
          { label: "CHOOSE FOLDER", kind: "primary", onClick: () => {
            H.exportBackup(JSON.stringify({ app: "ARISE", version: state.version, exportedAt: new Date().toISOString(), state }));
          } }
        ]
      });
      return;
    }
    try {
      const payload = { app: "ARISE", version: state.version, exportedAt: new Date().toISOString(), state };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "arise-hunter-backup-" + D.todayKey() + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      UI.toast("success", "BACKUP CREATED", "Your hunter archive was exported as JSON.");
      UI.addLog(state, "good", "Hunter backup exported.");
    } catch (err) {
      UI.toast("error", "EXPORT FAILED", "The browser blocked the download.");
    }
  }

  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => UI.toast("error", "READ FAILED", "The System could not open that backup file.");
    reader.onload = () => {
      let next;
      try {
        const payload = JSON.parse(String(reader.result || ""));
        next = payload && typeof payload === "object" && payload.state ? payload.state : payload;
      } catch (err) {
        UI.toast("error", "INVALID BACKUP", "This is not a valid ARISE JSON backup.");
        return;
      }
      const record = value => !!value && typeof value === "object" && !Array.isArray(value);
      const records = list => Array.isArray(list) && list.every(record);
      if (!record(next) || ![next.days, next.training, next.body, next.strength].some(record) ||
          (next.days != null && (!record(next.days) || !Object.entries(next.days)
            .every(([key, day]) => /^\d{4}-\d\d-\d\d$/.test(key) && record(day)))) ||
          [next.workouts, next.logs, next.training?.logs, next.training?.weeks, next.training?.sessions, next.body?.entries, next.strength?.entries]
            .some(list => list != null && !records(list)) ||
          (next.lastImport?.metrics != null && !Array.isArray(next.lastImport.metrics)) ||
          (next.scoring != null && (!record(next.scoring) ||
            [next.scoring.rest, next.scoring.references, next.scoring.efforts].some(v => v != null && !record(v))))) {
        UI.toast("error", "INVALID BACKUP", "No ARISE archive was found in that file.");
        return;
      }
      const restored = D.normalizeState(next);
      try {
        T?.ensure(restored);
        B?.syncFromLogs(restored);
        D.computeDashboard(restored);
      } catch {
        UI.toast("error", "Invalid backup", "The saved records could not be read. Choose a different backup.");
        return;
      }
      const dayCount = Object.keys(restored.days).length;
      UI.openModal({
        title: "Restore Hunter Archive?",
        body: `<p>This replaces the current archive with <strong>${dayCount} days</strong> of metrics,
               training progress and Body Log records from the backup.</p>
               <p>Your current local data will be overwritten. Export a backup first if you need to keep it.</p>`,
        actions: [
          { label: "CANCEL" },
          {
            label: "RESTORE ARCHIVE",
            kind: "danger",
            onClick: () => {
              const previous = state;
              state = restored;
              if (!persist("local", "health")) {
                state = previous;
                return;
              }
              UI.render(state);
              UI.setView("status");
              UI.toast("success", "ARCHIVE RESTORED", dayCount + " days recovered from the backup.");
              UI.addLog(state, "good", "Hunter archive restored from JSON backup: " + dayCount + " days.");
              sfx.confirm();
            }
          }
        ]
      });
    };
    reader.readAsText(file);
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const secure = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
    if (!secure) return;
    navigator.serviceWorker.register("./sw.js", { scope: "./" })
      .catch((err) => console.info("ARISE: offline cache unavailable", err));
  }

  /* ---------------------------------------------------------
     events
     --------------------------------------------------------- */
  function bindEvents() {
    // Safari can ignore viewport scale limits. Leave single-finger taps and scrolling alone.
    document.addEventListener("gesturestart", event => event.preventDefault(), { passive: false });

    $("#appearance").onclick = () => {
      const previous = state.appearance;
      state.appearance = previous === "light" ? "dark" : "light";
      if (!persist("appearance", "settings")) state.appearance = previous;
      UI.applyAppearance(state);
      UI.haptic();
    };
    $("#claimAll").onclick = () => claimQuests();
    $("#editDock").onclick = () => UI.editDock(state.dock, tabs => {
      const previous = state.dock;
      state.dock = tabs;
      if (!persist("dock", "settings")) {
        state.dock = previous;
        return false;
      }
      UI.render(state);
      UI.haptic("success");
      return true;
    });
    // Let the sheet follow a downward swipe from its handle without stealing list scrolls.
    const sheet = $("#mobileSheet");
    let dragStart = null;
    sheet.addEventListener("pointerdown", e => {
      if (!e.isPrimary || e.target.closest("button, .sheet-links") || e.button !== 0) return;
      dragStart = e.clientY;
      sheet.setPointerCapture(e.pointerId);
    });
    sheet.addEventListener("pointermove", e => {
      if (dragStart == null || !sheet.hasPointerCapture(e.pointerId)) return;
      sheet.style.transition = "none";
      sheet.style.transform = `translateY(${Math.max(0, e.clientY - dragStart)}px)`;
    });
    sheet.addEventListener("lostpointercapture", e => {
      if (dragStart == null || !e.isPrimary) return;
      sheet.style.removeProperty("transition");
      sheet.style.removeProperty("transform");
      if (e.clientY - dragStart > 60) UI.closeMobileSheet();
      dragStart = null;
    });

    document.addEventListener("click", (e) => {
      const score = e.target.closest(".score-card");
      if (score) {
        UI.openScore(state, score);
        UI.haptic();
        sfx.tick();
        return;
      }
      if (e.target.closest("#mobileMore")) {
        UI.haptic();
        UI.toggleMobileSheet();
        sfx.tick();
        return;
      }
      if (e.target.closest("#mobileSheetClose") || e.target.closest("#mobileSheetScrim")) {
        UI.closeMobileSheet();
        return;
      }

      const viewBtn = e.target.closest("[data-view]");
      if (viewBtn && VIEWS.indexOf(viewBtn.dataset.view) !== -1) {
        if (viewBtn.id === "allGates") {
          $("#gateSearch").value = "";
          $("#gateSort").value = "new";
          UI.setGateFilter("all");
        }
        if (UI.getView() !== viewBtn.dataset.view) UI.haptic();
        UI.setView(viewBtn.dataset.view, viewBtn.matches(".dock-btn, .sheet-link"));
        sfx.tick();
        return;
      }

      const claim = e.target.closest("[data-claim]");
      if (claim) {
        e.preventDefault();
        const parts = claim.dataset.claim.split(":");
        claimQuests(parts[0], parts[1]);
        return;
      }

      const btn = e.target.closest("button");
      if (btn) sfx.tick();
    });

    $("#backupInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (file) importBackup(file);
    });

    function startLiveSync() {
      UI.setView("link");
      if (H) H.enableLiveSync();
      else $("#appleHealthGuide").open = true;
    }

    $("#syncBtn").addEventListener("click", startLiveSync);

    $("#demoBtn").addEventListener("click", startDemo);
    $("#emptyDemo").addEventListener("click", startDemo);
    $("#emptySync").addEventListener("click", H ? startLiveSync : () => $("#backupInput").click());

    $("#gateFilters").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-filter]");
      if (!btn) return;
      UI.setGateFilter(btn.dataset.filter);
    });
    $("#gateSearch").oninput = $("#gateSort").onchange = () => UI.setGateFilter();
    $("#armyFilters").onclick = event => {
      const button = event.target.closest("[data-army]");
      if (button) UI.filterArmy(button.dataset.army);
    };

    $("#soundToggle").addEventListener("click", () => {
      state.sound = !state.sound;
      if (!persist("local", "settings")) { state.sound = !state.sound; return; }
      UI.applyAppearance(state);
      if (state.sound) sfx.confirm();
      UI.toast(state.sound ? "success" : "warn", "AUDIO " + (state.sound ? "ENABLED" : "MUTED"), state.sound ? "System feedback online." : "System feedback silenced.");
      UI.addLog(state, "", "System audio " + (state.sound ? "enabled" : "muted") + ".");
    });

    $("#editName").addEventListener("click", editName);
    $("#clearData").addEventListener("click", purgeData);
    $("#exportData")?.addEventListener("click", exportBackup);
    $("#importBackup")?.addEventListener("click", () => $("#backupInput").click());

    $("#luClose").addEventListener("click", () => {
      UI.hideLevelUp();
      sfx.tick();
    });

    $("#modalClose").addEventListener("click", () => UI.closeModal());
    $("#modal").addEventListener("click", (e) => {
      if (e.target.id === "modal") UI.closeModal();
    });

    document.addEventListener("keydown", (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement ? document.activeElement.tagName : "");
      if (e.key === "Escape") {
        if ($("#levelup").classList.contains("is-open")) UI.hideLevelUp();
        else if ($("#modal").classList.contains("is-open")) UI.closeModal();
        else if ($("#mobileSheet").classList.contains("is-open")) UI.closeMobileSheet();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || $(".overlay.is-open, .mobile-sheet.is-open")) return;
      if (/^[1-9]$/.test(e.key) && Number(e.key) <= VIEWS.length) {
        UI.setView(VIEWS[Number(e.key) - 1]);
        sfx.tick();
      }
    });

    window.addEventListener("hashchange", () => {
      const view = (location.hash || "").replace(/^#/, "");
      if (VIEWS.indexOf(view) !== -1) UI.setView(view);
    });

    matchMedia("(min-width: 981px)").addEventListener("change", e => {
      if (e.matches) UI.closeMobileSheet();
    });
  }

  /* ---------------------------------------------------------
     init
     --------------------------------------------------------- */
  function seedLog() {
    if (!Array.isArray(state.logs)) state.logs = [];
    if (state.logs.length) return;
    const hasData = Object.keys(state.days).length > 0;
    state.logs = [{
      at: new Date().toISOString(),
      type: hasData ? "good" : "",
      msg: hasData ? "Archive restored. Status window recalculated." : "System online. Awaiting a biometric archive."
    }];
    D.saveState(state);
  }

  function init() {
    if (window.ariseReadFailed) {
      document.body.innerHTML = `<main class="panel" role="alert"><h1>Archive unavailable</h1>
        <p class="panel-note">Your saved data could not be opened. Check available storage and reopen ARISE.</p>
        <button class="btn btn-primary">Try again</button></main>`;
      $("button").onclick = () => location.reload();
      return;
    }
    seedLog();
    const moduleContext = {
      getState: () => state,
      setState: (next) => { state = next; },
      commit,
      persist: (source, section) => persist(source, section),
      render: () => UI.render(state),
      applySnapshot: applyLiveSnapshot,
      importBackup,
      sfx: () => sfx.confirm()
    };
    if (T) T.mount(moduleContext);
    window.ScoreDetails.mount(moduleContext);
    if (B) B.mount(moduleContext);
    if (C) C.mount(moduleContext);
    if (H) H.mount(moduleContext);
    UI.render(state);
    persist();
    bindEvents();

    const hash = (location.hash || "").replace(/^#/, "");
    if (state.training?.activeSession) UI.setView("training");
    else if (VIEWS.indexOf(hash) !== -1) UI.setView(hash);
    else document.body.dataset.screen = "status";

    let date = D.todayKey();
    const refreshDate = () => {
      if (document.hidden) return;
      if (date === D.todayKey()) return UI.renderClock();
      date = D.todayKey();
      UI.render(state);
      if (UI.getView() === "hydration" || document.body.classList.contains("in-workout")) window.dispatchEvent(new Event("arise:waterRefresh"));
    };
    document.addEventListener("visibilitychange", refreshDate);
    setInterval(refreshDate, 30000);
    registerServiceWorker();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
