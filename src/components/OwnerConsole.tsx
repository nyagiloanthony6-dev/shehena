"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Mark, Wordmark } from "./Icon";
import {
  addAgentLine, assignAgent, deleteAgentLine, deletePayout, recordPayout, saveAgent,
  addSmsBundle, setSmsSender, clientMonths, campaignDetail, updateLead, saveMyTemplate, deleteMyTemplate, addLead, importLeads, saveLeadNotes, previewCampaign, createCampaign, sendCampaignBatch, cancelCampaign, testCampaign, addOptouts, removeOptout, saveWhatsApp, setClientWaAccount, ownerTestWhatsApp, connectClientSms, disconnectClientSms, checkClientSms, saveSmsPrice, ownerTestSms, connectNextSms, disconnectNextSms, createCompany, deletePayment, recordPayment, resetStaffPassword, savePricing, saveBillingSettings, setAccountBilling, setAnnouncement,
  setAutoStatus, setCompanyNotes, setCompanyStatus, setLeadStatus, setSignupOpen, truckActivity, deleteCompany, type TruckRow,
} from "@/app/owner/actions";
import {
  AGENT_DEFAULTS, KIND_LABEL, refSlug, type Agent, type Commission, type Payout,
  PAY_METHODS, PRICE_MODELS, monthStart, perTripFee, dayLabel, feeFor, feeWorking, listFee, periodEnd, planLabel, priceLabel, priceOf, statusFor, today, addDays, type PriceModel,
  type BillingPayment, type BillingSettings,
} from "@/lib/billing";
import { downloadAgentStatement, downloadSubscriptionReceipt } from "./billingPdf";
import { signOut } from "@/app/login/actions";
import { ROLES, fmtDate, tzs, SMS_TEMPLATES, SMS_BLANKS, WA_SUGGESTED, type Role } from "@/lib/domain";

type Status = "trial" | "active" | "overdue" | "suspended";
type Company = { id: string; name: string; branch: string; phone: string; created_at: string; mode?: string; account_no?: string };
type Account = { company_id: string; status: Status; notes: string; status_changed_at: string; trial_ends: string | null; paid_until: string | null; custom_fee: number | null; auto_status: boolean; agent_id: number | string | null; agent_since: string | null; price_model?: PriceModel | null; price_rate?: number | null; price_min?: number | null; sms_balance?: number | null; sms_price?: number | null };
type Stat = { company_id: string; staff: number; active_staff: number; vehicles: number; trips_month: number; ship_month: number; billed_month: number; paid_month: number; ship_total: number; last_activity: string | null };
type Staff = { id: string; company_id: string; full_name: string; email: string; role: Role; active: boolean; created_at: string };
type Lead = { id: number; created_at: string; name: string; company: string; phone: string; email: string; region: string; trucks: string; message: string; source: string; status: string; notes?: string };
type Audit = { id: number; at: string; owner_email: string; company_id: string | null; action: string; detail: Record<string, unknown> };
export type Campaign = { id: string; created_at: string; created_by: string; audience: string; body: string; sender: string; scheduled_for: string | null; status: "scheduled" | "sending" | "done" | "cancelled"; recipients: number; sent: number; failed: number; parts: number; finished_at: string | null };
export interface OwnerData {
  /** Messages page (marketing SMS); null until migration 0035 runs. */
  mk?: { campaigns: Campaign[]; optout: { phone: string; created_at: string; note: string }[]; templates?: { id: string; label: string; text: string }[] | null; cronReady?: boolean } | null;
  sms?: { source?: "owner" | "vercel" | null; configured: boolean; balance: number | null; error?: string; test: boolean; sender: string; keys?: string[] | null; topups?: { company_id: string; sms: number; amount: number; paid_on: string; method: string; reference: string }[]; sentMonth?: Record<string, number>; wa?: { account: string; templates: Record<string, { name: string; text: string }> } | null };
  me: string; hasCompany: boolean; error: string;
  companies: Company[]; accounts: Account[]; stats: Stat[]; staff: Staff[]; audit: Audit[]; leads: Lead[]; siteUrl: string;
  settings: { signup_open: boolean; announcement: string; announcement_updated_at: string | null } & BillingSettings;
  active: Record<string, string[]>; trips?: Record<string, number>; monthTrips?: Record<string, Record<string, number>>; payments: BillingPayment[]; agents: Agent[]; commissions: Commission[]; payouts: Payout[];
}
type Bill = { plan: string; price: string; model: PriceModel; trips: number; byMonth: Record<string, number>; tripsWhen?: string; trucks: number; plates: string[]; working: string; fee: number; due: string | null; suspend_on: string | null; pays: BillingPayment[] };
type Row = Company & { acc: Account; st: Stat; admins: Staff[]; people: Staff[]; bill: Bill };
type Run = (fn: () => Promise<{ ok?: string; error?: string }>, after?: () => void) => void;

const STATUS_LABEL: Record<Status, string> = { trial: "Trial", active: "Active", overdue: "Overdue", suspended: "Suspended" };
const ACTIONS: Record<string, string> = {
  "company.create": "Created company", "company.status": "Changed status", "company.notes": "Updated notes", "company.delete": "Deleted a company",
  "staff.password_reset": "Reset a password", "signup.open": "Opened self sign-up", "signup.close": "Closed self sign-up",
  "announcement.set": "Posted announcement", "announcement.clear": "Removed announcement", "lead.status": "Updated a prospect", "lead.add": "Added a prospect", "lead.edit": "Edited a prospect", "lead.import": "Imported prospects", "lead.notes": "Updated prospect notes", campaign: "Sent marketing SMS", mk_template: "Changed a message template", campaign_cancel: "Stopped marketing SMS", sms_optout: "Changed the SMS opt-out list",
  "billing.payment": "Recorded a payment", "billing.payment_removed": "Removed a payment", "billing.account": "Changed billing details",
  "billing.auto": "Switched to automatic status", "billing.bands": "Changed price bands", "billing.pricing": "Changed the price per truck", "billing.settings": "Changed billing settings",
  "agent.create": "Added a salesperson", "agent.update": "Updated a salesperson", "agent.assign": "Changed a client's salesperson",
  "agent.earned": "Commission earned", "agent.line": "Added allowance / adjustment", "agent.line_removed": "Removed allowance / adjustment",
  "agent.payout": "Paid a salesperson", "agent.payout_removed": "Removed a payout",
};
const LOW_SMS = 100;
/** Plain words for a request that failed before reaching the server code. */
const actionError = (e: unknown) => {
  const m = String((e as Error)?.message || e || "");
  return /unexpected response|server action|failed to fetch|network|load failed/i.test(m)
    ? "Shehena was just updated, or the connection dropped. Reload the page (F5) and try again."
    : m || "Something went wrong. Try again.";
};
const daysAgo = (iso?: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 864e5) : null);
const ago = (iso?: string | null) => { const d = daysAgo(iso); return d === null ? "—" : d < 1 ? "Today" : d === 1 ? "Yesterday" : `${d} days ago`; };
function tempPassword() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const r = new Uint32Array(8); crypto.getRandomValues(r);
  return "Shehena-" + Array.from(r, (n) => a[n % a.length]).join("");
}
const StatusPill = ({ s }: { s: Status }) => <span className={`pill acc-${s}`}>{STATUS_LABEL[s]}</span>;
/** One line under the status: when it's paid to, when the trial ends, or since when it's overdue. */
function dueText(r: Row) {
  const a = r.acc;
  if (!a.auto_status) return "set by hand";
  if (!r.bill.due) return "no payment yet";
  if (a.status === "trial") return `trial to ${dayLabel(r.bill.due)}`;
  if (a.status === "active") return `paid to ${dayLabel(r.bill.due)}`;
  if (a.status === "overdue") return `due ${dayLabel(r.bill.due)}${r.bill.suspend_on ? ` · off ${dayLabel(r.bill.suspend_on)}` : ""}`;
  return `due since ${dayLabel(r.bill.due)}`;
}

type Page = "overview" | "clients" | "billing" | "sms" | "messages" | "sales" | "demos" | "settings" | "activity";
type Attn = { tone: "bad" | "warn" | "info" | "good"; icon: string; title: string; sub: string; act: string; go: () => void };
type IconName = "home" | "clients" | "money" | "sms" | "people" | "chat" | "gear" | "clock";

/** "2026-11" for this month (0), last month (-1)… in Tanzania time. */
function monthKey(offset = 0) {
  const d = new Date(Date.now() + 3 * 3600e3);
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
  return m.toISOString().slice(0, 7);
}
const mName = (key: string, style: "long" | "short" = "long") => new Date(key + "-15T12:00:00Z").toLocaleDateString("en-GB", { month: style });
/** 184,600,000 → "184.6M"; 950,000 → "950K". */
const short = (n: number) => n >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n));
const initials = (name: string) => name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const AV = ["#23409A", "#B86A00", "#1D7A46", "#7A3FB8", "#0E7490", "#B42318", "#3F5BA9", "#8A5200"];
const avatarColor = (name: string) => AV[[...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % AV.length];

function OcIcon({ name }: { name: IconName }) {
  const d: Record<IconName, React.ReactNode> = {
    home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
    clients: <path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" />,
    money: <path d="M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6" />,
    people: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></>,
    chat: <path d="M4 4h16v12H8l-4 4z" />,
    sms: <><rect x="6" y="2.5" width="12" height="19" rx="2.5" /><path d="M9.5 7.5h5M9.5 11h5M9.5 14.5h3" /></>,
    gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></>,
    clock: <path d="M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true">{d[name]}</svg>;
}

/** "▲ 18% vs October" — or nothing when there is no earlier figure to compare with. */
function Delta({ now, before, label }: { now: number; before: number; label: string }) {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return <div className={`oc-delta ${pct >= 0 ? "up" : "down"}`}>{pct >= 0 ? "▲" : "▼"} {Math.abs(pct)}% vs {label}</div>;
}

/** Small trend line of the last months' money received. */
function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values);
  if (!max) return null;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 150, 50 - (v / max) * 42]);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg className="oc-spark" width="150" height="54" viewBox="0 0 150 54" aria-hidden="true">
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="#F2A23A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="4" fill="#F2A23A" />
    </svg>
  );
}

/** Money received per month; this month in amber. */
function MonthBars({ months, values }: { months: string[]; values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="oc-bars" role="img" aria-label={months.map((m, i) => `${mName(m)} TZS ${tzs(values[i])}`).join(", ")}>
      {months.map((m, i) => (
        <div key={m} className={`b${i === months.length - 1 ? " cur" : ""}`} title={`${mName(m)}: TZS ${tzs(values[i])}`}>
          <span className="v">{values[i] ? short(values[i]) : "–"}</span>
          <span className="bar" style={{ height: `${Math.max(3, (values[i] / max) * 130)}px` }} />
          <span className="x">{mName(m, "short")}</span>
        </div>))}
    </div>
  );
}

/** "12 trips × 10,000", "flat", "3 trucks" — the plan in a few words for lists. */
/** Total line for several months of per-trip billing. */
const l2 = (n: number) => (n > 1 ? " (total above)" : "");

function planShort(b: Bill) {
  if (b.model === "flat") return "flat fee";
  if (b.model === "per_trip") return `${b.trips} trip${b.trips === 1 ? "" : "s"} this month · per trip`;
  if (b.model === "per_truck") return `${b.trucks} truck${b.trucks === 1 ? "" : "s"} · own price`;
  return b.plan;
}

