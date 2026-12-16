(function(){
  "use strict";
  const $=id=>document.getElementById(id);
  const genders=["Prefer not to say","Woman","Man","Nonbinary","Another gender"];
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
    return {heightCM,ageYears,sex,gender,weightKG,waistCM:waist?.waist || null,bmi,
      weightDate:weight?.date,waistDate:waist?.date,
      weightSource:weight ? "Body Log" : source.weightKG ? "Apple Health" : weightKG ? "Profile" : null};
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
    const p=ctx.getState().goals.profile || {};
    function input(key,label,max) {
      const value=Number.isFinite(p[key]) ? p[key] : "";
      return '<label class="train-field">'+label+'<input id="pf-'+key+'" type="number" min="1" max="'+max+'" step="'+(key==="age"?1:0.1)+'" value="'+value+'"></label>';
    }
    window.SystemUI.openModal({eyebrow:"Body Log",title:"Manual profile",
      body:'<p>Apple Health and Body Log measurements take priority. Leave any field blank to clear its manual value.</p><div class="pf-grid">'+
        input("height","Height (cm)",300)+input("weight","Weight (kg)",700)+input("age","Age (years)",130)+
        '<label class="train-field">Biological sex<select id="pf-sex"><option value="">Unspecified</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label></div>',
      actions:[{label:"Cancel"},{label:"Save",kind:"primary",onClick:()=>{
        const profile={...p,sex:$("pf-sex").value};
        for(const key of ["height","weight","age"]){
          const field=$("pf-"+key);
          if(!field.reportValidity()) return true;
          profile[key]=field.valueAsNumber || null;
        }
        ctx.getState().goals.profile=profile;
        return !ctx.commit("settings");
      }}]});
    $("pf-sex").value=p.sex || "";
  }
  window.FitnessProfile={context,render,mount};
})();
