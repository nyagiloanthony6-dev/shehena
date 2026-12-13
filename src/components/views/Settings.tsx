"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useStore } from "../store";
import { RegionOptions } from "../RegionOptions";
import { FEATURES, REGIONS, ROLES, isAir, regionsFor, terms, officesOf, fmtDay, regShort, tzs, type Trip, type Profile, type Role, type Vehicle, type OfficeInfo, SMS_EVENTS, REMINDER_MAX, message, smsParts, prettyPhone, fmtDate, type SmsAuto, cleanSender, SMS_TEMPLATES, SMS_BLANKS, unknownBlanks, type Company, type NoticeKind, type NoticeTo, type Shipment, msgKey, type Channel } from "@/lib/domain";
import { createStaff, setStaffActive, setStaffPassword, setStaffRole } from "@/app/app/actions";
import { requestSender, saveSmsAuto, smsOverview } from "@/app/app/sms-actions";
import { dayLabel, monthLabel, monthOf, planLabel, type Subscription } from "@/lib/billing";
import { downloadSubscriptionReceipt } from "../billingPdf";

const SUB_LABEL = { trial: "Free trial", active: "Active", overdue: "Overdue", suspended: "Suspended" } as const;
const MODEL_LABEL = { per_trip: "Per trip", per_truck: "Per truck", flat: "Flat monthly fee", list: "Standard price list" } as const;

