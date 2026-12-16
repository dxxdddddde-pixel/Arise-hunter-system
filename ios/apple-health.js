/* Included only in the signed iPhone dashboard. HealthKit never exposes
   per-category read authorization, so show the last actual import instead. */
(function () {
  "use strict";
  const bridge = window.webkit?.messageHandlers?.ariseBridge;
  const $ = (selector) => document.querySelector(selector);
  let ctx;
  let available = !!bridge;
  let syncing = false;
  let message = "";
  let error = "";
  let autoEnabled = true;
  let autoArchive = null;
  let lastAttempt = 0;
  let refreshTimer;

  function requestHealth(type, full) {
    const training = ctx.getState().training;
    const intervals = (training?.sessions || []).map(s => [s.startedAt, s.endedAt]);
    if (training?.activeSession) intervals.push([training.activeSession.startedAt, Date.now()]);
    bridge.postMessage({ type, full, intervals });
  }

  function refreshHealth() {
    if (!autoEnabled || !available || syncing || document.hidden || !status().lastSyncAt ||
        $("#modal").classList.contains("is-open") || Date.now() - lastAttempt < 60000) return;
    autoArchive = ctx.getState().lastImport;
    lastAttempt = Date.now();
    syncing = true;
    error = "";
    message = "Refreshing Apple Health…";
    ctx.render();
    requestHealth("autoHealth", autoArchive?.fullSyncDay !== SystemData.todayKey());
  }

  function status() {
    const state = ctx.getState();
    const lastSyncAt = state.lastImport?.filename === "healthkit-live" ? state.lastSync : null;
    return { apple: true, syncing, lastSyncAt, lastError: error };
  }

  function render() {
    const { lastSyncAt } = status();
    const label = !available ? "UNAVAILABLE" : syncing ? "READING" : error ? "CHECK ACCESS"
      : lastSyncAt ? "SYNCED" : "READY";
    $("#healthStatusText").textContent = label;
    $("#healthChipText").textContent = label;
    $("#healthChip").classList.toggle("is-live", !!lastSyncAt && !error);
    $("#healthLastSyncText").textContent = lastSyncAt ? SystemData.fmtDateTime(lastSyncAt) : "NEVER";
    $("#healthAuto").checked = autoEnabled;
    $("#healthNote").textContent = error || message ||
      "Read 180 days of trends plus baseline history. Allow heartbeat series for RMSSD and workout effort for training load. Optional backups include these records.";
    $("#healthLiveBtn").textContent = syncing ? "READING…" : lastSyncAt ? "SYNC APPLE HEALTH" : "CONNECT APPLE HEALTH";
    $("#emptySync").textContent = syncing ? "Connecting…" : "Connect Apple Health";
    for (const selector of ["#healthLiveBtn", "#syncBtn", "#emptySync"]) {
      $(selector).disabled = syncing || !available;
    }
  }

  function enableLiveSync() {
    if (syncing || !available) return;
    autoArchive = null;
    lastAttempt = Date.now();
    syncing = true;
    error = "";
    message = "Checking Apple Health access…";
    ctx.render();
    requestHealth("sync", true);
  }

  function mountDrive() {
    const panel = document.createElement("article");
    panel.className = "panel";
    panel.innerHTML = `<p class="eyebrow">AUTOMATIC BACKUP</p><h3>Google Drive</h3>
      <p class="cloud-note" aria-live="polite">Checking backup status…</p><div class="link-actions">
      <button class="btn btn-primary btn-sm" data-drive="connect">CONNECT GOOGLE</button>
      <button class="btn btn-primary btn-sm" data-drive="enable">ENABLE BACKUP</button>
      <button class="btn btn-ghost btn-sm" data-drive="pause">PAUSE</button>
      <button class="btn btn-ghost btn-sm" data-drive="save">BACK UP NOW</button>
      <button class="btn btn-ghost btn-sm" data-drive="restore">RESTORE LATEST</button>
      <button class="btn btn-ghost btn-sm" data-drive="disconnect">DISCONNECT</button></div>`;
    $(".health-panel").after(panel);
    const buttons = panel.querySelectorAll("button");
    const note = panel.querySelector(".cloud-note");
    let drive = {}, timer, pending = false;
    const send = (action) => {
      if (drive.busy || !drive.configured) return;
      const request = { type: "drive", action };
      if (action === "save") {
        if (!drive.enabled) return;
        const state = ctx.getState();
        request.data = JSON.stringify({ app: "ALTAR", version: state.version, exportedAt: new Date().toISOString(), state });
        pending = false;
      }
      drive.busy = true;
      buttons.forEach(b => b.disabled = true);
      bridge.postMessage(request);
    };
    function schedule() {
      if (!drive.enabled) return;
      pending = true;
      clearTimeout(timer);
      timer = setTimeout(() => send("save"), 5000);
    }
    buttons.forEach(b => {
      b.hidden = true;
      b.onclick = () => {
        const action = b.dataset.drive;
        if (action !== "enable") return send(action);
        SystemUI.openModal({
          title: "Enable automatic Drive backups?",
          body: `<p>While ALTAR is open, changes will save to a readable JSON file in your selected Google Drive account. This includes imported Apple Health records, body measurements, training and reader progress.</p>
            <p>Restore any previous backup first. You can pause uploads or disconnect at any time. Existing Drive files will remain.</p>`,
          actions: [{ label: "CANCEL" }, { label: "ENABLE BACKUP", kind: "primary", onClick: () => send("enable") }]
        });
      };
    });
    window.addEventListener("arise:drive", ({ detail }) => {
      const wasEnabled = drive.enabled;
      const { backup, ...status } = detail;
      drive = status;
      const visible = !drive.connected ? ["connect"] :
        ["restore", "disconnect", ...(drive.enabled ? ["pause", "save"] : ["enable"])];
      buttons.forEach(b => {
        b.hidden = !drive.configured || !visible.includes(b.dataset.drive);
        b.disabled = drive.busy;
      });
      note.textContent = !drive.configured ? "This build needs an iOS Google client ID." :
        (drive.message || (!drive.connected ? "Connect to restore or enable backups." :
          drive.enabled ? "Automatic backup on while ALTAR is open." : "Automatic backup off.")) +
        (drive.last ? " Last saved: " + new Date(drive.last).toLocaleString() : "");
      if (!drive.enabled) { clearTimeout(timer); pending = false; }
      else if (!wasEnabled || (pending && !drive.busy)) schedule();
      if (backup != null) ctx.importBackup(new File([backup], "ALTAR Backup.json", { type: "application/json" }));
    });
    window.addEventListener("arise:state-changed", schedule);
    window.addEventListener("online", schedule);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) schedule();
    });
  }

  function mountWater() {
    const icon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
      <path d="M12 2C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-13Z"/><path d="M8 15a4 4 0 0 0 4 4"/></svg>`;
    $('.nav-btn[data-view="link"]').insertAdjacentHTML("beforebegin",
      `<button class="nav-btn" data-view="hydration"><span class="nav-icon">${icon}</span>
      <span class="nav-text"><strong>Hydration</strong><small>Water intake</small></span><span class="nav-glow"></span></button>`);
    let busy = false;
    let total = null;
    let sharedTarget;
    function renderGoal() {
      const target = ctx.getState().goals.water;
      const progress = (total ?? 0) * 100 / target;
      $("#workoutWaterTotal").textContent = total == null ? "Apple Health" : `${total.toLocaleString()} / ${target.toLocaleString()} mL today`;
      $("#waterGoal").textContent = `${total == null ? "Target" : Math.floor(progress) + "% of"} ${target.toLocaleString()} mL`;
      $("#waterRemaining").textContent = total == null ? "Reading unavailable" : total >= target ? "Daily target reached" : `${(target - total).toLocaleString()} mL to go`;
      $("#waterOrbit").style.setProperty("--water", `${Math.min(100, progress)}%`);
      if (target !== sharedTarget) {
        sharedTarget = target;
        bridge?.postMessage({ type: "waterTarget", ml: target });
      }
    }
    renderGoal();
    window.addEventListener("arise:state-changed", renderGoal);
    $("#waterEditGoal").onclick = () => {
      const current = ctx.getState().goals.water;
      SystemUI.openModal({
        title: "Daily water target",
        body: `<label for="waterTarget">Daily target in milliliters</label>
          <input id="waterTarget" type="number" min="100" max="10000" step="1" inputmode="numeric" required value="${current}">
          <p>100–10,000 mL · 1 liter = 1,000 mL</p>`,
        actions: [{ label: "CANCEL" }, { label: "SAVE TARGET", kind: "primary", onClick: () => {
          const field = $("#waterTarget");
          if (!field.reportValidity()) return true;
          const state = ctx.getState();
          state.goals.water = field.valueAsNumber;
          if (!ctx.persist("water-target", "settings")) {
            state.goals.water = current;
            return true;
          }
          renderGoal();
        } }]
      });
    };
    const controls = disabled => document.querySelectorAll("#view-hydration button, #waterQuick button, #waterAmount")
      .forEach(b => b.disabled = disabled);
    const send = (action, ml, id) => {
      if (busy || !bridge) return;
      busy = true;
      $("#waterEntries").setAttribute("aria-busy", "true");
      controls(true);
      $("#waterMessage").textContent = action === "delete" ? "Deleting entry…" :
        action === "log" ? "Logging water…" : "Checking Apple Health…";
      bridge.postMessage({ type: "water", action, ml: ml || 0, id: id || "" });
    };
    $("#waterEnable").onclick = () => send("enable");
    $("#waterRefresh").onclick = () => send("read");
    document.querySelectorAll("[data-water]").forEach(b => b.onclick = () => send("log", Number(b.dataset.water)));
    $("#waterForm").onsubmit = e => {
      e.preventDefault();
      send("log", $("#waterAmount").valueAsNumber);
    };
    window.addEventListener("arise:waterRefresh", () => send("read"));
    // Keep one set of HealthKit controls, including any pending write, in the active view.
    window.addEventListener("arise:workoutFocus", ({ detail: focused }) => {
      $("#workoutWater").hidden = !focused;
      $(focused ? "#workoutWater" : ".water-panel").append($("#waterQuick"));
      if (focused) send("read");
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && ($("#view-hydration").classList.contains("is-active") || !$("#workoutWater").hidden)) send("read");
    });
    window.addEventListener("arise:water", ({ detail }) => {
      busy = false;
      $("#waterEntries").setAttribute("aria-busy", "false");
      controls(false);
      $("#waterEnable").hidden = detail.enabled;
      $("#waterControls").hidden = !detail.enabled;
      if (detail.deleted || detail.saved) SystemUI.haptic("success");
      if (detail.deleted) {
        SystemUI.toast("success", "ENTRY DELETED", "Removed from Apple Health.");
      } else if (detail.saved) {
        $("#waterAmount").value = "";
        SystemUI.toast("success", "WATER LOGGED", `${detail.saved} mL saved to Apple Health.`);
      }
      $("#waterMessage").textContent = detail.error || (detail.enabled ?
        "Choose a serving to log it in Apple Health." : "Allow Water read and write access in Health → Apps and Services → ALTAR.");
      if (!detail.entries) {
        $("#waterEntries").textContent = detail.error || "Refresh to see your water log.";
        total = null;
        $("#waterTotal").textContent = "—";
        renderGoal();
        return;
      }
      total = Math.round(detail.entries.reduce((sum, entry) => sum + entry.ml, 0));
      $("#waterTotal").textContent = detail.entries.length ? total.toLocaleString() : "—";
      renderGoal();
      const list = $("#waterEntries");
      list.textContent = detail.entries.length ? "" : "No readable water entries today.";
      for (const entry of detail.entries) {
        const row = document.createElement("div");
        const amount = document.createElement("strong");
        const time = new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        row.textContent = time;
        amount.textContent = `${Math.round(entry.ml)} mL`;
        row.append(amount);
        if (entry.canDelete && entry.id) {
          const remove = document.createElement("button");
          remove.className = "btn btn-danger btn-sm";
          remove.textContent = "DELETE";
          remove.setAttribute("aria-label", `Delete ${amount.textContent} at ${time}`);
          remove.onclick = () => SystemUI.openModal({
            title: "Delete water entry?",
            body: `<p>Remove <strong>${amount.textContent}</strong> logged at ${time} from Apple Health? This cannot be undone.</p>`,
            actions: [{ label: "CANCEL" }, { label: "DELETE", kind: "danger",
              onClick: () => send("delete", 0, entry.id) }]
          });
          row.append(remove);
        }
        list.append(row);
      }
    });
  }

  function mountWidgetLinks() {
    let pendingScore;
    function showScore() {
      if (!pendingScore || syncing) return;
      const card = pendingScore;
      pendingScore = null;
      if (SystemUI.getView() === "status" && !$(".overlay.is-open")) SystemUI.openScore(ctx.getState(), card);
    }
    window.addEventListener("arise:widget", ({ detail }) => {
      const route = detail.route;
      if (!["status", "strain", "sleep", "recovery", "hydration", "quests"].includes(route)) return;
      if ($("#modal.is-open .score-detail")) SystemUI.closeModal();
      if ($(".overlay.is-open")) return;
      pendingScore = $(`.score-card[data-score="${route}"]`);
      SystemUI.setView(pendingScore ? "status" : route);
      // On cold launch, wait for the first automatic import before showing a breakdown.
      showScore();
    });
    window.addEventListener("arise:snapshot", showScore);
    window.addEventListener("arise:status", ({ detail }) => { if (detail.failed) showScore(); });
  }

  function mount(context) {
    ctx = context;
    window.addEventListener("arise:saveFailed", () => SystemUI.toast("error", "Device save failed",
      "Keep ALTAR open. Unlock your iPhone and check available storage before trying again."));
    mountWater();
    mountDrive();
    $(".health-panel").hidden = false;
    window.addEventListener("arise:backup", ({ detail }) => {
      if (detail === "saved") SystemUI.toast("success", "BACKUP SAVED", "Check that the file has finished uploading in Drive before deleting ALTAR.");
      if (detail === "failed") SystemUI.toast("error", "EXPORT FAILED", "Try saving again from Data Link.");
    });
    $("#healthLiveBtn").addEventListener("click", enableLiveSync);
    $("#healthAuto").onchange = e => {
      autoEnabled = e.target.checked;
      bridge.postMessage({ type: "autoHealthPreference", enabled: autoEnabled });
      if (autoEnabled) { lastAttempt = 0; refreshHealth(); }
    };
    window.addEventListener("arise:active", refreshHealth);
    document.addEventListener("visibilitychange", refreshHealth);
    setInterval(refreshHealth, 15 * 60 * 1000);
    window.addEventListener("arise:measurementsChanged", () => {
      if (!autoEnabled || !status().lastSyncAt) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refreshHealth, Math.max(3000, lastAttempt + 61000 - Date.now()));
    });
    $(".note-panel p:last-child").textContent =
      "After the first sync, Auto Sync refreshes on launch, on return and every 15 minutes while open. Change access in Health → profile → Apps and Services → ALTAR.";
    window.addEventListener("arise:status", ({ detail }) => {
      if (typeof detail.autoEnabled === "boolean") autoEnabled = detail.autoEnabled;
      available = detail.available;
      syncing = detail.syncing;
      error = !available ? "Apple Health is unavailable on this device." : detail.failed ? detail.message : "";
      message = detail.message;
      if (detail.failed) autoArchive = null;
      ctx.render();
      if (detail.initial) refreshHealth();
    });
    window.addEventListener("arise:snapshot", ({ detail }) => {
      syncing = false;
      message = "";
      const automatic = !!autoArchive;
      const mayApply = autoEnabled && autoArchive === ctx.getState().lastImport && !$("#modal").classList.contains("is-open");
      autoArchive = null;
      if (automatic && !mayApply) { ctx.render(); return; }
      if (!Object.keys(detail.days).length && !detail.workouts.length) {
        error = "No readable records in this sync window. Check Health → profile → Apps and Services → ALTAR, then sync again.";
        ctx.render();
        return;
      }
      error = "";
      if (!ctx.applySnapshot(detail, automatic)) {
        if (automatic) message = "Automatic refresh skipped an incomplete archive. Sync manually to review it.";
        ctx.render();
      }
    });
    mountWidgetLinks();
    if (bridge) bridge.postMessage({ type: "ready" });
    else error = "Open the iPhone app to connect Apple Health.";
  }

  function saveNative(data, state) {
    const date = SystemData.todayKey(), values = {}, bands = {};
    if (state.lastImport?.filename !== "demo-archive.json") {
      for (const name of ["Strain", "Recovery", "Sleep"]) {
        const id = name.toLowerCase(), value = HealthModel.value(state, date, id);
        if (value == null) continue;
        values[name] = Math.round(value);
        bands[name] = SystemData.scoreBand(id, value);
      }
    }
    const quests = SystemData.questSummary(state, date);
    bridge?.postMessage({ type: "state", data, scores: { date, values, bands, quests } });
  }

  function exportBackup(data) {
    bridge.postMessage({ type: "exportBackup", data });
  }

  window.SystemHealth = { apple: true, mount, enableLiveSync, status, render, saveNative, exportBackup };
})();