export default function OwnerConsole({ data }: { data: OwnerData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [toast, setToast] = useState<{ m: string; e?: boolean } | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"" | Status | "quiet">("");
  const [adding, setAdding] = useState(false);
  const [openId, setOpenIdRaw] = useState<string | null>(null);
  const [openTab, setOpenTab] = useState<SheetTab>("overview");
  const setOpenId = (id: string | null, tab: SheetTab = "overview") => { setOpenTab(tab); setOpenIdRaw(id); };
  const [agentId, setAgentId] = useState<string | null>(null);
  const [page, setPage] = useState<Page>("overview");
  const [menu, setMenu] = useState(false);

  const run = (fn: () => Promise<{ ok?: string; error?: string }>, after?: () => void) => start(async () => {
    // A failed request (e.g. Shehena was updated while this page was open) shows a message instead of breaking the page.
    let r: { ok?: string; error?: string };
    try { r = await fn(); } catch (e) { r = { error: actionError(e) }; }
    setToast(r.error ? { m: r.error, e: true } : { m: r.ok || "Done" });
    setTimeout(() => setToast(null), r.error ? 5000 : 3000);
    if (!r.error) { after?.(); router.refresh(); }
  });

  const thisMonthKey = monthKey(0);
  const rows: Row[] = useMemo(() => data.companies.map((c) => {
    const people = data.staff.filter((s) => s.company_id === c.id);
    const acc: Account = data.accounts.find((a) => a.company_id === c.id) || { company_id: c.id, status: "active", notes: "", status_changed_at: c.created_at, trial_ends: null, paid_until: null, custom_fee: null, auto_status: true, agent_id: null, agent_since: null };
    const st = data.stats.find((s) => s.company_id === c.id) || { company_id: c.id, staff: people.length, active_staff: 0, vehicles: 0, trips_month: 0, ship_month: 0, billed_month: 0, paid_month: 0, ship_total: 0, last_activity: c.created_at };
    const { due, suspend_on } = statusFor(acc, data.settings);
    const plates = data.active[c.id] || [];
    // Trucks and trips are counted by calendar month (this month so far).
    const byMonth = data.monthTrips?.[c.id] || {};
    const perTrip = priceOf(acc).model === "per_trip";
    const use = perTrip
      ? { trucks: plates.length, trips: byMonth[thisMonthKey] || 0, tripsWhen: `${mName(thisMonthKey)} so far` }
      : { trucks: plates.length, trips: data.trips?.[c.id] || 0 };
    return {
      ...c, acc, st,
      admins: people.filter((p) => p.role === "admin"),
      people,
      bill: { plan: planLabel(plates.length), price: priceLabel(acc, data.settings), model: priceOf(acc).model, trips: use.trips, byMonth, tripsWhen: use.tripsWhen, trucks: plates.length, plates,
        working: feeWorking(data.settings, use, acc), fee: feeFor(acc, data.settings, use), due, suspend_on: acc.auto_status ? suspend_on : null, pays: data.payments.filter((p) => p.company_id === c.id) },
    };
  }), [data]);
  const count = (s: Status) => rows.filter((r) => r.acc.status === s).length;
  const quiet = rows.filter((r) => r.acc.status !== "suspended" && (daysAgo(r.st.last_activity) ?? 0) >= 14);
  const ql = q.trim().toLowerCase();
  const shown = rows.filter((r) =>
    (!filter || (filter === "quiet" ? quiet.includes(r) : r.acc.status === filter)) &&
    (!ql || [r.account_no || "", r.name, r.branch, r.phone, ...r.people.map((p) => p.email + " " + p.full_name)].join(" ").toLowerCase().includes(ql)));
  const open = rows.find((r) => r.id === openId) || null;
  const sum = (k: keyof Stat) => rows.reduce((a, r) => a + Number(r.st[k] || 0), 0);
  const month = today().slice(0, 7);
  const mrr = rows.filter((r) => r.acc.status === "active").reduce((a, r) => a + r.bill.fee, 0);
  const received = data.payments.filter((p) => p.paid_on.startsWith(month)).reduce((a, p) => a + p.amount, 0);
  const owed = rows.filter((r) => r.acc.status === "overdue").reduce((a, r) => a + r.bill.fee, 0);

  // ----- Overview figures -----
  const lastMonth = monthKey(-1);
  const receivedLast = data.payments.filter((p) => p.paid_on.startsWith(lastMonth)).reduce((a, p) => a + p.amount, 0);
  const months6 = Array.from({ length: 6 }, (_, i) => monthKey(i - 5));
  const byMonth = months6.map((m) => data.payments.filter((p) => p.paid_on.startsWith(m)).reduce((a, p) => a + p.amount, 0));
  const payingN = rows.filter((r) => r.acc.status === "active").length;
  const trucksN = rows.reduce((a, r) => a + r.bill.trucks, 0);
  const newLeads = data.leads.filter((l) => l.status === "new").length;
  const openLeads = data.leads.filter((l) => !["won", "lost"].includes(l.status)).length;
  const in7 = addDays(today(), 7), in5 = addDays(today(), 5);
  const attention: Attn[] = [
    ...rows.filter((r) => r.acc.status === "overdue").map((r): Attn => ({ tone: "bad", icon: "!", title: `${r.name} is overdue`, sub: `TZS ${tzs(r.bill.fee)} a month${r.bill.suspend_on ? ` · suspends on ${dayLabel(r.bill.suspend_on)}` : ""}`, act: "Record payment", go: () => setOpenId(r.id, "billing") })),
    ...rows.filter((r) => r.acc.status === "trial" && r.bill.due && r.bill.due <= in7).map((r): Attn => ({ tone: "info", icon: `${Math.max(0, daysAgo(r.bill.due) === null ? 0 : -(daysAgo(r.bill.due) as number))}d`, title: `${r.name}'s trial ends ${dayLabel(r.bill.due as string)}`, sub: `${r.bill.trucks} truck${r.bill.trucks === 1 ? "" : "s"} used · ${r.st.ship_month} consignments this month`, act: "Open", go: () => setOpenId(r.id) })),
    ...rows.filter((r) => r.acc.status === "active" && r.bill.due && r.bill.due <= in5).map((r): Attn => ({ tone: "warn", icon: "TZS", title: `${r.name} pays on ${dayLabel(r.bill.due as string)}`, sub: `TZS ${tzs(r.bill.fee)} due`, act: "Open", go: () => setOpenId(r.id) })),
    ...quiet.map((r): Attn => ({ tone: "warn", icon: "zz", title: `${r.name} quiet ${daysAgo(r.st.last_activity)} days`, sub: `last activity ${fmtDate(r.st.last_activity || r.created_at).slice(0, 11)}`, act: "Open", go: () => setOpenId(r.id) })),
    ...rows.filter((r) => { const c = r as unknown as { sms_sender?: string | null; sms_sender_request?: string | null }; return !!c.sms_sender_request && c.sms_sender_request !== c.sms_sender; })
      .map((r): Attn => ({ tone: "info", icon: "SMS", title: `${r.name} wants SMS sender "${(r as unknown as { sms_sender_request: string }).sms_sender_request}"`, sub: "Register it with NextSMS, then approve it", act: "Open", go: () => setOpenId(r.id, "sms") })),
    ...rows.filter((r) => r.acc.status !== "suspended" && r.acc.sms_balance != null && Number(r.acc.sms_balance) < LOW_SMS && (data.sms?.sentMonth?.[r.id] || 0) > 0)
      .map((r): Attn => ({ tone: "warn", icon: "SMS", title: `${r.name} has ${Number(r.acc.sms_balance || 0)} SMS left`, sub: `${(data.sms?.sentMonth?.[r.id] || 0).toLocaleString("en-US")} SMS used this month · offer a bundle`, act: "Recharge", go: () => setOpenId(r.id, "sms") })),
    ...(newLeads ? [{ tone: "good", icon: "+", title: `${newLeads} new prospect${newLeads === 1 ? "" : "s"}`, sub: data.leads.filter((l) => l.status === "new").slice(0, 3).map((l) => l.company || l.name).join(", "), act: "View", go: () => setPage("demos") } as Attn] : []),
  ];
  const top = [...rows].filter((r) => r.acc.status !== "suspended").sort((x, y) => y.st.ship_month - x.st.ship_month || y.st.billed_month - x.st.billed_month).slice(0, 5);
  const topMax = Math.max(1, ...top.map((r) => r.st.ship_month));
  const smsLow = rows.filter((r) => r.acc.status !== "suspended" && r.acc.sms_balance != null && Number(r.acc.sms_balance) < LOW_SMS && (data.sms?.sentMonth?.[r.id] || 0) > 0).length;
  const billingDue = count("overdue") + rows.filter((r) => r.acc.status === "active" && r.bill.due && r.bill.due <= in5).length;
  const NAV: [Page, string, IconName, number?][] = [
    ["overview", "Overview", "home"], ["clients", "Clients", "clients", rows.length], ["billing", "Billing & payments", "money", billingDue || undefined], ["sms", "SMS", "sms", smsLow || undefined], ["messages", "Messages", "chat", (data.mk?.campaigns || []).filter((c) => c.status === "sending" || c.status === "scheduled").length || undefined],
    ["sales", "Sales team", "people"], ["demos", "Prospects", "chat", openLeads || undefined], ["settings", "Settings", "gear"], ["activity", "Activity log", "clock"],
  ];
  const hour = Number(new Date().toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Dar_es_Salaam" }));
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = (data.staff.find((p) => p.email === data.me)?.full_name || data.me.split("@")[0]).split(/[\s._-]+/)[0];
  const firstCap = first.charAt(0).toUpperCase() + first.slice(1);
  const goPage = (p: Page) => { setPage(p); setMenu(false); if (typeof window !== "undefined") window.scrollTo({ top: 0 }); };

  return (
    <div className="owner oc">
      <aside className={`oc-side${menu ? " open" : ""}`} aria-label="Owner console menu">
        <div className="oc-brand"><Mark /><div><Wordmark /><small>Owner console</small></div></div>
        <nav className="oc-nav">
          {NAV.map(([k, label, icon, n]) => (
            <button key={k} className={page === k ? "on" : ""} aria-current={page === k ? "page" : undefined} onClick={() => goPage(k)}>
              <OcIcon name={icon} />{label}{n ? <span className={`ct${k === "clients" ? " muted" : ""}`}>{n}</span> : null}
            </button>))}
        </nav>
        <div className="oc-foot">
          <div className="sub">{data.me}</div>
          <div className="oc-foot-actions">
            {data.hasCompany && <a className="btn sm" href="/app">My company</a>}
            <form action={signOut}><button className="btn sm" type="submit">Sign out</button></form>
          </div>
          <div className="sub">Developed by <b>Serengeti Labs</b></div>
        </div>
      </aside>
      {menu && <div className="oc-scrim" onClick={() => setMenu(false)} />}
      <header className="oc-mtop">
        <button className="btn sm" onClick={() => setMenu(true)} aria-label="Open menu">☰</button>
        <div className="brandrow"><Mark /><Wordmark /></div>
        <span className="sub" style={{ color: "var(--nav-muted)" }}>{NAV.find((n) => n[0] === page)?.[1]}</span>
      </header>

      <main className="oc-main">
        {data.error && <div className="banner">{data.error}</div>}

        {page === "overview" && <>
          <div className="oc-head">
            <div><div className="sub">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Dar_es_Salaam" })}</div><h1>{greet}, {firstCap}</h1></div>
            <div className="oc-head-actions">{data.hasCompany && <a className="btn" href="/app">My company</a>}<button className="btn primary" onClick={() => { goPage("clients"); setAdding(true); }}>+ Add a company</button></div>
          </div>
          <div className="oc-kpis">
            <div className="oc-card oc-hero">
              <div className="lbl">Monthly revenue</div>
              <div className="big">{tzs(mrr)}<small>TZS / month</small></div>
              <div className="sub">from {payingN} paying client{payingN === 1 ? "" : "s"} · {trucksN} active truck{trucksN === 1 ? "" : "s"}</div>
              <Spark values={byMonth} />
            </div>
            <div className="oc-card">
              <div className="lbl">Received this month</div>
              <div className="big">{tzs(received)}<small>TZS</small></div>
              <Delta now={received} before={receivedLast} label={mName(lastMonth)} />
              <div className="oc-prog" title="Received ÷ monthly revenue"><span style={{ width: `${mrr ? Math.min(100, Math.round((received / mrr) * 100)) : 0}%` }} /></div>
              <div className="sub">{!mrr ? "No paying clients yet" : received >= mrr ? "More than a month's revenue (includes advance or multi-month payments)" : `${Math.round((received / mrr) * 100)}% of monthly revenue · ${tzs(mrr - received)} still to come`}</div>
            </div>
            <div className="oc-card">
              <div className="lbl">Clients</div>
              <div className="big">{rows.length}</div>
              <div className="oc-seg" aria-hidden="true">{(["active", "trial", "overdue", "suspended"] as Status[]).map((k) => count(k) ? <span key={k} className={`s-${k}`} style={{ flex: count(k) }} /> : null)}</div>
              <div className="oc-legend">{(["active", "trial", "overdue", "suspended"] as Status[]).map((k) => <button key={k} onClick={() => { setFilter(k); goPage("clients"); }}><i className={`s-${k}`} />{count(k)} {STATUS_LABEL[k].toLowerCase()}</button>)}</div>
            </div>
            <div className="oc-card">
              <div className="lbl">Clients&apos; activity</div>
              <div className="big">{sum("ship_month").toLocaleString("en-US")}<small>consignments</small></div>
              <div className="sub">this month · {rows.reduce((t, r) => t + (r.bill.byMonth[thisMonthKey] || 0), 0).toLocaleString("en-US")} trips · TZS {short(sum("billed_month"))} billed by clients · {sum("active_staff")} active staff</div>
            </div>
          </div>
          <div className="oc-row2">
            <div className="oc-card">
              <div className="oc-hd"><h2>Money received</h2><span className="sub">Last 6 months, TZS</span></div>
              <MonthBars months={months6} values={byMonth} />
            </div>
            <div className="oc-card">
              <div className="oc-hd"><h2>Needs your attention</h2><span className="sub">{attention.length ? `${attention.length} item${attention.length === 1 ? "" : "s"}` : ""}</span></div>
              {attention.length ? (
                <ul className="oc-att">{attention.slice(0, 6).map((x, i) => (
                  <li key={i}><span className={`ic t-${x.tone}`}>{x.icon}</span><div className="t"><b>{x.title}</b><span className="sub">{x.sub}</span></div><button className="btn sm" onClick={x.go}>{x.act}</button></li>))}
                  {attention.length > 6 && <li className="sub">and {attention.length - 6} more on the Clients page</li>}
                </ul>
              ) : <div className="oc-allgood"><span>✓</span><div><b>All clear</b><div className="sub">No overdue clients, trials ending, quiet accounts or new requests.</div></div></div>}
            </div>
          </div>
          <div className="oc-card" style={{ marginTop: 14 }}>
            <div className="oc-hd"><h2>Top clients this month</h2><button className="linkbtn" onClick={() => goPage("clients")}>See all {rows.length} clients →</button></div>
            {top.length ? (
              <div className="ledger" style={{ border: 0, marginTop: 6 }}><table className="oc-top">
                <thead><tr><th>Company</th><th className="r">Active trucks</th><th className="r">Trips</th><th>Consignments</th><th className="r">Billed by them</th><th className="r">Pays you</th><th>Status</th></tr></thead>
                <tbody>{top.map((r) => (
                  <tr key={r.id} className="row" tabIndex={0} onClick={() => setOpenId(r.id)} onKeyDown={(e) => e.key === "Enter" && setOpenId(r.id)}>
                    <td><span className="oc-av" style={{ background: avatarColor(r.name) }}>{initials(r.name)}</span><b>{r.name}</b>{r.account_no && <span className="mono sub"> {r.account_no}</span>}</td>
                    <td className="r num">{r.bill.trucks}</td>
                    <td className="r num">{r.bill.byMonth[thisMonthKey] || 0}</td>
                    <td className="num">{r.st.ship_month} <span className="oc-mbar"><span style={{ width: `${(r.st.ship_month / topMax) * 100}%` }} /></span></td>
                    <td className="r num">{tzs(r.st.billed_month)}</td>
                    <td className="r num">{tzs(r.bill.fee)}</td>
                    <td><StatusPill s={r.acc.status} /></td>
                  </tr>))}</tbody>
              </table></div>
            ) : <p className="sub">No clients yet. <button className="linkbtn" onClick={() => { goPage("clients"); setAdding(true); }}>Add your first company</button></p>}
          </div>
        </>}

        {page === "clients" && <>
          <div className="oc-head"><div><h1>Clients</h1><div className="sub">Every cargo company using Shehena. Tap a company for its details, billing and trucks.</div></div>
            <button className={`btn${adding ? "" : " primary"}`} onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "+ Add a company"}</button></div>
          {adding && <AddCompany agents={data.agents} busy={pending} onSubmit={(v) => run(() => createCompany(v), () => setAdding(false))} />}
          <div className="filters" style={{ marginTop: 6 }}>
            <div className="chips">
              {([["", `All · ${rows.length}`], ["active", `Active · ${count("active")}`], ["trial", `Trial · ${count("trial")}`], ["overdue", `Overdue · ${count("overdue")}`], ["suspended", `Suspended · ${count("suspended")}`], ["quiet", `Quiet 14+ days · ${quiet.length}`]] as [typeof filter, string][])
                .map(([k, l]) => <button key={k || "all"} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
            </div>
            <div className="searchbox" style={{ flex: "1 1 220px" }}><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Account no., company, staff name or email" aria-label="Search companies" style={{ paddingLeft: 11 }} /></div>
          </div>
          <div className="ledger oc-card" style={{ marginTop: 12, padding: 0 }}><table>
            <thead><tr><th>Company</th><th>Admin</th><th className="r">Staff</th><th className="r">Trucks <span className="sub">saved · active</span></th><th className="r">This month</th><th>Last activity</th><th className="r">Plan</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((r) => {
                const d = daysAgo(r.st.last_activity) ?? 0;
                return (
                  <tr key={r.id} className="row" tabIndex={0} onClick={() => setOpenId(r.id)} onKeyDown={(e) => e.key === "Enter" && setOpenId(r.id)}>
                    <td className="oc-co" title={`Joined ${fmtDate(r.created_at).slice(0, 11)}`}><div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}><span className="oc-av" style={{ background: avatarColor(r.name) }}>{initials(r.name)}</span><div><b>{r.name}</b> {r.mode === "air" ? <span className="tag-rental">Air</span> : <span className="tag-rental tag-road">Road</span>}<div className="sub">{[r.account_no, r.branch, r.phone].filter(Boolean).join(" · ")}</div></div></div></td>
                    <td>{r.admins[0] ? <>{r.admins[0].full_name}<div className="sub">{r.admins[0].email}</div></> : <span className="sub">No admin</span>}</td>
                    <td className="r num">{r.st.active_staff}<span className="sub">/{r.st.staff}</span></td>
                    <td className="r num">{r.st.vehicles} · <b>{r.bill.trucks}</b></td>
                    <td className="r num" title={`${mName(monthKey(-1))}: ${r.bill.byMonth[monthKey(-1)] || 0} trips`}><b>{r.bill.byMonth[thisMonthKey] || 0}</b> trip{(r.bill.byMonth[thisMonthKey] || 0) === 1 ? "" : "s"}<div>{r.st.ship_month} cons.</div><div className="sub">TZS {tzs(r.st.billed_month)}</div></td>
                    <td><span style={d >= 14 && r.acc.status !== "suspended" ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{ago(r.st.last_activity)}</span></td>
                    <td className="r num">{tzs(r.bill.fee)}<div className="sub">{planShort(r.bill)}</div></td>
                    <td><StatusPill s={r.acc.status} /><div className="sub">{dueText(r)}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
            {!rows.length && <div className="empty"><h3>No client companies yet</h3><p>Add your first company, or open self sign-up in Settings so companies can register.</p></div>}
            {rows.length > 0 && !shown.length && <div className="empty"><p>No companies match.</p></div>}
          </div>
        </>}

        {page === "billing" && <>
          <div className="oc-head"><div><h1>Billing &amp; payments</h1><div className="sub">What clients pay you, and the rules for trials, due dates and suspension.</div></div></div>
          <div className="oc-kpis three">
            <div className="oc-card"><div className="lbl">Monthly revenue</div><div className="big">{tzs(mrr)}<small>TZS</small></div><div className="sub">{payingN} paying clients</div></div>
            <div className="oc-card"><div className="lbl">Received this month</div><div className="big">{tzs(received)}<small>TZS</small></div><Delta now={received} before={receivedLast} label={mName(lastMonth)} /></div>
            <div className={`oc-card${owed ? " warn" : ""}`}><div className="lbl">Overdue</div><div className="big">{count("overdue")}</div><div className="sub">{owed ? `TZS ${tzs(owed)} a month unpaid` : "Nobody is overdue"}</div></div>
          </div>
          <div className="oc-card" style={{ marginTop: 14 }}>
            <div className="oc-hd"><h2>Payments received</h2><span className="sub">Newest first · record new payments from a client&apos;s details</span></div>
            {data.payments.length ? (
              <div className="ledger" style={{ border: 0, marginTop: 6 }}><table>
                <thead><tr><th>Date</th><th>Client</th><th>Period</th><th>Method</th><th className="r">Amount (TZS)</th></tr></thead>
                <tbody>{[...data.payments].sort((x, y) => y.paid_on.localeCompare(x.paid_on)).slice(0, 50).map((p) => {
                  const r = rows.find((x) => x.id === p.company_id);
                  return (
                    <tr key={String(p.id)} className={r ? "row" : undefined} onClick={r ? () => setOpenId(r.id) : undefined}>
                      <td>{dayLabel(p.paid_on)}</td>
                      <td>{r ? <b>{r.name}</b> : <span className="sub">{(p as BillingPayment & { company_name?: string }).company_name || "Deleted company"}</span>}</td>
                      <td className="sub">{dayLabel(p.period_from)} – {dayLabel(p.period_to)}{p.months > 1 ? ` · ${p.months} months` : ""}</td>
                      <td>{p.method}{p.reference && <div className="sub mono">{p.reference}</div>}</td>
                      <td className="r num"><b>{tzs(p.amount)}</b></td>
                    </tr>);
                })}</tbody>
              </table></div>
            ) : <p className="sub">No payments recorded yet.</p>}
          </div>
          <Pricing settings={data.settings} rows={rows} busy={pending} run={run} />
        </>}

        {page === "sms" && <SmsPage data={data} rows={rows} busy={pending} run={run} open={(id) => setOpenId(id, "sms")} />}

        {page === "messages" && <MessagesPage data={data} rows={rows} busy={pending} run={run} />}

        {page === "sales" && <><div className="oc-head"><div><h1>Sales team</h1><div className="sub">Salespeople, the clients they brought, and what they earn.</div></div></div><SalesTeam data={data} rows={rows} busy={pending} run={run} open={(id) => setAgentId(id)} /></>}

        {page === "demos" && <><div className="oc-head"><div><h1>Prospects</h1><div className="sub">Transporters you or your sales team met, called or were referred to. Track each one from New to Won, and message them from the Messages page.</div></div></div><Leads leads={data.leads} agents={data.agents} siteUrl={data.siteUrl} busy={pending} run={run} /></>}

        {page === "settings" && <>
          <div className="oc-head"><div><h1>Settings</h1><div className="sub">Sign-up and messages for all clients. Prices and billing rules are under Billing &amp; payments.</div></div></div>
          <div className="rgrid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1.4fr)" }}>
            <div className="panel">
              <h2>New company sign-up</h2>
              <p className="sub" style={{ marginTop: 4 }}>{data.settings.signup_open
                ? "Open: anyone can register a company from the sign-in page."
                : "Closed: only you can add companies, from this console."}</p>
              <div className="actions">
                <button className={`btn${data.settings.signup_open ? "" : " primary"}`} disabled={pending} onClick={() => run(() => setSignupOpen(!data.settings.signup_open))}>
                  {data.settings.signup_open ? "Close self sign-up" : "Open self sign-up"}</button>
              </div>
            </div>
            <Announcement current={data.settings.announcement} updated={data.settings.announcement_updated_at} busy={pending} onSave={(t) => run(() => setAnnouncement(t))} />
          </div>
        </>}

        {page === "activity" && <>
          <div className="oc-head"><div><h1>Activity log</h1><div className="sub">Everything done from this console, newest first.</div></div></div>
          <div className="panel"><AuditList items={data.audit} companies={data.companies} /></div>
        </>}
      </main>

      {open && (
        <>
          <div className="scrim" onClick={() => setOpenId(null)} />
          <aside className="sheet wide" aria-label={open.name}>
            <CompanySheet key={open.id + openTab} tab0={openTab} r={open} agents={data.agents} settings={data.settings} audit={data.audit.filter((a) => a.company_id === open.id)} busy={pending} run={run} close={() => setOpenId(null)} smsShared={data.sms?.sender} smsKeys={data.sms?.keys} />
          </aside>
        </>
      )}
      {agentId && (() => {
        const a = data.agents.find((x) => String(x.id) === agentId);
        return a ? (
          <>
            <div className="scrim" onClick={() => setAgentId(null)} />
            <aside className="sheet" aria-label={a.name}>
              <AgentSheet key={agentId} a={a} data={data} rows={rows} busy={pending} run={run} close={() => setAgentId(null)} />
            </aside>
          </>
        ) : null;
      })()}
      {toast && <div className={`toast${toast.e ? " err" : ""}`} role="status">{toast.m}</div>}
    </div>
  );
}

function AddCompany({ agents, busy, onSubmit }: { agents: Agent[]; busy: boolean; onSubmit: (v: Parameters<typeof createCompany>[0]) => void }) {
  const [f, setF] = useState({ name: "", branch: "", phone: "", admin_name: "", admin_email: "", password: tempPassword(), status: "trial" as Status, agent_id: "", mode: "road" as "road" | "air" });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); onSubmit(f); }} style={{ marginTop: 16 }}>
      <fieldset><legend>Add a company</legend>
        <div className="fields four">
          <label className="f">Company name<input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Mwanza Express Cargo" /></label>
          <label className="f">Type of business<select value={f.mode} onChange={(e) => set("mode", e.target.value)} aria-label="Type of business"><option value="road">Road cargo (trucks)</option><option value="air">Air cargo (flights)</option></select></label>
          <label className="f">Branch <small>optional</small><input value={f.branch} onChange={(e) => set("branch", e.target.value)} /></label>
          <label className="f">Office phone <small>optional</small><input value={f.phone} onChange={(e) => set("phone", e.target.value)} inputMode="tel" /></label>
          <label className="f">Admin&apos;s full name<input value={f.admin_name} onChange={(e) => set("admin_name", e.target.value)} /></label>
          <label className="f">Admin&apos;s email<input type="email" value={f.admin_email} onChange={(e) => set("admin_email", e.target.value)} autoComplete="off" /></label>
          <label className="f">Temporary password<input value={f.password} onChange={(e) => set("password", e.target.value)} autoComplete="off" /></label>
          <label className="f">Start as<select value={f.status} onChange={(e) => set("status", e.target.value)}><option value="trial">Trial</option><option value="active">Active</option></select></label>
          <label className="f">Brought in by<select value={f.agent_id} onChange={(e) => set("agent_id", e.target.value)}><option value="">No salesperson</option>{agents.filter((a) => a.active).map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}</select></label>
          <div style={{ display: "flex", alignItems: "end" }}><button className="btn primary" type="submit" disabled={busy} style={{ width: "100%" }}>{busy ? "Creating…" : "Create company"}</button></div>
        </div>
        <p className="note">Give the Admin their email and this temporary password. They can change it with &quot;Forgot password?&quot;, then add their own staff.</p>
      </fieldset>
    </form>
  );
}

