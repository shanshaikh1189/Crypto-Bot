// =====================================================================
// My Coins — real holdings, built from the coins saved in the Calculator
// =====================================================================
let holdPrices = {};

// Same maths as the calculator, for one saved coin
function holdingOf(c){
  const f = num(c.fee)/100, ex = {};
  let qty = 0, gross = 0;
  if(c.mode === "direct"){
    const avg = num(c.dAvg), v = num(c.dVal), q = c.dKind === "usd" ? (avg ? v/avg : 0) : v;
    if(q > 0 && avg > 0){ qty = q; gross = q*avg; }
  } else (c.rows || []).forEach(r => {
    const p = num(r.price), v = num(r.val), q = p > 0 && v > 0 ? (r.kind === "usd" ? v/p : v) : 0;
    if(!q) return;
    qty += q; gross += q*p;
    const k = (r.ex || "").trim(); if(k) ex[k] = 1;
  });
  return { qty, gross, cost: gross*(1+f), f, avg: qty ? gross/qty : 0, exchanges: Object.keys(ex) };
}
async function holdingPrices(syms){
  const out = {};
  for(const s of syms){
    const m = marketData.filter(c => (c.symbol||"").toUpperCase() === s).sort((a,b) => b.market_cap - a.market_cap)[0];
    if(m){ out[s] = { price: m.current_price, ch: h24(m), id: m.id, image: m.image }; continue; }
    const cached = holdPrices[s];
    if(cached && Date.now() - cached.at < 120000){ out[s] = cached; continue; }
    try{ const r = await getLivePrice(s); if(r){ holdPrices[s] = { price: r.price, at: Date.now() }; out[s] = holdPrices[s]; } }catch(e){}
  }
  return out;
}
function openInCalc(sym){ go("calc"); loadCalc(sym); }
function addHoldingCoin(){ go("calc"); newCalc(); toast("Type the coin, add your buys, then tap 💾 Save", "ok"); }

