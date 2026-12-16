// Adapted from the supplied v1.1.0 scoring, component and calibration suites.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
global.window = global;
require("../js/scoring.js");
require("../js/health-model.js");
require("../js/data.js");
const S = FitnessScores, D = SystemData, R = S.rules;
const score = days => S.scoreDays(days).at(-1);
function sample(count = 43) {
  const rows = Array.from({ length: count }, (_, i) => {
    const d = i % 5 - 2;
    return {
      date: D.keyAdd("2026-01-01", i), hrv_ms: 65 + 2*d, rhr_bpm: 55 - d,
      resp_per_min: 14, temp_delta_c: .1, spo2_pct: 98, sleep_min: 465 + 5*d,
      bed_min: 510, deep_min: 65, rem_min: 95, quiet_hr_bpm: 66 + d,
      quiet_hrv_ms: 50 - d, awake_hours: 10, workouts: i % 3 === 1 ? [] :
        [{ kind: "cardio", minutes: 45, rpe: 6, zones_min: [5, 20, 10, 5, 0] }]
    };
  });
  Object.assign(rows.at(-1), { hrv_ms: 52, rhr_bpm: 60, sleep_min: 390, bed_min: 445,
    quiet_hr_bpm: 72, quiet_hrv_ms: 44 });
  return rows;
}