function Announcement({ current, updated, busy, onSave }: { current: string; updated: string | null; busy: boolean; onSave: (t: string) => void }) {
  const [t, setT] = useState(current);
  return (
    <div className="panel">
      <h2>Announcement to all clients</h2>
      <p className="sub" style={{ marginTop: 4 }}>Shown at the top of every client&apos;s screen{current && updated ? ` · posted ${ago(updated).toLowerCase()}` : ""}.</p>
      <textarea rows={2} value={t} onChange={(e) => setT(e.target.value)} maxLength={500} placeholder="e.g. Mfumo utafanyiwa matengenezo Jumapili saa 4 usiku. / Maintenance on Sunday 10pm." style={{ marginTop: 8 }} />
      <div className="actions">
        <button className="btn primary" disabled={busy || t.trim() === current} onClick={() => onSave(t)}>Post announcement</button>
        {current && <button className="btn" disabled={busy} onClick={() => { setT(""); onSave(""); }}>Remove</button>}
      </div>
    </div>
  );
}

function AuditList({ items, companies }: { items: Audit[]; companies: Company[] }) {
  if (!items.length) return <p className="quiet">Nothing yet.</p>;
  return (
    <div style={{ marginTop: 8 }}>
      {items.map((a) => {
        const c = companies.find((x) => x.id === a.company_id);
        const d = a.detail || {};
        const extra = a.action === "company.status" ? `${String(d.from)} → ${String(d.to)}` : a.action === "staff.password_reset" ? String(d.email || "") : a.action === "announcement.set" ? `“${String(d.text || "").slice(0, 60)}”` : a.action === "company.delete" ? `${String(d.name)} (${String(d.staff)} staff, ${String(d.consignments)} consignments)` : "";
        return (
          <div className="lrow" key={a.id}>
            <div><b>{ACTIONS[a.action] || a.action}</b>{c ? <> · {c.name}</> : null}{extra ? <span className="sub"> · {extra}</span> : null}<div className="sub">{a.owner_email}</div></div>
            <span className="sub" style={{ whiteSpace: "nowrap" }}>{fmtDate(a.at)}</span>
          </div>
        );
      })}
    </div>
  );
}

const monthName = (ym: string) => new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
function lastMonths(n: number) {
  const t = today(); const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
  return Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - i, 1)); return d.toISOString().slice(0, 7); });
}

/** Collected share of what was charged, e.g. 82%. Empty when nothing was charged. */
function collectPct(paid: number, charged: number) {
  return charged > 0 ? Math.round((paid / charged) * 100) : null;
}

/** "82%" with a small bar, green from 90%, amber from 60%, red below. */
function Collected({ paid, charged }: { paid: number; charged: number }) {
  const p = collectPct(paid, charged);
  if (p === null) return <span className="sub">–</span>;
  const tone = p >= 90 ? "good" : p >= 60 ? "mid" : "low";
  return (
    <span className={`colpct ${tone}`} title={`TZS ${tzs(paid)} paid of TZS ${tzs(charged)} charged`}>
      <b className="num">{p}%</b>
      <span className="colbar" aria-hidden="true"><span style={{ width: `${Math.min(100, p)}%` }} /></span>
    </span>
  );
}

