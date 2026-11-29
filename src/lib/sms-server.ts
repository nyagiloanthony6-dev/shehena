import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { fillTemplate, intlPhone, message, msgKey, smsParts, waBlanks, waValue, type Channel, type Company, type NoticeKind, type NoticeTo, type Shipment, type WaTemplate } from "@/lib/domain";

/**
 * SMS through NextSMS (messaging-service.co.tz).
 * Vercel environment variables:
 *   NEXTSMS_USERNAME, NEXTSMS_PASSWORD  - the NextSMS login (never sent to the browser)
 *   NEXTSMS_SENDER_ID                   - the shared sender name (default SHEHENA (registered)
 *   NEXTSMS_TEST=1                      - optional: use NextSMS test mode (nothing is delivered)
 */
/** NextSMS server. NEXTSMS_HOST only for testing (e.g. http://localhost:54400). */
const HOST = (process.env.NEXTSMS_HOST || "https://messaging-service.co.tz").replace(/\/+$/, "");
/** Newer NextSMS accounts use Bearer tokens on /api/v2; older ones Basic login on /api/sms/v1. */
const isV2 = (header: string) => /^bearer\s/i.test(header);
const balancePaths = (header: string) => (isV2(header) ? ["/api/v2/balance", "/api/mobile/v2/balance", "/api/sms/v1/balance"] : ["/api/sms/v1/balance", "/api/v2/balance"]);
/** Sending addresses to try, in order. Only an address that doesn't exist (404/405) moves on, so an SMS is never sent twice. */
const sendPaths = (header: string) => {
  const own = env("NEXTSMS_SEND_PATH");
  const test = env("NEXTSMS_TEST") === "1";
  const v1 = test ? "/api/sms/v1/test/text/single" : "/api/sms/v1/text/single";
  // NextSMS v2 (API token, "Bearer"): POST /api/sms/v2/text/single (from the NextSMS API docs).
  const v2 = test ? "/api/sms/v2/test/text/single" : "/api/sms/v2/text/single";
  return [...(own ? [own] : []), isV2(header) ? v2 : v1];
};
/** Values pasted into Vercel often carry spaces, quotes or a line break: remove them. */
const env = (k: string) => (process.env[k] || "").trim().replace(/^["']|["']$/g, "").trim();
const b64 = (u: string, p: string) => Buffer.from(`${u.trim()}:${p}`).toString("base64");
type Creds = { header: string; source: "owner" | "vercel" | "client" };
/** Authorization header from a saved login (username + password, or a token marked __bearer__ / __key__). */
const headerOf = (username: string, secret: string) => username === "__bearer__" ? "Bearer " + secret : username === "__key__" ? "Basic " + secret : "Basic " + b64(username, secret);
let cache: { at: number; c: Creds | null } | null = null;
/** Forget the cached login (after connecting or disconnecting in the owner console). */
export const clearSmsLogin = () => { cache = null; };
/** The NextSMS login: the one saved in the owner console (table sms_provider), else Vercel. */
async function creds(): Promise<Creds | null> {
  // Remember a working login for 30 seconds; never remember "not connected" (it may have just been connected).
  if (cache?.c && Date.now() - cache.at < 30_000) return cache.c;
  let c: Creds | null = null;
  try {
    const { data } = await supabaseAdmin().from("sms_provider").select("username,password").eq("id", 1).maybeSingle();
    if (data?.username && data?.password) c = { header: headerOf(data.username, data.password), source: "owner" };
  } catch { /* table not created yet */ }
  if (!c) {
    const t = env("NEXTSMS_TOKEN");
    if (t) c = { header: /^(basic|bearer)\s/i.test(t) ? t : "Bearer " + t, source: "vercel" };
    else if (env("NEXTSMS_USERNAME") && env("NEXTSMS_PASSWORD")) c = { header: "Basic " + b64(env("NEXTSMS_USERNAME"), env("NEXTSMS_PASSWORD")), source: "vercel" };
  }
  cache = { at: Date.now(), c };
  return c;
}
/** A client's own NextSMS user (sub-account), if connected. */
async function clientCreds(companyId?: string | null): Promise<Creds | null> {
  if (!companyId) return null;
  try {
    const { data } = await supabaseAdmin().from("sms_client_logins").select("username,secret").eq("company_id", companyId).maybeSingle();
    return data?.username && data?.secret ? { header: headerOf(data.username, data.secret), source: "client" } : null;
  } catch { return null; }
}
/** The login a company's SMS go out with: its own NextSMS user, else the main one. */
const loginFor = async (companyId?: string | null) => (await clientCreds(companyId)) || (await creds());
export const smsConfigured = async () => !!(await creds());
export const smsSource = async () => ((await creds())?.source as "owner" | "vercel" | undefined) || null;
/** Can this company send SMS (its own NextSMS user, or the main login)? */
export const smsConfiguredFor = async (companyId?: string | null) => !!(await loginFor(companyId));
/** The company's own approved sender name, or the shared one. */
export const senderFor = (c?: Pick<Company, "sms_sender"> | null) => c?.sms_sender?.trim() || env("NEXTSMS_SENDER_ID") || "SHEHENA";

type Sent = { ok: boolean; id: string; error: string };
/** Clients see Serengeti Labs, never the SMS supplier: strip its name from error texts they can read. */
const neutral = (t: string) => t.replace(/next\s*-?\s*sms|messaging-service\.co\.tz/gi, "Serengeti Labs SMS").slice(0, 300);

/** Send one SMS. Phone in 255XXXXXXXXX form. */
async function nextSms(from: string, phone: string, text: string, reference: string, login?: Creds | null): Promise<Sent> {
  const c = login || (await creds());
  if (!c) return { ok: false, id: "", error: "SMS is not connected." };
  try {
    // Each login uses its own address: an API token (v2) and a username/password (v1) never share one.
    const paths = sendPaths(c.header);
    let res: Response | null = null;
    for (const path of paths) {
      res = await fetch(HOST + path, {
        method: "POST",
        headers: { Authorization: c.header, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ from, to: phone, text, reference }),
        cache: "no-store",
      });
      if (res.status !== 404 && res.status !== 405) break; // the address exists: stop here, whatever the answer
    }
    if (!res) return { ok: false, id: "", error: "No sending address." };
    const body = await res.json().catch(() => ({}));
    const m = (body?.messages || body?.data?.messages || [])[0] || body?.data || {};
    const group = String(m?.status?.groupName || "").toUpperCase();
    if (!res.ok || group === "REJECTED" || group === "UNDELIVERABLE") {
      return { ok: false, id: String(m?.messageId || ""), error: neutral(String(m?.status?.description || body?.message || body?.error || `Serengeti Labs SMS answered ${res.status}`)) };
    }
    return { ok: true, id: String(m?.messageId || m?.message_id || m?.id || ""), error: "" };
  } catch (e) {
    return { ok: false, id: "", error: neutral((e as Error).message || "Could not reach Serengeti Labs SMS") };
  }
}

/** Owner console: send one test SMS (not charged to any client). */
export async function sendTestSms(phone: string, text: string, from?: string, companyId?: string | null) {
  const login = await loginFor(companyId);
  if (companyId && login) return nextSms(from || "SHEHENA", phone, text, `test-${Date.now()}`, login);
  if (!(await smsConfigured())) return { ok: false, id: "", error: "Not connected: connect NextSMS on the owner Billing page." };
  return nextSms(from || senderFor(null), phone, text, `test-${Date.now()}`);
}

/** The NextSMS account balance (SMS left), for the owner console. */
export async function providerBalance(header?: string): Promise<{ balance: number | null; error: string }> {
  const t = header || (await creds())?.header;
  if (!t) return { balance: null, error: "" };
  try {
    let res: Response | null = null;
    for (const path of balancePaths(t)) {
      res = await fetch(HOST + path, { headers: { Authorization: t, Accept: "application/json" }, cache: "no-store" });
      if (res.status !== 404 && res.status !== 405) break;
    }
    if (!res) return { balance: null, error: "No balance address." };
    const b = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) return { balance: null, error: `NextSMS refused the login (${b?.message || b?.error || "Not Authorized"}). Check the username and password.` };
    const n = Number(b?.sms_balance ?? b?.sms_remaining ?? b?.data?.sms_balance ?? b?.data?.sms_remaining ?? b?.balance ?? b?.data?.balance);
    return Number.isFinite(n) ? { balance: n, error: "" } : { balance: null, error: res.ok ? "" : `NextSMS answered ${res.status}` };
  } catch (e) { return { balance: null, error: `Could not reach NextSMS: ${(e as Error).message}` }; }
}

