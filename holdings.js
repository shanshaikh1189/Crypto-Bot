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
    String(c.dEx || "").split(/[,/&]+/).map(x => x.trim()).filter(Boolean).forEach(k => ex[k] = 1);
  } else (c.rows || []).forEach(r => {
    const p = num(r.price), v = num(r.val), q = p > 0 && v > 0 ? (r.kind === "usd" ? v/p : v) : 0;
    if(!q) return;
    qty += q; gross += q*p;
    const k = (r.ex || "").trim(); if(k) ex[k] = 1;
  });
  return { qty, gross, cost: gross*(1+f), f, avg: qty ? gross/qty : 0, exchanges: Object.keys(ex) };
}
// Prices for My Coins: 1) CoinGecko top-150 list already loaded, 2) one Binance call for all
// USDT prices, 3) CoinGecko for the rest — one batched call, coin ids remembered on this device.
let bnAll = null, bnAt = 0;
async function binanceAll(){
  if(bnAll && Date.now() - bnAt < 60000) return bnAll;
  for(const host of ["https://data-api.binance.vision", "https://api.binance.com"]){
    try{
      const r = await fetch(`${host}/api/v3/ticker/price`);
      if(!r.ok) continue;
      const j = await r.json(), out = {};
      j.forEach(t => { if(t.symbol.endsWith("USDT")) out[t.symbol.slice(0, -4)] = +t.price; });
      bnAll = out; bnAt = Date.now(); return out;
    }catch(e){}
  }
  return bnAll || {};
}
async function holdingPrices(syms, saved){
  const out = {}, ids = lsGet("cryptobot_cg_ids", {}), need = [];
  let bn = null;
  for(const s of syms){
    const m = marketData.filter(c => (c.symbol||"").toUpperCase() === s).sort((a,b) => b.market_cap - a.market_cap)[0];
    if(m){ out[s] = { price: m.current_price, ch: h24(m), id: m.id, image: m.image }; ids[s] = m.id; continue; }
    if(!bn) bn = await binanceAll();
    const avg = holdingOf(saved[s]).avg, bp = bn[s];
    if(bp && (!avg || (bp/avg < 50 && avg/bp < 50))){ out[s] = { price: bp, id: ids[s] }; continue; }
    need.push(s);
  }
  for(const s of need){                                  // find CoinGecko ids once, then remember them
    if(ids[s]) continue;
    try{
      const j = await fetchJSON(`${API}/search?query=${encodeURIComponent(s)}`, 86400000);
      const c = (j.coins || []).find(x => (x.symbol||"").toUpperCase() === s);
      if(c) ids[s] = c.id;
    }catch(e){}
  }
  lsSet("cryptobot_cg_ids", ids);
  const list = need.filter(s => ids[s]);
  if(list.length){
    try{
      const j = await fetchJSON(`${API}/simple/price?ids=${list.map(s => encodeURIComponent(ids[s])).join(",")}&vs_currencies=usd&include_24hr_change=true`, 60000);
      list.forEach(s => { const p = j[ids[s]]; if(p && p.usd) out[s] = { price: p.usd, ch: p.usd_24h_change, id: ids[s] }; });
    }catch(e){}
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
  const prices = await holdingPrices(syms, saved);
  if(myId !== holdRenderId || currentPage !== "holdings") return;
  let invested = 0, value = 0, known = 0;
  const rows = syms.map(s => {
    const h = holdingOf(saved[s]), p = prices[s];
    const val = p && h.qty ? h.qty*p.price*(1-h.f) : null;
    if(h.qty){ invested += h.cost; if(val != null){ value += val; known += h.cost; } }
    return { s, h, p, val, pnl: val != null ? val - h.cost : null };
  }).sort((a,b) => (b.val ?? b.h.cost) - (a.val ?? a.h.cost));
  const pnl = value - known, pct = known ? pnl/known*100 : 0;
  const missing = rows.filter(r => r.h.qty && r.val == null).map(r => r.s);
  const big = rows.find(r => r.val != null && value > 0 && r.val/value > 0.4 && rows.length > 1);
  const colors = ["#7c5cff","#38bdf8","#22c55e","#f59e0b","#f43f5e","#a78bfa","#14b8a6","#eab308"];
  document.getElementById("holdSummary").innerHTML = `
    <div class="grid g4">
      <div class="stat"><div class="k">Money put in</div><div class="v">${fmtUsd(invested)}</div><div class="n">${syms.length} coin${syms.length === 1 ? "" : "s"}</div></div>
      <div class="stat"><div class="k">Value now</div><div class="v">${known ? fmtUsd(value) : "—"}</div><div class="n">${missing.length ? `Without ${missing.length} coin${missing.length === 1 ? "" : "s"} (no price)` : "After exchange fee"}</div></div>
      <div class="stat"><div class="k">Profit / loss</div><div class="v ${pnl >= 0 ? 'up' : 'down'}">${known ? fmtUsd(pnl, {sign:true}) : "—"}</div><div class="n">${known ? fmtPct(pct) : "Waiting for prices"}</div></div>
      <div class="stat"><div class="k">Biggest coin</div><div class="v">${rows[0] ? esc(rows[0].s) : "—"}</div><div class="n">${rows[0] && rows[0].val != null && value ? Math.round(rows[0].val/value*100) + "% of your money" : ""}</div></div>
    </div>
    ${value > 0 ? `<div class="allocBar">${rows.filter(r => r.val).map((r, i) => `<i style="width:${r.val/value*100}%;background:${colors[i % colors.length]}" title="${esc(r.s)}"></i>`).join("")}</div>
      <div class="row wrap" style="gap:12px;font-size:12px;margin-top:6px">${rows.filter(r => r.val).map((r, i) => `<span><span class="dotc" style="background:${colors[i % colors.length]}"></span>${esc(r.s)} ${Math.round(r.val/value*100)}%</span>`).join("")}</div>` : ""}
    ${missing.length ? `<div class="note" style="margin-top:12px">⏳ No live price yet for <b>${missing.map(esc).join(", ")}</b>. The free price service may be busy — tap ↻ in a minute. Totals above don't include ${missing.length === 1 ? "it" : "them"} yet.</div>` : ""}
    ${big ? `<div class="note warn" style="margin-top:12px">⚠️ <b>${esc(big.s)}</b> is ${Math.round(big.val/value*100)}% of your money. If it drops hard, your whole account drops. Many traders keep any one coin under 20–30%.</div>` : ""}`;
  document.getElementById("holdList").innerHTML = rows.map(({s, h, p, val, pnl}) => {
    if(!h.qty) return `<div class="posCard"><b>${esc(s)}</b> <span class="muted">— no buys entered yet.</span> <button class="link" onclick="openInCalc(${esc(JSON.stringify(s))})">Add them →</button></div>`;
    const be = h.f < 1 ? (h.cost/h.qty)/(1-h.f) : 0;
    return `<div class="posCard">
      <div class="posTop">
        <div class="row">${p && p.image ? `<img src="${esc(p.image)}" alt="" style="width:28px;height:28px;border-radius:50%">` : ""}<div><b style="font-size:17px">${esc(s)}</b>
          <div style="font-size:12.5px;margin-top:2px">${h.exchanges.length ? h.exchanges.map(x => `<span class="badge b-brand">🏦 ${esc(x)}</span>`).join(" ") : `<span class="muted">Exchange not set ·</span> <button class="link" style="font-size:12.5px" onclick="openInCalc(${esc(JSON.stringify(s))})">add it</button>`}</div></div></div>
        <div class="mono" style="font-size:18px;font-weight:800;text-align:right">${pnl != null ? `<span class="${pnl >= 0 ? 'up' : 'down'}">${fmtUsd(pnl, {sign:true})} (${fmtPct(pnl/h.cost*100, 1)})</span>` : `<span class="muted" style="font-size:13px">No live price</span>`}</div>
      </div>
      <div class="posNums hold">
        <div><div class="k">Money put in</div><div class="v">${fmtUsd(h.cost)}</div></div>
        <div><div class="k">Value now</div><div class="v ${pnl == null ? '' : pnl >= 0 ? 'up' : 'down'}">${val != null ? fmtUsd(val) : "—"}</div></div>
        <div><div class="k">Coins</div><div class="v">${fmtQty(h.qty)}</div></div>
        <div><div class="k">My average</div><div class="v">${fmtPrice(h.avg)}</div></div>
        <div><div class="k">Price now</div><div class="v">${p ? fmtPrice(p.price) : "—"} ${p && p.ch != null ? `<span style="font-size:12px">${chg(p.ch)}</span>` : ""}</div></div>
      </div>
      ${p && (h.avg/p.price > 4 || p.price/h.avg > 4) ? `<div class="note warn" style="margin-bottom:8px">⚠️ Your average ${fmtPrice(h.avg)} is about ${h.avg > p.price ? Math.round(h.avg/p.price) + "× higher" : Math.round(p.price/h.avg) + "× lower"} than today's price. Did you miss a zero? Check it in <button class="link" onclick="openInCalc(${esc(JSON.stringify(s))})">Edit / plan</button>.</div>` : ""}
      ${num(saved[s].sl) || num(saved[s].tp) ? `<div class="row wrap" style="gap:6px;margin-bottom:6px">${num(saved[s].sl) ? `<span class="badge ${p && p.price <= num(saved[s].sl) ? 'b-red' : 'b-gray'}">🛑 Stop ${fmtPrice(num(saved[s].sl))}${p && p.price <= num(saved[s].sl) ? " — HIT" : ""}</span>` : ""}${num(saved[s].tp) ? `<span class="badge ${p && p.price >= num(saved[s].tp) ? 'b-green' : 'b-gray'}">🎯 Target ${fmtPrice(num(saved[s].tp))}${p && p.price >= num(saved[s].tp) ? " — HIT" : ""}</span>` : ""}<span class="muted" style="font-size:12px">🔔 Telegram alert on</span></div>` : ""}
      <div class="muted" style="font-size:12.5px">Break-even ${fmtPrice(be)}${p && p.price < be ? ` · price needs ${fmtPct((be/p.price-1)*100, 1)} to get back to zero` : p ? " · you are in profit ✅" : ""}</div>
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

// Telegram alerts card (Settings page)
const _renderSettingsBase = renderSettings;
renderSettings = function(){
  _renderSettingsBase();
  const grid = document.querySelector("#page-settings .grid"); if(!grid) return;
  const card = document.createElement("div");
  card.className = "card"; card.id = "alertCard";
  card.innerHTML = `<h2>🔔 Telegram alerts</h2>
    <p class="lead">Your bot checks every 5 minutes — even when this app is closed — and messages you on Telegram when:</p>
    <ul class="sub" style="font-size:13.5px;margin:0 0 12px;padding-left:18px;line-height:1.7">
      <li>a practice trade hits its <b>stop-loss</b> or <b>target</b></li>
      <li>a coin in <b>My Coins</b> moves ±10% in 24h, falls 20% below what you paid, or gets back above break-even</li>
      <li>a coin in My Coins or your halal list gets a <b>volume spike</b> (3× normal, price up)</li>
      <li>every morning at ~9:00 (Pakistan time): a summary of your coins</li>
    </ul>
    <div class="row wrap"><button class="btn" onclick="alertAction({test:true})">📨 Send test message</button><button class="btn ghost" onclick="alertAction({summary:true})">☀️ Send my coins summary now</button></div>
    <div class="hint" id="alertMsg">Alerts use the data saved in your account, so stay logged in and synced.</div>`;
  grid.appendChild(card);
};
async function alertAction(body){
  const el = document.getElementById("alertMsg");
  if(typeof sb === "undefined" || !sb || !cloudUser){ if(el){ el.className = "hint down"; el.textContent = "Log in first (Account card above)."; } return; }
  if(el){ el.className = "hint"; el.textContent = "Sending…"; }
  await flushPush();
  const { data, error } = await sb.functions.invoke("telegram-alerts", { body });
  if(!el) return;
  if(error || !data || !data.ok){ el.className = "hint down"; el.textContent = "Couldn't send: " + ((data && data.error) || (error && error.message) || "unknown error"); }
  else { el.className = "hint up"; el.textContent = `Sent ✅ (${data.sent} message${data.sent === 1 ? "" : "s"}) — check Telegram.`; }
}
