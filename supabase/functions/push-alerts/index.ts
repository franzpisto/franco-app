// franco — Web Push when the IBKR sync needs attention.
// Called hourly by pg_cron (select public.run_push_alerts(), anon key like ibkr-sync, so verify_jwt stays on):
// it only ever sends an alert the app itself shows, at most once a day per distinct text.
// POST {"payment": <quick_add_log id>} (from quick_add via pg_net): "Saved" / "Check the category" / "Payment not saved".
// Hourly also: "Statement due" when an account's next statement is due (09–20 Zurich, again every 7 days while due).
// Hourly also (09–20 Zurich): tax documents missing (Mondays 10 Jan–31 Mar; deadlines 30/7/1 days before), budget exceeded
// (once a month; also checked right after each payment), fixed costs to confirm as paid (3 days before and on the day).
// Also POST {"test": true} with the user's own JWT: sends a test notification to that user's devices.
// The VAPID key pair is made here on the first run and kept in push_config (service role only); never logged.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const DEMO = Deno.env.get("FRANCO_DEMO_USER_ID") ?? "00000000-0000-0000-0000-000000000000";
const SUBJECT = Deno.env.get("PUBLIC_APP_URL") ?? "https://example.com";
const DAY = 86_400_000;
const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/Zurich" });
const fmtTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Zurich" });

type Run = { started_at: string; status: string; counts: { token_days_left?: unknown } | null; error: string | null };

// KEEP IN SYNC with ibkrAlert() in src/components/IbkrSyncAlert.tsx (same conditions and texts).
function ibkrAlert(rows: Run[], now: Date): { text: string } | null {
  const runs = rows.filter((r) => r.status !== "not_configured" && r.status !== "running");
  const last = runs[0];
  if (!last) return null;
  if (last.status === "error") return { text: `IBKR sync failed · ${fmtTime.format(new Date(last.started_at))}` };
  const ok = runs.find((r) => r.status === "ok");
  if (ok && now.getTime() - new Date(ok.started_at).getTime() > 3 * DAY) {
    return { text: `IBKR sync has not run since ${fmt.format(new Date(ok.started_at))}` };
  }
  const days = last.counts?.token_days_left;
  if (typeof days === "number" && Number.isFinite(days) && days <= 30) {
    return { text: days <= 0 ? "IBKR token has expired" : `IBKR token expires in ${Math.floor(days)} ${Math.floor(days) === 1 ? "day" : "days"}` };
  }
  return null;
}

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

// deno-lint-ignore no-explicit-any
async function vapid(db: any): Promise<{ pub: string; d: string }> {
  const { data } = await db.from("push_config").select("vapid_public, vapid_private_jwk").limit(1);
  if (data?.[0]) return { pub: data[0].vapid_public, d: data[0].vapid_private_jwk.d };
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  await db.from("push_config").upsert({ id: true, vapid_public: pub, vapid_private_jwk: jwk }, { onConflict: "id", ignoreDuplicates: true });
  const { data: again } = await db.from("push_config").select("vapid_public, vapid_private_jwk").limit(1); // a parallel run may have won
  return { pub: again![0].vapid_public, d: again![0].vapid_private_jwk.d };
}

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

// deno-lint-ignore no-explicit-any
async function sendAll(db: any, subs: Sub[], payload: object): Promise<number> {
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 86400 });
      sent++;
      await db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).eq("id", s.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
      else console.log("push failed", code ?? "?");
    }
  }
  return sent;
}