export type SmsJob = { shipment: Shipment; kind: NoticeKind; to: NoticeTo; auto: boolean; by: string; plate?: string; /** default: the company's choice for automatic messages, else SMS */ channel?: Channel };
export type SmsResult = { id: string; to: NoticeTo; status: "sent" | "failed" | "no_credit" | "not_configured" | "skipped"; error?: string; parts?: number; channel?: "sms" | "wa" };

/* ---------------- WhatsApp (NextSMS WhatsApp, Meta-approved templates) ---------------- */
export type WaSetup = { account: string; templates: Record<string, WaTemplate> };
let waCache: { at: number; w: WaSetup } | null = null;
export const clearWaSetup = () => { waCache = null; };
/** The shared WhatsApp account and the approved templates (owner console > SMS > WhatsApp). */
export async function waSetup(): Promise<WaSetup> {
  if (waCache && Date.now() - waCache.at < 30_000) return waCache.w;
  let w: WaSetup = { account: "", templates: {} };
  try {
    const { data } = await supabaseAdmin().from("platform_settings").select("wa_account, wa_templates").eq("id", 1).maybeSingle();
    if (data) w = { account: String(data.wa_account || "").trim(), templates: (data.wa_templates || {}) as Record<string, WaTemplate> };
  } catch { /* 0033 not run yet */ }
  waCache = { at: Date.now(), w };
  return w;
}
/** Which messages this company can send on WhatsApp (an account and an approved template). */
export async function waReadyFor(company: Pick<Company, "wa_account">): Promise<string[]> {
  const w = await waSetup();
  if (!(company.wa_account?.trim() || w.account)) return [];
  return Object.entries(w.templates).filter(([, t]) => t?.name?.trim()).map(([k]) => k);
}
/** Send one WhatsApp template message. Needs an API token (Bearer). */
export async function sendWhatsApp(login: Creds, account: string, template: string, phone: string, params: Record<string, string>, reference: string): Promise<Sent> {
  if (!isV2(login.header)) return { ok: false, id: "", error: "WhatsApp needs an API token (not a username and password)." };
  try {
    const body: Record<string, unknown> = { account, template, to: [Number(phone)], reference: reference.replace(/\s+/g, "").slice(0, 50) };
    if (Object.keys(params).length) body.personalisation = [params];
    const res = await fetch(HOST + (env("NEXTSMS_WA_PATH") || "/api/whatsapp/v2/text/single"), {
      method: "POST", headers: { Authorization: login.header, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body), cache: "no-store",
    });
    const b = await res.json().catch(() => ({}));
    const m = (b?.messages || b?.data?.messages || [])[0] || {};
    const group = String(m?.status?.groupName || m?.groupName || "").toUpperCase();
    if (!res.ok || group === "REJECTED" || group === "UNDELIVERABLE") return { ok: false, id: String(m?.messageId || ""), error: neutral(String(m?.status?.description || b?.message || b?.error || `Serengeti Labs WhatsApp answered ${res.status}`)) };
    return { ok: true, id: String(m?.messageId ?? ""), error: "" };
  } catch (e) { return { ok: false, id: "", error: neutral((e as Error).message || "Could not reach Serengeti Labs WhatsApp") }; }
}
/** Values for a template's placeholders, from the consignment. */
const waParamsFor = (t: WaTemplate, vars: Record<string, string>) => Object.fromEntries(waBlanks(t.text).map((k) => [k, waValue(vars[k] ?? "")]));
/** Owner console: one test WhatsApp with sample values (not charged to any client). */
export async function sendTestWhatsApp(phone: string, key: string, companyId?: string | null, account?: string) {
  const w = await waSetup();
  const t = w.templates[key];
  if (!t?.name) return { ok: false, id: "", error: "Save this template's name first." };
  const login = await loginFor(companyId);
  if (!login) return { ok: false, id: "", error: "Not connected: connect NextSMS first." };
  const sample: Record<string, string> = { receiver: "Asha", sender: "Juma", waybill: "DAR-DOD-0042", goods: "Mabegi 3", packages: "3", from: "Dar", to: "Dodoma", truck: "T123 ABC", date: "29 Nov", departed: "29 Nov", arrived: "30 Nov", total: "TZS 45,000", due: "TZS 0", paid: "TZS 45,000", payment: "Malipo: TZS 45,000 - IMELIPWA.", pay_how: "M-Pesa", company: "Shehena", phone: "0713123105", office: "Majengo", office_phone: "0713123105", collected_by: "Asha" };
  return sendWhatsApp(login, account || w.account, t.name, phone, waParamsFor(t, sample), `test-${Date.now()}`);
}