function SubscriptionCard({ sub }: { sub: Subscription }) {
  const { company, trips } = useStore();
  const thisMonth = monthOf(new Date().toISOString());
  const [month, setMonth] = useState(thisMonth);
  const rate = sub.rate || 0, min = sub.min_charge || 0;
  const plateK = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, "");
  // Trips counted the way Shehena bills them: by the month the trip was started (Tanzania time).
  const months = useMemo(() => Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setUTCDate(15); d.setUTCMonth(d.getUTCMonth() - i); return monthOf(d.toISOString()); }), []);
  const byMonth = useMemo(() => {
    const m: Record<string, { trips: Trip[]; trucks: Set<string> }> = {};
    for (const t of trips) { const k = monthOf(t.created_at); const r = (m[k] ||= { trips: [], trucks: new Set() }); r.trips.push(t); r.trucks.add(plateK(t.plate)); }
    return m;
  }, [trips]);
  const chargeFor = (n: number, trucks: number) =>
    sub.model === "per_trip" ? Math.max(min, n * rate) : sub.model === "flat" ? rate : sub.model === "per_truck" ? Math.max(min, trucks * rate) : null;
  const cur = byMonth[month] || { trips: [], trucks: new Set<string>() };
  const L = [...cur.trips].sort((x, y) => x.created_at.localeCompare(y.created_at));
  const nTrips = L.length, nTrucks = cur.trucks.size;
  const monthCharge = chargeFor(nTrips, nTrucks);
  const perTrip = sub.model === "per_trip";
  const minApplies = perTrip && min > nTrips * rate;
  const top = Math.max(1, ...months.map((k) => byMonth[k]?.trips.length || 0));
  const dueLine = sub.status === "trial" && sub.due ? `Trial ends ${dayLabel(sub.due)}` : sub.paid_until ? `Paid until ${dayLabel(sub.paid_until)}` : "No payment recorded yet";
  const rateLine = perTrip ? `TZS ${tzs(rate)} per trip` : sub.model === "per_truck" ? `TZS ${tzs(rate)} per active truck` : sub.model === "flat" ? `TZS ${tzs(rate)} a month` : sub.price || "Standard price list";

  return (
    <div className="sb">
      <div className="sb-hero">
        <div className="sb-top">
          <span className={`pill acc-${sub.status}`}>{SUB_LABEL[sub.status]}</span>
          <span className="sb-due">{dueLine}{sub.status === "overdue" && sub.suspend_on ? ` · access pauses on ${dayLabel(sub.suspend_on)}` : ""}</span>
          {company.account_no && <span className="sb-acc">Account <b className="mono">{company.account_no}</b></span>}
        </div>
        <div className="sb-lbl">{perTrip ? `Shehena charge · ${monthLabel(thisMonth)} so far` : "Shehena monthly fee"}</div>
        <div className="sb-big"><small>TZS</small>{tzs(sub.fee)}</div>
        <div className="sb-work">{sub.working || MODEL_LABEL[sub.model]}</div>
        <div className="sb-tiles">
          <div><span>Trips</span><b>{byMonth[thisMonth]?.trips.length ?? sub.trips ?? 0}</b><small>this month</small></div>
          <div><span>Trucks</span><b>{byMonth[thisMonth]?.trucks.size ?? sub.trucks}</b><small>used this month</small></div>
          <div><span>Your price</span><b className="sb-rate">{rateLine}</b><small>{MODEL_LABEL[sub.model]}{min > 0 && sub.model !== "flat" ? ` · min TZS ${tzs(min)}` : ""}</small></div>
        </div>
      </div>

      <div className="sb-card">
        <div className="sb-h">
          <div><h3>Charge by trip</h3><div className="sub">{perTrip ? "Every trip started in the month is charged at your price." : sub.model === "flat" ? "Your flat fee covers all trips; the list shows what it covered." : "Your fee is by active trucks; the list shows the trips they made."}</div></div>
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" style={{ width: "auto" }}>{months.map((k) => <option key={k} value={k}>{monthLabel(k)}{k === thisMonth ? " (now)" : ""}</option>)}</select>
        </div>
        <div className="ledger"><table className="small sb-tbl">
          <thead><tr><th>#</th><th>Started</th><th>Truck</th><th>Route</th><th className="r">Charge (TZS)</th></tr></thead>
          <tbody>{L.map((t, i) => (
            <tr key={t.id}>
              <td className="sub">{i + 1}</td>
              <td>{fmtDay(t.created_at)}</td>
              <td><span className="mono wb">{t.plate}</span><div className="sub">{t.no}</div></td>
              <td>{regShort(t.origin)} → {regShort(t.dest)}</td>
              <td className="r num">{perTrip ? tzs(rate) : <span className="sub">included</span>}</td>
            </tr>))}
            {!L.length && <tr><td colSpan={5} className="sub">No trips started in {monthLabel(month)}.</td></tr>}
          </tbody>
          <tfoot><tr><td colSpan={4}>{nTrips} trip{nTrips === 1 ? "" : "s"} · {nTrucks} truck{nTrucks === 1 ? "" : "s"}{minApplies ? ` · minimum TZS ${tzs(min)} applies` : ""}</td><td className="r num">{monthCharge != null ? tzs(monthCharge) : "—"}</td></tr></tfoot>
        </table></div>
      </div>

      <div className="sb-card">
        <h3>Last 6 months</h3>
        <div className="sb-months">{months.slice().reverse().map((k) => { const r = byMonth[k]; const n = r?.trips.length || 0, tr = r?.trucks.size || 0; const c = chargeFor(n, tr); return (
          <button key={k} className="sb-m" aria-pressed={month === k} onClick={() => setMonth(k)}>
            <span className="sb-mbar"><i style={{ height: `${Math.max(4, (n / top) * 100)}%` }} /></span>
            <b>{monthLabel(k).split(" ")[0].slice(0, 3)}</b>
            <span className="sub">{n} trips · {tr} trucks</span>
            {c != null && <span className="num sb-mc">{tzs(c)}</span>}
          </button>); })}
        </div>
      </div>

      <div className="sb-card">
        <h3>How to pay</h3>
        <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>{sub.instructions || "Contact Serengeti Labs."}</p>
        <p className="note">{sub.model === "flat" ? <>You pay the same agreed fee every month, however many trucks and trips you run.</>
          : perTrip ? <>You pay for each trip started in Shehena during the calendar month, from the 1st to the last day: that month&apos;s trips × TZS {tzs(rate)}{min > 0 ? <>, at least TZS {tzs(min)}</> : null}.</>
          : sub.model === "per_truck" ? <>You pay for each truck that made a trip in Shehena in the calendar month (1st to last day), at your agreed price. Idle trucks aren&apos;t charged.</>
          : <>You pay TZS {tzs(sub.truck_price)} a month for each truck that made a trip in Shehena in the calendar month (1st to last day){sub.min_fee > 0 ? <>, with a minimum of TZS {tzs(sub.min_fee)}</> : null}. Idle trucks aren&apos;t charged.</>}</p>
        {sub.payments.length > 0 && (
          <div className="ledger" style={{ marginTop: 10 }}><table className="small" style={{ minWidth: 0 }}>
            <thead><tr><th>Paid</th><th>Period</th><th className="r">TZS</th><th /></tr></thead>
            <tbody>{sub.payments.map((p) => (
              <tr key={p.id}>
                <td>{dayLabel(p.paid_on)}<div className="sub">{[p.method, p.reference].filter(Boolean).join(" · ")}</div></td>
                <td>{dayLabel(p.period_from)} – {dayLabel(p.period_to)}<div className="sub">{p.months} month{p.months === 1 ? "" : "s"}{p.trips != null ? ` · ${p.trips} trips` : ""}</div></td>
                <td className="r num">{tzs(p.amount)}</td>
                <td className="r"><button className="btn sm" onClick={() => downloadSubscriptionReceipt(p, company.name, p.trucks != null ? planLabel(p.trucks) : undefined, company.account_no)}>Receipt</button></td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}

/** Head office and the towns the company delivers to (its branches). */
function OfficesForm() {
  const { company, patchCompany, toast, staff } = useStore();
  const [head, setHead] = useState(company.default_origin || "DAR");
  const [list, setList] = useState<string[]>(() => officesOf(company).filter((x) => x !== (company.default_origin || "DAR")));
  const [pick, setPick] = useState("");
  const [info, setInfo] = useState<Record<string, OfficeInfo>>(() => ({ ...(company.office_info || {}) }));
  if (!("offices" in company)) return null;
  const hasInfo = "office_info" in company;
  const setOff = (c: string, k: keyof OfficeInfo, v: string) => setInfo((m) => ({ ...m, [c]: { ...m[c], [k]: v } }));
  const cleanInfo = () => Object.fromEntries([head, ...list].filter((c) => c !== head).map((c) => [c, { address: (info[c]?.address || "").trim(), phone: (info[c]?.phone || "").trim() }]).filter(([, o]) => (o as OfficeInfo).address || (o as OfficeInfo).phone));
  const name = (c: string) => REGIONS.find(([r]) => r === c)?.[1] || c;
  const staffAt = (c: string) => staff.filter((p) => p.role === "agent" && p.station === c && p.active).length;
  const changed = head !== company.default_origin || [head, ...list].join() !== officesOf(company).join()
    || (hasInfo && JSON.stringify(cleanInfo()) !== JSON.stringify(Object.fromEntries(Object.entries(company.office_info || {}).filter(([c, o]) => c !== head && list.includes(c) && (o.address || o.phone)))));
  return (
    <fieldset><legend>Offices and routes</legend>
      <p className="sub" style={{ marginTop: 0 }}>Where you send goods from, and the towns you deliver to. These are your branches: branch staff are assigned to one, and they are listed first when receiving goods and loading trucks.</p>
      <div className="fields">
        <label className="f">Head office <small>where you send goods from</small>
          <select value={head} onChange={(e) => { const v = e.target.value; setHead(v); setList((L) => L.filter((x) => x !== v)); }} aria-label="Head office">{regionsFor(company).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
        <label className="f">Add a town you deliver to
          <div style={{ display: "flex", gap: 6 }}>
            <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Add office"><option value="">Choose…</option>{regionsFor(company).filter(([c]) => c !== head && !list.includes(c)).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
            <button type="button" className="btn sm" disabled={!pick} onClick={() => { setList((L) => [...L, pick]); setPick(""); }}>Add</button>
          </div></label>
      </div>
      <div className="officelist">
        <span className="office head">{name(head)} <small>head office{staffAt(head) ? ` · ${staffAt(head)} branch staff` : ""}</small></span>
        {list.map((c) => (
          <span className="office" key={c}>{name(c)}{staffAt(c) ? <small> · {staffAt(c)} branch staff</small> : null}
            <button type="button" onClick={() => setList((L) => L.filter((x) => x !== c))} aria-label={`Remove ${name(c)}`} title={staffAt(c) ? "Branch staff still work here" : "Remove"}>✕</button></span>
        ))}
        {!list.length && <span className="sub">No destinations yet. Add the towns you deliver to.</span>}
      </div>
      {list.length > 0 && (
        <div className="offaddr">
          <div style={{ marginTop: 14 }}><div className="lbl">Branch office addresses</div><div className="sub">Shown on receipts (&quot;Collect at&quot;), delivery notes and arrival messages.</div></div>
          {!hasInfo && <p className="note">Run database update 0024 in Supabase to save branch addresses.</p>}
          <div className="offaddr-row offaddr-head"><span>{name(head)} <small className="sub">head office</small></span><span className="sub">{[company.branch, company.phone].filter(Boolean).join(" · ") || "Set Branch and Phone under Company details"}</span></div>
          {list.map((c) => (
            <div className="offaddr-row" key={c}>
              <span>{name(c)}</span>
              <input value={info[c]?.address || ""} onChange={(e) => setOff(c, "address", e.target.value)} placeholder="Address, e.g. Majengo, near the bus stand" aria-label={`${name(c)} office address`} disabled={!hasInfo} />
              <input value={info[c]?.phone || ""} onChange={(e) => setOff(c, "phone", e.target.value)} placeholder="Office phone" inputMode="tel" aria-label={`${name(c)} office phone`} disabled={!hasInfo} />
            </div>
          ))}
        </div>
      )}
      <div className="actions"><button className="btn primary" disabled={!changed} onClick={async () => {
        if (await patchCompany({ default_origin: head, offices: [head, ...list], ...(hasInfo ? { office_info: cleanInfo() } : {}) })) toast("Offices saved");
      }}>Save offices</button></div>
    </fieldset>
  );
}

function CompanyForm() {
  const { company, patchCompany, toast } = useStore();
  const [f, setF] = useState({ name: company.name, branch: company.branch, phone: company.phone, default_origin: company.default_origin, message_lang: company.message_lang, payment_instructions: company.payment_instructions || "", found_goods_by: company.found_goods_by || "all" });
  // Air cargo settings exist after migration 0016.
  const hasAir = "mode" in company;
  const [a, setA] = useState({ mode: company.mode || "road", kg_rate: String(company.kg_rate ?? ""), vol_divisor: String(company.vol_divisor || 6000) });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (!f.name.trim()) return toast("Enter your company name.", true);
      // Before migration 0007 the column doesn't exist; only send it when it's in use.
      const extra = company.found_goods_by === undefined && f.found_goods_by === "all" ? { found_goods_by: undefined } : {};
      const div = Math.round(Number(a.vol_divisor) || 6000);
      if (hasAir && (div < 1000 || div > 10000)) return toast("The volume divisor must be between 1000 and 10000 (usually 6000).", true);
      const airVals = hasAir ? { mode: a.mode, kg_rate: Math.max(0, Number(a.kg_rate) || 0), vol_divisor: div } : {};
      if (await patchCompany({ ...f, ...extra, ...airVals, name: f.name.trim(), branch: f.branch.trim(), phone: f.phone.trim(), payment_instructions: f.payment_instructions.trim() } as never)) toast("Company details saved");
    }}>
      <fieldset><legend>Company on receipts and messages</legend>
        <LogoPicker />
        <div className="fields">
          <label className="f full">Company name<input value={f.name} onChange={(e) => set("name", e.target.value)} /></label>
          <label className="f">Branch<input value={f.branch} onChange={(e) => set("branch", e.target.value)} placeholder="e.g. Kariakoo, Dar es Salaam" /></label>
          <label className="f">Office phone<input value={f.phone} onChange={(e) => set("phone", e.target.value)} inputMode="tel" /></label>
          {!("offices" in company) && <label className="f">Default origin<select value={f.default_origin} onChange={(e) => set("default_origin", e.target.value)}>{REGIONS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>}
          {hasAir && <label className="f">Type of business<select value={a.mode} onChange={(e) => setA({ ...a, mode: e.target.value as "road" | "air" })} aria-label="Type of business"><option value="road">Road transport (trucks)</option><option value="air">Air cargo (flights)</option></select></label>}
          {hasAir && a.mode === "air" && <label className="f">Price per kg <small>default, can be changed per consignment</small><input type="number" min={0} step={0.5} value={a.kg_rate} onChange={(e) => setA({ ...a, kg_rate: e.target.value })} aria-label="Price per kg" /></label>}
          {hasAir && a.mode === "air" && <label className="f">Volume weight divisor <small>L × W × H (cm) ÷ this; airlines use 6000</small><input type="number" min={1000} max={10000} step={1000} value={a.vol_divisor} onChange={(e) => setA({ ...a, vol_divisor: e.target.value })} aria-label="Volume divisor" /></label>}
          <label className="f">Message language<select value={f.message_lang} onChange={(e) => set("message_lang", e.target.value)}><option value="sw">Kiswahili</option><option value="en">English</option></select></label>
          <label className="f full">Goods found on arrival <small>found on a {terms(company).vehicle} but not recorded at loading</small>
            <select value={f.found_goods_by} onChange={(e) => set("found_goods_by", e.target.value)}>
              <option value="all">Admin and cashiers can record them (the Admin checks each one)</option>
              <option value="admin">Only the Admin can record them</option>
            </select></label>
          <label className="f full">How customers pay <small>sent to receivers who still owe money</small>
            <textarea rows={2} value={f.payment_instructions} onChange={(e) => set("payment_instructions", e.target.value)} placeholder="e.g. M-Pesa Lipa Namba 123456 (Kilimanjaro Express Cargo) au CRDB A/C 0150XXXXXXX" /></label>
        </div>
        <div className="actions"><button className="btn primary" type="submit">Save company details</button></div>
      </fieldset>
    </form>
  );
}

/** The company logo, printed at the top of receipts, delivery notes and bill receipts. */
function LogoPicker() {
  const { company, patchCompany, toast, me } = useStore();
  const [busy, setBusy] = useState(false);
  const ready = "logo" in company;
  const admin = me.role === "admin";
  const pick = async (file?: File | null) => {
    if (!file) return;
    setBusy(true);
    try {
      const { prepareLogo } = await import("@/lib/logo");
      const logo = await prepareLogo(file);
      if (await patchCompany({ logo })) toast("Logo saved. It now prints on your receipts.");
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  return (
    <div className="logo-pick">
      <div className={`logo-box${company.logo ? " has" : ""}`}>{company.logo ? <img src={company.logo} alt="Company logo" /> : <span>No logo</span>}</div>
      <div>
        <b>Logo on receipts</b>
        <div className="sub">{!ready ? "Ask Serengeti Labs to switch on logos (update 0037)." : company.logo ? "Printed at the top of receipts, delivery notes and bill receipts." : "Upload your logo (PNG or JPG). A logo on a white or clear background prints best."}</div>
        {ready && admin && <div className="actions" style={{ marginTop: 8 }}>
          <label className={`btn sm${busy ? " disabled" : ""}`}>{busy ? "Saving…" : company.logo ? "Change logo" : "Upload logo"}
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} /></label>
          {company.logo && <button type="button" className="btn sm" disabled={busy} onClick={async () => { if (await patchCompany({ logo: null })) toast("Logo removed."); }}>Remove</button>}
        </div>}
        {ready && !admin && <div className="sub">Only the Admin can change the logo.</div>}
      </div>
    </div>
  );
}

function StaffRow({ p }: { p: Profile }) {
  const { me, toast, reloadStaff, company } = useStore();
  const [pw, setPw] = useState<string | null>(null);
  const [roleDraft, setRoleDraft] = useState<Role | null>(null);
  const [station, setStation] = useState<string>("");
  const [pending, start] = useTransition();
  const self = p.id === me.id;
  const run = (fn: () => Promise<{ ok?: string; error?: string }>) => start(async () => {
    const r = await fn();
    if (r.error) toast(r.error, true); else { toast(r.ok || "Saved"); setPw(null); await reloadStaff(); }
  });
  return (
    <div className="lrow" style={{ flexWrap: "wrap" }}>
      <div>
        <b>{p.full_name}</b> {self && <span className="sub">(you)</span>}
        <div className="sub">{p.email}{p.role === "agent" && p.station ? ` · ${ROLES.agent}, ${REGIONS.find(([c]) => c === p.station)?.[1] || p.station}` : ""}{!p.active && " · Disabled"}</div>
      </div>
      <div className="pwrow" style={{ justifyContent: "end" }}>
        {pw !== null ? (
          <>
            <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (8+)" style={{ width: 170 }} autoComplete="new-password" aria-label={`New password for ${p.full_name}`} />
            <button className="btn sm primary" disabled={pending} onClick={() => run(() => setStaffPassword(p.id, pw))}>Save password</button>
            <button className="btn sm" onClick={() => setPw(null)}>Cancel</button>
          </>
        ) : (
          <>
            <select value={roleDraft ?? p.role} disabled={self || pending} onChange={(e) => {
              const r = e.target.value as Role;
              if (r === "agent") { setRoleDraft("agent"); setStation(p.station || ""); } else { setRoleDraft(null); run(() => setStaffRole(p.id, r)); }
            }} style={{ width: "auto" }} aria-label={`Role of ${p.full_name}`}>
              {(Object.keys(ROLES) as Role[]).map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
            </select>
            {(roleDraft === "agent" || p.role === "agent") && (
              <>
                <select value={station || p.station || ""} disabled={pending} onChange={(e) => setStation(e.target.value)} style={{ width: "auto" }} aria-label={`Office of ${p.full_name}`}>
                  <option value="">Office…</option><RegionOptions offices={officesOf(company)} onlyOffices />
                </select>
                {(roleDraft === "agent" || (station && station !== p.station)) && <button className="btn sm primary" disabled={pending || !(station || p.station)} onClick={() => run(() => setStaffRole(p.id, "agent", station || p.station))}>Save</button>}
              </>
            )}
            <button className="btn sm" onClick={() => setPw("")}>Set password</button>
            {!self && <button className={`btn sm${p.active ? " danger" : ""}`} disabled={pending} onClick={() => run(() => setStaffActive(p.id, !p.active))}>{p.active ? "Disable" : "Enable"}</button>}
          </>
        )}
      </div>
    </div>
  );
}

function AddStaff() {
  const { toast, reloadStaff, company } = useStore();
  const [f, setF] = useState({ full_name: "", email: "", role: "cashier" as Role, password: "", station: "" });
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <form noValidate style={{ marginTop: 14 }} onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await createStaff(f);
        if (r.error) return setErr(r.error);
        setErr(""); toast(r.ok || "Staff member added");
        setF({ full_name: "", email: "", role: "cashier", password: "", station: "" });
        await reloadStaff();
      });
    }}>
      <div className="lbl" style={{ marginBottom: 8 }}>Add a staff member</div>
      <div className="fields four">
        <label className="f">Full name<input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></label>
        <label className="f">Email<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" /></label>
        <label className="f">Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}><option value="cashier">Cashier</option><option value="agent">Branch staff (one office)</option><option value="admin">Admin</option><option value="ceo">CEO</option></select></label>
        <label className="f">Password <small>8+ characters</small><input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" /></label>
        {f.role === "agent" && <label className="f">Office <small>where they work</small><select value={f.station} onChange={(e) => setF({ ...f, station: e.target.value })} aria-label="Branch office"><option value="">Choose…</option><RegionOptions offices={officesOf(company)} onlyOffices /></select></label>}
      </div>
      {f.role === "agent" && <p className="note" style={{ marginTop: 6 }}>Branch staff see only goods loaded to their office and goods they receive themselves. They receive goods at their office, load and dispatch trucks leaving it, mark trucks arriving, notify customers, take payment and release goods with a delivery note. They give discounts, put goods on a customer&apos;s monthly bill, open bill accounts and record claims for their office. Head-office cashiers don&apos;t handle monthly bills or claims. They don&apos;t see reports or settings.</p>}
      <div className="err" role="alert">{err}</div>
      <div className="actions"><button className="btn primary" type="submit" disabled={pending}>{pending ? "Adding…" : "Add staff member"}</button></div>
      <p className="note">Give the person their email and password. They can change the password with &quot;Forgot password?&quot; on the sign-in page.</p>
    </form>
  );
}

