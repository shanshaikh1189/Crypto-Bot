// Crypto Coach — Telegram alerts
// Runs every 5 minutes (pg_cron → pg_net → this function). Reads the user's saved data
// (practice trades, My Coins, halal list) and sends Telegram messages when something happens.
// Secrets (bot token, chat id) live in the private_config table — readable only by the server.
import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://crypto-bot11.netlify.app/";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

type Cfg = Record<string, string>;
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info" } });

// ---------- helpers ----------
function parseNum(v: unknown): number {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  const s = String(v ?? "").trim().replace(/[,\s$]/g, "").toLowerCase();
  const m = s.match(/^(-?\d*\.?\d+)(k|m|b)?$/);
  if (!m) return 0;
  return parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[m[2] ?? ""] || parseFloat(m[1]);
}
const num = (v: unknown) => { const x = parseNum(v); return isFinite(x) ? x : 0; };
function usd(n: number) {
  const a = Math.abs(n), s = n < 0 ? "-" : "";
  if (a >= 1e6) return s + "$" + (a / 1e6).toFixed(2) + "M";
  if (a >= 1) return s + "$" + a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return s + "$" + a.toPrecision(3);
}
function price(n: number) { return n >= 1 ? "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 4 }) : "$" + n.toPrecision(4); }
const pct = (n: number) => (n >= 0 ? "+" : "") + n.toFixed(1) + "%";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));

function holdingOf(c: any) {
  const f = num(c.fee) / 100, ex = new Set<string>();
  let qty = 0, gross = 0;
  if (c.mode === "direct") {
    const avg = num(c.dAvg), v = num(c.dVal), q = c.dKind === "usd" ? (avg ? v / avg : 0) : v;
    if (q > 0 && avg > 0) { qty = q; gross = q * avg; }
    String(c.dEx || "").split(/[,/&]+/).map((x) => x.trim()).filter(Boolean).forEach((x) => ex.add(x));
  } else (c.rows || []).forEach((r: any) => {
    const p = num(r.price), v = num(r.val), q = p > 0 && v > 0 ? (r.kind === "usd" ? v / p : v) : 0;
    if (q) { qty += q; gross += q * p; const k = String(r.ex || "").trim(); if (k) ex.add(k); }
  });
  const cost = gross * (1 + f);
  return { qty, cost, f, avg: qty ? gross / qty : 0, be: qty && f < 1 ? cost / qty / (1 - f) : 0, ex: [...ex] };
}

