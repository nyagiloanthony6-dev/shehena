"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { StoreProvider, useStore } from "./store";
import { Icon, Mark, Wordmark } from "./Icon";
import { ShipmentSheet, TripSheet } from "./sheets";
import Overview from "./views/Overview";
import Consignments from "./views/Consignments";
import Receive from "./views/Receive";
import Customers, { CustomerSheet } from "./views/Customers";
import Expenses, { ExpenseSheet } from "./views/Expenses";
import Loading from "./views/Loading";
import Arrivals from "./views/Arrivals";
import Reports from "./views/Reports";
import Bills, { AccountSheet } from "./views/Bills";
import Claims, { ClaimSheet } from "./views/Claims";
import { DeliveryPage } from "./views/Runners";
import Settings from "./views/Settings";
import { signOut } from "@/app/login/actions";
import { isAir, initials, officesOf, regShort, ROLES, SYSTEM, tzs, type Company, type Perm, type Profile } from "@/lib/domain";
import { dayLabel, type Subscription } from "@/lib/billing";

export type View = "home" | "list" | "customers" | "new" | "trips" | "arrivals" | "people" | "expenses" | "bills" | "claims" | "reports" | "set";
const TABS: [View, string, Perm | null, string][] = [
  ["home", "Overview", null, "Home"],
  ["list", "Consignments", null, "Cargo"],
  ["customers", "Customers", null, "Customers"],
  ["new", "Receive goods", "receive", "Receive"],
  ["trips", "Loading bay", null, "Loading"],
  ["arrivals", "Arrivals", null, "Arrivals"],
  ["people", "Delivery people", null, "Delivery"],
  ["expenses", "Expenses", "expenses", "Expenses"],
  ["bills", "Monthly bills", "money", "Bills"],
  ["claims", "Claims", "money", "Claims"],
  ["reports", "Reports", "reports", "Reports"],
  ["set", "Settings", "settings", "Settings"],
];

interface Ui {
  view: View;
  go: (v: View) => void;
  openShip: (id: string) => void;
  openTrip: (id: string) => void;
  openAccount: (id: string) => void;
  openClaim: (id: string) => void;
  /** Customer card, by phone number. */
  openCustomer: (phone: string) => void;
  openExpense: (id: string) => void;
  /** Start a claim for a consignment (lost / damaged / broken goods). */
  reportClaim: (shipmentId: string | null) => void;
  claimFor: string | null;
  close: () => void;
  listPay: "" | "paid" | "unpaid" | "bill" | "noprice";
  setListPay: (p: "" | "paid" | "unpaid" | "bill" | "noprice") => void;
  tripFormOpen: boolean;
  setTripFormOpen: (b: boolean) => void;
  /** Trip whose found (unrecorded) goods are being keyed in on the Receive screen. */
  foundTrip: string | null;
  recordFound: (tripId: string | null) => void;
  /** Saved consignment being corrected on the Receive screen. */
  editId: string | null;
  editShip: (id: string | null) => void;
}
/** On phones the bottom bar holds the daily screens; the rest are under "More". */
const MOBILE_MAIN: View[] = ["home", "list", "new", "trips", "arrivals"];
const UiCtx = createContext<Ui | null>(null);
export const useUi = () => {
  const u = useContext(UiCtx);
  if (!u) throw new Error("useUi outside CargoApp");
  return u;
};