type Rent = { ownership: "own" | "rental"; owner_name: string; owner_phone: string; rent_amount: string; rent_basis: "trip" | "month" };
const rentOf = (v?: Vehicle): Rent => ({ ownership: v?.ownership || "own", owner_name: v?.owner_name || "", owner_phone: v?.owner_phone || "", rent_amount: v?.rent_amount ? String(v.rent_amount) : "", rent_basis: v?.rent_basis || "trip" });
const rentValues = (r: Rent): Partial<Vehicle> => r.ownership === "own"
  ? { ownership: "own", owner_name: "", owner_phone: "", rent_amount: 0, rent_basis: "trip" }
  : { ownership: "rental", owner_name: r.owner_name.trim(), owner_phone: r.owner_phone.trim(), rent_amount: Number(r.rent_amount) || 0, rent_basis: r.rent_basis };
/** Own truck, or rented: owner and rent per trip or per month. */
function RentalFields({ r, set }: { r: Rent; set: (r: Rent) => void }) {
  return (
    <div className="fields four" style={{ marginTop: 8 }}>
      <label className="f">Truck is<select value={r.ownership} onChange={(e) => set({ ...r, ownership: e.target.value as Rent["ownership"] })} aria-label="Ownership"><option value="own">Our own truck</option><option value="rental">Rental (hired)</option></select></label>
      {r.ownership === "rental" && <>
        <label className="f">Owner<input value={r.owner_name} onChange={(e) => set({ ...r, owner_name: e.target.value })} aria-label="Truck owner" /></label>
        <label className="f">Owner phone<input value={r.owner_phone} onChange={(e) => set({ ...r, owner_phone: e.target.value })} inputMode="tel" /></label>
        <label className="f">Rent (TZS)
          <div style={{ display: "flex", gap: 6 }}>
            <input type="number" min={0} step={10000} value={r.rent_amount} onChange={(e) => set({ ...r, rent_amount: e.target.value })} aria-label="Rent amount" />
            <select value={r.rent_basis} onChange={(e) => set({ ...r, rent_basis: e.target.value as Rent["rent_basis"] })} style={{ width: "auto" }} aria-label="Rent basis"><option value="trip">per trip</option><option value="month">per month</option></select>
          </div></label>
      </>}
    </div>
  );
}

