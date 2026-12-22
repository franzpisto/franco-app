// franco — Interactive Brokers sync through the Flex Web Service.
//
// Flow: SendRequest (token + query id) -> reference code -> GetStatement
// (polled with back-off until IBKR has the report ready) -> XML -> parse.
// Secrets (Supabase dashboard, never in the repo):
//   IBKR_FLEX_TOKEN, IBKR_FLEX_QUERY_ID   required, else a 'not_configured' run is logged
//   IBKR_SYNC_LIVE=true                    needed, with request {"mode":"live"}, to change franco
//   IBKR_SYNC_START_DATE=yyyy-mm-dd        needed for live: movements before this day are never applied
//                                          (franco already has them), so old history is not added twice
//   IBKR_FLEX_TOKEN_EXPIRES=yyyy-mm-dd     optional, the day the token expires: Home warns 30 days before
//   IBKR_SYNC_USER_ID                      optional, the franco user (default: the owner)
//   IBKR_FLEX_BASE_URL                     optional, default below
// DRY RUN is the default: it only writes ibkr_movements and ibkr_sync_runs.
// Called daily by pg_cron (select public.run_ibkr_sync()). Nothing here logs
// the token, the account number or any amount.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const OWNER = Deno.env.get("FRANCO_OWNER_ID") ?? "";
const BASE = Deno.env.get("IBKR_FLEX_BASE_URL") ?? "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService";
// retry later: 1001, 1004-1009, 1019, 1021 (documented); 1018 = rate limit
const RETRY = new Set(["1001", "1004", "1005", "1006", "1007", "1008", "1009", "1018", "1019", "1021"]);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EPS = 1e-6;

type Attrs = Record<string, string>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (s?: string) => (s === undefined || s === "" || isNaN(Number(s)) ? null : Number(s));
const r2 = (v: number) => Math.round(v * 100) / 100;
const upper = (s?: string) => (s ?? "").trim().toUpperCase();

// ---------- XML (the Flex statement is flat: one self-closing tag per row, values in attributes) ----------
const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|#\d+);/g, (_, e) =>
  e === "amp" ? "&" : e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" : String.fromCharCode(Number(e.slice(1))));
