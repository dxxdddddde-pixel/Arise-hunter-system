(function () {
  "use strict";
  const D = window.SystemData, UI = window.SystemUI;
  const $ = id => document.getElementById(id);
  const diets = ["No preference", "Vegetarian", "Vegetarian with eggs", "Vegan", "Non-vegetarian"];
  const round = n => Math.round(n*10)/10;
  function summary(state, date) {
    const meals = (state.meals || []).filter(m=>m.date===date);
    const goals = state.goals || {};
    function progress(k, limit) {
      const goal = Number.isFinite(goals[k]) && goals[k]>0 && goals[k]<=limit ? goals[k] : null;
      const known=meals.filter(m=>Number.isFinite(m[k]) && m[k]>=0);
      const logged = round(known.reduce((sum,m)=>sum+m[k],0));
      const partial=known.length!==meals.length;
      return {goal, logged, partial, remaining:goal == null || partial || !meals.length ? null : Math.max(0,round(goal-logged))};
    }
    return {kcal:progress("kcal",99999),proteinGrams:progress("protein",9999),
      carbsGrams:progress("carbs",9999),fatGrams:progress("fat",9999),
      goal:window.FitnessProfile.saved(goals)?.mode,
      preference:diets.includes(goals.diet) ? goals.diet : diets[0],
      entries:meals.length, recentFoods:meals.slice(-5).map(m=>m.name)};
  }

  function render(state, today) {
    const day=$("foodDay");
    day.max=today;
    if (!day.value || !$("foodHistory").open) day.value=today;
    const info=summary(state,today);
    $("foodGoals").textContent=info.kcal.goal || info.proteinGrams.goal ? "Edit goals" : "Set goals";
    function meter({goal,logged,remaining,partial},unit) {
      const hint=partial ? "Partial log" : !goal ? "No target set" : !info.entries ? "Nothing logged" :
        logged>goal ? round(logged-goal)+" "+unit+" over" : remaining+" "+unit+" left";
      return `<div><strong>${logged}</strong>${goal ? " / "+goal : ""} ${unit}
        ${goal ? `<progress aria-label="${unit} logged" value="${Math.min(logged,goal)}" max="${goal}"></progress>` : ""}
        <small>${hint}</small></div>`;
    }
    $("foodTotals").innerHTML=meter(info.kcal,"kcal")+meter(info.proteinGrams,"g protein");
    if (info.carbsGrams.goal || info.fatGrams.goal) $("foodTotals").innerHTML+=meter(info.carbsGrams,"g carbs")+meter(info.fatGrams,"g fat");
    const plan=window.FitnessProfile.saved(state.goals);
    $("foodProfile").textContent=plan ? "Profile & goal · "+plan.mode : "Profile & goal calculator";
    $("goalWorkout").hidden=!plan;
    $("goalWorkout").textContent=plan?.training || "";
    const date=day.value, totals=summary(state,date);
    $("foodList").innerHTML=totals.entries ? `<p>${totals.kcal.logged} kcal · ${totals.proteinGrams.logged} g protein</p>` : "<p>No meals logged on this date.</p>";
    for (const meal of state.meals.filter(m=>m.date===date).reverse()) {
      const button=document.createElement("button");
      button.dataset.meal=meal.id;
      button.textContent=meal.name+" · "+meal.kcal+" kcal · "+meal.protein+" g protein ›";
      $("foodList").append(button);
    }
  }
  function field(id,label,type,value,limits="") {
    return `<label class="train-field"><span>${label}</span><input id="${id}" type="${type}" value="${UI.escape(String(value ?? ""))}" ${limits}></label>`;
  }
  function editGoals(ctx) {
    const info=summary(ctx.getState(),D.todayKey());
    UI.openModal({eyebrow:"Nutrition",title:"Your daily goals",
      body:field("goalKcal","Calories · kcal","number",info.kcal.goal,'min="1" max="99999" step="1"')+
        field("goalProtein","Protein · grams","number",info.proteinGrams.goal,'min="0.1" max="9999" step="0.1"')+
        field("goalCarbs","Carbs · grams","number",info.carbsGrams.goal,'min="0.1" max="9999" step="0.1"')+
        field("goalFat","Fat · grams","number",info.fatGrams.goal,'min="0.1" max="9999" step="0.1"')+
        `<label class="train-field"><span>Food preference</span><select id="goalDiet">${diets.map(d=>`<option ${d===info.preference ? "selected" : ""}>${d}</option>`).join("")}</select></label>
        <p>Enter your own targets. Leave a field blank to clear that goal. Food logs and goals are included in your ALTAR backups.</p>`,
      actions:[{label:"Cancel"},{label:"Save goals",kind:"primary",onClick:()=>{
        for (const id of ["goalKcal","goalProtein","goalCarbs","goalFat"]) if (!$(id).reportValidity()) return true;
        const goals=ctx.getState().goals;
        goals.kcal=$("goalKcal").valueAsNumber || null;
        goals.protein=$("goalProtein").valueAsNumber || null;
        goals.carbs=$("goalCarbs").valueAsNumber || null;
        goals.fat=$("goalFat").valueAsNumber || null;
        goals.diet=$("goalDiet").value;
        return !ctx.commit("settings");
      }}]});
  }
  function editFood(ctx, meal) {
    const today=D.todayKey();
    const actions=[{label:"Cancel"}];
    if (meal) actions.push({label:"Delete",kind:"danger",onClick:()=>{
      UI.openModal({title:"Delete food entry?",body:"<p>"+UI.escape(meal.name)+"</p>",actions:[
        {label:"Cancel"},{label:"Delete",kind:"danger",onClick:()=>{
          const state=ctx.getState();
          state.deleted.meals[meal.id]=Date.now();
          state.meals=state.meals.filter(m=>m.id!==meal.id);
          return !ctx.commit("meals");
        }}]});
      return true;
    }});
    actions.push({label:"Save",kind:"primary",onClick:()=>{
      const name=$("mealName");
      name.setCustomValidity(name.value.trim() ? "" : "Enter a food or meal.");
      for (const key of ["mealName","mealDate","mealKcal","mealProtein","mealCarbs","mealFat"]) if (!$(key).reportValidity()) return true;
      const state=ctx.getState();
      const record={id:meal?.id || Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
        date:$("mealDate").value,name:name.value.trim(),kcal:$("mealKcal").valueAsNumber,
        protein:$("mealProtein").valueAsNumber,carbs:$("mealCarbs").value ? $("mealCarbs").valueAsNumber : null,
        fat:$("mealFat").value ? $("mealFat").valueAsNumber : null,updatedAt:Date.now(),updatedBy:state.sync.deviceId};
      if (meal) state.meals=state.meals.map(m=>m.id===meal.id ? record : m);
      else state.meals.push(record);
      $("foodDay").value=record.date;
      $("foodHistory").open=true;
      return !ctx.commit("meals");
    }});
    UI.openModal({eyebrow:"Nutrition",title:meal ? "Edit food" : "Log food",
      body:field("mealName","Food and portion","text",meal?.name,'required maxlength="80" placeholder="e.g. 1 bowl of rajma"')+
        field("mealDate","Date","date",meal?.date || today,`required max="${today}"`)+
        field("mealKcal","Calories · kcal","number",meal?.kcal,'required min="0" max="99999" step="1"')+
        field("mealProtein","Protein · grams","number",meal?.protein,'required min="0" max="9999" step="0.1"')+
        field("mealCarbs","Carbs · grams (optional)","number",meal?.carbs,'min="0" max="9999" step="0.1"')+
        field("mealFat","Fat · grams (optional)","number",meal?.fat,'min="0" max="9999" step="0.1"')+
        "<p>Use the nutrition values for the portion you ate. ALTAR only counts food you log.</p>",actions});
  }
  function mount(ctx) {
    $("foodProfile").onclick=()=>window.FitnessProfile.edit(ctx);
    $("foodGoals").onclick=()=>editGoals(ctx);
    $("foodAdd").onclick=()=>editFood(ctx);
    $("foodDay").onchange=()=>render(ctx.getState(),D.todayKey());
    $("foodList").onclick=e=>{
      const meal=ctx.getState().meals.find(m=>m.id===e.target.dataset.meal);
      if (meal) editFood(ctx,meal);
    };
  }
  window.Nutrition={summary,render,mount};
})();
