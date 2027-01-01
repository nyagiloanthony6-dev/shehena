"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
type Change = RealtimePostgresChangesPayload<Record<string, unknown>>;
import { can as canRole, type BillAccount, type BillPayment, type Claim, type ClaimPayment, type ShipPayment, type Runner, hasFeature, intlPhone, type Customer, type Expense, type Company, type Perm, type Profile, type Shipment, type Trip, type Vehicle } from "@/lib/domain";

type Row = { id: string };
type Table = "shipments" | "trips" | "vehicles" | "bill_accounts" | "bill_payments" | "claims" | "claim_payments" | "shipment_payments" | "runners" | "customers" | "expenses";
/** Tables added by migration 0008; if it hasn't been run yet they just stay empty. */
const EXTRA: Table[] = ["bill_accounts", "bill_payments", "claims", "claim_payments"];

interface Store {
  me: Profile;
  company: Company;
  shipments: Shipment[];
  trips: Trip[];
  vehicles: Vehicle[];
  accounts: BillAccount[];
  billPayments: BillPayment[];
  claims: Claim[];
  claimPayments: ClaimPayment[];
  /** every payment towards consignments (part or full) */
  shipPayments: ShipPayment[];
  /** false until migration 0017 (part payments) has been run */
  hasPart: boolean;
  /** false until migration 0019 (delivery people) has been run */
  hasRunners: boolean;
  /** the company's delivery people (migration 0020) */
  runners: Runner[];
  /** saved customers (migration 0025): name, phone, registration date, notes */
  customers: Customer[];
  /** false until migration 0025 (customers) has been run */
  hasCustomers: boolean;
  /** Save a customer's name / notes (creates the customer if the phone is new). */
  saveCustomer: (phone: string, values: { name?: string; notes?: string }) => Promise<boolean>;
  /** money spent on trips and by offices (migration 0026) */
  expenses: Expense[];
  /** false until migration 0026 (expenses) has been run */
  hasExpenses: boolean;
  /** delivery people switched on for this company (and the database is ready) */
  delivery: boolean;
  /** Take a payment (part or full) for a consignment; completes it when the balance reaches 0. */
  takePayment: (s: Shipment, amount: number, method: string, extra?: Partial<Shipment>) => Promise<boolean>;
  /** Only record a payment line (the consignment was already saved as paid / part paid). */
  logPayment: (s: Shipment, amount: number, method: string) => Promise<void>;
  /** false until migration 0008 has been run in Supabase */
  hasExtras: boolean;
  /** false until migration 0009 (delivery notes, rental trucks) has been run */
  hasV9: boolean;
  staff: Profile[];
  ready: boolean;
  /** older records are still arriving in the background */
  loadingMore: boolean;
  /** why some records didn't load (empty when all is well) */
  loadError: string;
  /** load everything again */
  reload: () => Promise<void>;
  can: (p: Perm) => boolean;
  toast: (msg: string, error?: boolean) => void;
  insert: <T extends Row>(table: Table, row: Partial<T>) => Promise<T | null>;
  patch: <T extends Row>(table: Table, id: string, values: Partial<T>) => Promise<boolean>;
  patchMany: (table: Table, ids: string[], values: Partial<Shipment>) => Promise<boolean>;
  remove: (table: Table, id: string) => Promise<boolean>;
  patchCompany: (values: Partial<Company>) => Promise<boolean>;
  reloadStaff: () => Promise<void>;
  tripById: (id?: string | null) => Trip | undefined;
  shipById: (id?: string | null) => Shipment | undefined;
  tripShips: (t: Trip) => Shipment[];
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside provider");
  return s;
};

const byNewest = (k: string) => (a: Record<string, unknown>, b: Record<string, unknown>) =>
  String(b[k] || "").localeCompare(String(a[k] || ""));
const SORT: Record<Table, string> = {
  shipments: "received_at", trips: "created_at", vehicles: "plate",
  bill_accounts: "name", bill_payments: "paid_on", claims: "created_at", claim_payments: "paid_on", shipment_payments: "paid_at", runners: "name", customers: "created_at", expenses: "spent_on",
};
const ASC = new Set<Table>(["vehicles", "bill_accounts"]);