/** Each truck's trips in a month, and what the goods on those trips were charged and collected. */
function Trucks({ companyId }: { companyId: string }) {
  const months = useMemo(() => lastMonths(6), []);
  const [month, setMonth] = useState(months[0]);
  const [rows, setRows] = useState<TruckRow[] | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (plate: string) => setOpen((o) => { const n = new Set(o); if (n.has(plate)) n.delete(plate); else n.add(plate); return n; });
  useEffect(() => {
    let live = true;
    setRows(null); setErr(""); setOpen(new Set());
    truckActivity(companyId, month).then((r) => { if (!live) return; if (r.error) setErr(r.error); else setRows(r.rows || []); });
    return () => { live = false; };
  }, [companyId, month]);
  const sum = (k: keyof TruckRow) => (rows || []).reduce((a, r) => a + Number(r[k] || 0), 0);
  return (
    <div className="card"><h3>Trucks and collections</h3>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Truck month" style={{ width: "auto" }}>
          {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        {rows && <span className="sub">{rows.length} truck{rows.length === 1 ? "" : "s"} · {sum("trips")} trip{sum("trips") === 1 ? "" : "s"} · TZS {tzs(sum("charged"))} charged{collectPct(sum("paid"), sum("charged")) !== null && <> · <b>{collectPct(sum("paid"), sum("charged"))}% collected</b></>}</span>}
      </div>
      {err ? <p className="sub" style={{ color: "var(--bad)" }}>{err}</p> : !rows ? <p className="sub">Loading…</p> : !rows.length ? <p className="sub">No trucks loaded in {monthName(month)}.</p> : (
        <div className="ledger" style={{ border: 0, marginTop: 6 }}><table className="small trk-tbl" style={{ minWidth: 0 }}>
          <thead><tr><th>Truck</th><th className="r">Trips</th><th className="r">Charged</th><th className="r">Paid</th><th className="r">Owed</th><th className="r">Collected</th></tr></thead>
          {rows.map((r) => {
            const isOpen = open.has(r.plate);
            return (
              <tbody key={r.plate} className={isOpen ? "trk open" : "trk"}>
                <tr className="trk-row" onClick={() => toggle(r.plate)}>
                  <td>
                    <button type="button" className="trk-toggle" onClick={(e) => { e.stopPropagation(); toggle(r.plate); }} aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} trips for ${r.plate}`}>
                      <span className="chev" aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
                      <b className="mono">{r.plate}</b>
                    </button>
                    <span className="sub"> {r.ownership === "rental" ? `Rental${r.rent ? ` ${tzs(r.rent)}` : ""}` : "Own"} · {r.consignments} cons</span>
                  </td>
                  <td className="r num">{r.trips}</td>
                  <td className="r num">{tzs(r.charged)}</td>
                  <td className="r num">{tzs(r.paid)}</td>
                  <td className="r num" title={r.bill > 0 ? `${tzs(r.bill)} on monthly bills` : undefined}>{tzs(r.bill + r.unpaid)}{r.bill > 0 && <span className="sub"> *</span>}</td>
                  <td className="r"><Collected paid={r.paid} charged={r.charged} /></td>
                </tr>
                {isOpen && r.list.map((t) => (
                  <tr key={t.id} className="trip-row">
                    <td><span className="trip-ln"><span className="mono">{t.no || "Trip"}</span><span className="sub"> · {new Date(t.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Dar_es_Salaam" })}{t.route ? ` · ${t.route}` : ""} · {t.consignments} cons{t.status ? ` · ${t.status}` : ""}</span></span></td>
                    <td className="r num sub"></td>
                    <td className="r num">{tzs(t.charged)}</td>
                    <td className="r num">{tzs(t.paid)}</td>
                    <td className="r num" title={t.bill > 0 ? `${tzs(t.bill)} on monthly bills` : undefined}>{tzs(t.bill + t.unpaid)}{t.bill > 0 && <span className="sub"> *</span>}</td>
                    <td className="r"><Collected paid={t.paid} charged={t.charged} /></td>
                  </tr>
                ))}
              </tbody>
            );
          })}
          <tfoot><tr><td>Total <span className="sub">· {sum("consignments")} cons</span></td><td className="r num">{sum("trips")}</td><td className="r num">{tzs(sum("charged"))}</td><td className="r num">{tzs(sum("paid"))}</td><td className="r num">{tzs(sum("bill") + sum("unpaid"))}</td><td className="r"><Collected paid={sum("paid")} charged={sum("charged")} /></td></tr></tfoot>
        </table></div>
      )}
      <p className="note">Collected = Paid ÷ Charged (green 90%+, amber 60–89%, red below 60%). * part of Owed is on monthly bills. Tap a truck for its trips. Trips count in the month loading started.</p>
    </div>
  );
}

/** Permanently delete a suspended client. The owner must type the company name. */
function DeleteCompany({ r, busy, run, close }: { r: Row; busy: boolean; run: Run; close: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const match = name.trim().toLowerCase() === r.name.trim().toLowerCase();
  return (
    <div className="card danger-zone"><h3>Delete company</h3>
      {!open ? (
        <>
          <p className="sub" style={{ marginTop: 0 }}>Remove {r.name} from Shehena for good: its {r.people.length} staff sign-in{r.people.length === 1 ? "" : "s"}, consignments, trips, vehicles, bills and claims. Your payment records and salesperson commissions are kept.</p>
          <div className="actions"><button className="btn sm danger" onClick={() => setOpen(true)}>Delete company…</button></div>
        </>
      ) : (
        <div className="confirm" style={{ width: "100%", flexDirection: "column", alignItems: "stretch" }}>
          <div><b>This can&apos;t be undone.</b> Everything {r.name} recorded is deleted and its staff can no longer sign in. Type <b>{r.name}</b> to confirm.</div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={r.name} aria-label="Type the company name to confirm" autoComplete="off" />
          <div className="actions" style={{ margin: 0 }}>
            <button className="btn sm danger" disabled={busy || !match} onClick={() => run(() => deleteCompany(r.id, name), close)}>Delete {r.name}</button>
            <button className="btn sm" onClick={() => { setOpen(false); setName(""); }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

export type SheetTab = "overview" | "billing" | "sms" | "trucks" | "staff" | "history";
function CompanySheet({ r, agents, settings, audit, busy, run, close, smsShared, smsKeys, tab0 }: {
  r: Row; agents: Agent[]; settings: BillingSettings; audit: Audit[]; busy: boolean; close: () => void; run: Run; smsShared?: string; smsKeys?: string[] | null; tab0?: SheetTab;
}) {
  const [notes, setNotes] = useState(r.acc.notes || "");
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [tab, setTab] = useState<SheetTab>(tab0 || "overview");
  const smsLeft = Number(r.acc.sms_balance || 0);
  const TABS: [SheetTab, string][] = [["overview", "Overview"], ["billing", "Billing"], ["sms", "SMS"], ["trucks", "Trucks & trips"], ["staff", `Staff · ${r.people.length}`], ["history", "History"]];
  return (
    <>
      <div className="cs-head">
        <span className="oc-av lg" style={{ background: avatarColor(r.name) }}>{initials(r.name)}</span>
        <div className="cs-title">
          <div className="lbl">Client company{r.account_no ? <> · <span className="mono">{r.account_no}</span></> : null}</div>
          <h2>{r.name} <StatusPill s={r.acc.status} /></h2>
          <div className="sub">{[r.branch, r.phone, r.admins[0]?.email].filter(Boolean).join(" · ") || "No contact details"}</div>
        </div>
        <button className="btn sm" onClick={close} aria-label="Close">✕ Close</button>
      </div>
      <div className="cs-stats">
        <button onClick={() => setTab("billing")}><span>Pays you</span><b>TZS {tzs(r.bill.fee)}</b><small>{planShort(r.bill)}</small></button>
        <button onClick={() => setTab("billing")}><span>{r.acc.status === "trial" ? "Trial ends" : "Paid until"}</span><b>{r.bill.due ? dayLabel(r.bill.due) : "—"}</b><small>{(() => { const d = r.bill.due ? -(daysAgo(r.bill.due) ?? 0) : null; return r.acc.status === "overdue" || r.acc.status === "suspended" ? dueText(r) : d === null ? "no payment yet" : d > 0 ? `in ${d} day${d === 1 ? "" : "s"}` : d === 0 ? "today" : dueText(r); })()}</small></button>
        <button onClick={() => setTab("sms")} className={smsLeft < LOW_SMS ? "low" : ""}><span>SMS left</span><b>{smsLeft.toLocaleString("en-US")}</b><small>{smsLeft < LOW_SMS ? "Low · recharge" : "in bundles"}</small></button>
        <button onClick={() => setTab("trucks")}><span>This month</span><b>{r.bill.byMonth[monthKey(0)] || 0} trips</b><small>{r.st.ship_month} consignments · {r.bill.trucks} trucks</small></button>
      </div>
      <nav className="cs-tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </nav>

      {tab === "overview" && <div className="sheet-cols">
        <div className="sheet-col">
      <div className="card"><h3>Account status</h3>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <StatusPill s={r.acc.status} /><span className="sub">since {fmtDate(r.acc.status_changed_at)} · {r.acc.auto_status ? "automatic, from payments" : "set by hand"}</span>
          {!r.acc.auto_status && <button className="btn sm" disabled={busy} onClick={() => run(() => setAutoStatus(r.id))}>Make automatic</button>}
        </div>
        <div className="actions">
          {(["trial", "active", "overdue"] as Status[]).filter((s) => s !== r.acc.status).map((s) => (
            <button key={s} className="btn sm" disabled={busy} onClick={() => run(() => setCompanyStatus(r.id, s))}>Mark {STATUS_LABEL[s].toLowerCase()}</button>
          ))}
          {r.acc.status === "suspended" ? (
            <button className="btn sm primary" disabled={busy} onClick={() => run(() => setCompanyStatus(r.id, "active"))}>Reactivate</button>
          ) : confirmSuspend ? (
            <div className="confirm" style={{ width: "100%" }}>Suspend {r.name}? Their staff lose access until you reactivate. No data is deleted.
              <button className="btn sm danger" disabled={busy} onClick={() => { setConfirmSuspend(false); run(() => setCompanyStatus(r.id, "suspended")); }}>Suspend</button>
              <button className="btn sm" onClick={() => setConfirmSuspend(false)}>Cancel</button>
            </div>
          ) : <button className="btn sm danger" onClick={() => setConfirmSuspend(true)}>Suspend</button>}
        </div>
        <p className="note">Overdue warns the client&apos;s Admin and CEO. Suspended blocks all access for that company&apos;s staff. Changing the status by hand turns automatic status off until you record a payment or press &quot;Make automatic&quot;.</p>
      </div>
      {r.acc.status === "suspended" && <DeleteCompany r={r} busy={busy} run={run} close={close} />}
      <div className="card"><h3>Private notes</h3>
        <p className="sub" style={{ marginTop: 0 }}>Only Serengeti Labs sees these: contract terms, contact person, payment arrangements.</p>
        <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="actions"><button className="btn sm primary" disabled={busy || notes === (r.acc.notes || "")} onClick={() => run(() => setCompanyNotes(r.id, notes))}>Save notes</button></div>
      </div>
        </div>
        <div className="sheet-col">
      <div className="card"><h3>This month</h3>
        <dl className="kv">
          <dt>Consignments</dt><dd className="num">{r.st.ship_month} <span className="sub">({r.st.ship_total} all time)</span></dd>
          <dt>Billed</dt><dd className="num">TZS {tzs(r.st.billed_month)}</dd>
          <dt>Collected</dt><dd className="num">TZS {tzs(r.st.paid_month)}</dd>
          <dt>Trips</dt><dd className="num">{r.st.trips_month}</dd>
          <dt>Trucks used</dt><dd className="num">{r.bill.trucks} <span className="sub">made a trip in {mName(monthKey(0))} (from the 1st), incl. hired</span></dd>
          <dt>Trucks saved</dt><dd className="num">{r.st.vehicles} <span className="sub">in their Vehicles list</span></dd>
          <dt>Last activity</dt><dd>{ago(r.st.last_activity)}</dd>
          <dt>Joined</dt><dd>{fmtDate(r.created_at)}</dd>
        </dl>
      </div>
        </div>
      </div>}
      {tab === "overview" && <MonthByMonth r={r} />}
      {tab === "billing" && <div className="cs-narrow"><Billing r={r} agents={agents} settings={settings} busy={busy} run={run} /></div>}
      {tab === "sms" && <div className="cs-narrow"><SmsCard r={r} busy={busy} run={run} shared={smsShared} stdPrice={settings.sms_price} keys={smsKeys} /></div>}
      {tab === "trucks" && <Trucks companyId={r.id} />}
      {tab === "staff" && <div className="cs-narrow">
      <div className="card"><h3>Staff · {r.people.length}</h3>
        {r.people.map((p) => (
          <div className="lrow" key={p.id} style={{ flexWrap: "wrap" }}>
            <div><b>{p.full_name}</b> <span className="role" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>{ROLES[p.role]}</span>
              <div className="sub">{p.email}{!p.active && " · Disabled"}</div></div>
            {pwFor === p.id ? (
              <div className="pwrow">
                <input value={pw} onChange={(e) => setPw(e.target.value)} style={{ width: 190 }} aria-label={`Temporary password for ${p.full_name}`} />
                <button className="btn sm primary" disabled={busy} onClick={() => run(() => resetStaffPassword(p.id, pw), () => setPwFor(null))}>Set</button>
                <button className="btn sm" onClick={() => setPwFor(null)}>Cancel</button>
              </div>
            ) : <button className="btn sm" onClick={() => { setPw(tempPassword()); setPwFor(p.id); }}>Reset password</button>}
          </div>
        ))}
        {!r.people.length && <p className="sub">No staff.</p>}
        <p className="note">Use this when a company&apos;s Admin is locked out. Tell them the temporary password by phone; they can change it after signing in.</p>
      </div>
      </div>}
      {tab === "history" && <div className="cs-narrow">
      <div className="card"><h3>History</h3>
        <AuditList items={audit} companies={[r]} />
      </div>
      </div>}
    </>
  );
}

const LEAD_LABEL: Record<string, string> = { new: "New", contacted: "Contacted", demo: "Demo done", won: "Won", lost: "Lost" };
const LEAD_SOURCES: [string, string][] = [["visit", "Office visit"], ["call", "Phone call"], ["referral", "Referral"], ["whatsapp", "WhatsApp"], ["instagram", "Instagram / TikTok"], ["event", "Event / meeting"], ["other", "Other"]];
/** Add one prospect after a visit or call, or paste a list. */
function AddProspect({ agents, busy, run }: { agents: Agent[]; busy: boolean; run: Run }) {
  const blank = { name: "", company: "", phone: "", region: "", trucks: "", notes: "", source: "visit" };
  const [open, setOpen] = useState<"" | "one" | "list">("");
  const [f, setF] = useState(blank);
  const [list, setList] = useState("");
  const [src, setSrc] = useState("visit");
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const sources: [string, string][] = [...LEAD_SOURCES, ...agents.filter((a) => a.active).map((a): [string, string] => [a.ref_code, `Salesperson: ${a.name}`])];
  return (
    <div className="addp">
      <div className="actions" style={{ margin: "4px 0 10px" }}>
        <button className={`btn sm${open === "one" ? "" : " primary"}`} onClick={() => setOpen(open === "one" ? "" : "one")}>{open === "one" ? "Close" : "+ Add prospect"}</button>
        <button className="btn sm" onClick={() => setOpen(open === "list" ? "" : "list")}>{open === "list" ? "Close" : "Import a list"}</button>
      </div>
      {open === "one" && (
        <form className="addp-form" noValidate onSubmit={(e) => { e.preventDefault(); run(() => addLead(f), () => setF({ ...blank, source: f.source })); }}>
          <label>Company<input value={f.company} onChange={set("company")} placeholder="e.g. Juma Cargo" autoFocus /></label>
          <label>Contact person<input value={f.name} onChange={set("name")} placeholder="e.g. Juma Ali" /></label>
          <label>Mobile number<input value={f.phone} onChange={set("phone")} inputMode="tel" placeholder="0713 123 105" /></label>
          <label>Route / region<input value={f.region} onChange={set("region")} placeholder="e.g. Dar → Dodoma" /></label>
          <label>Trucks<input value={f.trucks} onChange={set("trucks")} inputMode="numeric" placeholder="e.g. 5" /></label>
          <label>How we met<select value={f.source} onChange={set("source")}>{sources.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="wide">Notes<textarea rows={2} value={f.notes} onChange={set("notes")} placeholder="What they need, when to follow up…" /></label>
          <div className="actions wide"><button className="btn primary" type="submit" disabled={busy}>Save prospect</button></div>
        </form>
      )}
      {open === "list" && (
        <div className="addp-form">
          <label className="wide">One per line: phone, name, company, region, trucks
            <textarea rows={6} value={list} onChange={(e) => setList(e.target.value)} placeholder={"0713 123 105, Juma Ali, Juma Cargo, Dodoma, 5\n0754 998 877, Neema, Neema Trans, Mwanza"} /></label>
          <label>How we met<select value={src} onChange={(e) => setSrc(e.target.value)}>{sources.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <div className="actions wide"><button className="btn primary" disabled={busy || !list.trim()} onClick={() => run(() => importLeads(list, src), () => setList(""))}>Add all</button><span className="sub">Numbers already in your prospects are skipped.</span></div>
        </div>
      )}
    </div>
  );
}
/** A client's summary for each calendar month: consignments, billed, collected, trips, trucks used. */
function MonthByMonth({ r }: { r: Row }) {
  const [rows, setRows] = useState<{ month: string; consignments: number; billed: number; collected: number; trips: number; trucks: number }[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    clientMonths(r.id).then((x) => { if (live) { if (x.months) setRows(x.months); else setErr(x.error || "Could not load."); } }).catch(() => live && setErr("Could not load. Reload the page."));
    return () => { live = false; };
  }, [r.id]);
  const label = (k: string) => new Date(k + "-15T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const now = monthKey(0);
  const csv = () => {
    const head = ["Month", "Consignments", "Billed (TZS)", "Collected (TZS)", "Collected %", "Trips", "Trucks used"];
    const lines = (rows || []).map((x) => [label(x.month) + (x.month === now ? " (so far)" : ""), x.consignments, x.billed, x.collected, x.billed ? Math.round((x.collected / x.billed) * 100) + "%" : "", x.trips, x.trucks]);
    const text = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv" })); a.download = `Shehena-${r.name.replace(/[^a-z0-9]+/gi, "-")}-months.csv`; a.click();
  };
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}><h3 style={{ margin: 0 }}>Month by month</h3>{rows && rows.length > 0 && <button className="btn sm" onClick={csv}>Download (Excel)</button>}</div>
      {err ? <p className="err">{err}</p> : !rows ? <p className="sub">Loading…</p> : !rows.length ? <p className="sub">No activity yet.</p> : (
        <div className="ledger" style={{ border: 0, marginTop: 8 }}><table className="small">
          <thead><tr><th>Month</th><th className="r">Consignments</th><th className="r">Billed</th><th className="r">Collected</th><th className="r">Trips</th><th className="r">Trucks used</th></tr></thead>
          <tbody>{rows.map((x) => (
            <tr key={x.month}><td><b>{label(x.month)}</b>{x.month === now && <div className="sub">so far</div>}</td>
              <td className="r num">{x.consignments.toLocaleString("en-US")}</td>
              <td className="r num">{tzs(x.billed)}</td>
              <td className="r num">{tzs(x.collected)}{x.billed > 0 && <div className="sub">{Math.round((x.collected / x.billed) * 100)}%</div>}</td>
              <td className="r num">{x.trips}</td>
              <td className="r num">{x.trucks}</td></tr>))}
          </tbody>
          {rows.length > 1 && <tfoot><tr><td><b>Total</b></td>
            <td className="r num"><b>{rows.reduce((a, x) => a + x.consignments, 0).toLocaleString("en-US")}</b></td>
            <td className="r num"><b>{tzs(rows.reduce((a, x) => a + x.billed, 0))}</b></td>
            <td className="r num"><b>{tzs(rows.reduce((a, x) => a + x.collected, 0))}</b></td>
            <td className="r num"><b>{rows.reduce((a, x) => a + x.trips, 0)}</b></td><td></td></tr></tfoot>}
        </table></div>)}
      <p className="note">Calendar months, 1st to last day. Billed = consignments received that month; collected = money marked paid that month; trucks = different plates loaded that month, incl. hired.</p>
    </div>
  );
}

/** Edit a registered prospect's details. */
function EditProspect({ l, agents, busy, run, close }: { l: Lead; agents: Agent[]; busy: boolean; run: Run; close: () => void }) {
  const [f, setF] = useState({ name: l.name || "", company: l.company || "", phone: l.phone || "", region: l.region || "", trucks: l.trucks || "", notes: l.notes || "", source: l.source || "visit" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const base: [string, string][] = [...LEAD_SOURCES, ...agents.filter((a) => a.active).map((a): [string, string] => [a.ref_code, `Salesperson: ${a.name}`])];
  const sources: [string, string][] = base.some(([k]) => k === f.source) || !f.source ? base : [[f.source, f.source], ...base];
  return (
    <form className="addp-form" style={{ marginTop: 8 }} noValidate onSubmit={(e) => { e.preventDefault(); run(() => updateLead(l.id, f), close); }}>
      <label>Company<input value={f.company} onChange={set("company")} autoFocus /></label>
      <label>Contact person<input value={f.name} onChange={set("name")} /></label>
      <label>Mobile number<input value={f.phone} onChange={set("phone")} inputMode="tel" /></label>
      <label>Route / region<input value={f.region} onChange={set("region")} /></label>
      <label>Trucks<input value={f.trucks} onChange={set("trucks")} inputMode="numeric" /></label>
      <label>How we met<select value={f.source} onChange={set("source")}>{sources.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className="wide">Notes<textarea rows={2} value={f.notes} onChange={set("notes")} /></label>
      <div className="actions wide"><button className="btn primary" type="submit" disabled={busy}>Save changes</button><button type="button" className="btn" onClick={close}>Cancel</button></div>
    </form>
  );
}

/** Notes on a prospect: shown, and editable. */
function LeadNotes({ l, busy, run }: { l: Lead; busy: boolean; run: Run }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(l.notes || "");
  if (!edit) return <div className="sub" style={{ marginTop: 3 }}>{l.notes ? <>📝 {l.notes} </> : null}<button className="linkbtn" onClick={() => setEdit(true)}>{l.notes ? "Edit notes" : "+ Notes"}</button></div>;
  return (
    <div className="testsms" style={{ marginTop: 6 }}>
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder="What was discussed, next step…" autoFocus aria-label="Prospect notes" />
      <button className="btn sm primary" disabled={busy} onClick={() => run(() => saveLeadNotes(l.id, v), () => setEdit(false))}>Save</button>
      <button className="btn sm" onClick={() => { setV(l.notes || ""); setEdit(false); }}>Cancel</button>
    </div>
  );
}

function Leads({ leads, agents, siteUrl, busy, run }: {
  leads: Lead[]; agents: Agent[]; siteUrl: string; busy: boolean;
  run: (fn: () => Promise<{ ok?: string; error?: string }>, after?: () => void) => void;
}) {
  const [ref, setRef] = useState("whatsapp");
  const [show, setShow] = useState<"open" | "all">("open");
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const slug = ref.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, "");
  const link = `${siteUrl.replace(/\/$/, "")}/${slug ? `?ref=${slug}` : ""}`;
  const sources = Object.entries(leads.reduce<Record<string, { n: number; won: number }>>((a, l) => {
    const k = l.source || "direct"; a[k] = a[k] || { n: 0, won: 0 }; a[k].n++; if (l.status === "won") a[k].won++; return a;
  }, {})).sort((a, b) => b[1].n - a[1].n);
  const list = leads.filter((l) => show === "all" || !["won", "lost"].includes(l.status));
  const newN = leads.filter((l) => l.status === "new").length;
  const intl = (p: string) => { let d = p.replace(/\D/g, ""); if (d.startsWith("0")) d = "255" + d.slice(1); return d; };
  return (
    <div className="rgrid" style={{ gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)", marginTop: 22 }}>
      <div className="panel">
        <div className="ph" style={{ flexWrap: "wrap" }}>
          <div><h2>Prospects {newN > 0 && <span className="nbadge" style={{ marginLeft: 6 }}>{newN} new</span>}</h2><div className="sub">Newest first. Change the stage as you follow up.</div></div>
          <div className="chips">
            <button className="chip" aria-pressed={show === "open"} onClick={() => setShow("open")}>Open</button>
            <button className="chip" aria-pressed={show === "all"} onClick={() => setShow("all")}>All · {leads.length}</button>
          </div>
        </div>
        <AddProspect agents={agents} busy={busy} run={run} />
        {list.map((l) => (
          <div className="nrow" key={l.id} style={{ alignItems: "start" }}>
            <div style={{ minWidth: 0 }}>
              <b>{l.name}</b>{l.company && <> · {l.company}</>}
              <div className="sub"><span className="mono">{l.phone}</span>{l.email && <> · {l.email}</>}{l.region && <> · {l.region}</>}{l.trucks && <> · {l.trucks} trucks</>}</div>
              {l.message && <div className="sub" style={{ marginTop: 3 }}>&ldquo;{l.message}&rdquo;</div>}
              {editing === l.id ? <EditProspect l={l} agents={agents} busy={busy} run={run} close={() => setEditing(null)} /> : <LeadNotes l={l} busy={busy} run={run} />}
              <div className="sub" style={{ marginTop: 3 }}>{fmtDate(l.created_at)} · from <b>{l.source || "direct"}</b>{(() => { const a = agents.find((x) => x.ref_code === (l.source || "").toLowerCase()); return a ? <> · salesperson <b>{a.name}</b></> : null; })()}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "end" }}>
              <div className="actions" style={{ margin: 0 }}>
                <button className="btn sm" onClick={() => setEditing(editing === l.id ? null : l.id)}>{editing === l.id ? "Close" : "Edit"}</button>
                <a className="btn sm" href={`tel:+${intl(l.phone)}`}>Call</a>
                <a className="btn wa sm" href={`https://wa.me/${intl(l.phone)}?text=${encodeURIComponent(`Habari ${l.name}, asante kwa kuomba maonyesho ya Shehena. Ni lini tunaweza kukutembelea au kukupigia?`)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
              </div>
              <select value={l.status} disabled={busy} onChange={(e) => run(() => setLeadStatus(l.id, e.target.value))} style={{ width: "auto" }} aria-label={`Status of ${l.name}`}>
                {Object.entries(LEAD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
        ))}
        {!list.length && <p className="quiet">{leads.length ? "No open prospects." : "No prospects yet. Press “Add prospect” after a visit or call."}</p>}
      </div>
      <div className="panel">
        <h2>Sign-up links</h2>
        <p className="sub" style={{ marginTop: 4 }}>Each link opens the sign-in page. If the code belongs to a salesperson, a company that registers after opening it is credited to them.</p>
        <label className="f" style={{ marginTop: 10 }}>Where will you share it?
          <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="facebook, flyer-kariakoo, radio…" /></label>
        <div className="msg mono" style={{ marginTop: 8, fontSize: 13 }}>{link}</div>
        <div className="actions">
          <button className="btn sm primary" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* select manually */ } }}>{copied ? "Copied" : "Copy link"}</button>
          <a className="btn sm" href={link} target="_blank" rel="noopener noreferrer">Open page</a>
        </div>
        <div className="chips" style={{ marginTop: 10 }}>
          {["whatsapp", "facebook", "instagram", "flyer", "referral"].map((x) => <button key={x} className="chip" aria-pressed={slug === x} onClick={() => setRef(x)}>{x}</button>)}
        </div>
        {sources.length > 0 && (
          <div className="ledger" style={{ marginTop: 12, border: 0 }}><table className="small" style={{ minWidth: 0 }}>
            <thead><tr><th>Source</th><th className="r">Requests</th><th className="r">Won</th></tr></thead>
            <tbody>{sources.map(([k, v]) => <tr key={k}><td>{k}</td><td className="r num">{v.n}</td><td className="r num">{v.won}</td></tr>)}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}

// ---------------- billing

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));

function Billing({ r, agents, settings, busy, run }: { r: Row; agents: Agent[]; settings: BillingSettings; busy: boolean; run: Run }) {
  const a = r.acc;
  // A new payment starts the day after the current paid-until date, or today if there is none / it lapsed long ago.
  const perTrip = r.bill.model === "per_trip";
  const price0 = priceOf(a);
  const start0 = a.paid_until && a.paid_until >= addDays(today(), -settings.grace_days - 31) ? addDays(a.paid_until, 1) : today();
  // Per-trip clients pay by calendar month, so their payments start on the 1st.
  const start = perTrip ? monthStart(start0) : start0;
  /** Suggested amount: per-trip = each covered month's trips × price; others = monthly fee × months. */
  const suggest = (from: string, m: number, setup: number) =>
    (perTrip ? perTripFee(r.bill.byMonth, from || start, m, price0.rate, price0.min).total : (r.bill.fee || 0) * m) + (setup || 0);
  const [pay, setPay] = useState({ months: "1", amount: String(suggest(start, 1, 0) || ""), setup: "", from: start, method: PAY_METHODS[0], reference: "", paid_on: today() });
  const [edit, setEdit] = useState(false);
  const cur = priceOf(a);
  const [f, setF] = useState({ model: cur.model, rate: cur.model === "list" ? "" : String(cur.rate || ""), min: cur.min ? String(cur.min) : "", trial_ends: a.trial_ends || "", paid_until: a.paid_until || "" });
  // What the fee would be with the pricing being edited, using this client's use this month.
  const draft = { custom_fee: null, price_model: f.model, price_rate: num(f.rate) || 0, price_min: num(f.min) || 0 };
  const mk = monthKey(0);
  const use = f.model === "per_trip"
    ? { trucks: r.bill.trucks, trips: r.bill.byMonth[mk] || 0, tripsWhen: `${mName(mk)} so far` }
    : { trucks: r.bill.trucks, trips: r.bill.model === "per_trip" ? 0 : r.bill.trips };
  const [undo, setUndo] = useState<string | number | null>(null);
  const months = Math.max(1, Math.round(num(pay.months) || 1));
  // When the price changes (new pricing saved), refresh the suggested amount.
  useEffect(() => { setPay((p) => ({ ...p, amount: String(suggest(p.from, Math.max(1, Math.round(num(p.months) || 1)), num(p.setup)) || "") })); }, [r.bill.fee, r.bill.model]); // eslint-disable-line react-hooks/exhaustive-deps
  const setMonths = (m: string) => setPay((p) => ({ ...p, months: m, amount: String(suggest(p.from, Math.max(1, Math.round(num(m) || 1)), num(p.setup)) || "") }));
  const tripLines = perTrip ? perTripFee(r.bill.byMonth, pay.from || start, months, price0.rate, price0.min).lines : [];
  return (
    <div className="card"><h3>Subscription</h3>
      <dl className="kv">
        <dt>Active trucks</dt><dd>{r.bill.trucks} <span className="sub">in {mName(monthKey(0))} so far{r.bill.plates.length ? `: ${r.bill.plates.join(", ")}` : ""}</span></dd>
        <dt>Trips</dt><dd>{mName(monthKey(0))}: <b>{r.bill.byMonth[monthKey(0)] || 0}</b> so far <span className="sub">· {mName(monthKey(-1))}: {r.bill.byMonth[monthKey(-1)] || 0}</span></dd>
        <dt>Pricing</dt><dd>{r.bill.price}</dd>
        <dt>Monthly fee</dt><dd className="num"><b>TZS {tzs(r.bill.fee)}</b> <span className="sub">· {r.bill.working}{r.bill.model !== "list" ? ` (price list would be ${tzs(listFee(settings, r.bill.trucks))})` : ""}</span></dd>
        {a.trial_ends && <><dt>Trial ends</dt><dd>{dayLabel(a.trial_ends)}</dd></>}
        <dt>Paid until</dt><dd>{a.paid_until ? dayLabel(a.paid_until) : <span className="sub">No payment recorded</span>}</dd>
        {r.bill.suspend_on && a.status !== "suspended" && <><dt>Suspends on</dt><dd>{dayLabel(r.bill.suspend_on)} <span className="sub">if unpaid</span></dd></>}
        <dt>Brought in by</dt><dd>
          <select value={a.agent_id == null ? "" : String(a.agent_id)} disabled={busy} onChange={(e) => run(() => assignAgent(r.id, e.target.value || null))} aria-label="Salesperson" style={{ width: "auto", maxWidth: "100%" }}>
            <option value="">No salesperson</option>
            {agents.filter((x) => x.active || String(x.id) === String(a.agent_id)).map((x) => <option key={x.id} value={String(x.id)}>{x.name}</option>)}
          </select>
          {a.agent_since && <span className="sub"> since {dayLabel(a.agent_since)}</span>}
        </dd>
      </dl>

      <form noValidate onSubmit={(e) => { e.preventDefault(); run(() => recordPayment({ companyId: r.id, months, amount: num(pay.amount), setup_fee: num(pay.setup) || 0, from: pay.from, method: pay.method, reference: pay.reference, paid_on: pay.paid_on }), () => setPay((p) => ({ ...p, reference: "" }))); }}
        className="paybox">
        <div className="lbl" style={{ marginBottom: 8 }}>Record a payment</div>
        <div className="fields">
          <label className="f">Months<select value={pay.months} onChange={(e) => setMonths(e.target.value)} aria-label="Months paid">
            {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m} month{m === 1 ? "" : "s"}</option>)}</select></label>
          <label className="f">Amount received (TZS)<input inputMode="numeric" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} aria-label="Amount received" /></label>
          <label className="f">Covers from{perTrip && <small>1st of the month</small>}<input type="date" value={pay.from} onChange={(e) => { const from = e.target.value; setPay((p) => ({ ...p, from, amount: perTrip ? String(suggest(from, months, num(p.setup)) || "") : p.amount })); }} aria-label="Covers from" /></label>
          <label className="f">Date paid<input type="date" value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></label>
          <label className="f">Paid by<select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</select></label>
          <label className="f">Of which setup fee <small>optional</small><input inputMode="numeric" value={pay.setup} onChange={(e) => { const s = e.target.value; setPay((p) => ({ ...p, setup: s, amount: String(suggest(p.from, months, num(s))) })); }} placeholder="0" aria-label="Setup fee included" /></label>
          <label className="f">Reference <small>optional</small><input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder="e.g. M-Pesa code" aria-label="Payment reference" /></label>
        </div>
        <p className="note" style={{ margin: "8px 0 0" }}>Covers {dayLabel(pay.from)} to <b>{pay.from ? dayLabel(periodEnd(pay.from, months)) : "—"}</b>. {perTrip
          ? <>{tripLines.map((l) => `${mName(l.key)}: ${l.trips} trip${l.trips === 1 ? "" : "s"} × ${tzs(price0.rate)}${l.fee > l.trips * price0.rate ? ` (minimum ${tzs(l.fee)})` : ` = ${tzs(l.fee)}`}`).join(" · ")}{l2(tripLines.length)}{perTrip && pay.from && pay.from.slice(8) !== "01" ? " · Tip: start on the 1st so each month's trips are counted in full." : ""}</>
          : <>Fee × months = TZS {tzs((r.bill.fee || 0) * months)}</>}{num(pay.setup) > 0 ? ` + setup ${tzs(num(pay.setup))}` : ""}; change the amount for a discount.</p>
        <div className="actions"><button className="btn primary sm" type="submit" disabled={busy}>Record payment</button></div>
      </form>

      {r.bill.pays.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="lbl">Payments</div>
          {r.bill.pays.map((p) => (
            <div className="lrow" key={p.id} style={{ flexWrap: "wrap" }}>
              <div><b className="num">TZS {tzs(p.amount)}</b>{p.setup_fee ? <span className="sub"> (incl. setup {tzs(p.setup_fee)})</span> : null} <span className="sub">· {p.trips != null && r.bill.model === "per_trip" ? `${p.trips} trips · ` : p.trucks != null ? `${planLabel(p.trucks)} · ` : ""}{p.months} mo · {dayLabel(p.period_from)} – {dayLabel(p.period_to)}</span>
                <div className="sub">Paid {dayLabel(p.paid_on)}{p.method && ` · ${p.method}`}{p.reference && ` · ${p.reference}`} · by {p.recorded_by}</div></div>
              {undo === p.id ? (
                <div className="confirm">Remove this payment? Paid-until goes back.
                  <button className="btn sm danger" disabled={busy} onClick={() => { setUndo(null); run(() => deletePayment(p.id)); }}>Remove</button>
                  <button className="btn sm" onClick={() => setUndo(null)}>Cancel</button></div>
              ) : (
                <div className="actions" style={{ margin: 0 }}>
                  <button className="btn sm" onClick={() => downloadSubscriptionReceipt(p, r.name, p.trucks != null ? planLabel(p.trucks) : undefined, r.account_no)}>Receipt</button>
                  <button className="btn sm" onClick={() => setUndo(p.id)} aria-label="Remove payment">Remove</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {edit ? (
        <form noValidate className="paybox" onSubmit={(e) => {
          e.preventDefault();
          run(() => setAccountBilling(r.id, {
            price_model: f.model, price_rate: f.model === "list" ? null : num(f.rate),
            price_min: f.model === "per_truck" || f.model === "per_trip" ? (num(f.min) || null) : null,
            trial_ends: f.trial_ends || null, paid_until: f.paid_until || null,
          }), () => setEdit(false));
        }}>
          <div className="lbl" style={{ marginBottom: 8 }}>How {r.name} pays</div>
          <div className="pricepick" role="radiogroup" aria-label="Pricing">
            {(Object.keys(PRICE_MODELS) as PriceModel[]).map((m) => (
              <label key={m} className={f.model === m ? "on" : ""}>
                <input type="radio" name="price_model" checked={f.model === m} onChange={() => setF({ ...f, model: m })} />
                <b>{m === "list" ? "Price list" : m === "per_trip" ? "Per trip" : m === "per_truck" ? "Per truck" : "Flat monthly"}</b>
                <span className="sub">{m === "list" ? `${tzs(settings.truck_price)} per truck, min ${tzs(settings.min_fee)}` : m === "per_trip" ? "trips in each calendar month" : m === "per_truck" ? "each active truck" : "same every month"}</span>
              </label>))}
          </div>
          <div className="fields" style={{ marginTop: 10 }}>
            {f.model !== "list" && <label className="f">{f.model === "flat" ? "Monthly fee (TZS)" : f.model === "per_trip" ? "Price per trip (TZS)" : "Price per active truck (TZS)"}
              <input inputMode="numeric" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} placeholder={f.model === "per_trip" ? "e.g. 10000" : f.model === "flat" ? "e.g. 150000" : "e.g. 40000"} /></label>}
            {(f.model === "per_trip" || f.model === "per_truck") && <label className="f">Minimum a month <small>optional</small>
              <input inputMode="numeric" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} placeholder="0" /></label>}
          </div>
          <p className="note" style={{ margin: "6px 0 10px" }}>{f.model === "per_trip" ? <>Counted by calendar month (1st to last day). {mName(mk)} so far: {use.trips} trip{use.trips === 1 ? "" : "s"}: </> : <>With {mName(mk)} so far ({use.trucks} truck{use.trucks === 1 ? "" : "s"}): </>}<b>TZS {tzs(feeFor(draft, settings, use))} a month</b> · {feeWorking(settings, use, draft)}. Applies to the next payment you record.</p>
          <div className="fields">
            <label className="f">Trial ends<input type="date" value={f.trial_ends} onChange={(e) => setF({ ...f, trial_ends: e.target.value })} /></label>
            <label className="f">Paid until <small>correct by hand</small><input type="date" value={f.paid_until} onChange={(e) => setF({ ...f, paid_until: e.target.value })} /></label>
          </div>
          <div className="actions"><button className="btn sm primary" type="submit" disabled={busy}>Save</button><button className="btn sm" type="button" onClick={() => setEdit(false)}>Cancel</button></div>
        </form>
      ) : <div className="actions"><button className="btn sm" onClick={() => setEdit(true)}>Change price or dates</button>
        {!a.paid_until && <button className="btn sm" disabled={busy} onClick={() => run(() => setAccountBilling(r.id, { trial_ends: addDays(today(), settings.trial_days), paid_until: a.paid_until }))}>Give a {settings.trial_days}-day trial</button>}
      </div>}
    </div>
  );
}

/** SMS bundles: the client's balance and adding a bundle they paid for. */
function SmsCard({ r, busy, run, shared, stdPrice, keys }: { r: Row; busy: boolean; run: Run; shared?: string; stdPrice?: number; keys?: string[] | null }) {
  const [own, setOwn] = useState(r.acc.sms_price != null ? String(r.acc.sms_price) : "");
  const price = Number(r.acc.sms_price ?? stdPrice ?? 0);
  const [f, setF] = useState({ sms: "", amount: "", method: "M-Pesa", reference: "", note: "" });
  const co = r as unknown as { sms_sender?: string | null; sms_sender_request?: string | null; sms_sender_requested_at?: string | null };
  const [snd, setSnd] = useState(co.sms_sender || co.sms_sender_request || "");
  const bal = r.acc.sms_balance;
  if (bal === undefined) return <div className="card"><h3>SMS</h3><p className="note">Run migration 0027_sms.sql in Supabase to sell SMS bundles.</p></div>;
  const auto = (r as unknown as { sms_auto?: Record<string, unknown> }).sms_auto || {};
  const on = Object.entries(auto).filter(([k, v]) => k !== "reminder_days" && v).length + (auto.reminder_days ? 1 : 0);
  const per = Number(f.sms) > 0 && Number(f.amount) > 0 ? Math.round(Number(f.amount) / Number(f.sms)) : 0;
  return (
    <div className="card"><h3>SMS · <span className="num">{Number(bal || 0).toLocaleString("en-US")}</span> left</h3>
      <p className="sub" style={{ marginTop: 0 }}>{on ? `${on} automatic message type${on === 1 ? "" : "s"} switched on by the client.` : "The client hasn't switched on automatic SMS yet."} Each SMS sent takes 1 off the balance (long messages take 2–3).</p>
      <p className="sub" style={{ margin: "0 0 8px" }}>Price: <b>TZS {price} per SMS</b>{r.acc.sms_price != null ? " (special price)" : " (standard)"}</p>
      <div className="chips" style={{ marginBottom: 8 }}>{[500, 1000, 2000, 5000].map((n) => <button key={n} type="button" className="chip" aria-pressed={Number(f.sms) === n} onClick={() => setF({ ...f, sms: String(n), amount: price ? String(Math.round(n * price)) : f.amount })}>{n.toLocaleString("en-US")} SMS{price ? ` · ${tzs(Math.round(n * price))}` : ""}</button>)}</div>
      <div className="fields">
        <label className="f">SMS to add<input inputMode="numeric" value={f.sms} onChange={(e) => { const sms = e.target.value.replace(/[^\d-]/g, ""); setF({ ...f, sms, amount: price && Number(sms) > 0 ? String(Math.round(Number(sms) * price)) : f.amount }); }} placeholder="e.g. 1000" /></label>
        <label className="f">Paid (TZS)<input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d]/g, "") })} placeholder="e.g. 30000" /></label>
        <label className="f">Method<input value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} /></label>
        <label className="f">Reference<input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="M-Pesa code" /></label>
      </div>
      {per > 0 && <p className="note">TZS {per} per SMS.</p>}
      <div className="actions"><button className="btn sm primary" disabled={busy || !Number(f.sms)} onClick={() => run(() => addSmsBundle(r.id, { sms: Number(f.sms), amount: Number(f.amount), method: f.method, reference: f.reference, note: f.note }), () => setF({ sms: "", amount: "", method: "M-Pesa", reference: "", note: "" }))}>Add SMS bundle</button></div>
      <p className="note">To correct a mistake, add a negative number (e.g. -500).</p>
      {"sms_price" in r.acc && (
        <div className="snd-owner">
          <div className="lbl" style={{ marginTop: 6 }}>Special SMS price</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
            <input inputMode="decimal" value={own} onChange={(e) => setOwn(e.target.value.replace(/[^\d.]/g, ""))} placeholder={`Standard: ${stdPrice ?? "—"}`} style={{ width: 160 }} aria-label="Special price per SMS" />
            <button className="btn sm" disabled={busy || own === (r.acc.sms_price != null ? String(r.acc.sms_price) : "")} onClick={() => run(() => saveSmsPrice(own ? Number(own) : (null as unknown as number), r.id))}>{own ? "Save special price" : "Use standard price"}</button>
          </div>
        </div>
      )}
      {"sms_sender_request" in r && (
        <div className="snd-owner">
          <div className="lbl" style={{ marginTop: 6 }}>Sender name</div>
          <p className="sub" style={{ margin: "2px 0 8px" }}>Now: <b>{co.sms_sender || `${shared || "shared"} (shared)`}</b>{co.sms_sender_request && co.sms_sender_request !== co.sms_sender ? <> · client requested <b>{co.sms_sender_request}</b>{co.sms_sender_requested_at ? ` on ${dayLabel(co.sms_sender_requested_at.slice(0, 10))}` : ""}</> : null}</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input value={snd} onChange={(e) => setSnd(e.target.value.slice(0, 15))} placeholder="e.g. G2K TRANS" maxLength={15} style={{ width: 190 }} aria-label="Approved sender name" />
            <button className="btn sm primary" disabled={busy || snd === (co.sms_sender || "")} onClick={() => run(() => setSmsSender(r.id, snd))}>{!snd ? "Use shared name" : co.sms_sender_request && snd === co.sms_sender_request ? "Approve requested name" : "Set sender name"}</button>
          </div>
          <p className="note">You can set a name for any client, with or without a request. Type it exactly as registered in NextSMS (same spelling, spaces and capital letters), and set it here only once NextSMS confirms it, or SMS from this client will be rejected.</p>
        </div>
      )}
      <ClientKey r={r} busy={busy} run={run} keys={keys} sender={co.sms_sender || shared} />
      <ClientWa r={r} busy={busy} run={run} />
    </div>
  );
}