let holdRenderId = 0;
async function renderHoldings(){
  const el = document.getElementById("page-holdings");
  const saved = savedCalcs(), syms = Object.keys(saved);
  if(!syms.length){
    el.innerHTML = `<div class="hero" style="text-align:center;padding:28px 20px">
      <div style="font-size:40px">💰</div><h2 style="margin:6px 0">Track the coins you really own</h2>
      <p class="sub" style="max-width:460px;margin:0 auto 14px">Open the Calculator, type the coin and your buys (price + amount, any exchange) and tap <b>💾 Save</b>. Every saved coin shows up here with its live value and profit/loss.</p>
      <button class="btn" onclick="addHoldingCoin()">＋ Add my first coin</button></div>`;
    return;
  }
  const myId = ++holdRenderId;
  if(!el.querySelector("#holdList")) el.innerHTML = `<div id="holdSummary"></div><div class="sectionHead"><h3>My coins</h3><button class="btn sm" onclick="addHoldingCoin()">＋ Add coin</button></div><div id="holdList" class="grid" style="gap:10px"><div class="card empty">⏳ Getting live prices…</div></div>`;
  const prices = await holdingPrices(syms);
  if(myId !== holdRenderId || currentPage !== "holdings") return;
  let invested = 0, value = 0, known = 0;
  const rows = syms.map(s => {
    const h = holdingOf(saved[s]), p = prices[s];
    const val = p && h.qty ? h.qty*p.price*(1-h.f) : null;
    if(h.qty){ invested += h.cost; if(val != null){ value += val; known += h.cost; } }
    return { s, h, p, val, pnl: val != null ? val - h.cost : null };
  }).sort((a,b) => (b.val ?? b.h.cost) - (a.val ?? a.h.cost));
  const pnl = value - known, pct = known ? pnl/known*100 : 0;
  const big = rows.find(r => r.val != null && value > 0 && r.val/value > 0.4 && rows.length > 1);
  const colors = ["#7c5cff","#38bdf8","#22c55e","#f59e0b","#f43f5e","#a78bfa","#14b8a6","#eab308"];
  document.getElementById("holdSummary").innerHTML = `
    <div class="grid g4">
      <div class="stat"><div class="k">Value now</div><div class="v">${fmtUsd(value)}</div><div class="n">After exchange fee</div></div>
      <div class="stat"><div class="k">Money put in</div><div class="v">${fmtUsd(invested)}</div><div class="n">${syms.length} coin${syms.length === 1 ? "" : "s"}</div></div>
      <div class="stat"><div class="k">Profit / loss</div><div class="v ${pnl >= 0 ? 'up' : 'down'}">${fmtUsd(pnl, {sign:true})}</div><div class="n">${fmtPct(pct)}</div></div>
      <div class="stat"><div class="k">Biggest coin</div><div class="v">${rows[0] ? esc(rows[0].s) : "—"}</div><div class="n">${rows[0] && rows[0].val != null && value ? Math.round(rows[0].val/value*100) + "% of your money" : ""}</div></div>
    </div>
    ${value > 0 ? `<div class="allocBar">${rows.filter(r => r.val).map((r, i) => `<i style="width:${r.val/value*100}%;background:${colors[i % colors.length]}" title="${esc(r.s)}"></i>`).join("")}</div>
      <div class="row wrap" style="gap:12px;font-size:12px;margin-top:6px">${rows.filter(r => r.val).map((r, i) => `<span><span class="dotc" style="background:${colors[i % colors.length]}"></span>${esc(r.s)} ${Math.round(r.val/value*100)}%</span>`).join("")}</div>` : ""}
    ${big ? `<div class="note warn" style="margin-top:12px">⚠️ <b>${esc(big.s)}</b> is ${Math.round(big.val/value*100)}% of your money. If it drops hard, your whole account drops. Many traders keep any one coin under 20–30%.</div>` : ""}`;
  document.getElementById("holdList").innerHTML = rows.map(({s, h, p, val, pnl}) => {
    if(!h.qty) return `<div class="posCard"><b>${esc(s)}</b> <span class="muted">— no buys entered yet.</span> <button class="link" onclick="openInCalc(${esc(JSON.stringify(s))})">Add them →</button></div>`;
    const be = h.f < 1 ? (h.cost/h.qty)/(1-h.f) : 0;
    return `<div class="posCard">
      <div class="posTop">
        <div class="row">${p && p.image ? `<img src="${esc(p.image)}" alt="" style="width:28px;height:28px;border-radius:50%">` : ""}<div><b style="font-size:17px">${esc(s)}</b>
          <div class="muted" style="font-size:12px">${h.exchanges.length ? esc(h.exchanges.join(", ")) : "Exchange not set"}</div></div></div>
        <div class="mono" style="font-size:18px;font-weight:800;text-align:right">${pnl != null ? `<span class="${pnl >= 0 ? 'up' : 'down'}">${fmtUsd(pnl, {sign:true})} (${fmtPct(pnl/h.cost*100, 1)})</span>` : `<span class="muted" style="font-size:13px">No live price</span>`}</div>
      </div>
      <div class="posNums">
        <div><div class="k">My average</div><div class="v">${fmtPrice(h.avg)}</div></div>
        <div><div class="k">Price now</div><div class="v">${p ? fmtPrice(p.price) : "—"} ${p && p.ch != null ? `<span style="font-size:12px">${chg(p.ch)}</span>` : ""}</div></div>
        <div><div class="k">Coins</div><div class="v">${fmtQty(h.qty)}</div></div>
        <div><div class="k">Value</div><div class="v">${val != null ? fmtUsd(val) : "—"}</div></div>
      </div>
      <div class="muted" style="font-size:12.5px">Put in ${fmtUsd(h.cost)} · break-even ${fmtPrice(be)}${p && p.price < be ? ` · needs ${fmtPct((be/p.price-1)*100, 1)} to get back to zero` : ""}</div>
      <div class="row wrap" style="margin-top:10px;gap:8px">
        <button class="btn ghost sm" onclick="openInCalc(${esc(JSON.stringify(s))})">🧮 Edit / plan</button>
        ${p && p.id ? `<button class="btn ghost sm" onclick="openReport('${esc(p.id)}')">📋 Report</button>` : ""}
      </div>
    </div>`;
  }).join("");
}

// Mobile "More" menu
function openMore(){
  openModal("More", `<div class="grid" style="gap:10px">
    <button class="moreBtn" onclick="closeModal();go('trades')"><span>💼</span><div><b>Practice trades</b><small>Paper trading with $10,000 pretend money</small></div></button>
    <button class="moreBtn" onclick="closeModal();go('learn')"><span>📘</span><div><b>Learn</b><small>Daily routine, golden rules, word list</small></div></button>
    <button class="moreBtn" onclick="closeModal();go('settings')"><span>⚙️</span><div><b>Settings & account</b><small>Login, halal list, risk per trade</small></div></button>
  </div>`);
}