async function tg(cfg: Cfg, text: string) {
  const r = await fetch(`https://api.telegram.org/bot${cfg.telegram_bot_token}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: cfg.telegram_chat_id, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  if (!r.ok) throw new Error("Telegram: " + (await r.text()));
}

// ---------- prices ----------
type Tick = { price: number; ch: number };
async function binanceTickers(): Promise<Record<string, Tick>> {
  for (const host of ["https://data-api.binance.vision", "https://api.binance.com"]) {
    try {
      const r = await fetch(`${host}/api/v3/ticker/24hr?type=MINI`);
      if (!r.ok) continue;
      const out: Record<string, Tick> = {};
      for (const t of await r.json()) {
        if (!t.symbol.endsWith("USDT")) continue;
        const last = +t.lastPrice, open = +t.openPrice;
        out[t.symbol.slice(0, -4)] = { price: last, ch: open ? (last / open - 1) * 100 : 0 };
      }
      return out;
    } catch (_) { /* try next host */ }
  }
  return {};
}
async function coingeckoPrices(ids: string[]): Promise<Record<string, Tick>> {
  if (!ids.length) return {};
  try {
    const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.map(encodeURIComponent).join(",")}&vs_currencies=usd&include_24hr_change=true`);
    if (!r.ok) return {};
    const j = await r.json(), out: Record<string, Tick> = {};
    for (const id of ids) if (j[id]?.usd) out[id] = { price: j[id].usd, ch: j[id].usd_24h_change ?? 0 };
    return out;
  } catch (_) { return {}; }
}
async function volumeSpike(sym: string): Promise<{ x: number; up: boolean } | null> {
  try {
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}USDT&interval=4h&limit=23`);
    if (!r.ok) return null;
    const k = await r.json();
    if (k.length < 23) return null;
    const closed = k.slice(0, -1);                     // ignore the candle still forming
    const last = closed[closed.length - 1], prev = closed.slice(-21, -1);
    const avg = prev.reduce((a: number, c: any) => a + +c[7], 0) / prev.length;
    return avg ? { x: +last[7] / avg, up: +last[4] > +last[1] } : null;
  } catch (_) { return null; }
}

// ---------- main ----------
async function run(cfg: Cfg, opts: { test?: boolean; summary?: boolean }) {
  const userId = cfg.alert_user_id;
  const { data: rows } = await sb.from("user_kv").select("key,value").eq("user_id", userId);
  const kv: Record<string, any> = {};
  (rows || []).forEach((r: any) => (kv[r.key] = r.value));
  const { data: st } = await sb.from("alert_state").select("key,value");
  const state: Record<string, any> = {};
  (st || []).forEach((r: any) => (state[r.key] = r.value));
  const changed: Record<string, any> = {};
  const setState = (k: string, v: any) => { state[k] = v; changed[k] = v; };
  const now = Date.now(), H = 3600000;

  const portfolio = kv.cryptobot_portfolio || { positions: {} };
  const calcs: Record<string, any> = kv.cryptobot_calcs || {};
  const halal: string[] = kv.cryptobot_halal_list || [];

  // Prices: Binance first (one call), CoinGecko for coins not on Binance
  const bn = await binanceTickers();
  const cgIds: Record<string, string> = state.cg_ids || {};
  const needCg: string[] = [];
  const syms = new Set<string>([...Object.keys(calcs).map((s) => s.toUpperCase())]);
  Object.entries<any>(portfolio.positions || {}).forEach(([id, p]) => { const s = String(p.symbol || "").toUpperCase(); syms.add(s); if (!cgIds[s]) cgIds[s] = id; });
  for (const s of syms) {
    if (bn[s]) continue;
    if (!cgIds[s]) {
      try {
        const r = await fetch(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(s)}`);
        const c = r.ok ? ((await r.json()).coins || []).find((x: any) => String(x.symbol).toUpperCase() === s) : null;
        if (c) cgIds[s] = c.id;
      } catch (_) { /* skip */ }
    }
    if (cgIds[s]) needCg.push(s);
  }
  setState("cg_ids", cgIds);
  const cg = await coingeckoPrices(needCg.map((s) => cgIds[s]));
  const priceOf = (s: string): Tick | null => bn[s] || (cgIds[s] && cg[cgIds[s]]) || null;

  const msgs: string[] = [];

  if (opts.test) {
    const n = Object.keys(calcs).length, t = Object.keys(portfolio.positions || {}).length;
    msgs.push(`✅ <b>Crypto Coach alerts are working!</b>\nWatching ${n} coin${n === 1 ? "" : "s"} in My Coins and ${t} practice trade${t === 1 ? "" : "s"}.\nPrices from Binance${needCg.length ? " + CoinGecko" : ""}. Checked every 5 minutes.`);
  }

  // 1) Practice trades: stop-loss / target hit
  for (const [id, p] of Object.entries<any>(portfolio.positions || {})) {
    const s = String(p.symbol || "").toUpperCase(), t = priceOf(s);
    if (!t) continue;
    const avg = p.qty ? p.cost / p.qty : 0, pl = avg ? (t.price / avg - 1) * 100 : 0;
    if (p.sl) {
      const k = `pt:${id}:sl`;
      if (t.price <= p.sl && !state[k]) { msgs.push(`🛑 <b>${esc(s)} hit your stop-loss</b> (practice)\nPrice ${price(t.price)} ≤ stop ${price(p.sl)} · ${pct(pl)} from your buy.\nRule: sell — no arguing with the stop.`); setState(k, now); }
      else if (t.price > p.sl * 1.02 && state[k]) setState(k, null);
    }
    if (p.tp) {
      const k = `pt:${id}:tp`;
      if (t.price >= p.tp && !state[k]) { msgs.push(`🎯 <b>${esc(s)} reached your target</b> (practice)\nPrice ${price(t.price)} ≥ target ${price(p.tp)} · ${pct(pl)}.\nPlan: take profit (sell half) and move your stop to your buy price.`); setState(k, now); }
      else if (t.price < p.tp * 0.98 && state[k]) setState(k, null);
    }
  }

  // 2) My Coins: big moves, back to break-even, -20% warning
  const summary: { s: string; cost: number; val: number; ex: string[] }[] = [];
  const where: Record<string, string> = {};
  for (const [sym, c] of Object.entries<any>(calcs)) {
    const s = sym.toUpperCase(), h = holdingOf(c), t = priceOf(s);
    if (!h.qty || !t) continue;
    const val = h.qty * t.price * (1 - h.f), pl = val - h.cost, plp = h.cost ? pl / h.cost * 100 : 0;
    summary.push({ s, cost: h.cost, val, ex: h.ex });
    where[s] = h.ex.length ? `\n🏦 Bought on: ${esc(h.ex.join(", "))}` : "\n🏦 Exchange not set (add it in the Calculator)";
    const line = `You put in ${usd(h.cost)} → now ${usd(val)} (${pl >= 0 ? "+" : ""}${usd(pl)}, ${pct(plp)})${where[s]}`;
    if (Math.abs(t.ch) >= 10) {
      const k = `mc:${s}:move:${t.ch > 0 ? "up" : "down"}`;
      if (!state[k] || now - state[k] > 12 * H) { msgs.push(`${t.ch > 0 ? "🚀" : "📉"} <b>${esc(s)} ${pct(t.ch)} in 24h</b> — ${price(t.price)}\n${line}`); setState(k, now); }
    }
    const kb = `mc:${s}:abovebe`, above = t.price >= h.be;
    if (state[kb] === false && above) msgs.push(`✅ <b>${esc(s)} is back above your break-even</b> (${price(h.be)})\n${line}`);
    if (state[kb] !== above) setState(kb, above);
    // My own stop-loss / target for this coin (set in the Calculator, step 4)
    const sl = num(c.sl), tp = num(c.tp);
    if (sl > 0) {
      const k = `mc:${s}:sl:${sl}`;
      if (t.price <= sl && !state[k]) { msgs.push(`🛑 <b>${esc(s)} hit your stop-loss ${price(sl)}</b>\nPrice now ${price(t.price)}.\n${line}\nYour plan says: sell now on your exchange. Small loss now beats a big loss later.`); setState(k, now); }
      else if (t.price > sl * 1.02 && state[k]) setState(k, null);
    }
    if (tp > 0) {
      const k = `mc:${s}:tp:${tp}`;
      if (t.price >= tp && !state[k]) { msgs.push(`🎯 <b>${esc(s)} reached your target ${price(tp)}</b>\nPrice now ${price(t.price)}.\n${line}\nYour plan says: take profit (sell all or half) on your exchange.`); setState(k, now); }
      else if (t.price < tp * 0.98 && state[k]) setState(k, null);
    }
    const kd = `mc:${s}:down20`;
    if (plp <= -20 && !state[kd]) { msgs.push(`⚠️ <b>${esc(s)} is ${pct(plp)} below what you paid</b>\n${line}\nTake a breath and re-check the coin in the app before doing anything.`); setState(kd, now); }
    else if (plp > -15 && state[kd]) setState(kd, null);
  }

  // 3) Volume spikes (every 30 min) on My Coins + halal list coins that are on Binance
  if (!state.vol_last || now - state.vol_last > 30 * 60000 || opts.test) {
    setState("vol_last", now);
    const watch = [...new Set([...summary.map((x) => x.s), ...halal.map((s) => String(s).toUpperCase())])].filter((s) => bn[s]).slice(0, 25);
    for (const s of watch) {
      const v = await volumeSpike(s);
      if (!v || v.x < 3 || !v.up) continue;
      const k = `vol:${s}`;
      if (state[k] && now - state[k] < 12 * H) continue;
      msgs.push(`🔥 <b>Volume spike: ${esc(s)}</b>\nLast 4 hours traded ${v.x.toFixed(1)}× the normal amount and price went up (${price(bn[s].price)}, ${pct(bn[s].ch)} 24h).\nMoney may be flowing in — open the report and check the setup before buying.${where[s] || ""}`);
      setState(k, now);
    }
  }

  // 4) Daily summary ~9:00 Pakistan time (04:00 UTC)
  const today = new Date().toISOString().slice(0, 10), hourUtc = new Date().getUTCHours();
  if (summary.length && ((hourUtc === 4 && state.daily !== today) || opts.summary)) {
    const cost = summary.reduce((a, x) => a + x.cost, 0), val = summary.reduce((a, x) => a + x.val, 0);
    const lines = summary.sort((a, b) => b.val - a.val).map((x) => `${x.val >= x.cost ? "🟢" : "🔴"} ${esc(x.s)}${x.ex.length ? ` (${esc(x.ex.join(", "))})` : ""}: ${usd(x.cost)} → ${usd(x.val)} (${pct((x.val / x.cost - 1) * 100)})`);
    msgs.push(`☀️ <b>Good morning! Your coins today</b>\nPut in ${usd(cost)} · now ${usd(val)} · ${val >= cost ? "+" : ""}${usd(val - cost)} (${pct((val / cost - 1) * 100)})\n\n${lines.join("\n")}`);
    if (!opts.summary) setState("daily", today);
  }

  for (const m of msgs) await tg(cfg, m + `\n\n<a href="${SITE}">Open Crypto Coach</a>`);
  const upserts = Object.entries(changed).map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() }));
  if (upserts.length) await sb.from("alert_state").upsert(upserts);
  return { sent: msgs.length, coins: summary.length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({});
  try {
    const { data: c } = await sb.from("private_config").select("key,value");
    const cfg: Cfg = {};
    (c || []).forEach((r: any) => (cfg[r.key] = r.value));
    const body = await req.json().catch(() => ({}));
    // Who is calling? The 5-minute timer (secret header) or the logged-in user from the app.
    let allowed = req.headers.get("x-cron-secret") === cfg.cron_secret;
    if (!allowed) {
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data } = token ? await sb.auth.getUser(token) : { data: { user: null } };
      allowed = !!data?.user && data.user.id === cfg.alert_user_id;
    }
    if (!allowed) return json({ error: "Not allowed" }, 401);
    const res = await run(cfg, { test: !!body.test, summary: !!body.summary });
    return json({ ok: true, ...res });
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
