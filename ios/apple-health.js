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
    $("#healthNote").textContent = error || message ||
      "Read up to 40 days of Apple Health data, including workouts from your paired Apple Watch. Data stays on this iPhone unless you export a backup.";
    $("#healthLiveBtn").textContent = syncing ? "READING…" : lastSyncAt ? "SYNC APPLE HEALTH" : "CONNECT APPLE HEALTH";
    $("#emptySync").textContent = "CONNECT APPLE HEALTH";
    for (const selector of ["#healthLiveBtn", "#syncBtn", "#emptySync"]) {
      $(selector).disabled = syncing || !available;
    }
  }

  function enableLiveSync() {
    if (syncing || !available) return;
    syncing = true;
    error = "";
    message = "Checking Apple Health access…";
    ctx.render();
    bridge.postMessage({ type: "sync" });
  }

  function mount(context) {
    ctx = context;
    $(".health-panel").hidden = false;
    $("#exportData").textContent = "SAVE BACKUP";
    $("#importBackup").textContent = "RESTORE BACKUP";
    const note = document.createElement("p");
    note.className = "cloud-note";
    note.textContent = "Google Drive: sign in to the Drive app and enable Drive in Files → Browse → … → Edit. Choose Drive when saving or restoring a backup.";
    $("#importHistory").after(note);
    window.addEventListener("arise:backup", ({ detail }) => {
      if (detail === "saved") SystemUI.toast("success", "BACKUP SAVED", "Check that the file has finished uploading in Drive before deleting ARISE.");
      if (detail === "failed") SystemUI.toast("error", "EXPORT FAILED", "Try saving again from Data Link.");
    });
    $("#healthLiveBtn").addEventListener("click", enableLiveSync);
    $(".note-panel p:last-child").textContent =
      "Wait for your watch to sync with the Health app, then tap Sync. To change access, open Health → profile → Apps and Services → ARISE. Turning off access does not delete previously imported data.";
    window.addEventListener("arise:status", ({ detail }) => {
      available = detail.available;
      syncing = detail.syncing;
      error = !available ? "Apple Health is unavailable on this device." : detail.failed ? detail.message : "";
      message = detail.message;
      ctx.render();
    });
    window.addEventListener("arise:snapshot", ({ detail }) => {
      syncing = false;
      message = "";
      if (!Object.keys(detail.days).length && !detail.workouts.length) {
        error = "No readable records in the last 40 days. Check Health → profile → Apps and Services → ARISE, then sync again.";
        ctx.render();
        return;
      }
      error = "";
      ctx.applySnapshot(detail);
    });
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
