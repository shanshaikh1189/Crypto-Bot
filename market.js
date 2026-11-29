// =====================================================================
// Sectors (money rotation) from CoinGecko + 4-hour candles from Binance
// =====================================================================

// ---------------- SECTORS ----------------
let sectorData = [], sectorAt = 0, sectorLoading = null;
const SECTOR_SKIP = /portfolio|launchpool|launchpad|holdings|alleged|made in|index|wrapped|stablecoin|bridged|tokenized|fan token|exchange-based|centralized exchange|yield-bearing|binance alpha|seed|ftx|mev|governance|proof of|layer 0|usd |eur |world liberty|alpha spotlight/i;

async function loadSectors(force){
  if(!force && sectorData.length && Date.now() - sectorAt < 300000) return sectorData;
  if(sectorLoading) return sectorLoading;
  sectorLoading = (async () => {
    try{
      const j = await fetchJSON(`${API}/coins/categories?order=market_cap_change_24h_desc`);
      sectorData = (j || []).filter(c => c.market_cap >= 200e6 && c.volume_24h >= 10e6 && c.market_cap_change_24h != null && !SECTOR_SKIP.test(c.name || ""))
        .map(c => ({ id: c.id, name: c.name, mcap: c.market_cap, chg: c.market_cap_change_24h, vol: c.volume_24h, top: c.top_3_coins || [] }));
      sectorAt = Date.now();
      return sectorData;
    } finally { sectorLoading = null; }
  })();
  return sectorLoading;
}
function sectorMood(s){
  const act = s.mcap ? s.vol / s.mcap : 0;
  if(s.chg >= 3 && act >= 0.08) return { label: "🔥 Money flowing in", cls: "b-green" };
  if(s.chg >= 1) return { label: "Warming up", cls: "b-green" };
  if(s.chg <= -3) return { label: "Money leaving", cls: "b-red" };
  return { label: "Quiet", cls: "b-gray" };
}
function sectorCard(s){
  const m = sectorMood(s);
  return `<div class="secCard" data-id="${esc(s.id)}" data-name="${esc(s.name)}" onclick="openSector(this.dataset.id, this.dataset.name)">
    <div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start"><b style="font-size:14.5px">${esc(s.name)}</b>${chg(s.chg)}</div>
    <div class="row" style="gap:4px">${s.top.slice(0,3).map(src => `<img src="${esc(src)}" alt="" class="secIc" onerror="this.style.display='none'">`).join("")}</div>
    <div class="muted" style="font-size:12px">Traded today ${fmtUsd(s.vol, {compact:true})} · size ${fmtUsd(s.mcap)}</div>
    <div><span class="badge ${m.cls}">${m.label}</span></div>
  </div>`;
}
async function fillHomeSectors(){
  const box = document.getElementById("homeSectors"); if(!box) return;
  try{
    const list = await loadSectors();
    const b = document.getElementById("homeSectors"); if(!b) return;
    const up = list.filter(s => s.chg > 0).slice(0, 6);
    b.innerHTML = up.length ? up.map(sectorCard).join("") : `<div class="muted" style="font-size:13px">No sector is going up today — money is mostly leaving the market.</div>`;
  }catch(e){ box.innerHTML = `<div class="muted" style="font-size:13px">Sectors couldn't load (${esc(e.message)}). Try ↻ in a minute.</div>`; }
}
async function renderSectors(){
  const box = document.getElementById("sectorBox"); if(!box) return;
  box.innerHTML = `<div class="note" style="margin-bottom:14px">🔁 <b>Money rotation:</b> big money moves from one group of coins (a "sector", like AI or Meme coins) to another. When a whole sector turns green with lots of trading, its coins often keep moving for a few days.
    Look for sectors that are <b>up today with a lot of trading</b>, then tap one to find its strongest coins.</div>
    ${sectorData.length ? "" : `<div class="card empty">⏳ Loading sectors…</div>`}<div id="sectorLists"></div>`;
  try{
    const list = await loadSectors();
    const out = document.getElementById("sectorLists"); if(!out) return;
    box.querySelector(".card.empty")?.remove();
    const up = list.filter(s => s.chg > 0).slice(0, 15), down = list.filter(s => s.chg < 0).sort((a,b) => a.chg - b.chg).slice(0, 6);
    out.innerHTML = `
      <div class="sectionHead" style="margin-top:0"><h3>🔥 Money coming in (last 24h)</h3></div>
      ${up.length ? `<div class="secGrid">${up.map(sectorCard).join("")}</div>` : `<div class="card empty">No sector is up today.</div>`}
      <div class="sectionHead"><h3>❄️ Money leaving</h3></div>
      ${down.length ? `<div class="secGrid">${down.map(sectorCard).join("")}</div>` : `<div class="card empty">No sector is down today.</div>`}
      <p class="muted" style="font-size:12px;margin-top:12px">% = how much the total value of the sector changed in 24 hours. Data from CoinGecko, updated every few minutes.</p>`;
  }catch(e){
    const out = document.getElementById("sectorLists");
    if(out) out.innerHTML = `<div class="card empty">Sectors couldn't load: ${esc(e.message)}</div>`;
  }
}
async function openSector(id, name){
  openModal(`🔁 ${esc(name)}`, `<div class="empty">⏳ Loading coins in this sector…</div>`, {wide:true});
  try{
    const list = await fetchJSON(`${API}/coins/markets?vs_currency=usd&category=${encodeURIComponent(id)}&order=market_cap_desc&per_page=40&page=1&price_change_percentage=1h,24h,7d&sparkline=false`);
    const coins = list.filter(c => !isSkip(c) && c.total_volume > 300000).sort((a,b) => h24(b) - h24(a));
    const s = sectorData.find(x => x.id === id);
    setModalBody(`
      ${s ? `<div class="row wrap" style="gap:14px;margin-bottom:12px;font-size:13.5px"><span>Sector today ${chg(s.chg)}</span><span class="muted">Traded ${fmtUsd(s.vol, {compact:true})}</span><span class="badge ${sectorMood(s).cls}">${sectorMood(s).label}</span></div>` : ""}
      <p class="sub" style="margin:0 0 12px;font-size:13.5px">Coins in this sector, best performers today first. The leaders of a hot sector are usually the safest picks — very small coins move more but are riskier. Tap a coin for its full report.</p>
      ${coins.length ? `<div class="coinList">${coins.map(c => { const sg = signal(c), f = flow(c); return `
        <div class="miniRow" onclick="openReport('${esc(c.id)}')">
          <div class="coinId">${coinIcon(c.image)}<div class="nm"><b>${esc((c.symbol||'').toUpperCase())}</b><span>${esc(c.name)}</span></div></div>
          <div style="text-align:right"><b class="mono">${fmtPrice(c.current_price)}</b><div>${chg(h24(c))}</div></div>
          <div class="row wrap" style="gap:6px;grid-column:1 / -1"><span class="badge ${sg.cls}">${sg.label}</span><span class="badge b-brand">${f.label}</span>${c.market_cap < 100e6 ? `<span class="badge b-red">High risk</span>` : ""}${halalBadge(c.symbol)}</div>
        </div>`; }).join("")}</div>` : `<div class="empty">No actively traded coins found in this sector.</div>`}`);
  }catch(e){ setModalBody(`<div class="empty">❌ ${esc(e.message)}</div>`); }
}

