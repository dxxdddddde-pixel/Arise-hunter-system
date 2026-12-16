const test = require("node:test");
const assert = require("node:assert/strict");
global.window = {};
require("../js/lean.js");
const plan = window.LeanPlan;
const build = n => plan.build(n,(name,sets,reps)=>({name,sets,reps}));

test("26 weeks include active days, Sunday mobility and every lifting routine", () => {
  assert.equal(plan.weeks.length,26);
  for (let n=1;n<=26;n++) {
    const week = build(n);
    assert.equal(week.filter(d=>d.length).length,n<=8?6:7);
    week.forEach((day,i)=>{
      for (const ex of day) assert.ok(ex.cue && ex.guide && ex.sets && ex.reps && ex.repMax>=ex.reps);
      if (i===6 || (n<=8 && [2,5].includes(i))) return;
      assert.match(plan.guide(n,i),/Warm-up.*Ramp-up.*Cooldown/);
      assert.ok(day.some(ex=>ex.guide.includes("Functional")));
    });
  }
});
test("opening week, duration, per-side dosing, deloads and peak volume", () => {
  assert.equal(build(1)[0][0].sets,2);
  assert.equal(build(2)[0][0].sets,3);
  assert.equal(build(1)[2][0].reps,1200);
  assert.match(build(1)[0][7].guide,/side/);
  for (const n of [8,16,24]) {
    assert.equal(build(n)[0][0].sets,Math.ceil(build(n-1)[0][0].sets/2));
    assert.match(build(n)[0][0].guide,/RIR 4/);
  }
  assert.equal(build(21)[0][3].sets,5);
  assert.equal(build(23)[0][3].sets,4);
});