test("age and sex adjust deep sleep targets", () => {
  const row = { date: "2026-01-01", sleep_min: 480, deep_min: 48 };
  assert.equal(score([row]).sleep.deep_target_min, 60);
  for (const [age_years, biological_sex, target] of [[30,"female",67.2], [50,"male",52.8],
    [70,"female",48], [80,"male",43.2], [29,"female",60]]) {
    assert.equal(score([{...row, age_years, biological_sex}]).sleep.deep_target_min, target);
  }
});
test("prior-only history, independent of input order", () => {
  const days = sample(), results = S.scoreDays([...days].reverse()), last = results.at(-1);
  assert.deepEqual(results.slice(0,-1), S.scoreDays(days.slice(0,-1)));
  assert.equal(results[6].recovery.score, null);
  assert.notEqual(results[7].recovery.score, null);
  assert.equal(last.recovery.score, 48.136);
  assert.equal(last.baselines.hrv_ms.days, 28);
  days.at(-1).hrv_ms = 90;
  const better = score(days);
  assert.equal(last.baselines.hrv_ms.median, better.baselines.hrv_ms.median);
  assert.ok(better.recovery.score > last.recovery.score);
});
test("rest differs from unknown", () => {
  const days = sample();
  days.at(-1).workouts = [];
  const rest = score(days);
  assert.equal(rest.training.strain, 0);
  assert.notEqual(rest.training.ratios.cardio, null);
  assert.equal(rest.training.ratios.strength, null);
  delete days.at(-1).workouts;
  const missing = score(days);
  assert.equal(missing.training.strain, null);
  assert.equal(missing.training.ratios, null);
  assert.equal(missing.energy, null);
  assert.deepEqual(rest.recovery, missing.recovery);
});
test("session load, TRIMP and complete windows", () => {
  const days = sample().map(r => ({...r, workouts: sample(1)[0].workouts}));
  const t = score(days).training;
  assert.equal(t.session_load.total, 270);
  assert.equal(t.session_load.edwards_trimp, 95);
  assert.equal(t.ratios.total, 1);
  assert.equal(t.strain, 50);
  days.splice(-3,1);
  assert.equal(score(days).training.windows[7].daily_mean, null);
});
test("sleep debt, recency and missing nights", () => {
  const days = sample().slice(0,8).map(d => ({...d, sleep_min: 440}));
  assert.equal(score(days).sleep.bank_min, -280);
  assert.equal(score(days).sleep.target_min, 550);
  assert.equal(score(days.slice(1)).sleep.bank_min, null);
  days[0].sleep_min = 380;
  const early = score(days).sleep.bank_min;
  days[0].sleep_min = 440;
  days.at(-2).sleep_min = 380;
  assert.ok(score(days).sleep.bank_min < early);
  assert.equal(score(days).sleep.target_min, 570);
});
test("stress, energy and sparse vital history", () => {
  const days = sample(), before = score(days);
  Object.assign(days.at(-1), {quiet_hr_bpm:64, quiet_hrv_ms:58});
  const after = score(days);
  assert.ok(before.stress.score > after.stress.score && before.energy < after.energy);
  assert.deepEqual(before.recovery, after.recovery);
  delete days.at(-1).quiet_hrv_ms;
  assert.equal(score(days).stress.score, null);
  const sparse = score(days.map(({date}) => ({date, rhr_bpm:55})));
  assert.equal(sparse.recovery.weight_coverage, .3);
  assert.equal(sparse.recovery.score, 70);
});
test("invalid data fails validation", () => {
  const row = {date:"2026-01-01"};
  for (const bad of [{hrv_ms:NaN}, {sleep_min:400,bed_min:390}, {rhr_bpm:true},
    {sleep_min:60,deep_min:40,rem_min:30}, {workouts:null}, {date:"2026-02-29"},
    {workouts:[{kind:"cardio",minutes:20,rpe:7,zones_min:[0,0,0,20,1]}]}]) {
    assert.throws(() => score([{...row,...bad}]));
  }
  assert.throws(() => score([row, row]));
});
test("strength boundary preserves the unknown table", () => {
  assert.throws(() => R.estimated1RM(60,12,7));
  assert.equal(R.estimated1RM(60,13,7),86);
  assert.equal(R.estimated1RM(60,12,6.5),84);
  assert.equal(R.volume([[60,10],[50,8]]),1000);
});
test("journal gating", () => {
  const five = Array(5).fill(1), values = five.concat(Array(5).fill(.9));
  assert.ok(R.journalUnlocked(values,true));
  assert.ok(!R.journalUnlocked(values));
  assert.ok(!R.journalUnlocked(five.concat(Array(5).fill(0),Array(81).fill(null))));
});
test("heart rules and post-workout bounds", () => {
  assert.equal(R.rmssdMs([900,930,890]), Math.sqrt(1250));
  assert.equal(R.heartRateDipPct(80,60),25);
  assert.equal(R.heartRateRecovery(4,160,130,120),30);
  assert.equal(R.heartRateRecovery(3,150,130,120),null);
  assert.equal(R.heartRateRecovery(5,180,130,121),null);
});
test("sleep efficiency and exact bands", () => {
  assert.equal(R.sleepEfficiencyPct(420,480),87.5);
  assert.deepEqual([69,70,85,86].map(R.sleepBand),["poor","normal","normal","excellent"]);
});
test("calibration cannot see current or held-out labels", () => {
  const days = sample(180);
  const refs = Object.fromEntries(S.scoreDays(days).map(r => [r.date,{sleep:r.sleep.score-8,strain:r.training.strain}]));
  const {sleep,strain} = S.calibrate(days, refs).scores;
  assert.equal(sleep.paired_prior_days,179);
  assert.equal(sleep.method,"calibrated");
  assert.ok(sleep.test.candidate.mae < 1e-8);
  assert.equal(strain.method,"base");
  for (const d of days.slice(-36)) refs[d.date].sleep = 10;
  const changed = S.calibrate(days.reverse(),refs).scores.sleep;
  assert.equal(changed.estimate,sleep.estimate);
  assert.ok(changed.test.candidate.mae > 40);
});
test("optional steps and sparse labels", () => {
  const days = sample(100), refs = {};
  days.forEach((r,i) => {
    r.nonworkout_steps = i%2 ? 9000 : 300;
    r.workouts = [];
    refs[r.date] = {strain:i%2 ? 25 : 4};
  });
  const {sleep,strain} = S.calibrate(days,refs).scores;
  assert.ok(strain.test.candidate.mae < 4);
  assert.equal(sleep.more_pairs_needed,60);
  assert.equal(sleep.base,sleep.estimate);
});
test("CSV validation retains zero and skips blank cells", () => {
  assert.deepEqual(S.readScores("date,strain,energy\n2026-01-01,105,\n"),{"2026-01-01":{strain:105}});
  for (const rows of ["2026-01-01,NaN","2026-01-01,101","2026-01-01,8\n2026-01-01,9"])
    assert.throws(() => S.readScores("date,sleep\n"+rows));
});

test("live import never substitutes SDNN or invents sleep, effort or rest", () => {
  const date = "2026-06-01", start = date+"T10:00:00";
  const state = D.applyImport(D.defaultState(), D.buildLiveResult({
    days: {[date]:{hrv:74,sleepHours:null,steps:5600}},
    workouts: [{id:"hk",start,duration:30,rawName:"Running",peak:170,after:138,secondsAfter:120,
      pulseSeconds:{100:300,165:1500}}]
  }));
  assert.deepEqual(HealthModel.update(state).inputs[date], {date});
  state.scoring.maxHR = 200;
  state.training = {sessions:[{id:"local", date, startedAt:Date.parse(start), endedAt:Date.parse(start)+1800000,
    kind:"cardio", rpe:7}]};
  const model = HealthModel.update(state);
  assert.equal(model.groups.get(date)[0].hrr,32);
  assert.equal(model.history.results[date].training.session_load.total,210);
  assert.equal(model.history.results[date].training.session_load.edwards_trimp,105);
  const next = D.applyImport(state,D.buildLiveResult({windowStart:"2026-06-02", days:{"2026-06-02":{rhr:57}}}));
  assert.equal(D.strainForDay(next, "2026-06-02"),null);
  assert.deepEqual(next.fitnessHistory.results[date],model.history.results[date]);
  next.scoring.rest = {"2026-06-02":true};
  assert.equal(D.strainForDay(next, "2026-06-02"),0);
});

