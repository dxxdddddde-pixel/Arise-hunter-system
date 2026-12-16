(function(){
  "use strict";
  const $=id=>document.getElementById(id);
  const modes={
    gain:{label:"Gain",factor:1.05,protein:1.6,fat:0.25,
      training:"Three nonconsecutive strength days. Try squat, chest press, row and hip hinge for 2–3 sets of 8–12. Add reps before weight when form stays steady."},
    cut:{label:"Cut",factor:0.9,protein:2,fat:0.25,
      training:"Keep two or three full-body strength days. Try split squats, rows, push-ups and hip hinges for 2 sets of 8–12. Add easy walks on other days as tolerated."},
    recomp:{label:"Recomp",factor:1,protein:1.8,fat:0.28,
      training:"Alternate two full-body days. A: squat, push-up and row. B: hip hinge, overhead press and pulldown. Try 2 sets of 8–12 each, with a rest day between sessions."}
  };
  const genders=["Prefer not to say","Woman","Man","Nonbinary","Another gender"];
  const activity=[["1.4","Mostly seated"],["1.6","Lightly active"],["1.8","Active"],["2","Very active"]];
  function estimate(p) {
    const mode=modes[p.mode];
    if (!Object.hasOwn(modes,p.mode) || !["male","female"].includes(p.sex) ||
      !activity.some(([n])=>Number(n)===p.activity) || !Number.isInteger(p.age) ||
      !Number.isFinite(p.height) || !Number.isFinite(p.weight) ||
      p.age<20 || p.age>78 || p.height<120 || p.height>230 || p.weight<35 || p.weight>300)
      return {error:"Enter an adult profile, activity level and formula setting to estimate targets."};
    const bmi=p.weight/(p.height/100)**2;
    if (bmi<18.5 || bmi>=40 || (p.mode==="cut" && bmi<20))
      return {error:"This profile is outside the calculator’s range for that goal. Ask a registered dietitian for individual targets."};
    const resting=10*p.weight+6.25*p.height-5*p.age+(p.sex==="male"?5:-161);
    const maintenance=Math.round(resting*p.activity);
    const kcal=Math.round(maintenance*mode.factor/10)*10;
    if (kcal<1500 || kcal>5000 || kcal<=resting)
      return {error:"This estimate is outside the supported calorie range. Use professionally set goals instead."};
    const protein=Math.round(Math.min(mode.protein*p.weight,(0.55-mode.fat)*kcal/4));
    const fat=Math.round(kcal*mode.fat/9);
    const carbs=Math.round((kcal-4*protein-9*fat)/4);
    return {maintenance,kcal,protein,fat,carbs};
  }
  function saved(goals){
    const profile=goals.profile;
    if (!profile || !Object.hasOwn(modes,profile.mode)) return null;
    const targets=estimate(profile);
    return targets.error ? null : {mode:profile.mode,training:modes[profile.mode].training,
      kcal:targets.kcal,protein:targets.protein,carbs:targets.carbs,fat:targets.fat};
  }
  let health={};
  function context(state, today=window.SystemData.todayKey()) {
    const profile=state.goals?.profile || {};
    const source=state.lastImport?.filename==="demo-archive.json" ? {} : health;
    const entries=(state.body?.entries || []).filter(e=>e.date<=today);
    const weight=entries.filter(e=>e.weight>0).at(-1);
    const waist=entries.filter(e=>e.waist>0).at(-1);
    const heightCM=source.heightCM || profile.height || null;
    const weightKG=weight?.weight || source.weightKG || profile.weight || null;
    const ageYears=source.ageYears || profile.age || null;
    const sex=source.sex || profile.sex || null;
    const declared=state.goals?.gender ?? profile.gender;
    const gender=genders.includes(declared) && declared!==genders[0] ? declared : null;
    const bmi=heightCM && weightKG ? Math.round(weightKG/(heightCM/100)**2*10)/10 : null;
    const current=estimate({...profile,age:ageYears,height:heightCM,weight:weightKG,sex});
    return {heightCM,ageYears,sex,gender,weightKG,waistCM:waist?.waist || null,bmi,
      weightDate:weight?.date,waistDate:waist?.date,
      weightSource:weight ? "Body Log" : source.weightKG ? "Apple Health" : weightKG ? "Profile" : null,
      estimatedMaintenanceKcal:current.maintenance};
  }
  function render(state) {
    const p=context(state);
    $("profileGender").value=p.gender || genders[0];
    const rows=[["Height",p.heightCM," cm"],["Age",p.ageYears," years"],["Biological sex",p.sex],
      ["BMI",p.bmi],["Weight",p.weightKG," kg"],["Waist",p.waistCM," cm"]];
    $("profileDetails").innerHTML=rows.map(([label,value,unit])=>
      `<div><dt>${label}</dt><dd>${value ? window.SystemUI.escape(String(value))+(unit||"") : "—"}</dd></div>`).join("");
    const fields=["heightCM","ageYears","sex"].filter(k=>health[k]).map(k=>({heightCM:"height",ageYears:"age",sex:"sex"})[k]);
    $("profileOrigin").textContent=[
      state.lastImport?.filename==="demo-archive.json" ? "Sample mode" : fields.length ? "Apple Health · "+fields.join(", ") : "Connect Apple Health or use your manual profile.",
      "Gender is optional and entered manually.",
      p.weightSource ? "Weight · "+p.weightSource+" "+(p.weightDate || "") : "",
      p.waistDate ? "Waist · "+p.waistDate : "", "Log weight and waist every 14 days."
    ].filter(Boolean).join("  ");
  }
  function mount(ctx) {
    for (const label of genders) $("profileGender").append(new Option(label,label));
    $("profileGender").onchange=()=>{
      ctx.getState().goals.gender=$("profileGender").value;
      ctx.commit("settings");
    };
    $("profileEdit").onclick=()=>edit(ctx);
    $("profileSync").hidden=!window.webkit?.messageHandlers?.ariseBridge;
    $("profileSync").onclick=()=>$("syncBtn").click();
    window.addEventListener("altar:profile",({detail})=>{health=detail || {};render(ctx.getState());});
  }
  function edit(ctx) {
    const state=ctx.getState(), current=context(state);
    const p={...state.goals.profile,height:current.heightCM,weight:current.weightKG,age:current.ageYears,sex:current.sex,gender:current.gender};
    const latest=state.body?.entries?.filter(e=>e.weight>0).at(-1);
    const field=(key,name,lo,hi,value,step=1)=>`<label class="train-field"><span>${name}</span>
      <input id="pf-${key}" type="number" min="${lo}" max="${hi}" step="${step}" required value="${Number.isFinite(value)?value:""}"></label>`;
    const select=(key,label,items,current)=>`<label class="train-field"><span>${label}</span><select id="pf-${key}" required>${items.map(([value,text])=>
      `<option value="${value}" ${value===current?"selected":""}>${text}</option>`).join("")}</select></label>`;
    function read(){
      const val=k=>$("pf-"+k).value;
      return {age:+val("age"),height:+val("height"),weight:+val("weight"),gender:val("gender"),
        sex:val("sex"),mode:val("mode"),activity:+val("activity")};
    }
    function preview(){
      const profile=read(), t=estimate(profile), mode=modes[profile.mode];
      $("pf-result").textContent=t.error || `${mode.label} · ${t.kcal} kcal/day (estimated maintenance ${t.maintenance}). Protein ${t.protein} g · Carbs ${t.carbs} g · Fat ${t.fat} g.`;
      $("pf-workout").textContent=t.error?"":"Approximate energy split: "+
        Math.round(400*t.protein/t.kcal)+"% protein, "+Math.round(400*t.carbs/t.kcal)+"% carbs, "+
        Math.round(900*t.fat/t.kcal)+"% fat. "+mode.training;
      return !t.error;
    }
    window.SystemUI.openModal({eyebrow:"Nutrition & training",title:"Profile and goal",
      body:`<div id="pf-form"><p>Starting estimates for healthy adults aged 20–78. Skip this calculator during pregnancy, while breastfeeding, or if you need a clinical diet or eating disorder support.</p>
      ${select("mode","Goal",Object.entries(modes).map(([k,v])=>[k,v.label]),p.mode||"recomp")}
      <div class="pf-grid">${field("height","Height · cm",120,230,p.height,0.1)}
      ${field("weight","Weight · kg",35,300,p.weight??latest?.weight,0.1)}
      ${field("age","Age · years",20,78,p.age)}
      ${select("gender","Gender · optional",genders.map(g=>[g,g]),p.gender)}</div>
      ${select("sex","Sex used for the equation",[["","Choose a formula"],["female","Female"],["male","Male"]],p.sex)}
      ${select("activity","Usual activity including training",[["","Choose activity"],...activity],String(p.activity))}
      <p id="pf-result" role="status"></p><p id="pf-workout"></p>
      <details><summary>How estimates work</summary>
      <p>Mifflin–St Jeor uses age, height, weight and the chosen sex coefficient. Gender is for your profile only. Activity multipliers are 1.4, 1.6, 1.8 and 2.0. ARISE uses +5% for gain, −10% for cut and maintenance for recomp.</p>
      <p>Protein starts at 1.6, 2.0 or 1.8 g/kg respectively, capped to leave room for carbs. Fat supplies 25%, 25% or 28% of energy. Carbs use the remainder. Review estimates when your weight or activity changes.</p></details>
      <p>Apply replaces your daily targets. Your profile and food log are included in backups. Training suggestions leave your current plan intact.</p></div>`,
      actions:[{label:"Cancel"},{label:"Apply targets",kind:"primary",onClick:()=>{
        for (const input of document.querySelectorAll("#pf-form input,#pf-form select")) if (!input.reportValidity()) return true;
        if (!preview()) return true;
        const profile=read(), {kcal,protein,carbs,fat}=estimate(profile);
        Object.assign(ctx.getState().goals,{profile,gender:profile.gender,kcal,protein,carbs,fat});
        return !ctx.commit("settings");
      }}]});
    $("pf-form").oninput=preview;
    preview();
  }
  window.FitnessProfile={estimate,saved,edit,context,render,mount};
})();
