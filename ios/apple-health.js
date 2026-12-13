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

  function refreshHealth() {
    if (!autoEnabled || !available || syncing || document.hidden || !status().lastSyncAt ||
        $("#modal").classList.contains("is-open") || Date.now() - lastAttempt < 60000) return;
    autoArchive = ctx.getState().lastImport;
    lastAttempt = Date.now();
    syncing = true;
    error = "";
    message = "Refreshing Apple Health…";
    ctx.render();
    bridge.postMessage({ type: "autoHealth" });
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
      "Read up to 40 days of activity, workouts, sleep and vitals from Apple Health. Optional backups include imported records.";
    $("#healthLiveBtn").textContent = syncing ? "READING…" : lastSyncAt ? "SYNC APPLE HEALTH" : "CONNECT APPLE HEALTH";
    $("#emptySync").textContent = "CONNECT APPLE HEALTH";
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
    bridge.postMessage({ type: "sync" });
  }

  function mountDrive() {
    const panel = document.createElement("article");
    panel.className = "panel";
    panel.innerHTML = `<p class="eyebrow">AUTOMATIC BACKUP</p><h3>Google Drive</h3>
      <p class="cloud-note" aria-live="polite"></p><div class="link-actions">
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
        request.data = JSON.stringify({ app: "ARISE", version: state.version, exportedAt: new Date().toISOString(), state });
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
          body: `<p>While ARISE is open, changes will save to a readable JSON file in your selected Google Drive account. This includes imported Apple Health records, body measurements, training and hunter progress.</p>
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
          drive.enabled ? "Automatic backup on while ARISE is open." : "Automatic backup off.")) +
        (drive.last ? " Last saved: " + new Date(drive.last).toLocaleString() : "");
      if (!drive.enabled) { clearTimeout(timer); pending = false; }
      else if (!wasEnabled || (pending && !drive.busy)) schedule();
      if (backup != null) ctx.importBackup(new File([backup], "ARISE Backup.json", { type: "application/json" }));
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
    let total = 0;
    let sharedTarget;
    function renderGoal() {
      const target = ctx.getState().goals.water;
      const progress = total * 100 / target;
      $("#waterGoal").textContent = `${Math.round(progress)}%  ·  DAILY TARGET ${target.toLocaleString()} mL`;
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
    const controls = disabled => document.querySelectorAll("#view-hydration button, #waterAmount")
      .forEach(b => b.disabled = disabled);
    const send = (action, ml, id) => {
      if (busy || !bridge) return;
      busy = true;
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
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && $("#view-hydration").classList.contains("is-active")) send("read");
    });
    window.addEventListener("arise:water", ({ detail }) => {
      busy = false;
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
        "Choose a serving to log it in Apple Health." : "Allow Water read and write access in Health → Apps and Services → ARISE.");
      if (!detail.entries) return;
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

  function mountNutrition() {
    $('.nav-btn[data-view="link"]').insertAdjacentHTML("beforebegin",
      `<button class="nav-btn" data-view="nutrition"><span class="nav-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <path d="M4 3v5a3 3 0 0 0 6 0V3M7 3v18m12 0V3c-4 2-5 7-5 10h5"/>
        </svg></span><span class="nav-text"><strong>Nutrition</strong><small>Calories and macros</small></span></button>`);
    const button = $("#nutritionRefresh");
    const note = $("#nutritionNote");
    function refresh() {
      if (!bridge || button.disabled || SystemUI.getView() !== "nutrition") return;
      button.disabled = true;
      note.textContent = "Reading Apple Health…";
      bridge.postMessage({ type: "nutrition" });
    }
    button.onclick = refresh;
    window.addEventListener("arise:nutritionRefresh", refresh);
    window.addEventListener("arise:active", refresh);
    window.addEventListener("arise:nutrition", ({ detail }) => {
      button.disabled = false;
      const { shares } = detail;
      const split = shares?.length === 3 && shares.every(Number.isFinite);
      const amount = n => Number.isFinite(n) ? Math.round(n).toLocaleString() : "—";
      $("#foodTotal").textContent = amount(detail.Food);
      $("#foodDate").textContent = SystemData.fmtFull(SystemData.todayKey());
      const ring = $("#foodRing");
      ring.classList.toggle("has-split", split);
      if (split) {
        ring.style.setProperty("--protein", `${100 * shares[0]}%`);
        ring.style.setProperty("--carbs", `${100 * (shares[0] + shares[1])}%`);
      }
      ["Protein", "Carbs", "Fat"].forEach((key, i) => {
        const row = $(`[data-macro="${key}"]`);
        row.querySelector("strong").textContent = Number.isFinite(detail[key]) ? `${amount(detail[key])} g` : "—";
        row.querySelector("small").textContent = split ? `${Math.round(shares[i] * 100)}%` : "—";
        row.querySelector("i").style.width = split ? `${shares[i] * 100}%` : "0%";
      });
      note.textContent = split ? "Estimated calorie split from protein, carbs and fat. Food energy is reported separately by Apple Health." :
        "Log food in Apple Health or a connected app. The split appears when all three macros are available.";
      $("#foodLink").hidden = split && Number.isFinite(detail.Food);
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
      if (!["status", "strain", "sleep", "recovery", "nutrition", "hydration"].includes(route)) return;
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
    mountWater();
    mountNutrition();
    mountDrive();
    $(".health-panel").hidden = false;
    window.addEventListener("arise:backup", ({ detail }) => {
      if (detail === "saved") SystemUI.toast("success", "BACKUP SAVED", "Check that the file has finished uploading in Drive before deleting ARISE.");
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
    $(".note-panel p:last-child").textContent =
      "After the first sync, Auto Sync refreshes on launch, on return and every 15 minutes while open. Change access in Health → profile → Apps and Services → ARISE.";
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
        error = "No readable records in the last 40 days. Check Health → profile → Apps and Services → ARISE, then sync again.";
        ctx.render();
        return;
      }
      error = "";
      if (!ctx.applySnapshot(detail, automatic) && automatic) {
        message = "Automatic refresh skipped an incomplete archive. Sync manually to review it.";
        ctx.render();
      }
    });
    mountWidgetLinks();
    if (bridge) bridge.postMessage({ type: "ready" });
    else error = "Open the iPhone app to connect Apple Health.";
  }

  function saveNative(data) {
    bridge?.postMessage({ type: "state", data });
  }

  function exportBackup(data) {
    bridge.postMessage({ type: "exportBackup", data });
  }

  window.SystemHealth = { apple: true, mount, enableLiveSync, status, render, saveNative, exportBackup };
})();