Deno.serve(async (req) => {
  const url = Deno.env.get("SUPABASE_URL")!;
  const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));
  try {
    const keys = await vapid(db);
    webpush.setVapidDetails(SUBJECT, keys.pub, keys.d);

    if (body?.test) {
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: u } = await db.auth.getUser(jwt);
      if (!u?.user || u.user.id === DEMO) return Response.json({ ok: false, error: "sign in first" }, { status: 401 });
      const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", u.user.id);
      const sent = await sendAll(db, (subs ?? []) as Sub[], { title: "Notifications", body: "You're all set", url: "/" });
      return Response.json({ ok: true, sent });
    }

    if (body?.payment) {
      // an Apple Pay payment just went through quick_add: tell the phone what franco did with it
      const { data: rows } = await db.from("quick_add_log").select("id, at, user_id, result").eq("id", Number(body.payment)).limit(1);
      const row = rows?.[0];
      if (!row?.user_id || row.user_id === DEMO || Date.now() - new Date(row.at).getTime() > 5 * 60_000) return Response.json({ ok: true, sent: 0 });
      const res = (row.result ?? {}) as { ok?: boolean; review?: boolean; duplicate?: boolean; message?: string };
      if (res.duplicate) return Response.json({ ok: true, sent: 0 });
      const tag = `pay:${row.id}`;
      const { data: seen } = await db.from("push_log").select("sent_at").eq("user_id", row.user_id).eq("kind", "payment").eq("text", tag).limit(1);
      if (seen?.length) return Response.json({ ok: true, sent: 0 });
      const msg = (res.message ?? "").replace(/ — check the category in franco$/, "").replace(/\?( ·)/, "$1");
      const payload = !res.ok
        ? { title: "Payment not saved", body: msg || "Open franco to add it", url: "/" }
        : res.review
          ? { title: "Check the category", body: msg, url: "/" }
          : { title: "Saved", body: msg, url: "/" };
      const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", row.user_id);
      const n = await sendAll(db, (subs ?? []) as Sub[], payload);
      if (n > 0) await db.from("push_log").insert({ user_id: row.user_id, kind: "payment", text: tag });
      // right after the purchase that tipped the month over budget
      const over = res.ok ? await budgetAlert(db, row.user_id, (subs ?? []) as Sub[], true) : 0;
      return Response.json({ ok: true, sent: n + over });
    }

    const { data: all } = await db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").neq("user_id", DEMO);
    const byUser = new Map<string, Sub[]>();
    for (const s of (all ?? []) as (Sub & { user_id: string })[]) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);
    let sent = 0, users = 0;
    for (const [uid, subs] of byUser) {
      users++;
      const { data: runs } = await db.from("ibkr_sync_runs").select("started_at,status,counts,error")
        .eq("user_id", uid).order("started_at", { ascending: false }).limit(10);
      sent += await statementsDue(db, uid, subs);
      sent += await taxAlerts(db, uid, subs);
      sent += await budgetAlert(db, uid, subs);
      sent += await billsToConfirm(db, uid, subs);
      const alert = ibkrAlert((runs ?? []) as Run[], new Date());
      if (!alert) continue;
      const { data: seen } = await db.from("push_log").select("sent_at").eq("user_id", uid).eq("kind", "ibkr").eq("text", alert.text)
        .gte("sent_at", new Date(Date.now() - DAY).toISOString()).limit(1);
      if (seen?.length) continue;
      const n = await sendAll(db, subs, { title: "IBKR sync", body: shortBody(alert.text), url: "/" });
      if (n > 0) await db.from("push_log").insert({ user_id: uid, kind: "ibkr", text: alert.text });
      sent += n;
    }
    return Response.json({ ok: true, users, sent });
  } catch (e) {
    console.log("push-alerts error", e instanceof Error ? e.message : "unknown");
    return Response.json({ ok: false, error: "failed" }, { status: 500 });
  }
});