/** A client's own WhatsApp account in NextSMS (empty = the shared one). */
function ClientWa({ r, busy, run }: { r: Row; busy: boolean; run: Run }) {
  const cur = (r as unknown as { wa_account?: string | null }).wa_account;
  const [a, setA] = useState(cur || "");
  if (cur === undefined) return null;
  return (
    <div className="snd-owner">
      <div className="lbl" style={{ marginTop: 6 }}>WhatsApp account for this client</div>
      <p className="sub" style={{ margin: "2px 0 8px" }}>{cur ? <>WhatsApp goes out from <b>{cur}</b>.</> : <>Uses the <b>shared WhatsApp account</b> (SMS page). Set a name only if this client has its own WhatsApp account in NextSMS, with the same template names.</>}</p>
      <div className="testsms">
        <input value={a} onChange={(e) => setA(e.target.value)} placeholder="Client's WhatsApp account name" aria-label="Client WhatsApp account" />
        <button className="btn sm" disabled={busy || a.trim() === (cur || "")} onClick={() => run(() => setClientWaAccount(r.id, a))}>{a.trim() ? "Save account" : "Use shared account"}</button>
      </div>
    </div>
  );
}

/** Each client can send with its own NextSMS API key (one NextSMS account, a separate key per client). */
function ClientKey({ r, busy, run, keys, sender }: { r: Row; busy: boolean; run: Run; keys?: string[] | null; sender?: string }) {
  const has = !!keys?.includes(r.id);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [show, setShow] = useState(false);
  const [phone, setPhone] = useState("");
  const [from, setFrom] = useState(sender || "");
  if (keys === undefined) return null;
  if (keys === null) return <div className="snd-owner"><div className="lbl" style={{ marginTop: 6 }}>NextSMS API key</div><p className="note">Run migration 0032_sms_client_logins.sql in Supabase to give this client its own API key.</p></div>;
  return (
    <div className="snd-owner">
      <div className="lbl" style={{ marginTop: 6 }}>NextSMS API key for this client</div>
      <p className="sub" style={{ margin: "2px 0 8px" }}>{has ? <><b>✓ Uses its own API key.</b> SMS go out with this client&apos;s key and sender name <b>{sender || "SHEHENA"}</b>.</> : <>No key yet: SMS use your <b>main NextSMS login</b>.</>}</p>
      {(open || !has) ? (
        <form className="testsms" noValidate onSubmit={(e) => { e.preventDefault(); run(() => connectClientSms(r.id, key), () => { setKey(""); setOpen(false); }); }}>
          <input value={key} onChange={(e) => setKey(e.target.value)} type={show ? "text" : "password"} placeholder="Paste this client's API key" autoComplete="off" aria-label="Client NextSMS API key" />
          <button type="button" className="btn sm" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
          <button className="btn sm primary" type="submit" disabled={busy || !key.trim()}>Test & connect</button>
          {has && <button type="button" className="btn sm" onClick={() => setOpen(false)}>Cancel</button>}
        </form>
      ) : (
        <div className="testsms" style={{ alignItems: "center" }}>
          <button className="btn sm" disabled={busy} onClick={() => run(() => checkClientSms(r.id))}>Check key</button>
          <button className="btn sm" onClick={() => setOpen(true)}>Change key</button>
          <button className="btn sm" disabled={busy} onClick={() => run(() => disconnectClientSms(r.id))}>Remove key</button>
        </div>
      )}
      {has && (
        <div className="testsms" style={{ marginTop: 8 }}>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Your phone, e.g. 0713 123 105" aria-label="Phone for client test SMS" />
          <input value={from} onChange={(e) => setFrom(e.target.value.slice(0, 15))} placeholder="Sender name" aria-label="Sender name for client test SMS" style={{ width: 150 }} />
          <button className="btn sm" disabled={busy || phone.replace(/\D/g, "").length < 9 || !from.trim()} onClick={() => run(() => ownerTestSms(phone, from, r.id))}>Send test</button>
        </div>
      )}
      {has && <p className="note">“Sender ID not registered” means this key doesn&apos;t have that exact name. Try the spelling shown in NextSMS for this key (capital letters and spaces count), then set the one that works as the sender name above.</p>}
      <p className="note">In NextSMS, open this client&apos;s API key, copy it and paste it here. Shehena checks it with NextSMS before saving; only the server can read it.</p>
    </div>
  );
}