function VehicleRow({ v }: { v: Vehicle }) {
  const { patch, remove, me, toast, hasV9 } = useStore();
  const [f, setF] = useState({ driver: v.driver, driver_phone: v.driver_phone, target: String(v.target || "") });
  const [r, setR] = useState<Rent>(rentOf(v));
  const [confirm, setConfirm] = useState(false);
  return (
    <div style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
      <div className="mono" style={{ fontWeight: 600, marginBottom: 6 }}>{v.plate}{v.ownership === "rental" && <span className="tag-rental">Rental</span>}</div>
      <div className="fields four">
        <label className="f">Driver<input value={f.driver} onChange={(e) => setF({ ...f, driver: e.target.value })} /></label>
        <label className="f">Driver phone<input value={f.driver_phone} onChange={(e) => setF({ ...f, driver_phone: e.target.value })} inputMode="tel" /></label>
        <label className="f">Target per trip (TZS)<input type="number" min={0} step={10000} value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></label>
        <div style={{ display: "flex", gap: 6, alignItems: "end", flexWrap: "wrap" }}>
          <button className="btn sm primary" onClick={async () => {
            const tg = Number(f.target) || 0;
            const vals: Partial<Vehicle> = { driver: f.driver.trim(), driver_phone: f.driver_phone.trim(), target: tg, ...(hasV9 ? rentValues(r) : {}) };
            if (tg !== Number(v.target || 0)) { vals.target_set_by = me.full_name; vals.target_set_at = new Date().toISOString(); }
            if (await patch<Vehicle>("vehicles", v.id, vals)) toast(`${v.plate} saved`);
          }}>Save</button>
          {confirm
            ? <><button className="btn sm danger" onClick={() => remove("vehicles", v.id)}>Remove</button><button className="btn sm" onClick={() => setConfirm(false)}>Keep</button></>
            : <button className="btn sm danger" onClick={() => setConfirm(true)}>Remove</button>}
        </div>
      </div>
      {hasV9 && <RentalFields r={r} set={setR} />}
      {v.target_set_by && <div className="sub" style={{ marginTop: 4 }}>Target set by {v.target_set_by} · {fmtDay(v.target_set_at)}</div>}
    </div>
  );
}