// ---------------- BINANCE 4-HOUR CANDLES ----------------
const k4Cache = {};
async function get4h(symbol, refPrice){
  const sym = String(symbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if(!sym) return null;
  const hit = k4Cache[sym];
  if(hit && Date.now() - hit.at < 600000) return hit.data;
  let data = null;
  for(const host of ["https://data-api.binance.vision", "https://api.binance.com"]){
    try{
      const r = await fetch(`${host}/api/v3/klines?symbol=${sym}USDT&interval=4h&limit=120`);
      if(r.status === 400) break;            // not listed on Binance
      if(!r.ok) continue;
      const j = await r.json();
      data = j.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[7] }));
      break;
    }catch(e){}
  }
  // Same ticker can belong to a different coin — ignore if the price doesn't match
  if(data && refPrice && Math.abs(data[data.length-1].c / refPrice - 1) > 0.1) data = null;
  k4Cache[sym] = { at: Date.now(), data };
  return data;
}
function emaSeries(arr, n){
  const k = 2/(n+1); let e = arr.slice(0, n).reduce((a,b) => a+b, 0) / Math.min(n, arr.length);
  const out = [];
  arr.forEach((v, i) => { if(i >= n) e = v*k + e*(1-k); out.push(e); });
  return out;
}
function analyse4h(k){
  if(!k || k.length < 60) return null;
  const closes = k.map(x => x.c), price = closes[closes.length-1];
  const e20 = emaSeries(closes, 20).pop(), e50 = emaSeries(closes, 50).pop();
  const r = rsi(closes, 14);
  const vols = k.map(x => x.v);
  const vNow = (vols[vols.length-1] + vols[vols.length-2]) / 2;
  const vAvg = vols.slice(-22, -2).reduce((a,b) => a+b, 0) / 20;
  const volX = vAvg ? vNow / vAvg : null;
  const swingLow = Math.min(...k.slice(-12).map(x => x.l));     // lowest point of the last 2 days
  const swingHigh = Math.max(...k.slice(-60).map(x => x.h));    // highest point of the last 10 days
  const trend = price > e20 && e20 > e50 ? "up" : (price < e20 && e20 < e50 ? "down" : "mixed");
  return { price, e20, e50, rsi: r, volX, swingLow, swingHigh, trend, closes: closes.slice(-60) };
}
function badge4h(a){
  if(!a) return "";
  if(a.trend === "up") return `<span class="badge b-green">✅ 4H uptrend</span>`;
  if(a.trend === "down") return `<span class="badge b-red">⚠️ 4H falling</span>`;
  return `<span class="badge b-amber">4H mixed</span>`;
}
// Adds a 4-hour trend badge to the Home "Top picks" cards
async function pick4h(picks){
  for(const c of picks){
    const el = document.getElementById("p4-" + c.id); if(!el) continue;
    const k = await get4h(c.symbol, c.current_price);
    const box = document.getElementById("p4-" + c.id);
    if(box) box.outerHTML = badge4h(analyse4h(k));
  }
}