/** iOS already shows "franco" above the title: drop the "IBKR (sync)" prefix from the body. */
function shortBody(text: string): string {
  const t = text.replace(/^IBKR (sync )?/, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const zurichHour = () => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Zurich" }).format(new Date()));

/** One notification listing the accounts whose statement is due; each account at most once every 7 days. */
// deno-lint-ignore no-explicit-any
async function statementsDue(db: any, uid: string, subs: Sub[]): Promise<number> {
  const h = zurichHour();
  if (h < 9 || h > 20) return 0;
  const { data: due } = await db.rpc("statements_due", { p_user: uid });
  const rows = (due ?? []) as { account_id: string; name: string; due: string }[];
  if (!rows.length) return 0;
  const tags = rows.map((r) => `stmt:${r.account_id}:${r.due}`);
  const { data: seen } = await db.from("push_log").select("text").eq("user_id", uid).eq("kind", "statement").in("text", tags)
    .gte("sent_at", new Date(Date.now() - 7 * DAY).toISOString());
  const recent = new Set(((seen ?? []) as { text: string }[]).map((x) => x.text));
  if (tags.every((t) => recent.has(t))) return 0;
  const body = rows.length === 1
    ? `${rows[0].name} · due since ${fmt.format(new Date(rows[0].due + "T12:00:00Z"))}`
    : rows.map((r) => r.name).join(", ");
  const n = await sendAll(db, subs, { title: rows.length === 1 ? "Statement due" : `${rows.length} statements due`, body, url: "/" });
  if (n > 0) await db.from("push_log").insert(tags.map((t) => ({ user_id: uid, kind: "statement", text: t })));
  return n;
}

const zurichDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(new Date()); // yyyy-mm-dd
const dayNo = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + "T00:00:00Z") / DAY);
const dayLabel = (iso: string) => fmt.format(new Date(iso.slice(0, 10) + "T12:00:00Z"));
const amt = (v: number, cur: string) => `${cur} ${Number.isInteger(v) ? v.toLocaleString("en-GB") : v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inWindow = () => { const h = zurichHour(); return h >= 9 && h <= 20; };

/** ISO week label like 2027-W02 of a yyyy-mm-dd day */
function isoWeek(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  const wd = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - wd + 3); // Thursday of this week decides the year
  const y = d.getUTCFullYear();
  const wk = Math.ceil(((d.getTime() - Date.UTC(y, 0, 1)) / DAY + 1) / 7);
  return `${y}-W${String(wk).padStart(2, "0")}`;
}

/** Sends once per (kind, tag): a push_log row with that exact text means it was already sent. */
// deno-lint-ignore no-explicit-any
async function sendOnce(db: any, uid: string, subs: Sub[], kind: string, tags: string[], payload: object): Promise<number> {
  const { data: seen } = await db.from("push_log").select("text").eq("user_id", uid).eq("kind", kind).in("text", tags);
  const done = new Set(((seen ?? []) as { text: string }[]).map((x) => x.text));
  if (tags.every((t) => done.has(t))) return 0;
  const n = await sendAll(db, subs, payload);
  if (n > 0) await db.from("push_log").insert(tags.filter((t) => !done.has(t)).map((t) => ({ user_id: uid, kind, text: t })));
  return n;
}

/**
 * Tax: (a) Mondays 10 Jan–31 Mar, the documents still missing for the year being filed (public.tax_docs_missing);
 * (b) 30, 7 and 1 days before each deadline of the Home "Coming up" block (public.push_deadlines).
 * KEEP IN SYNC with src/lib/deadlines.ts and the document list in src/screens/Taxes.tsx (both mirrored in migration 0057).
 */
// deno-lint-ignore no-explicit-any
async function taxAlerts(db: any, uid: string, subs: Sub[]): Promise<number> {
  if (!inWindow()) return 0;
  const today = zurichDay();
  let sent = 0;
  const monday = new Date(today + "T12:00:00Z").getUTCDay() === 1;
  if (monday) {
    const { data } = await db.rpc("tax_docs_missing", { p_user: uid });
    const miss = (data ?? []) as { tax_year: number; short: string }[];
    if (miss.length) {
      const names = miss.length > 4 ? [...miss.slice(0, 3).map((m) => m.short), `+${miss.length - 3} more`] : miss.map((m) => m.short);
      sent += await sendOnce(db, uid, subs, "tax", [`tax:week:${isoWeek(today)}`],
        { title: "Tax documents missing", body: `${names.join(", ")} · due 31 Mar`, url: "/" });
    }
  }
  const { data: dl } = await db.rpc("push_deadlines", { p_user: uid });
  for (const d of (dl ?? []) as { id: string; kind: string; label: string; due: string; amount: number | null; currency: string | null }[]) {
    const days = dayNo(d.due) - dayNo(today);
    if (![30, 7, 1].includes(days)) continue;
    const when = days === 1 ? "tomorrow" : `in ${days} days`;
    const isTax = d.kind === "tax";
    sent += await sendOnce(db, uid, subs, isTax ? "tax" : "bill", [isTax ? `tax:${d.id}:${days}` : `bill:${d.id}:${d.due}:${days}d`], {
      title: isTax ? "Tax return due" : "Coming up",
      body: isTax ? `Due ${dayLabel(d.due)} · ${when}` : `${d.label}${d.amount != null ? ` · ${amt(Number(d.amount), d.currency ?? "CHF")}` : ""} · due ${dayLabel(d.due)}`,
      url: "/",
    });
  }
  return sent;
}

/** Budget exceeded: "left to spend" (public.left_to_spend, as on Home) below zero; once a month. Hourly loop respects 09–20. */
// deno-lint-ignore no-explicit-any
async function budgetAlert(db: any, uid: string, subs: Sub[], anyHour = false): Promise<number> {
  if (!anyHour && !inWindow()) return 0;
  const { data } = await db.rpc("left_to_spend", { p_user: uid });
  const r = (Array.isArray(data) ? data[0] : data) as { currency: string; budget: number; left: number; months: number } | undefined;
  if (!r || !(Number(r.months) > 0) || !(Number(r.budget) > 0) || Math.round(-Number(r.left)) < 1) return 0;
  const month = zurichDay().slice(0, 7);
  return await sendOnce(db, uid, subs, "budget", [`budget:${month}`],
    { title: "Budget exceeded", body: `Over by ${amt(Math.round(-Number(r.left)), r.currency)} this month`, url: "/" });
}

/** Fixed costs that must be confirmed with "Paid" (public.bills_to_confirm): 3 days before and on the due day. */
// deno-lint-ignore no-explicit-any
async function billsToConfirm(db: any, uid: string, subs: Sub[]): Promise<number> {
  if (!inWindow()) return 0;
  const today = zurichDay();
  const { data } = await db.rpc("bills_to_confirm", { p_user: uid });
  const rows = (data ?? []) as { id: string; payee: string | null; amount: number; currency: string; due: string }[];
  let sent = 0;
  for (const slot of ["3d", "0d"] as const) {
    const group = rows.filter((r) => slot === "0d" ? r.due === today : r.due !== today);
    if (!group.length) continue;
    const line = (r: typeof rows[0]) => `${r.payee ?? "Bill"} · ${amt(Number(r.amount), r.currency)} · ${slot === "0d" ? "Due today" : `due ${dayLabel(r.due)}`}`;
    sent += await sendOnce(db, uid, subs, "bill", group.map((r) => `bill:${r.id}:${r.due}:${slot}`),
      { title: "Coming up", body: group.length === 1 ? line(group[0]) : group.map(line).join("\n"), url: "/" });
  }
  return sent;
}