/** SMS: your NextSMS account, the price clients pay, and every client's SMS balance in one place. */
function SmsPage({ data, rows, busy, run, open }: { data: OwnerData; rows: Row[]; busy: boolean; run: Run; open: (id: string) => void }) {
  const [q, setQ] = useState("");
  const sms = data.sms;
  const month = monthKey(0);
  const tops = sms?.topups || [];
  const soldMonth = tops.filter((t) => t.paid_on.startsWith(month) && t.sms > 0);
  const soldTzs = soldMonth.reduce((a, t) => a + Number(t.amount || 0), 0);
  const soldSms = soldMonth.reduce((a, t) => a + Number(t.sms || 0), 0);
  const held = rows.reduce((a, r) => a + Number(r.acc.sms_balance || 0), 0);
  const sentAll = Object.values(sms?.sentMonth || {}).reduce((a, n) => a + n, 0);
  const std = data.settings.sms_price;
  const live = rows.filter((r) => r.acc.status !== "suspended");
  const ql = q.trim().toLowerCase();
  const list = live.filter((r) => !ql || (r.name + " " + (r.account_no || "")).toLowerCase().includes(ql))
    .sort((x, y) => Number(x.acc.sms_balance || 0) - Number(y.acc.sms_balance || 0));
  const low = live.filter((r) => Number(r.acc.sms_balance || 0) < LOW_SMS).length;
  const nameOf = (id: string) => rows.find((r) => r.id === id)?.name || "Deleted company";
  return (
    <>
      <div className="oc-head"><div><h1>SMS</h1><div className="sub">Your NextSMS account, the price clients pay you, and every client&apos;s SMS balance. Recharge a client from their row.</div></div></div>
      <div className="oc-kpis">
        <div className="oc-card oc-hero">
          <div className="lbl">Sold this month</div>
          <div className="big">{tzs(soldTzs)}<small>TZS</small></div>
          <div className="sub">{soldSms.toLocaleString("en-US")} SMS in {soldMonth.length} bundle{soldMonth.length === 1 ? "" : "s"}{std ? ` · standard price TZS ${tzs(std)} per SMS` : ""}</div>
        </div>
        <div className="oc-card"><div className="lbl">Sent this month</div><div className="big">{sentAll.toLocaleString("en-US")}<small>SMS</small></div><div className="sub">by all clients, counted in 160-character parts</div></div>
        <div className={`oc-card${low ? " warn" : ""}`}><div className="lbl">Held by clients</div><div className="big">{held.toLocaleString("en-US")}<small>SMS</small></div><div className="sub">{low ? `${low} client${low === 1 ? "" : "s"} below ${LOW_SMS} SMS` : "Every client has SMS left"}</div></div>
        <div className={`oc-card${sms?.configured && (sms.balance ?? 0) < held ? " warn" : ""}`}><div className="lbl">Your NextSMS balance</div><div className="big">{sms?.configured && sms.balance != null ? sms.balance.toLocaleString("en-US") : "—"}<small>SMS</small></div><div className="sub">{!sms?.configured ? "Not connected" : sms.error ? sms.error : (sms.balance ?? 0) < held ? "Less than clients hold: top up NextSMS" : "Main login · clients with their own key have their own balance"}</div></div>
      </div>

      <div className="oc-card" style={{ marginTop: 14, padding: 0 }}>
        <div className="oc-hd" style={{ padding: "16px 18px 0" }}><h2>Client SMS balances</h2><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client" aria-label="Find a client" className="oc-find" /></div>
        <div className="ledger" style={{ border: 0, marginTop: 8 }}><table className="oc-smstable">
          <thead><tr><th>Client</th><th>Sender name</th><th>Sends with</th><th className="r">Price / SMS</th><th className="r">Used this month</th><th className="r">SMS left</th><th></th></tr></thead>
          <tbody>{list.map((r) => {
            const c = r as unknown as { sms_sender?: string | null; sms_sender_request?: string | null };
            const left = Number(r.acc.sms_balance || 0), used = sms?.sentMonth?.[r.id] || 0;
            const own = r.acc.sms_price != null;
            const key = sms?.keys?.includes(r.id);
            return (
              <tr key={r.id} className="row" onClick={() => open(r.id)}>
                <td><div style={{ display: "flex", alignItems: "center", gap: 10 }}><span className="oc-av" style={{ background: avatarColor(r.name) }}>{initials(r.name)}</span><div><b>{r.name}</b><div className="sub">{r.account_no}</div></div></div></td>
                <td>{c.sms_sender ? <b className="mono-ish">{c.sms_sender}</b> : <span className="sub">{sms?.sender || "SHEHENA"} (shared)</span>}{c.sms_sender_request && c.sms_sender_request !== c.sms_sender && <div><span className="pill acc-trial">wants {c.sms_sender_request}</span></div>}</td>
                <td>{key ? <span className="pill acc-active">Own API key</span> : <span className="sub">Your main login</span>}</td>
                <td className="r num">{tzs(Number(r.acc.sms_price ?? std ?? 0))}{own && <div className="sub">special</div>}</td>
                <td className="r num">{used.toLocaleString("en-US")}</td>
                <td className="r"><span className={`oc-smsleft${left < LOW_SMS ? " low" : ""}`}>{left.toLocaleString("en-US")}</span>{used > 0 && left > 0 && <div className="sub">{(() => { const d = Math.max(1, Math.round((left / used) * 30)); return d > 365 ? "lasts a year+" : `~${d} days`; })()}</div>}</td>
                <td className="r"><button className="btn sm primary" onClick={(e) => { e.stopPropagation(); open(r.id); }}>Recharge</button></td>
              </tr>);
          })}</tbody>
        </table></div>
        {!list.length && <div className="empty"><p>No clients match.</p></div>}
      </div>

      <div className="sheet-cols" style={{ marginTop: 14 }}>
        <div className={`oc-card${sms && sms.configured && (sms.balance ?? 0) < 1000 ? " warn" : ""}`}>
          <div className="oc-hd"><h2>NextSMS account</h2>{sms?.configured && !sms.error && sms.balance != null && <span className="pill acc-active">Connected</span>}</div>
          {sms?.configured
            ? <><div className="big" style={{ fontFamily: "Space Grotesk", fontWeight: 700, fontSize: 26, margin: "6px 0 2px" }}>{sms.balance != null ? sms.balance.toLocaleString("en-US") : "—"} <small className="sub" style={{ fontSize: 13 }}>SMS left</small></div>
                {sms.error && <div className="err" style={{ margin: "4px 0" }}>{sms.error}</div>}
                <div className="sub">Shared sender name {sms.sender || "SHEHENA"}{sms.test ? " · TEST MODE: nothing is delivered" : ""}</div></>
            : <div className="sub">Not connected yet. Enter your NextSMS login below.</div>}
          <ConnectSms busy={busy} run={run} sms={sms} />
          {sms?.configured && <TestSms busy={busy} run={run} sender={sms?.sender} />}
        </div>
        <div className="oc-smsside">
          <SmsPricePanel settings={data.settings} busy={busy} run={run} />
          <div className="oc-card" style={{ marginTop: 14 }}>
            <div className="oc-hd"><h2>Recent bundles</h2><span className="sub">{tops.length ? "Newest first" : ""}</span></div>
            {tops.length ? <ul className="oc-bundles">{tops.slice(0, 8).map((t, i) => (
              <li key={i}><div><b>{nameOf(t.company_id)}</b><div className="sub">{dayLabel(t.paid_on)}{t.method ? ` · ${t.method}` : ""}{t.reference ? ` · ${t.reference}` : ""}</div></div>
                <div className="r"><b className={t.sms < 0 ? "neg" : ""}>{t.sms > 0 ? "+" : ""}{t.sms.toLocaleString("en-US")} SMS</b><div className="sub">TZS {tzs(Number(t.amount || 0))}</div></div></li>))}</ul>
              : <p className="sub">No bundles sold yet. Press <b>Recharge</b> on a client to add their first bundle.</p>}
          </div>
        </div>
      </div>
      <WhatsAppSetup wa={sms?.wa} busy={busy} run={run} />
    </>
  );
}

/** WhatsApp: the shared account in NextSMS and the Meta-approved template for each message. */
function WhatsAppSetup({ wa, busy, run }: { wa?: { account: string; templates: Record<string, { name: string; text: string }> } | null; busy: boolean; run: Run }) {
  const [account, setAccount] = useState(wa?.account || "");
  const [tpl, setTpl] = useState<Record<string, { name: string; text: string }>>(() => wa?.templates || {});
  const [phone, setPhone] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  if (wa === undefined) return null;
  const ready = SMS_TEMPLATES.filter((t) => tpl[t.key]?.name?.trim()).length;
  const set = (k: string, f: "name" | "text", v: string) => setTpl((x) => ({ ...x, [k]: { name: x[k]?.name || "", text: x[k]?.text || "", [f]: v } }));
  return (
    <div className="oc-card" style={{ marginTop: 14 }}>
      <div className="oc-hd"><h2>WhatsApp</h2>{wa && account.trim() && ready > 0 ? <span className="pill acc-active">{ready} of {SMS_TEMPLATES.length} messages ready</span> : <span className="pill acc-trial">Not set up</span>}</div>
      {wa === null ? <p className="note">Run migration 0033_whatsapp.sql in Supabase to turn on WhatsApp.</p> : <>
        <p className="sub" style={{ margin: "4px 0 12px" }}>Clients choose <b>SMS, WhatsApp or both</b> for each automatic message in their Settings › SMS. Each WhatsApp takes 1 from their SMS balance. WhatsApp needs an <b>API token</b> (not a username and password) and, in NextSMS, a WhatsApp account and a Meta-approved template for each message below.</p>
        <div className="grid2" style={{ maxWidth: 720 }}>
          <label>Shared WhatsApp account (name in NextSMS › WhatsApp › Accounts)<input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="e.g. SHEHENA" /></label>
        </div>
        <div className="wa-tpls">{SMS_TEMPLATES.map((t) => {
          const x = tpl[t.key] || { name: "", text: "" };
          return (
            <div key={t.key} className={`wa-tpl${x.name.trim() ? " on" : ""}`}>
              <div className="wa-tpl-h"><b>{t.label}</b>{x.name.trim() ? <span className="pill acc-active">Ready</span> : <span className="sub">Not set · goes by SMS</span>}
                <button type="button" className="btn sm" onClick={() => setOpen(open === t.key ? null : t.key)}>{open === t.key ? "Close" : x.name.trim() ? "Edit" : "Set up"}</button></div>
              {open === t.key && <div className="wa-tpl-b">
                <label>Template name (exactly as approved in NextSMS)<input value={x.name} onChange={(e) => set(t.key, "name", e.target.value)} placeholder={`e.g. shehena_${t.key}`} /></label>
                <label>Approved template text (copy it from NextSMS, with its {"{placeholders}"})
                  <textarea rows={4} value={x.text} onChange={(e) => set(t.key, "text", e.target.value)} placeholder={WA_SUGGESTED[t.key]?.text} /></label>
                <p className="note">Placeholders Shehena fills: {SMS_BLANKS.map(([b]) => `{${b}}`).join(" ")}. Unknown ones are sent as “-”.{" "}
                  <button type="button" className="linkbtn" onClick={() => { const w = WA_SUGGESTED[t.key]; setTpl((v) => ({ ...v, [t.key]: { name: v[t.key]?.name?.trim() || w.name, text: w.text } })); }}>Use Shehena&apos;s suggested template</button> (register the same name and text in NextSMS as a Utility template for Meta approval).</p>
                {x.name.trim() && <div className="testsms"><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Your phone" aria-label="Phone for test WhatsApp" />
                  <button className="btn sm" disabled={busy || phone.replace(/\D/g, "").length < 9} onClick={() => run(() => ownerTestWhatsApp(phone, t.key, undefined, account))}>Send test WhatsApp</button><span className="sub">Save first; uses sample values.</span></div>}
              </div>}
            </div>);
        })}</div>
        <div className="actions"><button className="btn primary" disabled={busy} onClick={() => run(() => saveWhatsApp(account, tpl))}>Save WhatsApp</button></div>
      </>}
    </div>
  );
}

/* ---------------- Messages: marketing SMS to clients and prospects ---------------- */
const MK_TEMPLATES: { group: string; label: string; text: string }[] = [
  { group: "Prospects", label: "After a visit or demo", text: "Habari {name}, asante kwa muda wako leo. Shehena: risiti, upakiaji na SMS kwa wateja kwa jina la kampuni yako. Maswali? 0714611836. STOP kujiondoa" },
  { group: "Prospects", label: "Customers keep calling", text: "{name}, wateja wanapiga simu kuuliza mizigo? Shehena inawatumia SMS: imepokelewa, imeondoka, imefika. Tukuonyeshe? 0714611836. STOP kujiondoa" },
  { group: "Prospects", label: "Unpaid goods (reminders)", text: "{name}, mizigo inakaa ofisini bila kulipwa? Shehena inamkumbusha mteja kwa SMS kila siku 3 mpaka alipe. 0714611836. STOP kujiondoa" },
  { group: "Prospects", label: "Owner sees everything", text: "{name}, ona mapato ya kila gari na kila ofisi kwenye simu yako, kila siku. Hiyo ni Shehena. Tukuonyeshe dakika 10? 0714611836. STOP kujiondoa" },
  { group: "Prospects", label: "Others already use it", text: "{name}, wasafirishaji wa Kariakoo tayari wanatumia Shehena kutoa risiti na kuwajulisha wateja kwa SMS. Zamu yako? 0714611836. STOP kujiondoa" },
  { group: "Prospects", label: "Follow-up (went quiet)", text: "Habari {name}, tuliahidi kurudi kwako kuhusu Shehena. Lini tukutembelee ofisini tukuonyeshe? Jibu SMS hii au piga 0714611836. STOP kujiondoa" },
  { group: "Clients", label: "New feature", text: "Habari {name}, kipya kwenye Shehena: sasa unaweza kuwatumia wateja wa {company} ujumbe wa WhatsApp. Washa kwenye Settings > SMS. Msaada: 0714611836" },
  { group: "Clients", label: "Payment reminders tip", text: "{name}, Shehena inaweza kuwakumbusha wateja wa {company} wasiolipa kila siku 3. Washa Settings > SMS > Reminder. Msaada: 0714611836" },
  { group: "Clients", label: "Holiday greeting", text: "Habari {name}, Serengeti Labs tunakutakia wewe na timu ya {company} sikukuu njema na mafanikio mwaka ujao. Asante kwa kutumia Shehena!" },
];
const CL_STATUS: [string, string][] = [["active", "Active"], ["trial", "Trial"], ["overdue", "Overdue"], ["suspended", "Suspended"]];
const PR_STATUS: [string, string][] = [["new", "New"], ["contacted", "Contacted"], ["demo", "Demo done"], ["lost", "Lost"], ["won", "Won"]];