function upsert<T extends Row>(list: T[], row: T, table: Table): T[] {
  const i = list.findIndex((x) => x.id === row.id);
  const next = i >= 0 ? list.map((x) => (x.id === row.id ? row : x)) : [row, ...list];
  if (ASC.has(table)) return next.sort((a, b) => String((a as unknown as Record<string, unknown>)[SORT[table]]).localeCompare(String((b as unknown as Record<string, unknown>)[SORT[table]])));
  return i >= 0 ? next : (next as unknown as Record<string, unknown>[]).sort(byNewest(SORT[table])) as unknown as T[];
}

export function StoreProvider({ me: initialMe, initialCompany, children }: { me: Profile; initialCompany: Company; children: React.ReactNode }) {
  const sb = useMemo(() => supabaseBrowser(), []);
  const [me, setMe] = useState(initialMe);
  const [company, setCompany] = useState(initialCompany);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [accounts, setAccounts] = useState<BillAccount[]>([]);
  const [billPayments, setBillPayments] = useState<BillPayment[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [claimPayments, setClaimPayments] = useState<ClaimPayment[]>([]);
  const [shipPayments, setShipPayments] = useState<ShipPayment[]>([]);
  const [hasPart, setHasPart] = useState(false);
  const [hasRunners, setHasRunners] = useState(false);
  const [runners, setRunners] = useState<Runner[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [hasCustomers, setHasCustomers] = useState(false);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [hasExpenses, setHasExpenses] = useState(false);
  const [hasRunnerList, setHasRunnerList] = useState(false);
  const [hasExtras, setHasExtras] = useState(false);
  const [hasV9, setHasV9] = useState(false);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [ready, setReady] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [toasts, setToasts] = useState<{ id: number; m: string; e?: boolean }[]>([]);
  const toastId = useRef(0);

  // Messages stack, so "Saved" and "SMS sent" can both be read.
  const toast = useCallback((m: string, e?: boolean) => {
    const id = ++toastId.current;
    setToasts((L) => [...L.filter((t) => t.m !== m).slice(-2), { id, m, e }]);
    setTimeout(() => setToasts((L) => L.filter((t) => t.id !== id)), e ? 6000 : 4000);
  }, []);

  const setters = useMemo(() => ({
    shipments: setShipments as React.Dispatch<React.SetStateAction<Row[]>>,
    trips: setTrips as React.Dispatch<React.SetStateAction<Row[]>>,
    vehicles: setVehicles as React.Dispatch<React.SetStateAction<Row[]>>,
    bill_accounts: setAccounts as React.Dispatch<React.SetStateAction<Row[]>>,
    bill_payments: setBillPayments as React.Dispatch<React.SetStateAction<Row[]>>,
    claims: setClaims as React.Dispatch<React.SetStateAction<Row[]>>,
    claim_payments: setClaimPayments as React.Dispatch<React.SetStateAction<Row[]>>,
    shipment_payments: setShipPayments as React.Dispatch<React.SetStateAction<Row[]>>,
    runners: setRunners as React.Dispatch<React.SetStateAction<Row[]>>,
    customers: setCustomers as React.Dispatch<React.SetStateAction<Row[]>>,
    expenses: setExpenses as React.Dispatch<React.SetStateAction<Row[]>>,
  }), []);

  /**
   * Every row of a table, newest first. Supabase returns at most 1,000 rows per request.
   * The first page comes back on its own (so the screen can show the newest records at once);
   * the rest are fetched several pages at a time, and onPage is told each time more arrive.
   */
  const fetchAll = useCallback(async (table: string, col: string, asc = false, onPage?: (rows: Record<string, unknown>[], done: boolean) => void, since?: string) => {
    const q1 = (from: number, to: number, count = false) => {
      let x = sb.from(table).select("*", count ? { count: "exact" } : undefined);
      if (since) x = x.gt("updated_at", since);
      return x.order(col, { ascending: asc }).order("id", { ascending: true }).range(from, to);
    };
    // A page that fails (weak signal, busy server) is asked for again, up to 3 times, before giving up.
    const q = async (from: number, to: number, count = false) => {
      let r = await q1(from, to, count);
      for (let k = 1; r.error && k <= 3; k++) { await new Promise((ok) => setTimeout(ok, 700 * k)); r = await q1(from, to, count); }
      if (r.error) console.warn(`[Shehena] ${table} rows ${from}-${to}:`, r.error.message || r.error);
      return r;
    };
    const PAGE = 1000;
    const r0 = await q(0, PAGE - 1, true);
    if (r0.error) { onPage?.([], true); return { data: null, error: r0.error }; }
    let rows = (r0.data || []) as Record<string, unknown>[];
    const size = rows.length, total = typeof r0.count === "number" ? r0.count : null;
    if (!size || size < PAGE && total === null || (total !== null && size >= total)) { onPage?.(rows, true); return { data: rows, error: null }; }
    onPage?.(rows, false);
    if (total !== null) {
      // Known size: fetch the remaining pages 2 at a time (more can overload the database).
      const offsets: number[] = [];
      for (let o = size; o < total; o += size) offsets.push(o);
      for (let i = 0; i < offsets.length; i += 2) {
        const part = await Promise.all(offsets.slice(i, i + 2).map((o) => q(o, o + size - 1)));
        const bad = part.find((x) => x.error);
        if (bad) { onPage?.(rows, true); return { data: rows, error: bad.error }; }
        rows = rows.concat(...part.map((x) => (x.data || []) as Record<string, unknown>[]));
        onPage?.(rows, i + 2 >= offsets.length);
      }
    } else {
      for (;;) {
        const r = await q(rows.length, rows.length + size - 1);
        if (r.error) { onPage?.(rows, true); return { data: rows, error: r.error }; }
        const got = (r.data || []) as Record<string, unknown>[];
        rows = rows.concat(got);
        const done = got.length < size;
        onPage?.(rows, done);
        if (done) break;
      }
    }
    // A record added while loading can appear twice; keep one.
    const seen = new Set<unknown>(); rows = rows.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
    return { data: rows, error: null };
  }, [sb]);

  const cacheKey = `v1:${initialCompany.id}:${me.id}`;
  const firstLoad = useRef(true);
  const loadAll = useCallback(async () => {
    const num = (r: Record<string, unknown>) => ({ ...r, ...(["amount", "goods_value", "compensation"].reduce((o, k) => (k in r ? { ...o, [k]: Number(r[k]) } : o), {})) });
    const money = (rows: Record<string, unknown>[]) => rows.map((r) => ({ ...r, amount: Number(r.amount) }));
    type Rows = Record<string, unknown>[];
    type Snap = { mark?: string | null; shipments?: Rows; trips?: Rows; vehicles?: Rows; staff?: Rows; company?: Record<string, unknown>; shipPayments?: Rows; customers?: Rows; expenses?: Rows; runners?: Rows; extra?: Record<string, Rows>; flags?: Record<string, boolean> };
    const snap: Snap = { extra: {}, flags: {} };
    const { cacheGet, cacheSet } = await import("@/lib/cache");

    // 1. This device's copy: show it at once.
    const cached = firstLoad.current ? await cacheGet<Snap>(cacheKey) : undefined;
    firstLoad.current = false;
    if (cached?.shipments && cached.trips) {
      setShipments(cached.shipments as unknown as Shipment[]); setTrips(cached.trips as unknown as Trip[]);
      if (cached.vehicles) setVehicles(cached.vehicles as unknown as Vehicle[]);
      if (cached.staff) setStaff(cached.staff as unknown as Profile[]);
      if (cached.shipPayments) setShipPayments(cached.shipPayments as unknown as ShipPayment[]);
      if (cached.customers) setCustomers(cached.customers as unknown as Customer[]);
      if (cached.expenses) setExpenses(cached.expenses as unknown as Expense[]);
      if (cached.runners) setRunners(cached.runners as unknown as Runner[]);
      EXTRA.forEach((tb) => { if (cached.extra?.[tb]) setters[tb](cached.extra[tb] as unknown as Row[]); });
      const f = cached.flags || {};
      if (f.extras !== undefined) setHasExtras(f.extras); if (f.v9 !== undefined) setHasV9(f.v9); if (f.part !== undefined) setHasPart(f.part);
      if (f.runners !== undefined) setHasRunners(f.runners); if (f.runnerList !== undefined) setHasRunnerList(f.runnerList);
      if (f.customers !== undefined) setHasCustomers(f.customers); if (f.expenses !== undefined) setHasExpenses(f.expenses);
      setReady(true);
    }
    setLoadingMore(true);

    // 2. Only what changed since last time (after update 0038), else everything.
    const canDelta = !!cached?.mark && !(await sb.from("shipments").select("updated_at").limit(1)).error;
    const since = canDelta ? new Date(new Date(cached!.mark!).getTime() - 60e3).toISOString() : undefined;
    const merge = (old: Rows, changed: Rows, gone: Set<unknown>, col: string) => {
      const m = new Map(old.map((x) => [x.id, x]));
      for (const x of changed) m.set(x.id, x);
      for (const id of gone) m.delete(id);
      return [...m.values()].sort(byNewest(col) as (a: Record<string, unknown>, b: Record<string, unknown>) => number);
    };
    let gone = new Set<unknown>();
    if (canDelta) {
      const { data: del } = await sb.from("deleted_rows").select("row_id").gt("at", since!);
      gone = new Set((del || []).map((d: { row_id: string }) => d.row_id));
    }
    let sFirst = !!cached, tFirst = !!cached;
    const shown = () => { if (sFirst && tFirst) setReady(true); };
    const [s, t, v, p, c] = await Promise.all([
      fetchAll("shipments", "received_at", false, (rows, done) => { if (!canDelta && (rows.length || done)) { setShipments(rows as unknown as Shipment[]); sFirst = true; shown(); } }, since),
      fetchAll("trips", "created_at", false, (rows, done) => { if (!canDelta && (rows.length || done)) { setTrips(rows as unknown as Trip[]); tFirst = true; shown(); } }, since),
      sb.from("vehicles").select("*").order("plate"),
      sb.from("profiles").select("*").order("created_at"),
      sb.from("companies").select("*").eq("id", initialCompany.id).single(),
      Promise.all(EXTRA.map((tb) => fetchAll(tb, SORT[tb], ASC.has(tb)))).then((extra) => {
        EXTRA.forEach((tb, i) => { const rows = ((extra[i].data || []) as Rows).map(num); snap.extra![tb] = rows; setters[tb](rows as unknown as Row[]); });
        setHasExtras(!extra[0].error); snap.flags!.extras = !extra[0].error;
      }),
      sb.from("trips").select("rent_cost").limit(1).then((x: { error: unknown }) => { setHasV9(!x.error); snap.flags!.v9 = !x.error; }),
      fetchAll("shipment_payments", "paid_at").then((sp) => { setHasPart(!sp.error); snap.flags!.part = !sp.error; const rows = money(sp.data || []); snap.shipPayments = rows; setShipPayments(rows as unknown as ShipPayment[]); }),
      sb.from("shipments").select("runner_name").limit(1).then((x: { error: unknown }) => { setHasRunners(!x.error); snap.flags!.runners = !x.error; }),
      sb.from("runners").select("*").order("name").then((rl: { error: unknown; data: unknown[] | null }) => { setHasRunnerList(!rl.error); snap.flags!.runnerList = !rl.error; snap.runners = (rl.data || []) as Rows; setRunners((rl.data || []) as Runner[]); }),
      fetchAll("customers", "created_at").then((cu) => { setHasCustomers(!cu.error); snap.flags!.customers = !cu.error; if (!cu.error && cu.data) { snap.customers = cu.data; setCustomers(cu.data as unknown as Customer[]); } }),
      fetchAll("expenses", "spent_on").then((ex) => { setHasExpenses(!ex.error); snap.flags!.expenses = !ex.error; if (!ex.error && ex.data) { const rows = money(ex.data); snap.expenses = rows; setExpenses(rows as unknown as Expense[]); } }),
    ]);
    // Recent work is already on screen; only say so if older records are missing, with a way to try again.
    setLoadError(s.error || t.error || v.error ? String((s.error || t.error || v.error as { message?: string })?.message || "connection") : "");
    let ships = s.data as Rows | null, trs = t.data as Rows | null;
    if (canDelta) {
      if (!s.error && ships) ships = merge(cached!.shipments!, ships, gone, "received_at");
      if (!t.error && trs) trs = merge(cached!.trips!, trs, gone, "created_at");
    }
    // Keep what is on screen if a reload fails (weak signal), instead of emptying the lists.
    if (!s.error && ships) setShipments(ships as unknown as Shipment[]);
    if (!t.error && trs) setTrips(trs as unknown as Trip[]);
    if (!v.error && v.data) setVehicles(v.data as Vehicle[]);
    if (!p.error && p.data) setStaff(p.data as Profile[]);
    if (c.data) setCompany(c.data as Company);
    setReady(true);
    setLoadingMore(false);
    // 3. Save this device's copy for next time (only a complete, error-free load).
    if (!s.error && !t.error && ships && trs) {
      const newest = (rows: Rows) => rows.reduce((m, x) => (String(x.updated_at || "") > m ? String(x.updated_at || "") : m), "");
      const mark = [newest(ships), newest(trs)].sort().pop() || null;
      cacheSet(cacheKey, { ...snap, mark: mark || null, shipments: ships, trips: trs, vehicles: v.data || cached?.vehicles, staff: p.data || cached?.staff, company: c.data || undefined });
    }
  }, [sb, initialCompany.id, setters, fetchAll, cacheKey]);

  const reloadStaff = useCallback(async () => {
    const { data } = await sb.from("profiles").select("*").order("created_at");
    if (data) {
      setStaff(data as Profile[]);
      const mine = (data as Profile[]).find((x) => x.id === me.id);
      if (mine) setMe(mine);
    }
  }, [sb, me.id]);

  // Initial load + live updates from colleagues.
  useEffect(() => {
    loadAll();
    const filter = `company_id=eq.${initialCompany.id}`;
    const ch = sb.channel(`company-${initialCompany.id}`);
    (["shipments", "trips", "vehicles", "shipment_payments", "runners", "customers", "expenses", ...EXTRA] as Table[]).forEach((table) => {
      ch.on("postgres_changes", { event: "*", schema: "public", table, filter }, (p: Change) => {
        const set = setters[table];
        if (p.eventType === "DELETE") set((l) => l.filter((x) => x.id !== (p.old as unknown as Row).id));
        else set((l) => upsert(l, (table === "expenses" ? { ...p.new, amount: Number((p.new as { amount: unknown }).amount) } : p.new) as unknown as Row, table));
      });
    });
    ch.on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter }, () => { reloadStaff(); });
    ch.on("postgres_changes", { event: "UPDATE", schema: "public", table: "companies", filter: `id=eq.${initialCompany.id}` },
      (p: Change) => setCompany(p.new as unknown as Company));
    ch.subscribe();
    return () => { sb.removeChannel(ch); };
  }, [sb, initialCompany.id, loadAll, reloadStaff, setters]);

  // A disabled account is signed out the moment the Admin disables it.
  useEffect(() => {
    if (!me.active) { sb.auth.signOut().finally(() => { window.location.href = "/login"; }); }
  }, [me.active, sb]);

  const fail = useCallback((msg?: string) => {
    toast(msg && !/JSON|fetch/i.test(msg) ? msg : "Could not save. Check your connection and try again.", true);
    loadAll();
  }, [toast, loadAll]);

  const insert = useCallback(async <T extends Row>(table: Table, row: Partial<T>) => {
    const { data, error } = await sb.from(table).insert({ ...row, company_id: company.id }).select().single();
    if (error) { fail(error.message); return null; }
    setters[table]((l) => upsert(l, data as Row, table));
    return data as T;
  }, [sb, company.id, setters, fail]);

  const patch = useCallback(async <T extends Row>(table: Table, id: string, values: Partial<T>) => {
    setters[table]((l) => l.map((x) => (x.id === id ? { ...x, ...values } : x)));
    const { data, error } = await sb.from(table).update(values).eq("id", id).select().single();
    if (error) { fail(error.message); return false; }
    setters[table]((l) => upsert(l, data as Row, table));
    return true;
  }, [sb, setters, fail]);

  const patchMany = useCallback(async (table: Table, ids: string[], values: Partial<Shipment>) => {
    if (!ids.length) return true;
    setters[table]((l) => l.map((x) => (ids.includes(x.id) ? { ...x, ...values } : x)));
    const { error } = await sb.from(table).update(values).in("id", ids);
    if (error) { fail(error.message); return false; }
    return true;
  }, [sb, setters, fail]);

  const remove = useCallback(async (table: Table, id: string) => {
    setters[table]((l) => l.filter((x) => x.id !== id));
    const { error } = await sb.from(table).delete().eq("id", id);
    if (error) { fail(error.message); return false; }
    return true;
  }, [sb, setters, fail]);

  const logPayment = useCallback(async (s: Shipment, amount: number, method: string, at = new Date().toISOString()) => {
    if (!hasPart || !(amount > 0)) return;
    // Where the money was taken: the branch's office, or the origin before the goods leave, else the destination.
    const station = me.station || (["arrived", "collected"].includes(String(s.status)) ? s.dest : s.origin);
    const { data, error } = await sb.from("shipment_payments").insert({ company_id: company.id, shipment_id: s.id, amount: Math.round(amount), method, station, paid_at: at, paid_by: me.full_name }).select().single();
    if (!error && data) setShipPayments((l) => upsert(l as unknown as Row[], { ...(data as Row), amount: Number((data as { amount: number }).amount) } as Row, "shipment_payments") as unknown as ShipPayment[]);
  }, [sb, company.id, me.full_name, me.station, hasPart]);

  const takePayment = useCallback(async (s: Shipment, amount: number, method: string, extra: Partial<Shipment> = {}) => {
    const charge = Number(extra.charge ?? s.charge ?? 0);
    const before = s.pay === "unpaid" ? Number(s.paid_amount || 0) : 0;
    const amt = Math.round(Math.min(amount, charge - before));
    if (!(amt > 0)) { toast("Enter an amount more than 0 and no more than the balance.", true); return false; }
    const at = new Date().toISOString();
    const full = before + amt >= charge;
    // Before migration 0017 only full payments are possible.
    if (!hasPart && !full) { toast("Part payments need an update in Supabase (migration 0017). Ask Serengeti Labs.", true); return false; }
    const ok = await patch<Shipment>("shipments", s.id, {
      ...extra, method, paid_by: me.full_name,
      ...(hasPart ? { paid_amount: before + amt } : {}),
      ...(full ? { pay: "paid" as const, paid_at: at } : {}),
    });
    if (!ok) return false;
    await logPayment({ ...s, ...extra } as Shipment, amt, method, at);
    return true;
  }, [me.full_name, hasPart, patch, toast, logPayment]);

  const patchCompany = useCallback(async (values: Partial<Company>) => {
    setCompany((c) => ({ ...c, ...values }));
    const { error } = await sb.from("companies").update(values).eq("id", company.id);
    if (error) { fail(error.message); return false; }
    return true;
  }, [sb, company.id, fail]);

  const saveCustomer = useCallback(async (phone: string, values: { name?: string; notes?: string }) => {
    const ph = intlPhone(phone);
    const row = customers.find((c) => c.phone === ph);
    const vals = { ...values, updated_at: new Date().toISOString(), updated_by: me.full_name };
    if (row) return patch<Customer>("customers", row.id, vals);
    return !!(await insert<Customer>("customers", { phone: ph, name: values.name || "", notes: values.notes || "", ...vals, created_at: new Date().toISOString() }));
  }, [customers, me.full_name, patch, insert]);

  // Delivery people: the company switched the feature on and the database has the list (0020).
  const delivery = hasRunners && hasRunnerList && hasFeature(company, "delivery");
  const value = useMemo<Store>(() => ({
    me, company, shipments, trips, vehicles, accounts, billPayments, claims, claimPayments, shipPayments, hasPart, hasRunners, runners, delivery, customers, hasCustomers, saveCustomer, expenses, hasExpenses, takePayment, logPayment, hasExtras, hasV9, staff, ready, loadingMore, loadError, reload: loadAll,
    can: (p) => canRole(me.role, p),
    toast, insert, patch, patchMany, remove, patchCompany, reloadStaff,
    tripById: (id) => (id ? trips.find((t) => t.id === id) : undefined),
    shipById: (id) => (id ? shipments.find((s) => s.id === id) : undefined),
    tripShips: (t) => shipments.filter((s) => s.trip_id === t.id),
  }), [me, company, shipments, trips, vehicles, accounts, billPayments, claims, claimPayments, shipPayments, hasPart, hasRunners, runners, delivery, customers, hasCustomers, saveCustomer, expenses, hasExpenses, takePayment, logPayment, hasExtras, hasV9, staff, ready, loadingMore, loadError, loadAll, toast, insert, patch, patchMany, remove, patchCompany, reloadStaff]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {toasts.length > 0 && <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={`toast${t.e ? " err" : ""}`}>{t.m}</div>)}</div>}
    </Ctx.Provider>
  );
}