export default function CargoApp({ me, initialCompany, isOwner = false, announcement = "", status = "active", subscription = null }: {
  me: Profile; initialCompany: Company; isOwner?: boolean; announcement?: string; status?: string; subscription?: Subscription | null;
}) {
  return <StoreProvider me={me} initialCompany={initialCompany}><Shell isOwner={isOwner} announcement={announcement} status={status} sub={subscription} /></StoreProvider>;
}

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
/** Reminder for the Admin and CEO: trial ending, renewal coming up, or overdue. */
function SubscriptionNotice({ sub, onDetails }: { sub: Subscription; onDetails?: () => void }) {
  const pay = sub.instructions ? <> <b>How to pay:</b> {sub.instructions}</> : <> Contact Serengeti Labs to pay.</>;
  const fee = <>TZS {tzs(sub.fee)} a month ({sub.working || sub.plan})</>;
  const more = onDetails ? <button className="btn sm" onClick={onDetails}>Details</button> : null;
  const left = sub.days_left ?? 0;
  if (sub.status === "overdue") return (
    <div className="notice warn" role="status"><span><b>Your Shehena subscription is overdue</b>{sub.due ? ` since ${dayLabel(sub.due)}` : ""}. Pay {fee} to keep access{sub.suspend_on ? <> — access pauses on <b>{dayLabel(sub.suspend_on)}</b></> : null}.{pay}</span>{more}</div>
  );
  if (sub.status === "trial" && sub.due) return (
    <div className="notice" role="status"><span><b>Free trial: {left > 0 ? `${days(left)} left` : "last day today"}</b> (ends {dayLabel(sub.due)}). After that Shehena is {fee}.{pay}</span>{more}</div>
  );
  if (sub.status === "active" && sub.due && left <= 5) return (
    <div className="notice" role="status"><span><b>Your subscription {left > 0 ? `renews in ${days(left)}` : "ends today"}</b> (paid to {dayLabel(sub.due)}). {fee}.{pay}</span>{more}</div>
  );
  return null;
}