function MessagesPage({ data, rows, busy, run }: { data: OwnerData; rows: Row[]; busy: boolean; run: Run }) {
  const mk = data.mk;
  const [kind, setKind] = useState<"clients" | "prospects" | "paste">("prospects");
  const [cl, setCl] = useState<string[]>(["active", "trial"]);
  const [pr, setPr] = useState<string[]>(["new", "contacted", "demo"]);
  const [paste, setPaste] = useState("");
  const [body, setBody] = useState("");
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState("");
  const [phone, setPhone] = useState("");
  const [check, setCheck] = useState<{ count: number; optedOut: number; invalid: number; sms: number; sample: string } | null>(null);
  const [prog, setProg] = useState<{ id: string; sent: number; failed: number; total: number; done: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [optText, setOptText] = useState("");
  const [working, setWorking] = useState(false);
  const [tplName, setTplName] = useState("");
  const [tplId, setTplId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [manage, setManage] = useState(false);
  const [detail, setDetail] = useState<{ id: string; rows: { phone: string; name: string; status: string; error: string; sent_at: string | null }[] } | null>(null);
  if (mk === undefined) return null;
  const mine = mk?.templates || [];
  const toggle = (L: string[], set: (x: string[]) => void, k: string) => { set(L.includes(k) ? L.filter((x) => x !== k) : [...L, k]); setCheck(null); };
  const valid = (p?: string | null) => /^255[67]\d{8}$/.test(intlPhoneLocal(p || ""));
  const clientCount = rows.filter((r) => (!cl.length || cl.includes(r.acc.status)) && valid(r.phone)).length;
  const prospectCount = data.leads.filter((l) => (!pr.length || pr.includes(l.status)) && valid(l.phone)).length;
  const pasteCount = paste.split(/\r?\n/).filter((l) => /\d{9,}/.test(l.replace(/\D/g, ""))).length;
  const audience = { kind, statuses: kind === "clients" ? cl : kind === "prospects" ? pr : [], paste };
  const label = kind === "clients" ? `Clients: ${cl.map((k) => CL_STATUS.find((x) => x[0] === k)?.[1]).join(", ") || "all"}` : kind === "prospects" ? `Prospects: ${pr.map((k) => PR_STATUS.find((x) => x[0] === k)?.[1]).join(", ") || "all"}` : `Pasted list (${pasteCount})`;
  const parts = body.trim() ? Math.ceil(body.trim().length / 160) : 0;
  const noStop = kind !== "clients" && body.trim() && !/stop/i.test(body);
  const hourTz = (new Date().getUTCHours() + 3) % 24;
  const quiet = hourTz < 8 || hourTz >= 19;
  const tomorrow9 = () => { const d = new Date(Date.now() + 3 * 3600e3); if ((d.getUTCHours()) >= 9) d.setUTCDate(d.getUTCDate() + 1); return `${d.toISOString().slice(0, 10)}T09:00`; };

  const doCheck = async () => {
    setErr(""); setWorking(true);
    let r: Awaited<ReturnType<typeof previewCampaign>>;
    try { r = await previewCampaign(audience, body); } catch (e) { setWorking(false); return setErr(actionError(e)); }
    setWorking(false);
    if (r.error) return setErr(r.error);
    setCheck({ count: r.count || 0, optedOut: r.optedOut || 0, invalid: r.invalid || 0, sms: r.sms || 0, sample: r.sample || "" });
  };
  const doSend = async () => {
    setErr(""); setWorking(true);
    const atIso = when === "later" && at ? new Date(at + ":00+03:00").toISOString() : undefined;
    let c: Awaited<ReturnType<typeof createCampaign>>;
    try { c = await createCampaign(audience, body, label, atIso); } catch (e) { setWorking(false); return setErr(actionError(e)); }
    if (c.error || !c.id) { setWorking(false); return setErr(c.error || "Not sent."); }
    if (atIso) { setWorking(false); setCheck(null); run(async () => ({ ok: c.ok })); return; }
    let p = { id: c.id, sent: 0, failed: 0, total: c.count || 0, done: false };
    setProg(p);
    for (let i = 0; i < 400 && !p.done; i++) {
      let b: Awaited<ReturnType<typeof sendCampaignBatch>>;
      try { b = await sendCampaignBatch(c.id); } catch (e) { setErr(actionError(e) + " Then press Continue sending."); break; }
      if (b.error) { setErr(b.error); break; }
      p = { ...p, sent: b.sent || 0, failed: b.failed || 0, done: !!b.done };
      setProg(p);
    }
    setWorking(false); setCheck(null);
    run(async () => ({ ok: p.done ? `Done: ${p.sent} sent${p.failed ? `, ${p.failed} failed` : ""}.` : "Paused. It will continue from the Messages page." }));
  };
  const resume = async (id: string, total: number) => {
    setWorking(true);
    let p = { id, sent: 0, failed: 0, total, done: false };
    setProg(p);
    for (let i = 0; i < 400 && !p.done; i++) { let b: Awaited<ReturnType<typeof sendCampaignBatch>>; try { b = await sendCampaignBatch(id); } catch (e) { setErr(actionError(e) + " Then press Continue sending."); break; } if (b.error) { setErr(b.error); break; } p = { ...p, sent: b.sent || 0, failed: b.failed || 0, done: !!b.done }; setProg(p); }
    setWorking(false);
    run(async () => ({ ok: p.done ? `Done: ${p.sent} sent.` : "Paused." }));
  };

  const camps = mk?.campaigns || [];
  const monthSms = camps.filter((c) => c.created_at.slice(0, 7) === new Date().toISOString().slice(0, 7)).reduce((a, c) => a + c.parts, 0);
  return (
    <>
      <div className="oc-head"><div><h1>Messages</h1><div className="sub">Send SMS from <b>{data.sms?.sender || "SHEHENA"}</b> to your clients and prospects. Paid from your NextSMS balance ({data.sms?.balance != null ? data.sms.balance.toLocaleString("en-US") : "—"} SMS left). Sent between 08:00 and 19:00 only.</div></div></div>
      {mk === null ? <div className="oc-card"><p className="note">Run migration 0035_campaigns.sql in Supabase to turn on Messages.</p></div> : <>
      {mk.cronReady === false && <div className="oc-card warn" style={{ marginBottom: 14 }}><b>Scheduled messages can&apos;t go out automatically yet.</b> <span className="sub">Add <span className="mono">CRON_SECRET</span> in Vercel › Settings › Environment Variables (any long random text), then redeploy. Until then, use <b>Send now</b> on a scheduled message. This also runs the morning payment reminders.</span></div>}
      <div className="mk-grid">
        <div className="oc-card">
          <div className="oc-hd"><h2>1 · Who gets it</h2></div>
          <div className="mk-aud" role="tablist">
            {([["prospects", "Prospects", prospectCount], ["clients", "Clients", clientCount], ["paste", "Paste numbers", pasteCount]] as const).map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => { setKind(k); setCheck(null); }}><b>{l}</b><span>{n} {n === 1 ? "person" : "people"}</span></button>))}
          </div>
          {kind === "clients" && <><div className="chips">{CL_STATUS.map(([k, l]) => <button key={k} className={`chip${cl.includes(k) ? " on" : ""}`} onClick={() => toggle(cl, setCl, k)}>{l}</button>)}</div>
            <p className="note">Goes to each client company&apos;s phone number (set on the client). {"{name}"} = their Admin&apos;s full name, {"{first}"} = first name only, {"{company}"} = company name.</p></>}
          {kind === "prospects" && <><div className="chips">{PR_STATUS.map(([k, l]) => <button key={k} className={`chip${pr.includes(k) ? " on" : ""}`} onClick={() => toggle(pr, setPr, k)}>{l}</button>)}</div>
            <p className="note">From your <b>Prospects</b>, by stage. {"{name}"} = contact name as saved (e.g. “Neema Transporter”), {"{first}"} = first word only, {"{company}"} = company.</p></>}
          {kind === "paste" && <><textarea rows={6} value={paste} onChange={(e) => { setPaste(e.target.value); setCheck(null); }} placeholder={"One person per line: phone, name, company\n0713 123 105, Juma, G2K Transporter\n0754 998 877, Neema"} className="mk-paste" />
            <p className="note">Only people who gave you their number for business. Duplicates and opted-out numbers are removed.</p></>}
        </div>

        <div className="oc-card">
          <div className="oc-hd"><h2>2 · Message</h2>
            <select className="mk-tpl" value="" onChange={(e) => { const v = e.target.value; if (v.startsWith("my:")) { const t = mine.find((x) => x.id === v.slice(3)); if (t) { setBody(t.text); setTplId(t.id); setTplName(t.label); setCheck(null); } return; } const t = MK_TEMPLATES[Number(v)]; if (t) { setBody(t.text); setTplId(null); setTplName(""); setCheck(null); } }} aria-label="Use a template">
              <option value="">Use a template…</option>
              {mine.length > 0 && <optgroup label="My templates">{mine.map((t) => <option key={t.id} value={`my:${t.id}`}>{t.label}</option>)}</optgroup>}
              {["Prospects", "Clients"].map((g) => <optgroup key={g} label={`Shehena · ${g}`}>{MK_TEMPLATES.map((t, i) => t.group === g ? <option key={i} value={i}>{t.label}</option> : null)}</optgroup>)}
            </select></div>
          <textarea rows={5} className="mk-body" value={body} onChange={(e) => { setBody(e.target.value); setCheck(null); }} placeholder="Habari {name}, …" />
          <div className="mk-meter"><span>{body.trim().length} characters · <b>{parts || 0} SMS</b> each{parts > 1 ? " (keep under 160 for 1 SMS)" : ""}</span>
            <span title="{name} = full name as saved · {first} = first word only · {company} = company"><button className="linkbtn" onClick={() => setBody((b) => b + "{name}")}>+ {"{name}"}</button> <button className="linkbtn" onClick={() => setBody((b) => b + "{first}")}>+ {"{first}"}</button> <button className="linkbtn" onClick={() => setBody((b) => b + "{company}")}>+ {"{company}"}</button></span></div>
          {mk?.templates !== null && <div className="mk-save">
            {!saving
              ? <><button className="linkbtn" disabled={body.trim().length < 10} onClick={() => setSaving(true)}>💾 {tplId ? "Save changes to my template" : "Save as my template"}</button>
                  {mine.length > 0 && <button className="linkbtn" onClick={() => setManage(!manage)}>{manage ? "Close my templates" : `My templates (${mine.length})`}</button>}</>
              : <div className="testsms">
                  <input value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="Template name, e.g. Christmas offer" aria-label="Template name" autoFocus />
                  <button className="btn sm primary" disabled={busy || !tplName.trim() || body.trim().length < 10} onClick={() => run(() => saveMyTemplate({ id: tplId || undefined, label: tplName, text: body }), () => setSaving(false))}>Save</button>
                  {tplId && <button className="btn sm" disabled={busy || !tplName.trim()} onClick={() => run(() => saveMyTemplate({ label: tplName + " (copy)", text: body }), () => { setSaving(false); setTplId(null); })}>Save as new</button>}
                  <button className="btn sm" onClick={() => setSaving(false)}>Cancel</button>
                </div>}
            {manage && <ul className="oc-bundles mk-mine">{mine.map((t) => <li key={t.id}><div><b>{t.label}</b><div className="sub">{t.text}</div></div>
              <div className="actions" style={{ margin: 0, flexWrap: "nowrap" }}><button className="btn sm" onClick={() => { setBody(t.text); setTplId(t.id); setTplName(t.label); setCheck(null); setManage(false); }}>Use</button><button className="btn sm" disabled={busy} onClick={() => run(() => deleteMyTemplate(t.id), () => { if (tplId === t.id) setTplId(null); })}>Delete</button></div></li>)}</ul>}
          </div>}
          {mk?.templates === null && <p className="note">Run migration 0036_my_templates.sql to save your own templates.</p>}
          {noStop && <p className="err" style={{ marginTop: 6 }}>Add “STOP kujiondoa” so prospects can opt out. <button className="linkbtn" onClick={() => setBody((b) => b.trim() + " STOP kujiondoa")}>Add it</button></p>}
          <div className="testsms" style={{ marginTop: 10 }}>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Your phone" aria-label="Phone for test" />
            <button className="btn sm" disabled={busy || body.trim().length < 10 || phone.replace(/\D/g, "").length < 9} onClick={() => run(() => testCampaign(phone, body))}>Send me a test</button>
          </div>
        </div>
      </div>

      <div className="oc-card mk-send">
        <div className="oc-hd"><h2>3 · Send</h2></div>
        <div className="mk-when">
          <label className={when === "now" ? "on" : ""}><input type="radio" checked={when === "now"} onChange={() => setWhen("now")} /> Now</label>
          <label className={when === "later" ? "on" : ""}><input type="radio" checked={when === "later"} onChange={() => { setWhen("later"); if (!at) setAt(tomorrow9()); }} /> Later</label>
          {when === "later" && <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Send at (Tanzania time)" />}
          {when === "now" && quiet && <span className="sub">It&apos;s outside 08:00–19:00: choose <b>Later</b>.</span>}
        </div>
        {!check ? (
          <button className="btn primary" disabled={working || body.trim().length < 10} onClick={doCheck}>{working ? "Checking…" : "Check before sending"}</button>
        ) : (
          <div className="mk-confirm">
            <div className="mk-sum">
              <div><span>People</span><b>{check.count.toLocaleString("en-US")}</b></div>
              <div><span>SMS used</span><b>{check.sms.toLocaleString("en-US")}</b></div>
              <div><span>Removed</span><b>{check.optedOut + check.invalid}</b><small>{check.optedOut} opted out · {check.invalid} no valid number</small></div>
            </div>
            {check.sample && <div className="mk-sample"><span className="lbl">First person will get</span><p>{check.sample}</p></div>}
            {data.sms?.balance != null && check.sms > data.sms.balance && <p className="err">Not enough SMS on your NextSMS balance ({data.sms.balance.toLocaleString("en-US")}).</p>}
            <div className="actions">
              <button className="btn primary" disabled={working || !check.count || (when === "later" && !at)} onClick={doSend}>{working ? "Sending…" : when === "later" ? `Schedule for ${check.count} ${check.count === 1 ? "person" : "people"}` : `Send to ${check.count} ${check.count === 1 ? "person" : "people"} now`}</button>
              <button className="btn" disabled={working} onClick={() => setCheck(null)}>Change</button>
            </div>
          </div>
        )}
        {prog && <div className="mk-prog"><div className="bar"><i style={{ width: `${prog.total ? Math.round(((prog.sent + prog.failed) / prog.total) * 100) : 0}%` }} /></div><span>{prog.done ? "✓ Done" : "Sending…"} {prog.sent + prog.failed} of {prog.total}{prog.failed ? ` · ${prog.failed} failed` : ""}{!prog.done && " · keep this page open"}</span></div>}
        {err && <p className="err" style={{ marginTop: 8 }}>{err}</p>}
      </div>

      <div className="sheet-cols" style={{ marginTop: 14 }}>
        <div className="oc-card">
          <div className="oc-hd"><h2>Sent messages</h2><span className="sub">{monthSms.toLocaleString("en-US")} SMS this month</span></div>
          {camps.length ? <ul className="mk-hist">{camps.map((c) => (
            <li key={c.id}>
              <div className="mk-hist-h"><b>{c.audience}</b><span className={`pill ${c.status === "done" ? "acc-active" : c.status === "cancelled" ? "acc-suspended" : "acc-trial"}`}>{c.status === "done" ? "Sent" : c.status === "scheduled" ? `Scheduled ${c.scheduled_for ? fmtDate(c.scheduled_for) : ""}` : c.status === "sending" ? "Sending" : "Stopped"}</span></div>
              <p>{c.body}</p>
              <div className="sub">{fmtDate(c.created_at)} · {c.sent}/{c.recipients} sent{c.failed ? ` · ${c.failed} failed` : ""} · {c.parts} SMS</div>
              {(() => { const late = c.status === "scheduled" && c.scheduled_for && Date.now() - new Date(c.scheduled_for).getTime() > 20 * 60_000;
                const stuck = c.status === "sending" && !working && Date.now() - new Date(c.scheduled_for || c.created_at).getTime() > 20 * 60_000;
                return (late || stuck) ? <p className="err" style={{ margin: "6px 0 0" }}>⚠ {late ? `Was due ${fmtDate(c.scheduled_for!)} but hasn't started.` : `Stopped part-way: ${c.recipients - c.sent - c.failed} not sent yet.`} {mk?.cronReady === false ? "Automatic sending isn't switched on (CRON_SECRET missing in Vercel)." : "Press Send now."}</p> : null; })()}
              <div className="actions" style={{ marginTop: 6 }}>
                {(c.status === "sending" || c.status === "scheduled") && <button className="btn sm primary" disabled={working} onClick={() => resume(c.id, c.recipients)}>{c.status === "scheduled" ? "Send now" : "Continue sending"}</button>}
                {(c.status === "sending" || c.status === "scheduled") && <button className="btn sm" disabled={busy || working} onClick={() => run(() => cancelCampaign(c.id))}>Stop</button>}
                <button className="btn sm" onClick={async () => { if (detail?.id === c.id) return setDetail(null); const d = await campaignDetail(c.id).catch((e) => ({ error: actionError(e), rows: undefined })); if (d.rows) setDetail({ id: c.id, rows: d.rows }); else if (d.error) setErr(d.error); }}>{detail?.id === c.id ? "Hide list" : "Who got it"}</button>
              </div>
              {detail?.id === c.id && <div className="mk-detail">
                <div className="sub">{(["sent", "failed", "pending", "skipped"] as const).map((st) => { const n = detail.rows.filter((x) => x.status === st).length; return n ? `${n} ${st === "sent" ? "sent" : st === "failed" ? "failed" : st === "pending" ? "waiting" : "not sent"}` : null; }).filter(Boolean).join(" · ")}</div>
                <table className="small"><tbody>{detail.rows.map((x, i) => (
                  <tr key={i}><td className="mono">+{x.phone}</td><td>{x.name}</td>
                    <td>{x.status === "sent" ? <span className="pill acc-active">Sent</span> : x.status === "failed" ? <span className="pill acc-suspended">Failed</span> : x.status === "pending" ? <span className="pill acc-trial">Waiting</span> : <span className="pill">{x.error === "cancelled" ? "Stopped" : "Not sent"}</span>}</td>
                    <td className="sub">{x.status === "failed" ? x.error : x.sent_at ? fmtDate(x.sent_at) : ""}</td></tr>))}</tbody></table>
              </div>}
            </li>))}</ul> : <p className="sub">Nothing sent yet.</p>}
        </div>
        <div className="oc-card">
          <div className="oc-hd"><h2>Opt-out list</h2><span className="sub">{mk?.optout.length || 0} number{mk?.optout.length === 1 ? "" : "s"}</span></div>
          <p className="sub" style={{ marginTop: 4 }}>People who replied STOP or asked not to get messages. They never get marketing SMS again (cargo SMS from clients are not affected).</p>
          <div className="testsms" style={{ marginTop: 8 }}>
            <input value={optText} onChange={(e) => setOptText(e.target.value)} placeholder="0713 123 105, 0754…" aria-label="Numbers to opt out" />
            <button className="btn sm" disabled={busy || !optText.trim()} onClick={() => run(() => addOptouts(optText, "added by owner"), () => setOptText(""))}>Add</button>
          </div>
          {!!mk?.optout.length && <ul className="oc-bundles">{mk.optout.slice(0, 50).map((o) => <li key={o.phone}><div><b>+{o.phone}</b><div className="sub">{fmtDate(o.created_at)}{o.note ? ` · ${o.note}` : ""}</div></div><button className="btn sm" disabled={busy} onClick={() => run(() => removeOptout(o.phone))}>Remove</button></li>)}</ul>}
        </div>
      </div>
      </>}
    </>
  );
}
const intlPhoneLocal = (v: string) => { const d = (v || "").replace(/\D/g, ""); return d.startsWith("255") ? d : d.startsWith("0") ? "255" + d.slice(1) : d.length === 9 ? "255" + d : d; };