/**
 * Send customer notices for one company: builds each message, takes the SMS off the company's
 * balance first (given back if NextSMS rejects it), logs every attempt and marks the consignment.
 */
export async function sendNotices(company: Company, jobs: SmsJob[]): Promise<SmsResult[]> {
  const admin = supabaseAdmin();
  const out: SmsResult[] = [];
  const login = await loginFor(company.id);
  const wa = await waSetup();
  const waAccount = company.wa_account?.trim() || wa.account;
  for (const j of jobs) {
    const s = j.shipment;
    const phone = intlPhone(j.to === "sender" ? s.s_phone : s.r_phone);
    if (!/^255[67]\d{8}$/.test(phone)) { out.push({ id: s.id, to: j.to, status: "skipped", error: "No valid phone number" }); continue; }
    const key = msgKey(j.kind, j.to);
    const tpl = wa.templates[key];
    const want: Channel = j.channel || (j.auto ? company.sms_auto?.channels?.[key] || "sms" : "sms");
    const canWa = !!(waAccount && tpl?.name);
    // WhatsApp chosen but not set up for this message: fall back to SMS so the customer still hears.
    const chans: ("sms" | "wa")[] = want === "both" ? (canWa ? ["wa", "sms"] : ["sms"]) : want === "wa" ? [canWa ? "wa" : "sms"] : ["sms"];
    for (const ch of chans) {
      const vars = ch === "wa" ? message(s, j.kind, j.to, company, j.plate || "", "vars") : null;
      const text = ch === "wa" ? fillTemplate(tpl!.text, vars!) : message(s, j.kind, j.to, company, j.plate || "");
      const parts = ch === "wa" ? 1 : smsParts(text);
      const log = (status: SmsResult["status"], provider_id = "", error = "") => admin.from("sms_log").insert({
        company_id: company.id, shipment_id: s.id, kind: j.kind, to_role: j.to, phone, body: text, parts: status === "sent" ? parts : 0,
        status, provider_id, error, auto: j.auto, sent_by: j.by, ...(ch === "wa" ? { channel: "wa" } : {}),
      });
      if (!login) { await log("not_configured"); out.push({ id: s.id, to: j.to, status: "not_configured", channel: ch }); continue; }
      const { data: left } = await admin.rpc("sms_take", { p_company: company.id, p_n: parts });
      if (left === null || left === undefined) { await log("no_credit"); out.push({ id: s.id, to: j.to, status: "no_credit", parts, channel: ch }); continue; }
      const ref = `${s.no}-${j.kind}-${j.to}`.slice(0, 50);
      const r = ch === "wa" ? await sendWhatsApp(login, waAccount, tpl!.name, phone, waParamsFor(tpl!, vars!), ref) : await nextSms(senderFor(company), phone, text, ref, login);
      if (!r.ok) {
        await admin.rpc("sms_give", { p_company: company.id, p_n: parts });
        await log("failed", r.id, r.error);
        out.push({ id: s.id, to: j.to, status: "failed", error: r.error, parts, channel: ch });
        continue;
      }
      await log("sent", r.id);
      // Mark the consignment so the app shows "✓ sent" (same list the WhatsApp/SMS buttons use).
      const { data: cur } = await admin.from("shipments").select("notices").eq("id", s.id).maybeSingle();
      const notices = [...((cur?.notices as unknown[]) || []), { kind: j.kind, to: j.to, channel: ch === "wa" ? "WhatsApp" : "SMS", auto: true, at: new Date().toISOString(), by: j.auto ? "Shehena (automatic)" : j.by }];
      await admin.from("shipments").update({ notices }).eq("id", s.id);
      out.push({ id: s.id, to: j.to, status: "sent", parts, channel: ch });
    }
  }
  return out;
}