test("quest widget matches eligible daily and weekly rewards and excludes claimed XP", () => {
  const state = D.defaultState(), today = D.todayKey();
  assert.equal(D.questSummary(state), null);
  state.days[D.keyAdd(today, -1)] = {steps: 42000};
  assert.equal(D.questSummary(state).dailyAvailable, 0);
  state.days[today] = {steps: 9000, exerciseMinutes: 35, sleepHours: 7.5};
  const summary = D.questSummary(state);
  assert.deepEqual(summary, {dailyDone: 2, dailyAvailable: 4, weeklyDone: 1, weeklyAvailable: 4,
    ready: 3, xp: 300, next: "Walk 10,000 steps"});
  const {quests} = D.computeDashboard(state);
  for (const quest of quests.ready) state.claimed[D.questKey(quest)] = true;
  assert.deepEqual(D.questSummary(state), {...summary, ready: 0, xp: 0});
  state.lastImport = {filename: "demo-archive.json"};
  assert.equal(D.questSummary(state), null);
});

// Optional side-by-side run against the original files; never bundle the fixtures in ARISE.
if (process.env.ARISE_REFERENCE) test("all supplied days and calibration diagnostics match Python", () => {
  const cwd = process.env.ARISE_REFERENCE;
  const raw = fs.readFileSync(path.join(cwd,"demo_daily.json"),"utf8").replace(/^\uFEFF/, "");
  const {days, sleep_goal_min:goal} = JSON.parse(raw);
  const python = (args, input) => JSON.parse(execFileSync("python", ["-B",...args], {cwd,input,maxBuffer:4e6}));
  const results = S.scoreDays(days,goal);
  assert.equal(results.length,180);
  assert.deepEqual(results,python(["scoring.py"],raw));
  const refs = Object.fromEntries(results.map((r,i) => [r.date,Object.fromEntries(S.TARGETS.map(k =>
    [k,Math.max(0,Math.min(100,(S.value(r,k) ?? 0)*.8 + i%9))]))]));
  const expected = python(["-c",`import json,sys,datetime,calibrate
d,r,g=json.load(sys.stdin)
print(json.dumps(calibrate.calibrate(d,{datetime.date.fromisoformat(k):v for k,v in r.items()},g)))`],
    JSON.stringify([days,refs,goal]));
  const rounded = x => JSON.parse(JSON.stringify(x, (_,v) => typeof v === "number" ? +v.toFixed(8) : v));
  assert.deepEqual(rounded(S.calibrate(days,refs,goal)),rounded(expected));
});

test("iOS effort import uses a single snapshot and widget refresh starts from now", () => {
  const ios = file => fs.readFileSync(path.join(__dirname, "../ios/ARISE", file), "utf8");
  const reader = ios("ARISE/FitnessReadings.swift");
  const effort = reader.slice(reader.indexOf("private func efforts("), reader.indexOf("func enrich("));
  assert.match(effort, /HKWorkoutEffortRelationshipQueryDescriptor/);
  assert.match(effort, /await query\.result\(for: store\)/);
  assert.doesNotMatch(effort, /continuation\.resume/);
  const widget = ios("Glances/Widgets.swift");
  assert.match(widget, /min\(midnight, now\.addingTimeInterval\(900\)\)/);
  assert.doesNotMatch(widget, /day\.date\.addingTimeInterval/);
});