function Pricing({ settings, rows, busy, run }: { settings: OwnerData["settings"]; rows: Row[]; busy: boolean; run: Run }) {
  const [p, setP] = useState({ truck_price: String(settings.truck_price), min_fee: String(settings.min_fee) });
  const [s, setS] = useState({ trial_days: String(settings.trial_days), grace_days: String(settings.grace_days), auto_suspend: settings.auto_suspend, billing_instructions: settings.billing_instructions });
  const draft = { truck_price: num(p.truck_price) || 0, min_fee: num(p.min_fee) || 0 };
  const listed = rows.filter((r) => r.bill.model === "list");
  const examples = [1, 2, 3, 5, 10];
  return (
    <div className="rgrid" style={{ gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr)", marginTop: 16 }}>
      <form className="panel" noValidate onSubmit={(e) => { e.preventDefault(); run(() => savePricing(draft)); }}>
        <h2>Price per truck</h2>
        <p className="sub" style={{ marginTop: 4 }}>Clients pay for each truck that made a trip in Shehena in the calendar month (1st to last day): every plate loaded, saved under Vehicles or hired for one trip. Never less than the minimum. Changes apply to the next payment you record.</p>
        <div className="fields" style={{ marginTop: 8 }}>
          <label className="f">Price per active truck (TZS a month)<input inputMode="numeric" value={p.truck_price} onChange={(e) => setP({ ...p, truck_price: e.target.value })} aria-label="Price per truck" /></label>
          <label className="f">Minimum monthly fee (TZS)<input inputMode="numeric" value={p.min_fee} onChange={(e) => setP({ ...p, min_fee: e.target.value })} aria-label="Minimum monthly fee" /></label>
        </div>
        <div className="ledger" style={{ border: 0, marginTop: 8 }}><table className="small" style={{ minWidth: 0 }}>
          <thead><tr><th>Active trucks</th>{examples.map((n) => <th key={n} className="r">{n}</th>)}</tr></thead>
          <tbody><tr><td>TZS a month</td>{examples.map((n) => <td key={n} className="r num">{tzs(listFee(draft, n))}</td>)}</tr></tbody>
        </table></div>
        <div className="actions"><button className="btn sm primary" type="submit" disabled={busy}>Save price</button></div>
        <p className="note">At this price, clients on the price list would pay TZS {tzs(listed.reduce((a, r) => a + listFee(draft, r.bill.trucks), 0))} a month in total ({listed.reduce((a, r) => a + r.bill.trucks, 0)} active trucks). Clients with a custom fee keep it.</p>
      </form>
      <form className="panel" noValidate onSubmit={(e) => { e.preventDefault(); run(() => saveBillingSettings({ trial_days: num(s.trial_days), grace_days: num(s.grace_days), auto_suspend: s.auto_suspend, billing_instructions: s.billing_instructions })); }}>
        <h2>Billing rules</h2>
        <div className="fields" style={{ marginTop: 8 }}>
          <label className="f">Free trial (days)<input inputMode="numeric" value={s.trial_days} onChange={(e) => setS({ ...s, trial_days: e.target.value })} /></label>
          <label className="f">Grace after due date (days)<input inputMode="numeric" value={s.grace_days} onChange={(e) => setS({ ...s, grace_days: e.target.value })} /></label>
          <label className="f full check"><input type="checkbox" checked={s.auto_suspend} onChange={(e) => setS({ ...s, auto_suspend: e.target.checked })} /> Suspend automatically when the grace days run out</label>
          <label className="f full">How clients pay you <small>shown to their Admin and CEO</small>
            <textarea rows={2} value={s.billing_instructions} onChange={(e) => setS({ ...s, billing_instructions: e.target.value })} placeholder="e.g. M-Pesa Lipa Namba 123456 (Serengeti Labs) or CRDB A/C 0150XXXXXXX. Send the code on WhatsApp 0712 000 000." /></label>
        </div>
        <div className="actions"><button className="btn sm primary" type="submit" disabled={busy}>Save billing rules</button></div>
        <p className="note">Clients see a reminder 5 days before the due date, then an overdue warning with the suspension date.</p>
      </form>
    </div>
  );
}

const SMS_PACKS = [500, 1000, 2000, 5000];
/** Connect NextSMS with the normal NextSMS login (saved on the server only). */
function ConnectSms({ busy, run, sms }: { busy: boolean; run: Run; sms?: OwnerData["sms"] }) {
  const [open, setOpen] = useState(!sms?.configured || !!sms?.error);
  const [u, setU] = useState("");
  const [p, setP] = useState("");
  const [show, setShow] = useState(false);
  const [useKey, setUseKey] = useState(false);
  const [key, setKey] = useState("");
  if (!open) return (
    <div className="testsms" style={{ alignItems: "center" }}>
      <span className="sub">Login {sms?.source === "owner" ? "saved here in the owner console" : "from Vercel settings"}.</span>
      <button className="btn sm" onClick={() => setOpen(true)}>Change login</button>
      {sms?.source === "owner" && <button className="btn sm" disabled={busy} onClick={() => run(() => disconnectNextSms())}>Disconnect</button>}
    </div>
  );
  return (
    <form className="connect-sms" noValidate onSubmit={(e) => { e.preventDefault(); run(() => connectNextSms(u, p, useKey ? key : ""), () => { setP(""); setKey(""); setOpen(false); }); }}>
      <b>Connect NextSMS</b>
      <div className="chips"><button type="button" className="chip" aria-pressed={!useKey} onClick={() => setUseKey(false)}>Username + password</button><button type="button" className="chip" aria-pressed={useKey} onClick={() => setUseKey(true)}>API token</button></div>
      <span className="sub">{useKey ? "Paste the API token from your NextSMS dashboard (the code shown after \"Bearer\")." : "Use the same username and password you use to log in on the NextSMS website."} Shehena checks it with NextSMS before saving. Only the server can read it; clients and staff never see it.</span>
      <div className="testsms">
        {useKey
          ? <input value={key} onChange={(e) => setKey(e.target.value)} type={show ? "text" : "password"} placeholder="NextSMS API token" autoComplete="off" aria-label="NextSMS API key" />
          : <>
              <input value={u} onChange={(e) => setU(e.target.value)} placeholder="NextSMS username" autoComplete="off" aria-label="NextSMS username" />
              <input value={p} onChange={(e) => setP(e.target.value)} type={show ? "text" : "password"} placeholder="NextSMS password" autoComplete="new-password" aria-label="NextSMS password" />
            </>}
        <button type="button" className="btn sm" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
        <button className="btn sm primary" type="submit" disabled={busy || (useKey ? !key.trim() : !u.trim() || !p)}>Test & connect</button>
        {sms?.configured && <button type="button" className="btn sm" onClick={() => setOpen(false)}>Cancel</button>}
      </div>
      <span className="sub">Refused? Try the username shown in your NextSMS dashboard instead of your email, and ask NextSMS to enable API access on your account.</span>
    </form>
  );
}

/** Send a test SMS to your own phone to check the connection and a sender name. */
function TestSms({ busy, run, sender }: { busy: boolean; run: Run; sender?: string }) {
  const [phone, setPhone] = useState("");
  const [from, setFrom] = useState("");
  return (
    <div className="testsms">
      <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Your phone, e.g. 0713 123 105" aria-label="Phone for test SMS" />
      <input value={from} onChange={(e) => setFrom(e.target.value.slice(0, 15))} placeholder={`Sender (${sender || "SHEHENA"})`} aria-label="Sender name for test" style={{ width: 170 }} />
      <button className="btn sm" disabled={busy || phone.replace(/\D/g, "").length < 9} onClick={() => run(() => ownerTestSms(phone, from))}>Send test SMS</button>
    </div>
  );
}

/** Standard price per SMS, shown to every client in Settings > SMS. */
function SmsPricePanel({ settings, busy, run }: { settings: OwnerData["settings"]; busy: boolean; run: Run }) {
  const [v, setV] = useState(settings.sms_price != null ? String(settings.sms_price) : "");
  const price = Number(v) || 0;
  return (
    <form className="panel" noValidate onSubmit={(e) => { e.preventDefault(); run(() => saveSmsPrice(price)); }}>
      <h2>SMS price</h2>
      <p className="sub" style={{ marginTop: 4 }}>What clients pay you per SMS. They see this price and the bundle prices in Settings &gt; SMS. You can give a client a special price on their SMS card.</p>
      <div className="fields" style={{ marginTop: 8 }}>
        <label className="f">Price per SMS (TZS)<input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ""))} aria-label="Price per SMS" /></label>
      </div>
      {price > 0 && <div className="ledger" style={{ border: 0, marginTop: 8 }}><table className="small" style={{ minWidth: 0 }}>
        <thead><tr><th>Bundle</th>{SMS_PACKS.map((n) => <th key={n} className="r">{n.toLocaleString("en-US")}</th>)}</tr></thead>
        <tbody><tr><td>TZS</td>{SMS_PACKS.map((n) => <td key={n} className="r num">{tzs(Math.round(n * price))}</td>)}</tr></tbody>
      </table></div>}
      <div className="actions"><button className="btn sm primary" type="submit" disabled={busy || !(price > 0) || price === Number(settings.sms_price)}>Save SMS price</button></div>
    </form>
  );
}

// ---------------- sales team

const agentOwed = (data: OwnerData, id: number | string) => data.commissions.filter((c) => String(c.agent_id) === String(id) && c.payout_id == null).reduce((a, c) => a + c.amount, 0);

function SalesTeam({ data, rows, busy, run, open }: { data: OwnerData; rows: Row[]; busy: boolean; run: Run; open: (id: string) => void }) {
  const [adding, setAdding] = useState(false);
  const month = today().slice(0, 7);
  const owedAll = data.agents.reduce((a, x) => a + agentOwed(data, x.id), 0);
  return (
    <div className="panel" style={{ marginTop: 22 }}>
      <div className="ph" style={{ flexWrap: "wrap" }}>
        <div><h2>Sales team</h2><div className="sub">Each salesperson gets their own link. Clients they bring earn them a signing bonus and commission on payments. {owedAll > 0 && <b>Owed now: TZS {tzs(owedAll)}</b>}</div></div>
        <button className={`btn sm${adding ? "" : " primary"}`} onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add salesperson"}</button>
      </div>
      {adding && <AgentForm busy={busy} onSave={(v) => run(() => saveAgent(null, v), () => setAdding(false))} />}
      {data.agents.length ? (
        <div className="ledger" style={{ border: 0, marginTop: 8 }}><table className="small" style={{ minWidth: 0 }}>
          <thead><tr><th>Salesperson</th><th className="r">Demo requests</th><th className="r">Clients</th><th className="r">Paying</th><th className="r">Earned this month</th><th className="r">Owed</th></tr></thead>
          <tbody>{data.agents.map((a) => {
            const mine = rows.filter((r) => String(r.acc.agent_id) === String(a.id));
            const leads = data.leads.filter((l) => (l.source || "").toLowerCase() === a.ref_code).length;
            const month$ = data.commissions.filter((c) => String(c.agent_id) === String(a.id) && c.earned_on.startsWith(month)).reduce((s, c) => s + c.amount, 0);
            const owed = agentOwed(data, a.id);
            return (
              <tr key={a.id} className="row" tabIndex={0} onClick={() => open(String(a.id))} onKeyDown={(e) => e.key === "Enter" && open(String(a.id))}>
                <td><b>{a.name}</b>{!a.active && <span className="sub"> · inactive</span>}<div className="sub mono">?ref={a.ref_code}</div></td>
                <td className="r num">{leads}</td>
                <td className="r num">{mine.length}</td>
                <td className="r num">{mine.filter((r) => r.acc.status === "active").length}</td>
                <td className="r num">{tzs(month$)}</td>
                <td className="r num" style={owed > 0 ? { fontWeight: 700 } : undefined}>{tzs(owed)}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      ) : !adding && <p className="quiet">No salespeople yet. Add one to give them a link and track what they earn.</p>}
    </div>
  );
}

type AgentDraft = { name: string; phone: string; email: string; ref_code: string; signing_pct: string; setup_pct: string; commission_pct: string; commission_months: string; notes: string };
function AgentForm({ a, busy, onSave }: { a?: Agent; busy: boolean; onSave: (v: Parameters<typeof saveAgent>[1]) => void }) {
  const d = { ...AGENT_DEFAULTS, ...(a || {}) };
  const [f, setF] = useState<AgentDraft>({ name: a?.name || "", phone: a?.phone || "", email: a?.email || "", ref_code: a?.ref_code || "", signing_pct: String(d.signing_pct), setup_pct: String(d.setup_pct), commission_pct: String(d.commission_pct), commission_months: String(d.commission_months), notes: a?.notes || "" });
  const [touched, setTouched] = useState(!!a);
  const set = (k: keyof AgentDraft, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === "name" && !touched ? { ref_code: refSlug(v.split(" ")[0] || "") } : {}) }));
  return (
    <form noValidate className={a ? "" : "paybox"} onSubmit={(e) => { e.preventDefault(); onSave({ ...f, signing_pct: num(f.signing_pct), setup_pct: num(f.setup_pct), commission_pct: num(f.commission_pct), commission_months: num(f.commission_months) }); }}>
      <div className="fields four">
        <label className="f">Full name<input value={f.name} onChange={(e) => set("name", e.target.value)} aria-label="Salesperson name" /></label>
        <label className="f">Phone<input value={f.phone} onChange={(e) => set("phone", e.target.value)} inputMode="tel" /></label>
        <label className="f">Email <small>optional</small><input value={f.email} onChange={(e) => set("email", e.target.value)} /></label>
        <label className="f">Link code<input value={f.ref_code} onChange={(e) => { setTouched(true); set("ref_code", e.target.value); }} aria-label="Link code" /></label>
        <label className="f">Signing bonus <small>% of 1st month</small><input inputMode="numeric" value={f.signing_pct} onChange={(e) => set("signing_pct", e.target.value)} /></label>
        <label className="f">Setup fee share <small>%</small><input inputMode="numeric" value={f.setup_pct} onChange={(e) => set("setup_pct", e.target.value)} /></label>
        <label className="f">Commission <small>% of payments</small><input inputMode="numeric" value={f.commission_pct} onChange={(e) => set("commission_pct", e.target.value)} /></label>
        <label className="f">For <small>months after signing</small><input inputMode="numeric" value={f.commission_months} onChange={(e) => set("commission_months", e.target.value)} /></label>
        <label className="f full">Notes <small>agreement, allowance terms</small><textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
      </div>
      <div className="actions"><button className="btn sm primary" type="submit" disabled={busy}>{a ? "Save" : "Add salesperson"}</button></div>
      <p className="note">Rates apply to client payments recorded from now on; what was already earned doesn&apos;t change.</p>
    </form>
  );
}

function AgentSheet({ a, data, rows, busy, run, close }: { a: Agent; data: OwnerData; rows: Row[]; busy: boolean; run: Run; close: () => void }) {
  const [edit, setEdit] = useState(false);
  const [line, setLine] = useState({ kind: "allowance" as "allowance" | "adjustment", amount: "", note: "" });
  const [po, setPo] = useState({ method: PAY_METHODS[0], reference: "", paid_on: today() });
  const [copied, setCopied] = useState(false);
  const [undo, setUndo] = useState<string | number | null>(null);
  const link = `${data.siteUrl.replace(/\/$/, "")}/?ref=${a.ref_code}`;
  const mine = rows.filter((r) => String(r.acc.agent_id) === String(a.id));
  const lines = data.commissions.filter((c) => String(c.agent_id) === String(a.id));
  const open = lines.filter((c) => c.payout_id == null);
  const owed = open.reduce((s, c) => s + c.amount, 0);
  const payouts = data.payouts.filter((p) => String(p.agent_id) === String(a.id));
  const co = (id: string | null) => data.companies.find((c) => c.id === id)?.name || "";
  const forPdf = (L: Commission[]) => L.map((c) => ({ kind: KIND_LABEL[c.kind], amount: c.amount, note: c.note, earned_on: c.earned_on, company: co(c.company_id) }));
  return (
    <>
      <div className="sheet-h">
        <div><div className="lbl">Salesperson</div><h2>{a.name}</h2><div className="sub">{[a.phone, a.email].filter(Boolean).join(" · ")}{!a.active && " · inactive"}</div></div>
        <button className="btn sm" onClick={close}>Close</button>
      </div>

      <div className="card"><h3>Their link</h3>
        <div className="msg mono" style={{ fontSize: 13 }}>{link}</div>
        <div className="actions">
          <button className="btn sm primary" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* select manually */ } }}>{copied ? "Copied" : "Copy link"}</button>
          {a.phone && <a className="btn wa sm" href={`https://wa.me/${a.phone.replace(/\D/g, "").replace(/^0/, "255")}?text=${encodeURIComponent(`Habari ${a.name.split(" ")[0]}, hiki ndicho kiungo chako cha Shehena. Kitumie kwa wateja wote: ${link}`)}`} target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>}
        </div>
        <p className="note">The link opens the sign-in page. A company that registers after opening it is credited to them automatically.</p>
      </div>

      <div className="card"><h3>Owed now</h3>
        <div className="big" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><span className="sub">{open.length} line{open.length === 1 ? "" : "s"} not yet paid</span><b className="num" style={{ fontSize: 22 }}>TZS {tzs(owed)}</b></div>
        {open.map((c) => (
          <div className="lrow" key={c.id}>
            <div><b>{KIND_LABEL[c.kind]}</b>{co(c.company_id) && <> · {co(c.company_id)}</>}<div className="sub">{dayLabel(c.earned_on)}{c.note && ` · ${c.note}`}</div></div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span className="num">{tzs(c.amount)}</span>
              {c.payment_id == null && <button className="btn sm" disabled={busy} onClick={() => run(() => deleteAgentLine(c.id))} aria-label="Remove line">✕</button>}</div>
          </div>
        ))}
        <form noValidate className="paybox" onSubmit={(e) => { e.preventDefault(); run(() => addAgentLine(a.id, line.kind, num(line.amount), line.note), () => setLine({ ...line, amount: "", note: "" })); }}>
          <div className="fields">
            <label className="f">Add<select value={line.kind} onChange={(e) => setLine({ ...line, kind: e.target.value as "allowance" })}><option value="allowance">Allowance (transport, airtime)</option><option value="adjustment">Adjustment (+ or −)</option></select></label>
            <label className="f">Amount (TZS)<input inputMode="numeric" value={line.amount} onChange={(e) => setLine({ ...line, amount: e.target.value })} aria-label="Line amount" /></label>
            <label className="f full">Note<input value={line.note} onChange={(e) => setLine({ ...line, note: e.target.value })} placeholder="e.g. Transport, 4 field days" /></label>
          </div>
          <div className="actions"><button className="btn sm" type="submit" disabled={busy}>Add line</button></div>
        </form>
        {owed > 0 && (
          <form noValidate className="paybox" onSubmit={(e) => { e.preventDefault(); run(() => recordPayout(a.id, po)); }}>
            <div className="lbl" style={{ marginBottom: 8 }}>Pay {a.name.split(" ")[0]} TZS {tzs(owed)}</div>
            <div className="fields">
              <label className="f">Paid by<select value={po.method} onChange={(e) => setPo({ ...po, method: e.target.value })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</select></label>
              <label className="f">Date paid<input type="date" value={po.paid_on} onChange={(e) => setPo({ ...po, paid_on: e.target.value })} /></label>
              <label className="f full">Reference <small>optional</small><input value={po.reference} onChange={(e) => setPo({ ...po, reference: e.target.value })} aria-label="Payout reference" /></label>
            </div>
            <div className="actions">
              <button className="btn sm primary" type="submit" disabled={busy}>Record payout</button>
              <button className="btn sm" type="button" onClick={() => downloadAgentStatement(a, forPdf(open), null)}>Statement of what&apos;s owed</button>
            </div>
          </form>
        )}
      </div>

      {payouts.length > 0 && (
        <div className="card"><h3>Payouts</h3>
          {payouts.map((p) => (
            <div className="lrow" key={p.id} style={{ flexWrap: "wrap" }}>
              <div><b className="num">TZS {tzs(p.amount)}</b><div className="sub">{dayLabel(p.paid_on)}{p.method && ` · ${p.method}`}{p.reference && ` · ${p.reference}`}</div></div>
              {undo === p.id ? (
                <div className="confirm">Remove this payout? Its lines become owed again.
                  <button className="btn sm danger" disabled={busy} onClick={() => { setUndo(null); run(() => deletePayout(p.id)); }}>Remove</button>
                  <button className="btn sm" onClick={() => setUndo(null)}>Cancel</button></div>
              ) : (
                <div className="actions" style={{ margin: 0 }}>
                  <button className="btn sm" onClick={() => downloadAgentStatement(a, forPdf(lines.filter((c) => String(c.payout_id) === String(p.id))), p)}>Statement</button>
                  <button className="btn sm" onClick={() => setUndo(p.id)}>Remove</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="card"><h3>Clients · {mine.length}</h3>
        {mine.map((r) => {
          const earned = lines.filter((c) => c.company_id === r.id).reduce((s, c) => s + c.amount, 0);
          return (
            <div className="lrow" key={r.id}>
              <div><b>{r.name}</b> <StatusPill s={r.acc.status} /><div className="sub">since {dayLabel(r.acc.agent_since)} · {r.bill.plan} · TZS {tzs(r.bill.fee)}/mo</div></div>
              <span className="num sub">earned {tzs(earned)}</span>
            </div>
          );
        })}
        {!mine.length && <p className="sub">No clients yet. Set &quot;Brought in by&quot; on a client, or they&apos;re linked automatically when a company registers from their link.</p>}
      </div>

      <div className="card"><h3>Rates and details</h3>
        {edit ? <AgentForm a={a} busy={busy} onSave={(v) => run(() => saveAgent(a.id, { ...v, active: a.active }), () => setEdit(false))} /> : (
          <>
            <dl className="kv">
              <dt>Signing bonus</dt><dd>{a.signing_pct}% of the first month</dd>
              <dt>Setup fee share</dt><dd>{a.setup_pct}%</dd>
              <dt>Commission</dt><dd>{a.commission_pct}% of payments for {a.commission_months} months</dd>
              {a.notes && <><dt>Notes</dt><dd>{a.notes}</dd></>}
            </dl>
            <div className="actions">
              <button className="btn sm" onClick={() => setEdit(true)}>Edit</button>
              <button className="btn sm" disabled={busy} onClick={() => run(() => saveAgent(a.id, { ...a, active: !a.active }))}>{a.active ? "Mark inactive" : "Mark active"}</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