function tags(xml: string): { name: string; a: Attrs }[] {
  const out: { name: string; a: Attrs }[] = [];
  for (const m of xml.matchAll(/<([A-Za-z]\w*)\s([^<>]*?)\/?>/g)) {
    const a: Attrs = {};
    for (const x of m[2].matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) a[x[1]] = unesc(x[2]);
    out.push({ name: m[1], a });
  }
  return out;
}
const textOf = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, "i"))?.[1]?.trim();
/** yyyyMMdd or yyyy-MM-dd, with or without a time after it */
function ymd(s?: string): string | null {
  const m = (s ?? "").match(/(\d{4})-?(\d{2})-?(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// ---------- Flex Web Service ----------
class FlexError extends Error { constructor(public code: string, msg: string) { super(`IBKR ${code}: ${msg}`); } }

async function flexGet(path: string, params: Record<string, string>): Promise<string> {
  const url = `${BASE}/${path}?${new URLSearchParams({ ...params, v: "3" })}`;
  const res = await fetch(url, { headers: { "User-Agent": "franco-ibkr-sync/1.0" } }); // IBKR requires a User-Agent
  if (!res.ok) throw new Error(`IBKR ${path}: HTTP ${res.status}`);
  return await res.text();
}
function flexFail(xml: string): FlexError | null {
  if (!/<Status>\s*Fail/i.test(xml)) return null;
  return new FlexError(textOf(xml, "ErrorCode") ?? "?", textOf(xml, "ErrorMessage") ?? "failed");
}

async function fetchStatement(token: string, queryId: string): Promise<string> {
  // 1) SendRequest -> reference code (retry the temporary errors; max 1 req/s, 10/min per token)
  let ref: string | undefined;
  for (let i = 0; i < 4 && !ref; i++) {
    const xml = await flexGet("SendRequest", { t: token, q: queryId });
    const fail = flexFail(xml);
    if (!fail) { ref = textOf(xml, "ReferenceCode"); if (!ref) throw new Error("IBKR SendRequest: no reference code"); break; }
    if (!RETRY.has(fail.code) || i === 3) throw fail;
    await sleep(fail.code === "1018" ? 65000 : 8000 * (i + 1));
  }
  // 2) GetStatement, back-off: large reports are not ready right away
  const waits = [4000, 8000, 12000, 20000, 30000, 30000];
  for (let i = 0; i <= waits.length; i++) {
    await sleep(i === 0 ? 3000 : waits[i - 1]);
    const xml = await flexGet("GetStatement", { t: token, q: ref! });
    if (xml.includes("<FlexQueryResponse")) return xml;
    const fail = flexFail(xml);
    if (fail && !RETRY.has(fail.code)) throw fail;
    if (i === waits.length) throw fail ?? new Error("IBKR GetStatement: unexpected answer");
  }
  throw new Error("unreachable");
}

// ---------- parse ----------
interface Mv {
  ext_id: string; kind: string; date: string; symbol: string | null; quantity: number | null; price: number | null;
  amount: number | null; currency: string | null; fx_to_base: number | null; raw: Attrs; desc?: string;
}
interface P { id: string; ext_id: string; kind: string; date: string; symbol: string | null; quantity: number | null; price: number | null; amount: number | null; currency: string | null; fx_to_base: number | null }
interface H { id: string; symbol: string; quantity: number }
interface Parsed {
  movements: Mv[]; positions: Map<string, number>; cash: { currency: string; ending: number }[];
  baseCash: number | null; base: string | null; toDate: string | null; rates: Map<string, number>; ignoredTrades: number;
}

async function sha(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 20);
}

async function parse(xml: string): Promise<Parsed> {
  const p: Parsed = { movements: [], positions: new Map(), cash: [], baseCash: null, base: null, toDate: null, rates: new Map(), ignoredTrades: 0 };
  const seen = new Map<string, number>(); // fallback ids: same fields can legitimately repeat
  for (const { name, a } of tags(xml)) {
    if (name === "FlexStatement") p.toDate = ymd(a.toDate);
    else if (name === "AccountInformation") p.base = upper(a.currency) || null;
    else if (name === "ConversionRate") {
      const r = num(a.rate); const d = ymd(a.reportDate) ?? "";
      if (r) p.rates.set(`${upper(a.fromCurrency)}>${upper(a.toCurrency)}@${d}`, r);
    } else if (name === "OpenPosition") {
      const lvl = upper(a.levelOfDetail);
      if ((lvl === "SUMMARY" || lvl === "") && (upper(a.assetCategory) || "STK") === "STK") {
        const q = num(a.position) ?? num(a.quantity);
        if (q !== null) p.positions.set(upper(a.symbol), (p.positions.get(upper(a.symbol)) ?? 0) + q);
      }
    } else if (name === "CashReportCurrency") {
      const lvl = upper(a.levelOfDetail); const cur = upper(a.currency); const end = num(a.endingCash);
      if (end === null) continue;
      if (cur === "BASE_SUMMARY" || lvl === "BASECURRENCY") p.baseCash = end;
      else p.cash.push({ currency: cur, ending: end });
    } else if (name === "Trade") {
      const lvl = upper(a.levelOfDetail);
      const cat = upper(a.assetCategory);
      if ((lvl && lvl !== "EXECUTION") || (cat && cat !== "STK")) { p.ignoredTrades++; continue; } // only stock executions
      const q = num(a.quantity); const bs = upper(a.buySell);
      const date = ymd(a.tradeDate) ?? ymd(a.dateTime); const id = a.tradeID || a.transactionID;
      if (!q || !date || !id || (bs !== "BUY" && bs !== "SELL")) { p.ignoredTrades++; continue; }
      p.movements.push({
        ext_id: `trade:${id}`, kind: bs === "BUY" ? "buy" : "sell", date, symbol: upper(a.symbol), quantity: Math.abs(q),
        price: num(a.tradePrice), amount: num(a.netCash), currency: upper(a.currency), fx_to_base: num(a.fxRateToBase), raw: a,
      });
    } else if (name === "CashTransaction") {
      const date = ymd(a.dateTime) ?? ymd(a.reportDate) ?? ymd(a.settleDate); const amount = num(a.amount);
      if (!date || amount === null) continue;
      const t = (a.type ?? "").toLowerCase();
      const kind = t.includes("withholding") ? "withholding"
        : t.includes("dividend") ? "dividend" // Dividends, Payment In Lieu Of Dividends
        : t.includes("interest") ? "interest" // Broker Interest Received / Paid
        : t.includes("deposit") ? (amount >= 0 ? "deposit" : "withdrawal")
        : t.includes("fee") ? "fee" : "other";
      let id = a.transactionID ? `cash:${a.transactionID}` : "";
      if (!id) { // no id in the query: stable hash of the row, numbered if the same row appears twice
        const h = await sha([a.type, date, a.symbol, a.amount, a.currency, a.description].join("|"));
        const n = (seen.get(h) ?? 0) + 1; seen.set(h, n); id = `cashh:${h}:${n}`;
      }
      p.movements.push({
        ext_id: id, kind, date, symbol: a.symbol ? upper(a.symbol) : null, quantity: null, price: null, amount,
        currency: upper(a.currency), fx_to_base: num(a.fxRateToBase), raw: a, desc: a.description,
      });
    }
  }
  return p;
}

/** amount in EUR, from IBKR's own conversion rates (null when no rate is known).
 *  The account's base currency need not be EUR: IBKR gives every rate to the base, so EUR = amount x (cur to base) / (EUR to base). */
function toEur(p: Parsed, amount: number, cur: string | null, date: string, fx?: number | null): number | null {
  if (!cur || cur === "EUR") return amount;
  const rate = (from: string, to: string) =>
    p.rates.get(`${from}>${to}@${date}`) ?? [...p.rates].filter(([k]) => k.startsWith(`${from}>${to}@`)).sort().pop()?.[1];
  const direct = rate(cur, "EUR");
  if (direct) return amount * direct;
  if (!p.base) return null;
  const curToBase = cur === p.base ? 1 : (fx || rate(cur, p.base)); // fxRateToBase is "1 unit of cur in base"
  if (!curToBase) return null;
  if (p.base === "EUR") return amount * curToBase;
  const eurToBase = rate("EUR", p.base);
  return eurToBase ? (amount * curToBase) / eurToBase : null;
}

// ---------- main ----------
Deno.serve(async (req) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const userId = Deno.env.get("IBKR_SYNC_USER_ID") || OWNER;
  const token = Deno.env.get("IBKR_FLEX_TOKEN"); const queryId = Deno.env.get("IBKR_FLEX_QUERY_ID");
  const body = await req.json().catch(() => ({}));
  const startDate = ymd(Deno.env.get("IBKR_SYNC_START_DATE") ?? undefined);
  const live = body?.mode === "live" && Deno.env.get("IBKR_SYNC_LIVE") === "true" && !!startDate;
  const liveRefused = body?.mode === "live" && !live;
  const expires = ymd(Deno.env.get("IBKR_FLEX_TOKEN_EXPIRES") ?? undefined);
  const tokenDays = expires ? Math.floor((new Date(expires + "T23:59:59Z").getTime() - Date.now()) / 864e5) : null;
  const tokenCount = tokenDays === null ? {} : { token_days_left: tokenDays };
  const mode = live ? "live" : "dry_run";

  // at most one run every 2 minutes: the app's public key can reach this function and IBKR allows few requests
  const { data: recent } = await db.from("ibkr_sync_runs").select("id").eq("user_id", userId).neq("status", "not_configured")
    .gte("started_at", new Date(Date.now() - 120000).toISOString()).limit(1);
  if (recent?.length) return Response.json({ ok: false, error: "a run started less than 2 minutes ago" }, { status: 429 });

  const { data: run, error: re } = await db.from("ibkr_sync_runs").insert({ user_id: userId, mode, status: "running" }).select("id").single();
  if (re || !run) return Response.json({ ok: false, error: "could not log the run" }, { status: 500 });
  const finish = (status: string, fields: Record<string, unknown>) =>
    db.from("ibkr_sync_runs").update({ status, finished_at: new Date().toISOString(), ...fields }).eq("id", run.id);

  if (!token || !queryId) {
    await finish("not_configured", { error: "IBKR_FLEX_TOKEN / IBKR_FLEX_QUERY_ID are not set" });
    return Response.json({ ok: true, status: "not_configured" });
  }

  try {
    const parsed = await parse(await fetchStatement(token, queryId));
    const warn: string[] = [];
    if (liveRefused) warn.push("live was requested but IBKR_SYNC_LIVE is not 'true' or IBKR_SYNC_START_DATE is not set: ran as dry run");
    if (parsed.ignoredTrades) warn.push(`${parsed.ignoredTrades} trade rows ignored (not stock executions)`);

    // ---- 1. stage every movement (never changes an existing row) ----
    const { data: known } = await db.from("ibkr_movements").select("ext_id, applied_at").eq("user_id", userId);
    const knownIds = new Set(((known ?? []) as { ext_id: string }[]).map((k) => k.ext_id));
    const fresh = parsed.movements.filter((m) => !knownIds.has(m.ext_id));
    for (let i = 0; i < fresh.length; i += 200) {
      const { error } = await db.from("ibkr_movements").upsert(
        fresh.slice(i, i + 200).map((m) => ({ user_id: userId, run_id: run.id, ext_id: m.ext_id, kind: m.kind, date: m.date, symbol: m.symbol,
          quantity: m.quantity, price: m.price, amount: m.amount, currency: m.currency, fx_to_base: m.fx_to_base, raw: m.raw })),
        { onConflict: "user_id,ext_id", ignoreDuplicates: true });
      if (error) throw error;
    }
    // everything not yet applied (this statement's rows only; older pending rows stay as they are)
    const { data: pend } = await db.from("ibkr_movements").select("id, ext_id, kind, date, symbol, quantity, price, amount, currency, fx_to_base")
      .eq("user_id", userId).is("applied_at", null).in("ext_id", parsed.movements.map((m) => m.ext_id));
    const allPending = (pend ?? []) as P[];
    const pending = startDate ? allPending.filter((m) => m.date >= startDate) : allPending;
    if (allPending.length > pending.length) warn.push(`${allPending.length - pending.length} movements before IBKR_SYNC_START_DATE left untouched`);

    // ---- 2. franco's side ----
    const { data: acc }  = await db.from("accounts").select("id, currency").eq("user_id", userId).eq("name", "IBKR").eq("archived", false);
    if (!acc?.length) throw new Error("no account named IBKR in franco");
    const account = acc[0];
    const { data: hold } = await db.from("holdings").select("id, symbol, quantity").eq("account_id", account.id);
    const holdings = new Map(((hold ?? []) as H[]).map((h) => [upper(h.symbol), h] as [string, H]));
    const { data: cat } = await db.from("categories").select("id").eq("user_id", userId).eq("type", "income").eq("name", "Investments").limit(1);
    const categoryId = cat?.[0]?.id as string | undefined;
    const firstDate = parsed.movements.map((m) => m.date).sort()[0] ?? "2000-01-01";
    const since = new Date(new Date(firstDate + "T12:00:00Z").getTime() - 60 * 864e5).toISOString().slice(0, 10);
    const { data: txs } = await db.from("transactions").select("id, date, note, external_ref").eq("user_id", userId).eq("payee", "IBKR").gte("date", since);
    const franco = (txs ?? []) as { id: string; date: string; note: string | null; external_ref: string | null }[];

    const plan: Record<string, unknown[]> = { units: [], trades: [], dividends: [], interest: [], review: [], cash: [] };
    const counts = { movements: parsed.movements.length, new_movements: fresh.length, pending: pending.length, would_apply: 0, applied: 0, matched: 0, blocked: 0, ...tokenCount };
    const markMatched = async (id: string, table: string, ref: string) => {
      counts.matched++;
      if (live) await db.from("ibkr_movements").update({ applied_at: new Date().toISOString(), applied_how: "matched_existing", applied_table: table, applied_ref: ref }).eq("id", id).is("applied_at", null);
    };

    // ---- 3. units per symbol + trades ----
    const symbols = new Set([...holdings.keys(), ...parsed.positions.keys()]);
    for (const s of symbols) {
      const h = holdings.get(s); const ib = parsed.positions.get(s) ?? 0;
      const mine: P[] = pending.filter((m) => (m.kind === "buy" || m.kind === "sell") && upper(m.symbol ?? "") === s).sort((a, b) => a.date.localeCompare(b.date));
      if (!h) { plan.units.push({ symbol: s, status: "unknown_symbol_in_franco", ibkr: ib }); counts.blocked += mine.length; continue; }
      const { data: buys } = await db.from("holding_buys").select("id, date, quantity").eq("holding_id", h.id);
      // franco keeps one buy per day (the day's executions added up): a day whose IBKR buys add up to
      // franco's buys of that day is already there, and is only marked
      const fb = (buys ?? []) as { id: string; date: string; quantity: number }[];
      const todo: P[] = [];
      for (const d of [...new Set(mine.map((m) => m.date))]) {
        const ms = mine.filter((m) => m.date === d);
        const day = fb.filter((x) => x.date === d);
        const ibQty = ms.reduce((t, m) => t + Number(m.quantity), 0);
        const frQty = day.reduce((t, x) => t + Number(x.quantity), 0);
        if (day.length && ms.every((m) => m.kind === "buy") && Math.abs(ibQty - frQty) < 1e-4) {
          for (const m of ms) await markMatched(m.id, "holding_buys", day[0].id);
          plan.trades.push({ symbol: s, date: d, kind: "buy", executions: ms.length, status: "already_in_franco" });
        } else todo.push(...ms);
      }
      const delta = todo.reduce((t, m) => t + (m.kind === "buy" ? 1 : -1) * Number(m.quantity), 0);
      const expected = Number(h.quantity) + delta;
      const ok = Math.abs(expected - ib) < EPS;
      plan.units.push({ symbol: s, franco: Number(h.quantity), ibkr: ib, pending_trades_delta: delta, after_trades: expected, status: ok ? (todo.length ? "will_match_after_trades" : "equal") : "MISMATCH" });
      if (!ok) { if (todo.length) { counts.blocked += todo.length; warn.push(`${s}: units would not match IBKR after the pending trades, nothing applied for it`); } else warn.push(`${s}: franco and IBKR units differ and there is no trade to explain it`); continue; }
      // franco keeps one buy per day: a day's buy executions become one holding_buys row (weighted price)
      const groups = new Map<string, P[]>();
      for (const m of todo) { const k = m.kind === "buy" ? `buy|${m.date}|${m.currency}` : `sell|${m.id}`; groups.set(k, [...(groups.get(k) ?? []), m]); }
      for (const ms of groups.values()) {
        const q = ms.reduce((t, m) => t + Number(m.quantity), 0);
        const px = q > 0 ? ms.reduce((t, m) => t + Number(m.quantity) * Number(m.price ?? 0), 0) / q : null;
        plan.trades.push({ symbol: s, date: ms[0].date, kind: ms[0].kind, executions: ms.length, quantity: q, price: px, currency: ms[0].currency, status: live ? "apply" : "would_insert" });
        counts.would_apply++;
        if (live) {
          const { data: res, error } = await db.rpc("ibkr_apply_trades", { p_movements: ms.map((m) => m.id), p_holding: h.id });
          if (error) throw error;
          if (res === "applied") counts.applied += ms.length;
        }
      }
    }

    // ---- 4. dividends (+ US withholding, same symbol and day): income net of tax, as franco does today ----
    const groups = new Map<string, { sym: string; date: string; cur: string; gross: number; tax: number; ids: string[] }>();
    for (const m of pending.filter((m) => (m.kind === "dividend" || m.kind === "withholding") && m.symbol)) {
      const k = `${m.symbol}|${m.date}`; const g = groups.get(k) ?? { sym: m.symbol!, date: m.date, cur: m.currency ?? "USD", gross: 0, tax: 0, ids: [] };
      if (m.kind === "dividend") g.gross += Number(m.amount); else g.tax += -Number(m.amount);
      g.ids.push(m.id); groups.set(k, g);
    }
    for (const g of groups.values()) {
      const ref = `ibkr:${g.date}:div:${g.sym}`;
      const have = franco.find((t) => t.external_ref === ref || t.external_ref === `ibkr:${g.date}:div` || (t.date === g.date && (t.note ?? "").startsWith(`${g.sym} dividend`)));
      if (have) { for (const id of g.ids) await markMatched(id, "transactions", have.id); plan.dividends.push({ symbol: g.sym, date: g.date, status: "already_in_franco" }); continue; }
      const net = r2(g.gross - g.tax);
      if (g.gross <= 0 || net <= 0 || !categoryId) { counts.blocked += g.ids.length; plan.review.push({ what: "dividend", symbol: g.sym, date: g.date, status: "blocked", why: !categoryId ? "no income category Investments" : "gross or net not positive" }); continue; }
      plan.dividends.push({ symbol: g.sym, date: g.date, gross: r2(g.gross), tax: r2(g.tax), net, currency: g.cur, status: live ? "insert" : "would_insert" });
      counts.would_apply++;
      if (live) {
        const note = `${g.sym} dividend (${r2(g.gross).toFixed(2)} − ${r2(g.tax).toFixed(2)} US tax)`;
        const { data: t, error } = await db.from("transactions").insert({ user_id: userId, date: g.date, type: "income", category_id: categoryId, amount: net, currency: g.cur,
          payee: "IBKR", note, account_id: account.id, status: "confirmed", source: "import", external_ref: ref }).select("id").single();
        if (error) throw error;
        await db.from("ibkr_movements").update({ applied_at: new Date().toISOString(), applied_how: "inserted", applied_table: "transactions", applied_ref: t.id }).in("id", g.ids).is("applied_at", null);
        counts.applied += g.ids.length;
      }
    }

    // ---- 5. broker interest: one income row per month, in EUR, "Interest <Mon>" ----
    const months = new Map<string, { label: string; first: string; eur: number; ids: string[]; unknown: boolean }>();
    for (const m of pending.filter((m) => m.kind === "interest")) {
      const d = parsed.movements.find((x) => x.ext_id === m.ext_id)?.desc ?? "";
      const dm = d.match(/FOR\s+([A-Za-z]{3})[A-Za-z]*-(\d{4})/i); // "EUR CREDIT INT FOR OCT-2026"
      let mi: number, yr: number;
      if (dm) { mi = MON.findIndex((x) => x.toUpperCase() === dm[1].toUpperCase()); yr = Number(dm[2]); }
      else { const x = new Date(m.date + "T12:00:00Z"); x.setUTCMonth(x.getUTCMonth() - 1); mi = x.getUTCMonth(); yr = x.getUTCFullYear(); }
      if (mi < 0) mi = new Date(m.date + "T12:00:00Z").getUTCMonth();
      const key = `${yr}-${String(mi + 1).padStart(2, "0")}`;
      const g = months.get(key) ?? { label: MON[mi], first: m.date, eur: 0, ids: [], unknown: false };
      const e = toEur(parsed, Number(m.amount), m.currency, m.date, m.fx_to_base);
      if (e === null) g.unknown = true; else g.eur += e;
      if (m.date < g.first) g.first = m.date;
      g.ids.push(m.id); months.set(key, g);
    }
    for (const [key, g] of months) {
      const ref = `ibkr:int:${key}`;
      const monthEnd = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)), 1)).toISOString().slice(0, 10);
      const limit = new Date(new Date(monthEnd + "T12:00:00Z").getTime() + 45 * 864e5).toISOString().slice(0, 10);
      const have = franco.find((t) => t.external_ref === ref || ((t.note ?? "").trim().toLowerCase() === `interest ${g.label}`.toLowerCase() && t.date >= monthEnd && t.date <= limit));
      if (have) { for (const id of g.ids) await markMatched(id, "transactions", have.id); plan.interest.push({ month: key, status: "already_in_franco" }); continue; }
      if (g.unknown || !categoryId || r2(g.eur) === 0) { counts.blocked += g.ids.length; plan.review.push({ what: "interest", month: key, status: "blocked", why: g.unknown ? "no EUR rate" : !categoryId ? "no category" : "zero" }); continue; }
      const amount = r2(g.eur);
      plan.interest.push({ month: key, date: g.first, amount_eur: amount, status: live ? "insert" : "would_insert" });
      counts.would_apply++;
      if (live) {
        const { data: t, error } = await db.from("transactions").insert({ user_id: userId, date: g.first, type: amount > 0 ? "income" : "expense", category_id: categoryId,
          amount: Math.abs(amount), currency: "EUR", payee: "IBKR", note: `Interest ${g.label}`, account_id: account.id, status: "confirmed", source: "import", external_ref: ref }).select("id").single();
        if (error) throw error;
        await db.from("ibkr_movements").update({ applied_at: new Date().toISOString(), applied_how: "inserted", applied_table: "transactions", applied_ref: t.id }).in("id", g.ids).is("applied_at", null);
        counts.applied += g.ids.length;
      }
    }

    // ---- 6. things franco does not apply by itself: listed for the owner ----
    // A deposit or withdrawal franco already has as a transfer (same currency and amount, within 5 days) is only
    // marked. IBKR does not say which bank account the money came from, so the others wait in the review list.
    const { data: trs } = await db.from("transfers").select("id, date, from_account, to_account, amount, currency").eq("user_id", userId)
      .or(`from_account.eq.${account.id},to_account.eq.${account.id}`).gte("date", since);
    const transfers = (trs ?? []) as { id: string; date: string; from_account: string; to_account: string; amount: number; currency: string }[];
    const usedTransfers = new Set<string>();
    const days = (a: string, b: string) => Math.abs(new Date(a + "T12:00:00Z").getTime() - new Date(b + "T12:00:00Z").getTime()) / 864e5;
    for (const m of pending.filter((m) => ["deposit", "withdrawal", "fee", "other"].includes(m.kind) || (m.kind === "withholding" && !m.symbol))) {
      if (m.kind === "deposit" || m.kind === "withdrawal") {
        const hit = transfers.find((t) => !usedTransfers.has(t.id) && (m.kind === "deposit" ? t.to_account : t.from_account) === account.id
          && upper(t.currency) === upper(m.currency ?? "") && Math.abs(Number(t.amount) - Math.abs(Number(m.amount))) < 0.005 && days(t.date, m.date) <= 5);
        if (hit) { usedTransfers.add(hit.id); await markMatched(m.id, "transfers", hit.id); plan.review.push({ what: m.kind, date: m.date, status: "already_in_franco" }); continue; }
        plan.review.push({ what: m.kind, date: m.date, amount: m.amount, currency: m.currency, status: "to_review", why: "no matching transfer in franco: the bank account it came from is not known" });
        continue;
      }
      plan.review.push({ what: m.kind, date: m.date, amount: m.amount, currency: m.currency, status: "not_applied_by_design" });
    }

    // ---- 7. cash: all currencies in EUR as one stated balance ----
    const date = parsed.toDate;
    if (date && (parsed.cash.length || parsed.baseCash !== null)) {
      let eur: number | null = 0;
      for (const c of parsed.cash) { const e = toEur(parsed, c.ending, c.currency, date); if (e === null) { eur = null; break; } eur += e; }
      if (eur === null && parsed.base && parsed.baseCash !== null) eur = toEur(parsed, parsed.baseCash, parsed.base, date); // IBKR's own total in base currency
      if (eur === null) { plan.cash.push({ status: "blocked", why: "no EUR rate for a currency" }); counts.blocked++; }
      else {
        eur = r2(eur);
        const { data: av } = await db.from("account_values").select("balance, balance_date").eq("id", account.id).limit(1);
        const { data: same } = await db.from("balances").select("id").eq("account_id", account.id).eq("date", date).limit(1);
        const diff = r2(eur - Number(av?.[0]?.balance ?? 0));
        // a new stated balance only when this run changed something or the month has none yet:
        // otherwise exchange-rate noise would add a row every day
        const monthStart = date.slice(0, 8) + "01";
        const { data: inMonth } = await db.from("balances").select("id").eq("account_id", account.id).gte("date", monthStart).limit(1);
        const due = counts.applied > 0 || counts.would_apply > 0 || !inMonth?.length;
        const st = same?.length ? "balance_for_this_date_exists_untouched" : Math.abs(diff) < 0.01 ? "equal"
          : !due ? "fx_difference_only_skipped" : live ? "insert" : "would_insert";
        plan.cash.push({ date, ibkr_eur: eur, franco_eur: av?.[0]?.balance ?? null, diff_eur: diff, status: st });
        if (live && st === "insert") {
          const { error } = await db.from("balances").insert({ user_id: userId, account_id: account.id, date, amount: eur });
          if (error) throw error; // after the transactions above, so their dates are not counted twice
        } else if (st === "would_insert") counts.would_apply++;
      }
    } else warn.push("no cash report or statement date in the statement: cash not compared");

    await finish("ok", { counts, summary: { mode, warnings: warn, ...plan } });
    return Response.json({ ok: true, mode, counts, warnings: warn.length });
  } catch (e) {
    let msg = e instanceof Error ? e.message : JSON.stringify(e);
    for (const secret of [token, queryId]) if (secret) msg = msg.split(secret).join("***");
    await finish("error", { error: msg.slice(0, 500), counts: tokenCount });
    return Response.json({ ok: false, error: msg.slice(0, 500) }, { status: 500 });
  }
});