require("../js/profile.js");
require("../js/nutrition.js");
require("../js/merge.js");
require("../js/coach.js");
const coachDate = "2026-12-15";
function coachState() {
  return { scoring:{journal:{},wakeTime:"06:30"}, fitnessHistory:{sleepGoalMin:480,inputs:{},results:{}} };
}
function coachDay(state,age,recovery,sleep=80,strain=null,stress=null) {
  const date=D.keyAdd(coachDate,-age);
  state.fitnessHistory.results[date]={recovery:{score:recovery},sleep:{score:sleep},training:{strain},stress:{score:stress}};
  return date;
}
test("coach excludes stale recovery and includes tonight's latest sleep in the plan",()=>{
  const s=coachState();
  for(let i=1;i<=7;i++) coachDay(s,i,75);
  const p=DailyCoach.plan(s,coachDate);
  assert.equal(p.bedtime,"22:30");
  assert.equal(p.title,"Waiting for today’s recovery");
  for(let i=0;i<7;i++) s.fitnessHistory.inputs[D.keyAdd(coachDate,-i)]={sleep_min:420};
  assert.equal(DailyCoach.plan(s,coachDate).bedtime,"21:00");
  s.scoring.wakeTime="24:60";
  assert.equal(DailyCoach.plan(s,coachDate).bedtime,null);
});
test("coach gates personal comparisons and never treats unknown days as rest",()=>{
  const s=coachState();
  for(let i=1;i<=6;i++) coachDay(s,i,80,90,i<=4?55:null,30);
  coachDay(s,0,68);
  assert.equal(DailyCoach.plan(s,coachDate).usual,null);
  assert.equal(DailyCoach.plan(s,coachDate).title,"Building your baseline");
  coachDay(s,7,80,90,30,30);
  assert.equal(DailyCoach.plan(s,coachDate).title,"Keep today light");
  coachDay(s,0,80,80,56,30);
  assert.equal(DailyCoach.plan(s,coachDate).title,"You’ve reached your usual load");
  coachDay(s,0,80,80,10,50);
  assert.equal(DailyCoach.plan(s,coachDate).title,"Keep today light");
});
test("journal compares next mornings only with five matched yes and no observations",()=>{
  const s=coachState();
  for(let i=1;i<=10;i++){
    s.scoring.journal[D.keyAdd(coachDate,-i)]={walk:i%2===0};
    coachDay(s,i-1,i%2===0 ? 80:65,i===3 ? null:90);
  }
  const insight=()=>DailyCoach.plan(s,coachDate).insights.find(x=>x.key==="walk").pairs;
  assert.deepEqual(insight()[0],{yes:5,no:5,delta:15});
  assert.equal(insight()[1].delta,null);
  delete s.scoring.journal[D.keyAdd(coachDate,-1)];
  assert.equal(insight()[0].delta,null);
  assert.deepEqual(D.normalizeState(JSON.parse(JSON.stringify(s))).scoring.journal,s.scoring.journal);
});

test("AI gets current goals and activity without accounts, credentials, notes or archive data",()=>{
  const s = D.normalizeState({days:{[coachDate]:{steps:4500,exerciseMinutes:16}},
    goals:{steps:8000},cloud:{email:"private@example.com",token:"secret"},
    hunter:{name:"private"},body:{entries:[{date:coachDate,weight:70,notes:"secret"}]}});
  const saved = global.SystemTraining;
  try {
    global.SystemTraining = {coachSummary:()=>({completedSets:3})};
    const summary = DailyCoach.assistantContext(s,coachDate,{date:D.keyAdd(coachDate,-1),ml:900});
    assert.equal(summary.steps,4500);
    assert.equal(summary.stepGoal,8000);
    assert.equal(summary.waterML,null);
    assert.equal(summary.training.completedSets,3);
    assert.doesNotMatch(JSON.stringify(summary),/secret|private|email|token|notes|credentials/);
  } finally { global.SystemTraining=saved; }
});

test("typed questions reach the coach without the dashboard's fixed advice",()=>{
  const s=D.normalizeState({scoring:{journal:{[coachDate]:{feel:1}}}});
  const original=global.SystemTraining;
  try {
    global.SystemTraining={coachSummary:()=>({active:false})};
    const summary=DailyCoach.assistantContext(s,coachDate,null);
    const daily=DailyCoach.plan(s,coachDate);
    const first="How do I do a split squat with a chair?";
    const second="What if I only have five minutes?";
    const prompt=DailyCoach.coachPrompt(first,summary,[]);
    assert.ok(prompt.endsWith(first));
    assert.ok(!prompt.includes(daily.title) && !prompt.includes(daily.reason));
    assert.equal(summary.energyCheckIn,"Drained");
    const follow=DailyCoach.coachPrompt(second,summary,[{question:first,answer:"Use the chair for balance."}]);
    assert.ok(follow.includes(first) && follow.endsWith(second));
    assert.ok(!DailyCoach.coachPrompt(second,summary,[]).includes(first));
  } finally { global.SystemTraining=original; }
});