/** Test a NextSMS username and password (owner console). */
export const testSmsLogin = (username: string, password: string) => providerBalance("Basic " + b64(username, password));
/** Test a NextSMS API key (the Base64 "Basic" key some NextSMS accounts are given). */
export async function testSmsKey(key: string): Promise<{ balance: number | null; error: string; scheme: "bearer" | "basic" }> {
  const k = key.trim().replace(/^(basic|bearer)\s+/i, "");
  const asked = /^basic\s/i.test(key.trim()) ? "basic" : "bearer";
  // Try the style NextSMS shows in the dashboard first (Bearer), then the older Basic style.
  const order: ("bearer" | "basic")[] = asked === "basic" ? ["basic", "bearer"] : ["bearer", "basic"];
  let last = { balance: null as number | null, error: "" };
  for (const sc of order) {
    last = await providerBalance((sc === "bearer" ? "Bearer " : "Basic ") + k);
    if (!last.error && last.balance !== null) return { ...last, scheme: sc };
  }
  return { ...last, scheme: order[0] };
}

/** Check a NextSMS login (username + password, or a token) and say how to store it. */
export async function checkLogin(username: string, password: string, key?: string): Promise<{ balance: number | null; error: string; store?: { username: string; secret: string } }> {
  const k = (key || "").trim();
  if (k) {
    const t = await testSmsKey(k);
    if (t.error || t.balance === null) return { balance: null, error: (t.error || "NextSMS did not accept this token.").replace("Check the username and password.", "Check the API token.") };
    return { balance: t.balance, error: "", store: { username: t.scheme === "basic" ? "__key__" : "__bearer__", secret: k.replace(/^(basic|bearer)\s+/i, "") } };
  }
  const t = await testSmsLogin(username.trim(), password);
  if (t.error || t.balance === null) return { balance: null, error: t.error || "NextSMS did not accept this login." };
  return { balance: t.balance, error: "", store: { username: username.trim(), secret: password } };
}
/** Balance of a client's own NextSMS user (null if it has none). */
export async function clientBalance(companyId: string) {
  const c = await clientCreds(companyId);
  return c ? providerBalance(c.header) : null;
}

/** Serengeti Labs' own SMS (marketing, notices to clients): main NextSMS login, shared sender name. */
export async function platformSms(phone: string, text: string, reference: string): Promise<Sent & { parts: number }> {
  const login = await creds();
  if (!login) return { ok: false, id: "", error: "NextSMS is not connected (SMS page).", parts: 0 };
  const r = await nextSms(env("NEXTSMS_SENDER_ID") || "SHEHENA", phone, text, reference, login);
  return { ...r, parts: smsParts(text) };
}