function AddVehicle() {
  const { insert, me, toast, vehicles, hasV9 } = useStore();
  const [f, setF] = useState({ plate: "", driver: "", driver_phone: "", target: "" });
  const [r, setR] = useState<Rent>(rentOf());
  const [err, setErr] = useState("");
  return (
    <form noValidate style={{ marginTop: 14 }} onSubmit={async (e) => {
      e.preventDefault();
      const plate = f.plate.trim().toUpperCase();
      if (!plate) return setErr("Enter the plate number.");
      if (vehicles.some((v) => v.plate === plate)) return setErr(`${plate} is already saved.`);
      const tg = Number(f.target) || 0;
      const v = await insert<Vehicle>("vehicles", { plate, driver: f.driver.trim(), driver_phone: f.driver_phone.trim(), target: tg, target_set_by: tg ? me.full_name : null, target_set_at: tg ? new Date().toISOString() : null, ...(hasV9 ? rentValues(r) : {}) });
      if (v) { setErr(""); setF({ plate: "", driver: "", driver_phone: "", target: "" }); setR(rentOf()); toast(`${plate} added`); }
    }}>
      <div className="lbl" style={{ marginBottom: 8 }}>Add a vehicle</div>
      <div className="fields four">
        <label className="f">Plate number<input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} placeholder="T 123 ABC" /></label>
        <label className="f">Driver<input value={f.driver} onChange={(e) => setF({ ...f, driver: e.target.value })} /></label>
        <label className="f">Driver phone<input value={f.driver_phone} onChange={(e) => setF({ ...f, driver_phone: e.target.value })} inputMode="tel" /></label>
        <label className="f">Target per trip (TZS)<input type="number" min={0} step={10000} value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} placeholder="e.g. 2000000" /></label>
      </div>
      {hasV9 && <RentalFields r={r} set={setR} />}
      <div className="err" role="alert">{err}</div>
      <div className="actions"><button className="btn primary" type="submit">Add vehicle</button></div>
    </form>
  );
}

