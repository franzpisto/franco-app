// franco — what's inside the funds, refreshed from the fund fact sheets.
//
// VT: the Vanguard fact sheet (PDF) gives the ten largest countries, the
// sectors and the ten largest holdings. They become, for symbol VT:
//   public.lookthrough  regions, sectors, top companies, asset class
//   public.exposure     currencies
// The countries outside the ten largest are shared out by fixed shares
// (rest of Europe, other developed markets, emerging markets).
// Called every week by pg_cron (select public.refresh_lookthrough()); it
// writes only when the fact sheet has a new date.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getDocument } from "npm:pdfjs-dist@4.10.38/legacy/build/pdf.mjs";
import { createClient } from "npm:@supabase/supabase-js@2";

const VT_PDF = "https://fund-docs.vanguard.com/F3141.pdf";

async function pdfText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (franco)" } });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const doc = await getDocument({ data: new Uint8Array(await res.arrayBuffer()), useWorkerFetch: false, isEvalSupported: false }).promise;
  let out = "";
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out += tc.items.map((it: any) => it.str + (it.hasEOL ? "\n" : " ")).join("") + "\n";
  }
  return out;
}

/** "Name   12.3%" lines between two headings */
function section(text: string, from: RegExp, to: RegExp): [string, number][] {
  const a = text.search(from); if (a < 0) return [];
  const rest = text.slice(a).replace(from, "");
  const b = rest.search(to);
  const body = b < 0 ? rest : rest.slice(0, b);
  return [...body.matchAll(/^\s*([^\n%]*?[A-Za-z][^\n%]*?)\s+(\d+(?:\.\d+)?)%\s*$/gm)]
    .map(m => [m[1].trim(), Number(m[2])] as [string, number])
    .filter(([n]) => !/^\d/.test(n));
}

const REGION: Record<string, string> = {
  "United States": "United States", "Switzerland": "Switzerland", "Japan": "Japan",
  "United Kingdom": "Europe ex CH", "France": "Europe ex CH", "Germany": "Europe ex CH", "Netherlands": "Europe ex CH",
  "Italy": "Europe ex CH", "Spain": "Europe ex CH", "Sweden": "Europe ex CH", "Denmark": "Europe ex CH", "Norway": "Europe ex CH",
  "Finland": "Europe ex CH", "Belgium": "Europe ex CH", "Ireland": "Europe ex CH", "Austria": "Europe ex CH",
  "Canada": "Other developed", "Australia": "Other developed", "Hong Kong": "Other developed", "Singapore": "Other developed",
  "Israel": "Other developed", "New Zealand": "Other developed",
};
const CURRENCY: Record<string, string> = {
  "United States": "USD", "Switzerland": "CHF", "Japan": "JPY", "United Kingdom": "GBP", "Canada": "CAD", "Australia": "AUD",
  "France": "EUR", "Germany": "EUR", "Netherlands": "EUR", "Italy": "EUR", "Spain": "EUR", "Belgium": "EUR", "Ireland": "EUR",
  "Finland": "EUR", "Austria": "EUR",
};
// countries outside the ten largest: how they are usually spread
const REST_REGION: Record<string, number> = { "Europe ex CH": 0.42, "Other developed": 0.40, "Emerging": 0.18 };
const REST_CURRENCY: Record<string, number> = { EUR: 0.24, AUD: 0.15, EM: 0.17, other: 0.44 };

const shortName = (n: string) => n
  .replace(/Taiwan Semiconductor Manufacturing.*/i, "TSMC")
  .replace(/Meta Platforms.*/i, "Meta")
  .replace(/\.com\b/i, "")
  .replace(/,?\s+(Corp\.?|Corporation|Inc\.?|Co\.?\s*Ltd\.?|Ltd\.?|plc|AG|SA|N\.V\.|Holdings?|Technology|Group)\b.*$/i, "")
  .trim();

Deno.serve(async (req) => {
  try {
    const text = await pdfText(VT_PDF);
    const asOfText = text.match(/As of ([A-Z][a-z]+ \d{1,2}, \d{4})/)?.[1];
    if (!asOfText) throw new Error("no date in the fact sheet");
    const asOf = new Date(asOfText + " 12:00 UTC").toISOString().slice(0, 10);

    const countries = section(text, /Ten largest market allocations[^\n]*\n/, /Sector Diversification/);
    const sectors = section(text, /Sector Diversification[^\n]*\n/, /Portfolio management|\n\s*\d+\.\s/).filter(([, w]) => w > 0);
    const top = section(text, /Ten largest holdings[^\n]*\n/, /Top ten as/);
    if (countries.length < 5 || sectors.length < 5 || top.length < 5) throw new Error(`parse: ${countries.length} countries, ${sectors.length} sectors, ${top.length} holdings`);

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const force = new URL(req.url).searchParams.get("force") === "1";
    const { data: cur } = await db.from("lookthrough").select("as_of").eq("symbol", "VT").eq("dim", "region").limit(1);
    if (!force && cur?.[0]?.as_of === asOf) return Response.json({ ok: true, unchanged: asOf });

    const src = `Vanguard VT fact sheet ${asOf}`;
    const regions = new Map<string, number>(), currencies = new Map<string, number>()
    const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
    let listed = 0;
    for (const [c, w] of countries) {
      listed += w;
      add(regions, REGION[c] ?? "Emerging", w);
      add(currencies, CURRENCY[c] ?? (REGION[c] ? "other" : "EM"), w);
    }
    const rest = Math.max(0, 100 - listed);
    for (const [k, s] of Object.entries(REST_REGION)) add(regions, k, rest * s);
    for (const [k, s] of Object.entries(REST_CURRENCY)) add(currencies, k, rest * s);
    const r1 = (v: number) => Math.round(v * 10) / 10;

    const look = [
      { symbol: "VT", dim: "asset", label: "Stocks", weight: 100, as_of: asOf, source: src },
      ...[...regions].map(([label, w]) => ({ symbol: "VT", dim: "region", label, weight: r1(w), as_of: asOf, source: src })),
      ...sectors.map(([label, w]) => ({ symbol: "VT", dim: "sector", label, weight: w, as_of: asOf, source: src })),
      ...top.map(([label, w]) => ({ symbol: "VT", dim: "top", label: shortName(label), weight: w, as_of: asOf, source: src })),
    ];
    const expo = [...currencies].map(([currency, w]) => ({ symbol: "VT", currency, weight: r1(w), as_of: asOf, source: src }));

    // replace VT's rows
    let e = (await db.from("lookthrough").delete().eq("symbol", "VT")).error; if (e) throw e;
    e = (await db.from("lookthrough").insert(look)).error; if (e) throw e;
    e = (await db.from("exposure").delete().eq("symbol", "VT")).error; if (e) throw e;
    e = (await db.from("exposure").insert(expo)).error; if (e) throw e;
    return Response.json({ ok: true, updated: asOf, regions: Object.fromEntries(regions), top: look.filter(l => l.dim === "top").map(l => l.label) });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : JSON.stringify(e) }, { status: 500 });
  }
});