test("goal profiles provide distinct, balanced targets and training with conservative limits",()=>{
  const profile={age:30,weight:70,height:175,sex:"male",activity:1.6};
  const [gain,cut,recomp]=["gain","cut","recomp"].map(mode=>FitnessProfile.estimate({...profile,mode}));
  assert.equal(recomp.maintenance,2638);
  assert.ok(cut.kcal<recomp.kcal && recomp.kcal<gain.kcal);
  assert.deepEqual([gain.protein,cut.protein,recomp.protein],[112,140,126]);
  for(const t of [gain,cut,recomp]) assert.ok(Math.abs(9*t.fat+4*(t.carbs+t.protein)-t.kcal)<=3);
  assert.equal(FitnessProfile.estimate({...profile,sex:"female",mode:"recomp"}).maintenance,2372);
  assert.ok(FitnessProfile.estimate({...profile,age:16,mode:"cut"}).error);
  assert.ok(FitnessProfile.estimate({...profile,weight:58,mode:"cut"}).error);
  assert.ok(FitnessProfile.estimate({...profile,mode:"constructor"}).error);
  assert.notEqual(FitnessProfile.saved({profile:{...profile,mode:"gain"}}).training,
    FitnessProfile.saved({profile:{...profile,mode:"cut"}}).training);
});
test("food totals count today only and missing macros stay unknown",()=>{
  const state=D.normalizeState({goals:{kcal:2000,protein:100,carbs:240,diet:"Vegetarian"}});
  assert.equal(Nutrition.summary(state,coachDate).kcal.remaining,null);
  state.meals=[{date:coachDate,name:"rajma",kcal:500,protein:18.4},
    {date:coachDate,name:"curd",kcal:150,protein:9.2,carbs:10},
    {date:D.keyAdd(coachDate,-1),name:"rice",kcal:200,protein:4}];
  const n=Nutrition.summary(state,coachDate);
  assert.equal(n.kcal.remaining,1350);
  assert.equal(n.proteinGrams.remaining,72.4);
  assert.equal(n.carbsGrams.remaining,null);
  assert.equal(n.carbsGrams.partial,true);
  const q="what indian diet should i take today to complete my nutrition goal";
  const prompt=DailyCoach.coachPrompt(q,{today:coachDate,nutrition:n,activeKcal:999},[]);
  assert.ok(prompt.includes("Vegetarian") && prompt.includes("1350") && prompt.includes("72.4") && prompt.endsWith(q));
  assert.doesNotMatch(prompt,/activeKcal/);
  assert.equal(DailyCoach.requestedAction(q),"none");
  assert.equal(DailyCoach.requestedAction("Please start my workout"),"start");
  assert.equal(DailyCoach.cleanAnswer("Try rajma and roti. action:ask about nutrition goals"),"Try rajma and roti.");
});
test("food logs survive restore and merge independent entries and deletions",()=>{
  const meal={id:"food-12345",name:"Dal",date:coachDate,kcal:250,protein:12,updatedAt:10};
  const a=D.normalizeState({meals:[meal,{...meal,id:"food-0000",kcal:-1}]});
  const b=D.normalizeState({meals:[{...meal,id:"food-54321"}]});
  assert.equal(a.meals.length,1);
  const merged=SystemMerge.merge(a,b).state;
  assert.equal(merged.meals.length,2);
  b.deleted.meals[meal.id]=15;
  assert.deepEqual(SystemMerge.merge(merged,b).state.meals.map(m=>m.id),["food-54321"]);
});

test("Admin uses separate latest checkpoints on every question, including food questions",()=>{
  const state=D.normalizeState({goals:{profile:{height:180,age:31,weight:70,sex:"male"},gender:"Man"},
    body:{entries:[{date:"2026-12-01",weight:74,waist:86},{date:"2026-12-15",weight:75,waist:0}]}});
  const profile=FitnessProfile.context(state,coachDate);
  assert.equal(profile.weightKG,75);
  assert.equal(profile.waistCM,86);
  assert.equal(profile.waistDate,"2026-12-01");
  assert.equal(profile.bmi,23.1);
  for(const q of ["What should I eat today?","Plan my workout"]){
    const prompt=DailyCoach.coachPrompt(q,{today:coachDate,profile},[]);
    for(const key of ["heightCM","ageYears","sex","gender","weightKG","waistCM"]) assert.ok(prompt.includes(key));
  }
});
test("existing custom reader names and old claim identifiers survive ALTAR rename",()=>{
  const state=D.normalizeState({hunter:{name:"My reader"},claimed:{"old.gate":true}});
  assert.equal(state.hunter.name,"My reader");
  assert.equal(state.claimed["old.gate"],true);
  assert.equal(D.normalizeState({hunter:{name:"SUNG JIN-WOO"}}).hunter.name,"READER 01");
});