type SettingsTab = "company" | "staff" | "vehicles" | "sms" | "subscription";
/** Optional features the company switches on; each adds its own page to the side bar. */
function FeaturesForm() {
  const { company, patchCompany, toast } = useStore();
  const [busy, setBusy] = useState(false);
  if (!("features" in company)) return null; // before migration 0020
  const on = company.features || [];
  async function toggle(f: string, label: string, val: boolean) {
    setBusy(true);
    if (await patchCompany({ features: val ? [...on.filter((x) => x !== f), f] : on.filter((x) => x !== f) } as never)) toast(`${label} ${val ? "switched on" : "switched off"}.`);
    setBusy(false);
  }
  return (
    <fieldset><legend>Extra features</legend>
      <p className="sub" style={{ marginTop: 0 }}>Switch on only what your company uses.</p>
      {FEATURES.map(([k, label, about]) => (
        <label className="check" key={k} style={{ alignItems: "start", gap: 10, margin: "8px 0" }}>
          <input type="checkbox" checked={on.includes(k)} disabled={busy} onChange={(e) => toggle(k, label, e.target.checked)} aria-label={label} />
          <span><b>{label}</b><span className="sub" style={{ display: "block" }}>{about}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

const SMS_STATUS: Record<string, [string, string]> = { sent: ["Sent", "good"], failed: ["Not sent", "bad"], no_credit: ["No SMS left", "bad"], not_configured: ["SMS not set up", "muted"], skipped: ["No phone", "muted"] };
const KIND_LABEL: Record<string, string> = { received: "Goods received", departed: "Departed", arrived: "Arrived", reminder: "Reminder", collected: "Collected" };

/** SMS sent by Shehena: balance, which messages go out automatically, and what was sent. */
function SmsSettings({ sub }: { sub?: Subscription | null }) {
  const { company, me, toast } = useStore();
  const [data, setData] = useState<Awaited<ReturnType<typeof smsOverview>> | null>(null);
  const [auto, setAuto] = useState<SmsAuto>(() => { const a = { ...(company.sms_auto || {}) }; if (a.collected_receiver === undefined && a.collected_sender !== undefined) a.collected_receiver = a.collected_sender; delete a.collected_sender; return a; });
  const [busy, startSave] = useTransition();
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { let on = true; smsOverview().then((d) => on && setData(d)); return () => { on = false; }; }, []);
  const admin = me.role === "admin";
  const ready = "sms_auto" in company && data?.ready !== false;
  const changed = JSON.stringify(auto) !== JSON.stringify(company.sms_auto || {});
  const low = (data?.balance ?? 0) < 50;
  return (
    <div className="sms">
      {!ready && <p className="note">Run database update 0027 in Supabase to turn on SMS.</p>}
      <div className="sms-hero">
        <div>
          <div className="sb-lbl">SMS left</div>
          <div className="sb-big">{data ? (data.balance).toLocaleString("en-US") : "…"}</div>
          <div className="sb-work">{data ? `${data.monthSent.toLocaleString("en-US")} SMS used this month` : "Loading…"}{data && !data.configured ? " · sending not switched on yet by Serengeti Labs" : ""}</div>
        </div>
        <div className="sms-buy">
          <b>{low ? "Running low? " : ""}Buy an SMS bundle</b>
          {data?.price ? (
            <>
              <span className="sms-price"><em>TZS {data.price.toLocaleString("en-US")}</em> per SMS</span>
              <span className="sms-packs">{[500, 1000, 2000, 5000].map((n) => <span key={n}><b>{n.toLocaleString("en-US")} SMS</b>TZS {tzs(Math.round(n * data.price!))}</span>)}</span>
            </>
          ) : null}
          <span>{sub?.instructions || "Pay Serengeti Labs and your SMS are added to this balance."}</span>
          <span className="sub-l">One SMS = 160 characters. Longer messages use 2 or 3 SMS.</span>
        </div>
      </div>

      <SenderCard data={data} admin={admin} />

      <div className="sb-card">
        <div className="sb-h"><div><h3>Send automatically</h3><div className="sub">Shehena sends these messages by itself, from your SMS balance{data?.wa?.length ? ". Choose SMS, WhatsApp or both for each (1 WhatsApp = 1 SMS from your balance)" : ""}. You can still send any message by hand with the Send SMS button.</div></div></div>
        <div className="sms-rules">{SMS_EVENTS.map((e) => (
          <label key={e.key} className={`sms-rule${auto[e.key] ? " on" : ""}`}>
            <span className="sms-sw"><input type="checkbox" role="switch" checked={!!auto[e.key]} disabled={!admin || !ready} onChange={(x) => setAuto({ ...auto, [e.key]: x.target.checked })} /><i /></span>
            <span><b>{e.label}</b><span className="sub">{e.help}</span></span>
            <button type="button" className="sms-eye" onClick={(x) => { x.preventDefault(); setOpen(open === e.key ? null : e.key); }}>{open === e.key ? "Hide" : "Example"}</button>
            {open === e.key && <span className="sms-ex">{exampleSms(company, e.kind, e.to)}</span>}
            {!!auto[e.key] && data?.wa?.includes(msgKey(e.kind, e.to)) && <ChannelPick k={msgKey(e.kind, e.to)} auto={auto} setAuto={setAuto} disabled={!admin || !ready} />}
          </label>))}
          <label className={`sms-rule${auto.reminder_days ? " on" : ""}`}>
            <span className="sms-sw"><input type="checkbox" role="switch" checked={!!auto.reminder_days} disabled={!admin || !ready} onChange={(x) => setAuto({ ...auto, reminder_days: x.target.checked ? 3 : 0 })} /><i /></span>
            <span><b>Reminder → receiver</b><span className="sub">Goods not collected and not paid: remind every
              <select value={auto.reminder_days || 3} disabled={!admin || !ready || !auto.reminder_days} onClick={(x) => x.preventDefault()} onChange={(x) => setAuto({ ...auto, reminder_days: Number(x.target.value) })} style={{ width: "auto", display: "inline-block", margin: "0 6px", height: 30, padding: "0 6px" }}>
                {[1, 2, 3, 5, 7].map((d) => <option key={d} value={d}>{d}</option>)}</select>
              day{(auto.reminder_days || 3) === 1 ? "" : "s"}, at most
              <select value={auto.reminder_max || REMINDER_MAX} disabled={!admin || !ready || !auto.reminder_days} onClick={(x) => x.preventDefault()} onChange={(x) => setAuto({ ...auto, reminder_max: Number(x.target.value) })} style={{ width: "auto", display: "inline-block", margin: "0 6px", height: 30, padding: "0 6px" }} aria-label="Most reminders per consignment">
                {[1, 2, 3, 5, 8, 10].map((d) => <option key={d} value={d}>{d}</option>)}</select>
              time{(auto.reminder_max || REMINDER_MAX) === 1 ? "" : "s"} per consignment (sent in the morning). Staff can stop reminders for one consignment from its page.</span></span>
            {!!auto.reminder_days && data?.wa?.includes("reminder_receiver") && <ChannelPick k="reminder_receiver" auto={auto} setAuto={setAuto} disabled={!admin || !ready} />}
          </label>
        </div>
        {admin ? (
          <div className="actions"><button className="btn primary" disabled={!changed || busy || !ready} onClick={() => startSave(async () => { const r = await saveSmsAuto(auto); toast(r.ok || r.error || "", !r.ok); })}>{busy ? "Saving…" : "Save SMS settings"}</button></div>
        ) : <p className="note">Only the Admin can change these.</p>}
      </div>

      <TemplatesCard admin={admin} />

      <div className="sb-card">
        <h3>Sent SMS</h3>
        <div className="sub">The last 60 messages. Messages that were not sent are never charged.</div>
        <div className="sms-log">{(data?.log || []).map((l) => { const [t, c] = SMS_STATUS[l.status] || [l.status, "muted"]; return (
          <details key={l.id} className="sms-li">
            <summary>
              <span className={`sms-dot ${c}`} />
              <span className="sms-li-m"><b>{KIND_LABEL[l.kind] || l.kind}</b> → {l.to_role === "sender" ? "sender" : "receiver"} <span className="mono sub">{prettyPhone(l.phone)}</span>
                <span className="sub">{l.channel === "wa" ? "WhatsApp · " : ""}{fmtDate(l.created_at)} · {l.auto ? "automatic" : `by ${l.sent_by}`}{l.parts > 1 ? ` · ${l.parts} SMS` : ""}</span></span>
              <span className={`sms-st ${c}`}>{t}</span>
            </summary>
            <p>{l.body}</p>{l.error && <p className="err">{l.error.replace(/next\s*-?\s*sms/gi, "Serengeti Labs SMS")}</p>}
          </details>); })}
          {data && !data.log.length && <p className="sub">No SMS sent yet.</p>}
        </div>
      </div>

      {(data?.topups.length || 0) > 0 && (
        <div className="sb-card"><h3>SMS bundles bought</h3>
          <div className="ledger"><table className="small"><thead><tr><th>Date</th><th className="r">SMS</th><th className="r">TZS</th></tr></thead>
            <tbody>{data!.topups.map((t, i) => <tr key={i}><td>{dayLabel(t.paid_on)}</td><td className="r num">{t.sms.toLocaleString("en-US")}</td><td className="r num">{tzs(t.amount)}</td></tr>)}</tbody></table></div>
        </div>
      )}
    </div>
  );
}

/** The name customers see as the SMS sender: the company's own (once approved) or the shared one. */
function SenderCard({ data, admin }: { data: Awaited<ReturnType<typeof smsOverview>> | null; admin: boolean }) {
  const { company, toast } = useStore();
  const [name, setName] = useState(company.sms_sender_request || "");
  const [busy, start] = useTransition();
  const has = "sms_sender_request" in company;
  const req = company.sms_sender_request;
  const pending = !!req && req !== company.sms_sender;
  return (
    <div className="sb-card">
      <div className="sb-h"><div><h3>Sender name</h3><div className="sub">The name customers see instead of a phone number when your SMS arrive.</div></div></div>
      <div className="snd">
        <div className="snd-phone" aria-hidden="true"><span className="snd-from">{data?.sender || "…"}</span><span className="snd-msg">Habari Juma Hassan, mzigo wako namba DAR-DOD-… umefika Dodoma…</span></div>
        <div className="snd-info">
          {data && !data.shared ? <p><span className="pill acc-active">Approved</span> Your SMS show as <b>{data.sender}</b>.</p>
            : <p>Your SMS show as <b>{data?.sender || "SHEHENA"}</b> until your own name is approved.</p>}
          {pending && <p className="note">Requested <b>{req}</b>{company.sms_sender_requested_at ? ` on ${dayLabel(company.sms_sender_requested_at.slice(0, 10))}` : ""}. Serengeti Labs registers it with the SMS network; approval usually takes a few working days.</p>}
          {!has && <p className="note">Run database update 0028 in Supabase to choose your own sender name.</p>}
          {has && admin && (
            <div className="snd-req">
              <input value={name} onChange={(e) => setName(e.target.value.toUpperCase().slice(0, 15))} placeholder="e.g. G2K TRANS" aria-label="Sender name to request" maxLength={15} />
              <button className="btn" disabled={busy || !cleanSender(name) || cleanSender(name) === req} onClick={() => start(async () => { const r = await requestSender(name); toast(r.ok || r.error || "", !r.ok); })}>{pending ? "Change request" : company.sms_sender ? "Request a new name" : "Request this name"}</button>
              <span className="sub">Up to 15 letters or numbers, usually your company name, exactly as you want it registered. {name.length}/15</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Clients write their own SMS wording, with {blanks} Shehena fills in. */
function TemplatesCard({ admin }: { admin: boolean }) {
  const { company, patchCompany, toast } = useStore();
  const ready = "sms_templates" in company;
  const sw = company.message_lang !== "en";
  const saved = company.sms_templates || {};
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const refs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const textOf = (k: string, std: string) => draft[k] ?? (saved[k]?.trim() || std);
  const insert = (k: string, std: string, blank: string) => {
    const el = refs.current[k]; const cur = textOf(k, std);
    const a = el?.selectionStart ?? cur.length, b = el?.selectionEnd ?? cur.length;
    const next = cur.slice(0, a) + `{${blank}}` + cur.slice(b);
    setDraft((d) => ({ ...d, [k]: next }));
    setTimeout(() => { el?.focus(); const p = a + blank.length + 2; el?.setSelectionRange(p, p); }, 0);
  };
  async function save(k: string, value: string | null) {
    setBusy(true);
    const next = { ...saved };
    if (value === null) delete next[k]; else next[k] = value.trim();
    const ok = await patchCompany({ sms_templates: next });
    setBusy(false);
    if (ok) { toast(value === null ? "Back to the standard wording." : "Message wording saved."); setDraft((d) => { const n = { ...d }; delete n[k]; return n; }); }
  }
  return (
    <div className="sb-card">
      <div className="sb-h"><div><h3>Message wording</h3><div className="sub">Write each SMS your way. Words in {"{curly brackets}"} are filled in for each consignment, e.g. {"{receiver}"} becomes the receiver&apos;s name. The same wording is used for WhatsApp.</div></div></div>
      {!ready && <p className="note">Run database update 0029 in Supabase to edit the wording.</p>}
      <div className="tpl-list">{SMS_TEMPLATES.map((t) => {
        const std = sw ? t.sw : t.en;
        const custom = !!saved[t.key]?.trim();
        const text = textOf(t.key, std);
        const dirty = draft[t.key] !== undefined && draft[t.key].trim() !== (saved[t.key]?.trim() || std);
        const bad = unknownBlanks(text);
        const preview = exampleSms({ ...company, sms_templates: { [t.key]: text } }, t.kind, t.to, true) as string;
        const parts = smsParts(preview);
        return (
          <div key={t.key} className={`tpl${open === t.key ? " open" : ""}`}>
            <button type="button" className="tpl-h" onClick={() => setOpen(open === t.key ? null : t.key)} aria-expanded={open === t.key}>
              <b>{t.label}</b><span className={`tpl-tag${custom ? " c" : ""}`}>{custom ? "Your wording" : "Standard"}</span><span className="tpl-chev" aria-hidden="true">{open === t.key ? "▴" : "▾"}</span>
            </button>
            {open === t.key && (
              <div className="tpl-body">
                <textarea ref={(el) => { refs.current[t.key] = el; }} rows={4} value={text} disabled={!admin || !ready} onChange={(e) => setDraft((d) => ({ ...d, [t.key]: e.target.value }))} aria-label={`Wording: ${t.label}`} />
                {admin && ready && <div className="tpl-blanks"><span className="sub">Tap to add:</span>{SMS_BLANKS.map(([b, l]) => <button key={b} type="button" className="tpl-blank" title={l} onClick={() => insert(t.key, std, b)}>{`{${b}}`}</button>)}</div>}
                {bad.length > 0 && <p className="err">Not known: {bad.map((b) => `{${b}}`).join(", ")}. Check the spelling or tap a blank above.</p>}
                <div className="tpl-prev"><div className="lbl">Example</div><p>{preview}</p><span className={`tpl-count${parts > 1 ? " warn" : ""}`}>{preview.length} characters · {parts} SMS{parts > 1 ? " (shorten to 160 characters for 1 SMS)" : ""}</span></div>
                {admin && ready && (
                  <div className="actions">
                    <button className="btn primary" disabled={busy || !dirty || bad.length > 0 || !text.trim()} onClick={() => save(t.key, text)}>Save wording</button>
                    {(custom || dirty) && <button className="btn" disabled={busy} onClick={() => (custom ? save(t.key, null) : setDraft((d) => { const n = { ...d }; delete n[t.key]; return n; }))}>{custom ? "Use standard wording" : "Undo changes"}</button>}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}</div>
    </div>
  );
}

/** A sample message for the settings screen. */
function exampleSms(company: Company, kind: NoticeKind, to: NoticeTo, plain = false): React.ReactNode {
  const s = { no: "DAR-DOD-261127-1234", s_name: "Asha Mohamed", r_name: "Juma Hassan", s_phone: "0712345678", r_phone: "0754112233", item: "Bales of cloth", pkgs: 3, items: [], charge: 45000, pay: "unpaid", paid_amount: 0,
    origin: company.default_origin || "DAR", dest: officesOf(company).find((c) => c !== (company.default_origin || "DAR")) || "DOD", arrived_at: new Date(Date.now() - 2 * 864e5).toISOString(), collected_at: new Date().toISOString(), collector_name: "Juma Hassan", notices: [] } as unknown as Shipment;
  const text = message(s, kind, to, company, "T 186 DNH");
  if (plain) return text;
  return <>{text}<em> · {smsParts(text)} SMS</em></>;
}

export default function Settings({ sub, initialTab = "company" }: { sub?: Subscription | null; initialTab?: SettingsTab }) {
  const { staff, vehicles, company } = useStore();
  const air = isAir(company);
  const [tab, setTab] = useState<SettingsTab>(sub || initialTab !== "subscription" ? initialTab : "company");
  const tabs: [SettingsTab, string][] = [
    ["company", "Company & offices"], ["staff", `Staff · ${staff.length}`],
    // Air cargo companies fly with airlines; they don't keep trucks.
    ...(air && !vehicles.length ? [] : [["vehicles", `Vehicles · ${vehicles.length}`] as [SettingsTab, string]]),
    ["sms", "SMS"],
    ...(sub ? [["subscription", "Shehena subscription"] as [SettingsTab, string]] : []),
  ];
  return (
    <section className="settings">
      <div className="sectionhead"><div><h1>Settings</h1><div className="sub">Company details, offices, staff, vehicles and your Shehena subscription.</div></div></div>
      <nav className="tabs" role="tablist" style={{ marginBottom: 16 }}>{tabs.map(([k, l]) =>
        <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</nav>
      {tab === "company" && (
        <div className="settings-grid">
          <CompanyForm />
          <OfficesForm />
          <FeaturesForm />
        </div>
      )}
      {tab === "staff" && (
        <fieldset><legend>Staff accounts</legend>
          <p className="sub" style={{ marginTop: 0 }}>Everyone signs in with their own email and password. Admins manage staff and settings; cashiers (head office) receive goods, take payments and load trucks; the CEO sees reports and sets targets; branch staff work at one destination office, where they also handle monthly bills, claims and discounts.</p>
          <div className="staff-list">{staff.map((p) => <StaffRow key={p.id + p.role + p.active + (p.station || "")} p={p} />)}</div>
          <AddStaff />
        </fieldset>
      )}
      {tab === "vehicles" && (
        <fieldset><legend>Vehicles</legend>
          <div className="vehicle-list">{vehicles.map((v) => <VehicleRow key={v.id + v.target} v={v} />)}</div>
          {!vehicles.length && <p className="sub">No vehicles saved yet.</p>}
          <AddVehicle />
        </fieldset>
      )}
      {tab === "sms" && <SmsSettings sub={sub} />}
      {tab === "subscription" && sub && <SubscriptionCard sub={sub} />}
    </section>
  );
}

/** SMS, WhatsApp or both, for one automatic message. */
function ChannelPick({ k, auto, setAuto, disabled }: { k: string; auto: SmsAuto; setAuto: (a: SmsAuto) => void; disabled: boolean }) {
  const cur: Channel = auto.channels?.[k] || "sms";
  const set = (c: Channel) => { const ch = { ...(auto.channels || {}) }; if (c === "sms") delete ch[k]; else ch[k] = c; setAuto({ ...auto, channels: ch }); };
  return (
    <span className="ch-pick" role="radiogroup" aria-label="Send by" onClick={(x) => x.preventDefault()}>
      {([["sms", "SMS"], ["wa", "WhatsApp"], ["both", "Both"]] as [Channel, string][]).map(([c, l]) => (
        <button key={c} type="button" role="radio" aria-checked={cur === c} className={cur === c ? "on" : ""} disabled={disabled} onClick={() => set(c)}>{l}</button>))}
    </span>
  );
}