function Shell({ isOwner, announcement, status, sub }: { isOwner: boolean; announcement: string; status: string; sub: Subscription | null }) {
  const st = useStore();
  const [view, setView] = useState<View>("home");
  const [sheet, setSheet] = useState<{ type: "ship" | "trip" | "account" | "claim" | "customer" | "expense"; id: string } | null>(null);
  const [listPay, setListPay] = useState<"" | "paid" | "unpaid" | "bill" | "noprice">("");
  const [tripFormOpen, setTripFormOpen] = useState(false);
  const [foundTrip, setFoundTrip] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"company" | "subscription">("company");
  const [claimFor, setClaimFor] = useState<string | null>(null);
  const [hiddenNote, setHiddenNote] = useState("");
  useEffect(() => { try { setHiddenNote(localStorage.getItem("shehena.note") || ""); } catch { /* private mode */ } }, []);
  const hideNote = () => { setHiddenNote(announcement); try { localStorage.setItem("shehena.note", announcement); } catch { /* private mode */ } };

  const allowed = useCallback((v: View) => {
    const t = TABS.find((x) => x[0] === v);
    return !!t && (!t[2] || st.can(t[2]));
  }, [st]);

  const go = useCallback((v: View) => {
    const next = allowed(v) ? v : "home";
    if (next !== "new") { setFoundTrip(null); setEditId(null); }
    if (next !== "claims") setClaimFor(null);
    if (next !== "set") setSettingsTab("company");
    setSheet(null);
    setView(next);
    if (window.location.hash !== "#" + next) window.history.pushState(null, "", "#" + next);
    window.scrollTo(0, 0);
  }, [allowed]);

  // Back/forward buttons and deep links (#trips, #reports …)
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as View;
      setView(allowed(h) ? h : "home");
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [allowed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSheet(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    document.title = st.company.name ? `${st.company.name} · ${SYSTEM}` : "Shehena Cargo";
  }, [st.company.name]);

  const ui: Ui = {
    view, go,
    openShip: (id) => setSheet({ type: "ship", id }),
    openTrip: (id) => setSheet({ type: "trip", id }),
    openAccount: (id) => setSheet({ type: "account", id }),
    openClaim: (id) => setSheet({ type: "claim", id }),
    openCustomer: (phone) => setSheet({ type: "customer", id: phone }),
    openExpense: (id) => setSheet({ type: "expense", id }),
    reportClaim: (id) => { setClaimFor(id); if (id) go("claims"); },
    claimFor,
    close: () => setSheet(null),
    listPay, setListPay, tripFormOpen, setTripFormOpen,
    foundTrip,
    recordFound: (tripId) => { setFoundTrip(tripId); setEditId(null); if (tripId) go("new"); },
    editId,
    editShip: (id) => { setEditId(id); setFoundTrip(null); if (id) go("new"); },
  };
  const loadingN = st.trips.filter((t) => t.status === "loading").length;
  const roadN = st.trips.filter((t) => t.status === "departed").length;
  const air = isAir(st.company);
  // Air cargo companies see "Flights" where road companies see "Loading bay".
  // Optional features: Delivery people only for companies that switched it on in Settings.
  const items = TABS.filter(([k, , need]) => (!need || st.can(need)) && (k !== "people" || (st.delivery && (st.can("pay") || st.can("reports"))))).map(([k, l, need, m]) => (k === "trips" && air ? [k, "Flights", need, "Flights"] : [k, l, need, m]) as typeof TABS[number]);
  const navBtn = (k: View, label: string) => (
    <button key={k} onClick={() => { setEditId(null); setFoundTrip(null); go(k); }} aria-current={view === k ? "page" : undefined}>
      <Icon name={k} /><span>{label}</span>{k === "trips" && loadingN > 0 && <span className="nbadge">{loadingN}</span>}{k === "arrivals" && roadN > 0 && <span className="nbadge">{roadN}</span>}
    </button>
  );
  const noOffices = "offices" in st.company && officesOf(st.company).length < 2;
  const needsSetup = st.can("settings") && (!st.company.phone || !st.company.branch || noOffices);

  return (
    <UiCtx.Provider value={ui}>
      <div className="shell">
        <aside className="side">
          <div className="side-brand">
            <div className="brandrow"><Mark /><Wordmark /></div>
            <div className="co">{st.company.name}</div>
            <div className="br">{st.company.branch}</div>
          </div>
          <nav className="side-nav" aria-label="Main">{items.map(([k, l]) => navBtn(k, l))}</nav>
          {isOwner && <a className="side-owner" href="/owner">Owner console →</a>}
          <div className="side-user">
            <div className="avatar">{initials(st.me.full_name)}</div>
            <div style={{ minWidth: 0 }}><div className="nm">{st.me.full_name}</div><span className="role">{ROLES[st.me.role]}{st.me.role === "agent" && st.me.station ? ` · ${regShort(st.me.station)}` : ""}</span></div>
            <form action={signOut} onSubmit={() => { try { indexedDB.deleteDatabase("shehena-cache"); } catch {} }} style={{ marginLeft: "auto" }}><button className="iconbtn" type="submit" title="Sign out" aria-label="Sign out"><Icon name="logout" /></button></form>
          </div>
          <div className="credit">Developed by <b>Serengeti Labs</b></div>
        </aside>
        <div style={{ minWidth: 0 }}>
          <header className="mtop">
            <div className="brandrow" style={{ minWidth: 0 }}><Mark /><div style={{ minWidth: 0 }}><div className="mco">{st.company.name}</div><div className="sub">{st.company.branch}</div></div></div>
            <div className="mtop-r">
              <span className="role">{ROLES[st.me.role]}{st.me.role === "agent" && st.me.station ? ` · ${regShort(st.me.station)}` : ""}</span>
              {isOwner && <a className="mtop-owner" href="/owner" title="Owner console">Owner</a>}
              {st.can("settings") && <button className="iconbtn" onClick={() => go("set")} title="Settings" aria-label="Settings"><Icon name="set" /></button>}
              <form action={signOut} onSubmit={() => { try { indexedDB.deleteDatabase("shehena-cache"); } catch {} }}><button className="iconbtn" type="submit" title="Sign out" aria-label="Sign out"><Icon name="logout" /></button></form>
            </div>
          </header>
          <main className="wrap">
            {announcement && hiddenNote !== announcement && (
              <div className="notice" role="status"><span><b>Serengeti Labs:</b> {announcement}</span><button className="btn sm" onClick={hideNote}>Dismiss</button></div>
            )}
            {sub ? (view !== "set" && <SubscriptionNotice sub={sub} onDetails={st.can("settings") ? () => { setSettingsTab("subscription"); go("set"); } : undefined} />) : (
              <>
                {status === "overdue" && (st.me.role === "admin" || st.me.role === "ceo") && (
                  <div className="notice warn" role="status"><span><b>Your Shehena subscription is overdue.</b> Please pay Serengeti Labs to avoid interruption.</span></div>
                )}
                {status === "trial" && (st.me.role === "admin" || st.me.role === "ceo") && (
                  <div className="notice" role="status"><span><b>You&apos;re on a free trial of Shehena.</b> Contact Serengeti Labs to activate your account.</span></div>
                )}
              </>
            )}
            {needsSetup && view !== "set" && (
              <div className="banner" style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", background: "var(--accent-soft)", color: "var(--fg)" }}>
                <span><b>Finish your company details.</b> {!st.company.phone || !st.company.branch ? "Add your branch and office phone. They appear on receipts and customer messages. " : ""}{noOffices ? "Add the towns you deliver to under Offices and routes." : ""}</span>
                <button className="btn sm primary" onClick={() => go("set")}>Open settings</button>
              </div>
            )}
            {!st.ready ? <div className="loading-screen" style={{ minHeight: 300 }}><span className="spin" aria-hidden /> Loading your records…</div> : (
              <>
                {!st.loadingMore && st.loadError && <div className="loading-more warn" role="status"><span>Some older records didn&apos;t load ({st.shipments.length.toLocaleString("en-US")} shown). Recent work is fine.</span><button className="btn sm" onClick={() => st.reload()}>Try again</button></div>}
                {st.loadingMore && <div className="loading-more" role="status"><span className="spin" aria-hidden /> Loading older records ({st.shipments.length.toLocaleString("en-US")} so far). Recent work is ready to use.</div>}
                {view === "home" && <Overview />}
                {view === "list" && <Consignments />}
                {view === "customers" && <Customers />}
                {view === "expenses" && <Expenses />}
                {view === "new" && <Receive key={editId || "new"} />}
                {view === "trips" && <Loading />}
                {view === "arrivals" && <Arrivals />}
                {view === "bills" && <Bills />}
                {view === "claims" && <Claims />}
                {view === "people" && <DeliveryPage />}
                {view === "reports" && <Reports />}
                {view === "set" && <Settings sub={sub} initialTab={settingsTab} key={settingsTab} />}
              </>
            )}
            <div className="mcredit">{SYSTEM} · Developed by <b>Serengeti Labs</b></div>
          </main>
        </div>
        <nav className="bottomnav" aria-label="Main">
          {items.filter(([k]) => MOBILE_MAIN.includes(k)).map(([k, , , short]) => navBtn(k, short))}
          {items.some(([k]) => !MOBILE_MAIN.includes(k)) && <button onClick={() => setMore(true)} aria-current={!MOBILE_MAIN.includes(view) ? "page" : undefined} aria-label="More"><Icon name="more" /><span>More</span></button>}
        </nav>
        {more && (
          <>
            <div className="scrim" onClick={() => setMore(false)} />
            <div className="moresheet" role="dialog" aria-label="More">
              {items.filter(([k]) => !MOBILE_MAIN.includes(k)).map(([k, l]) => (
                <button key={k} onClick={() => { setMore(false); go(k); }} aria-current={view === k ? "page" : undefined}><Icon name={k} /><span>{l}</span></button>
              ))}
            </div>
          </>
        )}
      </div>
      {sheet && (
        <>
          <div className="scrim" onClick={() => setSheet(null)} />
          <aside className="sheet" aria-label="Details">
            {sheet.type === "ship" ? <ShipmentSheet id={sheet.id} /> : sheet.type === "trip" ? <TripSheet id={sheet.id} />
              : sheet.type === "account" ? <AccountSheet id={sheet.id} /> : sheet.type === "customer" ? <CustomerSheet phone={sheet.id} /> : sheet.type === "expense" ? <ExpenseSheet id={sheet.id} /> : <ClaimSheet id={sheet.id} />}
          </aside>
        </>
      )}
    </UiCtx.Provider>
  );
}
