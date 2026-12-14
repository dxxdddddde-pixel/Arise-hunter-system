# ARISE // Hunter Interface

ARISE is an iPhone fitness dashboard. Apple Health imports power recovery, strain, sleep,
XP, quests and unlockable shadows. Training Grounds and Body Log work offline.

## Sideload on iPhone

1. Download the `ARISE-HealthKit-IPA` artifact from a successful **Build ARISE IPA (HealthKit)**
   run in GitHub Actions and unzip it. Use `ARISE-HealthKit.ipa`, not the enclosing ZIP.
2. Sign and install the IPA on an iPhone running iOS 16 or newer using a signing tool that preserves
   HealthKit. The build has an ad-hoc placeholder signature. Your Apple provisioning profile must
   authorize `com.apple.developer.healthkit`; the included entitlement file alone cannot grant it.
3. Enable Developer Mode under **Settings → Privacy & Security** if prompted. If iOS requests trust,
   verify your signing identity under **Settings → General → VPN & Device Management**.
4. Open **ARISE → Sync**, select the health categories you want to share and tap **Allow**.
   Sync again after workouts appear in the iPhone Health app. If the signing tool drops
   HealthKit, use the [Xcode build](#native-iphone-build) with a HealthKit-enabled team.

The native app reads up to 268 days (180 days plus baseline history). After your first Apple Health
import, **Data Link → Auto Sync** refreshes on launch, on return, after HealthKit changes and every
15 minutes while open, at most once per minute. The first refresh each day reads the full window;
later refreshes update seven days and preserve earlier dates. Manual Sync refreshes the full window.
It does not run while the app is suspended. Automatic refresh skips empty or incomplete
archives. Use manual Sync to review replacements. Re-sign with the same app identifier to preserve
local data. Deleting the app removes its local archive.

## Navigation and widgets

The iPhone dock starts with **Status · Water · Train · Quests · More**. Open
**More → Customize tabs** to replace or swap any of the three middle shortcuts.
Unpinned screens stay in More. The badge counts unclaimed rewards.

Use the sun or moon in the header to switch between dark and light. Your choice
travels with your backup. On larger screens the left sidebar opens each section.

- **Status**: tap a score ring to compare seven days and inspect its underlying
  readings. Tap a date in Movement or use the arrow keys to explore the last 35 days.
  The latest recorded day stays visible when today's readings are missing. Only
  today's activity can earn today's quest rewards.
- **Train**: log sets from Today, change exercises in Plan, compare records in
  Progress, and search or sort every logged set in History. Start a rest countdown
  from any planned exercise or use the 90-second preset. It catches up on return
  to ARISE; it does not schedule a background alarm.
- **Quests**: claim one reward or collect all available daily and weekly XP.
- **Gate Log**: search workouts by name or date, choose a time window and sort by
  duration, energy, XP or recency. Totals follow the filtered list.
- **Body Log**: log a checkpoint every 14 days. Monthly strength peaks come from
  logged sets. Manual peaks cover lifts without sets in the selected month.

Five Night Gate widgets are available in small and medium sizes: **Daily Overview**,
**Hydration**, **Macros**, **Activity** and **Quests**. Tap a ring in the medium Daily Overview
to inspect that score. Activity opens Strain, Hydration opens the water log and
Macros opens Status. Macros estimates the calorie split using 4 kcal/g for protein
and carbs and 9 kcal/g for fat.

**Quests** shows daily and weekly completion and XP ready to claim. Medium also shows
the closest unfinished daily quest. Tap the widget to open Quests and collect rewards.
Progress refreshes when ARISE saves a sync or claim, using the same shared Keychain group
as Daily Overview. Open ARISE after midnight to refresh the new day's progress.

## Hydration

On iPhone open **Water → Enable Water Logging**, and allow reading and
writing Water. Each serving or custom entry saves one dietary water sample in Apple
Health. Use **Edit Target** to change the 2,500 mL default. The goal is saved in ARISE backups;
the app and widget share it via a dedicated keychain group when preserved by signing. If unavailable,
the widget shows intake only. Confirm **Delete** next to an ARISE entry to remove that individual
sample from Health. Other apps' entries count toward the total but must be edited in Health.
The iOS 17+ interactive widget logs 250 mL in the small size or
150/250/500 mL in medium. On iOS 16 tap through to ARISE. Water history lives in
Apple Health and is not duplicated when you restore an ARISE backup.

## Google Drive backup and restore on iPhone

### Automatic backup

1. In [Google Cloud](https://console.cloud.google.com/), select your project, enable
   [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com),
   and configure Google Auth Platform → Branding and Audience. For an external app in
   Testing, add your Google account under Test users. Testing grants can expire after 7 days.
2. In Data Access, add `https://www.googleapis.com/auth/drive.file`. Under Clients,
   create an **iOS** OAuth client for `com.arise.hunter.system` (the final signed bundle ID
   must match). Preserve the URL scheme and bundle ID when signing.
3. Set the public client ID, ending in `.apps.googleusercontent.com`, as the GitHub Actions
   repository **variable** `ARISE_IOS_CLIENT_ID` and run Build ARISE IPA on `ios-sideload`.
   Alternatively run `DRIVE_CLIENT_ID=your-client-id sh ios/build-ipa.sh` on macOS.
   No Google client secret is needed. Builds without the variable support manual backups.
4. In Data Link → Google Drive, connect, restore the latest file if needed, then explicitly
   enable backup. ARISE uploads readable JSON including imported health records about five
   seconds after edits while open and retries on reopening or reconnection. Check Last saved
   before uninstalling. A new connection creates a separate `ARISE Backup.json`; the restore
   button reads the most recently modified automatic backup.
   Pause stops uploads; Disconnect removes local credentials but keeps Drive files.

## Browser preview

Open `index.html` and choose **Try sample data** or restore an ARISE JSON backup under **Data Link**.
Browsers and Home Screen web apps cannot read HealthKit. The web dashboard stores state in
`localStorage` under `arise-hunter-system-v1`. Optional Cloud Link requires an HTTPS site or localhost.

---

## Cloud Link with Firebase (browser only, optional)

**Data Link → Cloud Link** can sign you in with Google and automatically back up the complete ARISE
state to Firebase. localStorage remains the offline source of truth; the cloud holds versioned
snapshots you can restore on any device. While the app is open and signed in, a Firestore live
listener merges changes from other devices section by section: Training Grounds, Body Log, Strength
Log, claimed quests, settings and the health archive are combined instead of one device replacing
everything. Deliberate manual `DOWNLOAD FROM CLOUD` still force-replaces local data.

### 1. Create the Firebase project

1. Go to [Firebase Console](https://console.firebase.google.com/) → **Add project**.
2. Add a **Web app** (`</>`) to the project and copy its config values.
3. Enable **Authentication → Sign-in method → Google**, then add your GitHub Pages domain
   (`<username>.github.io`, or your custom domain) under **Firebase Authorized domains**.
4. In **Google Cloud Console → APIs & Services → Credentials**, open the Web OAuth client for this
   project (or create one) and add this exact **Authorized JavaScript origin**:
   `https://dxxdddddde-pixel.github.io`. Copy its **Client ID**.
5. Create a **Cloud Firestore** database (start in production mode, then publish the rules below).
   Cloud Storage is not needed, so the app works on the free Spark plan.

### 2. Add your config

Open `firebase-config.js` and replace the empty values with the web app config from step 2:

```js
window.ARISE_FIREBASE_CONFIG = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  appId: "1:123456789:web:abcdef",
  googleClientId: "123456789-abc.apps.googleusercontent.com"
};
```

The API key and OAuth client ID are public by design. Access is controlled by the security rules, not
by hiding them. `googleClientId` must be from the same Google Cloud project as the Firebase app for
Cloud Link.

### 3. Publish security rules

**Firestore rules:**

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

This covers the exact paths the app writes:

```text
users/<uid>/meta/cloud
users/<uid>/snapshots/<revisionId>
users/<uid>/snapshots/<revisionId>/chunks/<chunkIndex>
```

If you prefer narrower rules, keep one `allow read, write: if request.auth != null && request.auth.uid == uid;`
rule for each of those three paths.

### 4. Use it

- Open **Data Link → Cloud Link** and use the **Sign in with Google** button. It returns an ID token
  directly to the page, avoiding Firebase's third-party auth redirect handler that Safari ITP blocks.
  If the Google library cannot load, the app falls back to the standard Firebase redirect.
- After changes, the archive uploads automatically about **15 seconds** after the last edit.
- **SYNC NOW**, **UPLOAD TO CLOUD** and **DOWNLOAD FROM CLOUD** are available for manual control.
- Snapshots are split into Firestore document chunks and stored under `users/<uid>/snapshots/<revision>/`.
  The newest 10 revisions are kept.
- Independent edits from different devices merge automatically. If the same record is edited on both
  devices, the newest record timestamp wins. Deletes propagate through tombstones, and health archive
  replacement is controlled by the latest archive update.
- The old last-write-wins conflict prompt is gone. Manual `DOWNLOAD FROM CLOUD` remains the explicit
  force-replace action whenever you deliberately want this device to match Firestore exactly.

The Firebase SDK is cached by the service worker, so the dashboard still opens offline. Cloud
syncing simply waits until the network returns.

### Costs

A single personal account stays inside the Firebase **Spark (free)** plan in normal use: Firestore
stores one small metadata document plus up to 10 chunked snapshot revisions. Cloud Storage and Blaze
are not required.

---

## Backup export / restore

On the web, **Data Link → Cloud Link** includes **EXPORT BACKUP** and **IMPORT BACKUP**. A backup is an ARISE JSON
state snapshot — not a health archive file. It includes your metrics, hunter identity, claimed XP,
Training Grounds, Body Log, Strength Log and link metadata.

On iPhone, each Apple Health sync replaces the current activity, sleep and workout snapshot after
confirmation. Existing training logs, body records, strength entries and quest claims are preserved.

---

## What the scores mean

Tap any score ring or **Daily balance** metric in Hunter Status. Switch between 7, 28 and
180 days and select a date for readings and contributors. Averages skip missing scores.
**Daily quests** shows XP ready
to claim. On iPhone, switching dock tabs remembers your place; tap the active tab to go
back to the top. Swipe down from the More sheet's header to dismiss it.

Scores are heuristics meant for motivation and trend-spotting, not medical diagnosis.

| Score | Range | Inputs |
| --- | --- | --- |
| **Recovery** | 0–100 | Nightly RMSSD 35%, resting HR 25%, sleep 25%, respiration, wrist temperature deviation and blood oxygen 5% each. Needs calibrated RMSSD or resting HR. |
| **Strain** | 0–100 base | Session minutes × effort by category. 50 × log₂(1 + load/reference), capped at 100. Reference is 300 AU until five active days, then the median active load over the prior 42 days. |
| **Sleep** | 0–100 | Duration 60%, efficiency 20%, deep and REM sleep 10% each. Sleep Bank uses seven prior nights with 0.8 daily decay. Sleep Needed adds ¼ of debt, up to 90 min, to the goal (default 480 min). |
| **Stress** | 0–100 | Both calibrated stationary awake HR and RMSSD are required. Physiological estimate, not mood. |
| **Energy Bank** | 0–100 | Recovery minus hours awake × (1.5 + 0.025 × stress) minus 20% of strain. Requires all four readings. |

These are independent v1.1.0 estimates. The coefficients need real-world validation. Missing
contributors are excluded and remaining weights renormalized; coverage is not confidence. Each
vital needs seven observations within the previous 28 calendar days. The baseline uses the
median and scaled median absolute deviation, with a log transform for RMSSD. Wrist temperature
is first expressed relative to a prior 28-day median. Results, model inputs, version and goal
are stored with the archive and recomputed after imports, edits and restores.

**On iPhone after updating:** choose **Sync Apple Health** once to review the new permissions.
Allow heartbeat series, sleep, heart rate, resting HR, workout and effort reads where available.
The main sleep period belongs to its wake date. Clean contiguous beat differences are computed
within each series and summarized by median RMSSD, separately for sleep and for sedentary,
non-workout periods with a same-source HR sample within two minutes. SDNN is shown separately.
Historical energy uses the last observed awake non-exercise pulse after waking; today's snapshot
uses sync time. Missing readings stay unavailable.

**Training:** rate a session at Finish or tap **Strain → workout**. Recorded HealthKit workout
effort is read on iOS 18+. Overlapping recordings count once. Confirm rest explicitly under
Strain or review the last six weeks under **Calibration**. Unknown days prevent complete 7/42-day
means and ratios. Enter measured maximum HR to enable zones (50/60/70/80/90% thresholds) and
heart rate recovery (zone 4–5 peak minus last pulse within 120 seconds). Separate Edwards TRIMP
requires five zone totals for every workout; sampled zones skip gaps over 60 seconds and need at
least 90% time coverage. These ratios describe workload, not injury risk.

**Optional reference calibration:** under **Calibration**, choose your own CSV with a `date`
column (local YYYY-MM-DD) and any of `recovery,sleep,strain,stress,energy`. Use whole score
units, consistent snapshot times and blank cells for unknowns. Save and reopen to inspect the
report. Per score, at least 60 earlier pairs are split chronologically ~60/20/20. Ridge fitting
uses training data only. The latest score changes only if validation MAE improves by more than
0.5 points; held-out test errors are reported separately. Earlier history stays on the base
model. No external service is needed. Optional backups include the imported labels.

**Verification:** run `node --test tests/scoring.test.cjs`. With Python 3.11+ installed,
set `ARISE_REFERENCE` to the folder containing the supplied Python files and `demo_daily.json`
before running the command for the complete 180-day comparison and calibration checks. Test
fixtures are not packaged in the iPhone app.

The **Vitals** panel shows HRV, resting HR, sleep, active energy, steps, exercise, respiratory rate and
VO₂ max for the selected day. A 35-day movement heatmap and plain-language insights sit below.

Trends compare against **your** recent baseline, so a "low" recovery means low *for you*, not low in
absolute terms.

---

## The System

- **XP** is earned automatically from each synced day: steps, exercise minutes, active energy,
  a sleep bonus and 30 XP per workout, plus claimed quest rewards.
- **Levels** use an increasing curve (`400 + 120 × (level − 1)` XP per level, up to level 100).
- **Ranks** unlock at levels 1 / 5 / 10 / 16 / 24 / 34 / 50 / 70:
  E → D → C → B → A → S → National → Monarch.
- **Attributes** (STR / AGI / VIT / INT / PER) are derived from 14-day training, sleep, HRV and
  consistency data.
- **Quests** are generated from today's data:
  - Daily: 10,000 steps, 30 exercise minutes, one gate (workout), 7 h sleep, 60+ recovery.
  - Weekly: 5 gates, 50,000 steps, five 60+ recovery days, 300 exercise minutes.
  - Completed directives can be **claimed once** for bonus XP.
- **Shadows** are summoned across eighteen level milestones: IGRIS (5), IRON (8), TUSK (12), KAISEL
  (16), BERU (20), GREED (25), BELLION (30), KAMISH (40), TANK (44), CERBERUS (48), NABERIUS (52),
  BARAN (56), VALTAN (62), RAKAN (68), YOGUMUNT (76), LEVIA (84), TERAK (90) and ETERNAL SHADOW (96).
- **Streak** counts consecutive days with steps, exercise or a workout.

Workouts are mapped to named gates by activity type (runs, strength, cycling, yoga, swimming, etc.)
with ranks that scale with duration and energy.

---

## Training Grounds

The **100× Time Chamber** is the training layer of the System. It is independent of Health workout
gates because Apple Health workouts do not contain individual sets, reps or loads.

- **Today's Workout** — the System checks your local weekday and serves the matching day from the
  active plan week, with per-exercise targets, completion chips, a live set log and one-click logging.
  Once a drill's prescribed sets are complete it stays **CLEARED** with a `✓ DONE` button, even when
  overload immediately raises the next target. On rest days you can borrow the next programmed session
  or log an unplanned set.
- **Weekly protocol** — build as many weeks as you want, assign exercises to any of the seven days,
  and set target sets, a rep range (or a seconds range for timed holds), current target, load and rest.
  Rename, clone, copy and clear weeks or days.
- **Supersets** — assign two or more drills on the same day to the same superset group (A–F) in the
  exercise modal. They are shown together in Today's Workout under a `SUPERSET A` header, with the
  group rest interval shown after the last drill. Each drill keeps its own sets, load and overload.
- **Exercise library** — 87 drills browsable by specific muscle group in both the protocol and log
  modals: CHEST, SHOULDERS, TRICEPS, BICEPS, BACK, LATS, TRAPS, FOREARMS, QUADS, HAMSTRINGS, GLUTES,
  CALVES, ABS and LOWER BACK. Isometric drills such as Plank, Side Plank, Hollow Hold, Dead Hang,
  Wall Sit, Bird Dog, Dead Bug and Farmer's Carry are flagged as **timed holds**: they are prescribed
  in seconds instead of reps. Picking a drill fills its starting load, rest and metric defaults; the
  target muscle is shown in the plan, Today's Workout and personal records. Autocomplete also works
  for any custom exercise name.
- **Set ledger** — log individual sets (exercise, weight, reps or hold seconds, sets, date) from the
  log button on any planned exercise or from the ledger panel. Sample data can be installed for an
  8-week preview.
- **Estimated 1RM** — Epley formula (`weight × (1 + reps / 30)`, capped at 12 reps) from your heaviest
  sets, ranked across your lifts.
- **Progressive overload (double progression)** — each exercise has a range (e.g. `8–12` reps, or
  `30–60` seconds for a timed hold) and a current target inside it. The System only advances after you
  complete **every prescribed set at the prescribed load, with each set hitting the current target** —
  a single stray set never triggers it. Rep-based lifts add **one rep at the same weight**; timed holds
  add **5 seconds at the same load**. Once all sets reach the top of the range it adds a small amount
  of weight (+2.5 KG compound / +1 KG accessory) and resets the target to the bottom (unloaded
  bodyweight holds and lifts extend the range instead). The new prescription is applied across every
  week the exercise appears, and the log form always pre-fills that exact target. The last change is
  shown as a `REP PROGRESSION APPLIED`, `HOLD PROGRESSION APPLIED`, `WEIGHT INCREASE APPLIED` or
  `RANGE EXTENDED` banner in Today's Workout.
- **Exercise progress** — a session-by-session 1RM trajectory for weighted lifts, or hold-time
  trajectory for timed holds.
- **Weekly volume** — an 8-week stacked tonnage chart split into PUSH, PULL, LEGS and CORE.
- **Personal records** — best 1RM, heaviest set, highest single-session volume and max reps for rep
  lifts; longest hold, total hold time, holds logged and best session for timed holds.

Plan and ledger data live in the same `arise-hunter-system-v1` snapshot as your health archive, so they
are included in backups and survive archive replacement. Use **LOAD SAMPLE DATA** in the Training
Grounds to explore the analytics without entering your own sets.

---

## Body Log

The **Body Log** view keeps long-term physical records separate from the daily Training Grounds work.

- **Biometric checkpoints** — log **body weight** and **waist (cm)** once every **14 days**. The date
  picker is locked to the next checkpoint after your last entry, so the cadence stays consistent. The
  header shows when the next checkpoint is due.
- **Calculated average steps** — the System reads your synced archive and averages daily
  steps over the 14 days ending on the checkpoint date. The modal shows how many daily records fed the
  calculation; no step field is typed by hand.
- **Checkpoint reminders** — starting 14 days after the first entry, a due checkpoint triggers
  an in-app popup every **2 hours** until you log the entry. System notifications are controlled
  by the **NOTIFICATIONS ON/OFF** toggle in **Data Link → Diagnostics & data controls** and mirrored in Body Log.
  Reminders can be paused/resumed there, and **TEST ALERT** previews the popup.
  Reminders run while the app is open.
- **Body trend** — weight and waist are plotted together over your checkpoints, with change since the
  first record and the average step count across all checkpoints shown in the caption.
- **Strength Log** — the **heaviest set of the month** for every exercise is calculated automatically
  from your Training Grounds set ledger. Logging, editing or deleting a set instantly refreshes the
  matching monthly peak (heaviest load, or longest hold for timed drills). Ledger-backed rows are marked
  **SYNCED**. Use **ADD MANUAL PEAK** only for lifts that are not in the set ledger; those rows are
  marked **MANUAL**. Strength Log rows are read-only — change synced peaks by logging or deleting sets
  in Training Grounds. There are no edit or remove controls in the Strength Log.
- **Monthly tracking** — use the month arrows to inspect any month. The exercise selector lists only
  workouts you have actually logged (or already have a peak for), not the full drill library. Select
  one to plot its peak load (or longest hold) across the last eight months, including gaps for months
  with no record.

Body Log and Strength Log records are retained by **Purge Data** alongside the training protocol, and
are included in JSON backups.

---

## Native iPhone build

1. On a Mac, open `ios/ARISE/ARISE.xcodeproj` in Xcode. Under **Signing & Capabilities** choose
   your development team, use a unique bundle ID, and verify HealthKit is enabled. The signing
   profile must include the HealthKit entitlement. The CI IPA has only a placeholder signature.
2. Select your iPhone (iOS 16 or newer), build and run. The build bundles local dashboard assets
   with `ios/bundle_web.py`. Google sign-in, Firebase and Cloud Link are excluded from this build.
3. Tap **Sync** or **Link → Connect Apple Health**. Allow the categories you want to share.
   Full sync reads up to 268 days of activity, sleep, workouts and available vitals. Confirm
   replacement when an archive already exists. A failed or empty read keeps the previous archive.
4. After a workout appears in the iPhone Health app, return to ARISE or tap **Sync**.
   The iPhone archive is separate
   from browser storage. To adjust read permissions, open Health → profile → Apps and Services → ARISE.

---

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `1`–`7` | Status / Gates / Quests / Training Grounds / Body Log / Shadow Army / Data Link |
| `Esc` | Close modal or level-up overlay |

The speaker button in the top bar toggles subtle System sound effects. It is **on** by default and
respects `prefers-reduced-motion` for particles and animations.

---

## Privacy

The following storage and Cloud Link options apply to the browser version only.

- Health data is processed locally. It is never uploaded to ARISE and is not uploaded to Firebase
  unless you enable **Cloud Link** and sign in.
- Without Cloud Link, data lives only in this browser profile's `localStorage`.
- With Cloud Link, Firebase stores your signed-in account identifier and encrypted-in-transit
  snapshots in Firestore documents under your own user ID. Only that account can read them.
- On GitHub Pages, `sw.js` caches the app's own files and Firebase SDK so it opens offline.
- **Data Link → Export Backup** writes a JSON snapshot you can keep.
- **Data Link → Import Backup** restores that ARISE snapshot on another device.
- **Data Link → Purge Data** deletes the archive from this browser.
- Clearing site data / browser storage also deletes the archive, so export a backup first.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| OAuth never returns from `file://` | Use GitHub Pages or `http://localhost:8080` |
| `origin_mismatch` / `invalid_client` | Register the site origin as an Authorized JavaScript origin |
| Apple Health shows no records | Verify read access in Health, check for recent samples and run a manual Sync. |
| Missing HealthKit entitlement | Use a provisioning profile with HealthKit enabled and sign again. |
| "Save failed — storage is full" | Use **Export Backup**, then **Purge Data**, then sync a smaller source window |
| Archive disappears after closing the tab | Some browsers do not persist `file://` storage; use GitHub Pages or `localhost` |
| A newer sync shows lower scores | Scores are relative to your rolling baseline; a hard training block can lower recovery while strain rises |
| Nothing appears after sync | Check the System Feed (right column) for the sync summary or error message |

`test-fixtures/` contains legacy Apple Health / Health Auto Export samples from the removed file-import
feature. They are unused by the app.

---

## Project structure

```
index.html          markup, views, modals, overlays
styles.css          theme, layout, responsive rules, animations
manifest.webmanifest PWA metadata for Add to Home Screen
sw.js               offline app-shell cache (GitHub Pages / HTTPS)
firebase-config.js  Firebase config and public Google OAuth client IDs
js/scoring.js       shared v1.1.0 formulas, component rules and optional calibration
js/health-model.js  measurements, session matching and historical recomputation
js/score-details.js contributor dialogs, trends, effort and calibration settings
js/data.js          storage, archive import, XP/levels, quests, demo generator
js/ui.js            renderers and view components
js/training.js      weekly plan builder, set ledger, 1RM, overload, charts, PRs
js/body.js          biometric checkpoints, calculated steps, monthly strength peaks, notification toggle
js/merge.js         section-level cloud merge, tombstones and deterministic signatures
js/cloud.js         Google sign-in, live Firestore listener, automatic snapshot sync, restore
js/app.js           boot, event wiring, backup export/restore, Apple Health sync
assets/fonts/       self-hosted fonts
assets/icons/       PWA + Apple touch icons
test-fixtures/      LEGACY health archive samples (unused)
ios/ARISE/          SwiftUI + HealthKit iPhone app
ios/apple-health.js local HealthKit bridge for the iPhone build
ios/build-ipa.sh    macOS IPA build → build/iphone/ARISE-HealthKit.ipa
.github/workflows/  GitHub Actions Pages deployment + IPA builder
```

> **Not medical advice.** Recovery, strain and sleep figures are motivational estimates derived from
> consumer wearable data. Listen to your body and consult a professional for health decisions.
