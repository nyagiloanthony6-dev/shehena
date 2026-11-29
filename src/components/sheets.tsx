"use client";
import { useEffect, useState } from "react";
import { useStore } from "./store";
import { useUi } from "./CargoApp";
import { packages } from "./stickers";
import { printSlips, type PrintKind } from "./printer";
import { PrinterSetup, modeLabel, usePrinterPrefs } from "./PrinterSetup";
import { downloadManifest } from "./manifest";
import { DeliveryNoteCard, ReleaseForm } from "./release";
import { GiveToRunner } from "./views/Runners";
import { smsAfter, useArriveTrip, BulkNotices, Meter, NotifyBlock, PayPill, Slip, StatusPill, TripSummary, downloadReceipt, tripTotals } from "./parts";
import { REMINDER_MAX, remindersSent, shipMatches, plateKey, intlPhone, tripExpenses, sumExp } from "@/lib/domain";
import { ExpenseBatch, catBadge } from "./views/Expenses";
import { Icon } from "./Icon";
import { PAY_LABEL, canRecordFound, settled, noPrice, canEditShip } from "@/lib/domain";
import { METHODS, balanceOf, isPart, paidOf, terms, cwOf, isAir, kgFmt, statusList, tripStatusList, goodsLabel, fmtDate, fmtDay, pkgsOf, prettyPhone, regShort, tzs, type Shipment, type Trip } from "@/lib/domain";

export function ShipmentSheet({ id }: { id: string }) {
  const { shipById, tripById, can, patch, remove, me, company, toast } = useStore();
  const ui = useUi();
  const [releasing, setReleasing] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const s = shipById(id);
  if (!s) return <div className="sheet-h"><p className="sub">This consignment no longer exists.</p><button className="btn sm" onClick={ui.close}>Close</button></div>;
  const air = isAir(company);
  const SL = statusList(air);
  const idx = SL.findIndex((x) => x[0] === s.status);
  const t = tripById(s.trip_id);
  const times: Record<string, string | null> = { received: s.received_at, loaded: s.loaded_at, transit: s.transit_at, arrived: s.arrived_at, collected: s.collected_at };
  const now = () => new Date().toISOString();
  const P = (v: Partial<Shipment>) => patch<Shipment>("shipments", s.id, v);
  const editable = canEditShip(s, me.role, can("receive"));

  return (
    <>
      <div className="sheet-h">
        <div><div className="lbl">{air ? "House air waybill (HAWB)" : "Waybill"}</div><h2 style={{ fontFamily: "var(--f-mono)" }}>{s.no}</h2>
          {s.edited_at && <div className="sub">Edited {fmtDate(s.edited_at)}{s.edited_by ? ` by ${s.edited_by}` : ""}</div>}</div>
        <div style={{ display: "flex", gap: 8 }}>
          {editable && <button className="btn sm" onClick={() => ui.editShip(s.id)}>Edit</button>}
          <button className="btn sm" onClick={ui.close}>Close</button>
        </div>
      </div>

      {noPrice(s) && (
        <div className="notice warn" role="status" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span><b>No charge yet.</b> These goods were saved without a price. Add the charge before they are released.</span>
          {editable && <button className="btn sm primary" onClick={() => ui.editShip(s.id)}>Add the charge</button>}
        </div>
      )}

      {s.found_on_arrival && <FoundCard s={s} />}

      <div className="cu-links">
        {intlPhone(s.s_phone).length >= 9 && <button className="cu-link" onClick={() => ui.openCustomer(intlPhone(s.s_phone))}><span className="cu-role s">Sender</span> {s.s_name || prettyPhone(s.s_phone)} <span aria-hidden="true">→</span></button>}
        {intlPhone(s.r_phone).length >= 9 && <button className="cu-link" onClick={() => ui.openCustomer(intlPhone(s.r_phone))}><span className="cu-role r">Receiver</span> {s.r_name || prettyPhone(s.r_phone)} <span aria-hidden="true">→</span></button>}
      </div>

      <div className="card"><h3>Delivery status</h3>
        <div className="steps">{SL.map(([k, l], i) => <div key={k} className={i <= idx ? "done" : ""}>{l}<small>{times[k] ? fmtDay(times[k]) : " "}</small></div>)}</div>
        {t && (air
          ? <p className="note">MAWB <a href="#" className="mono" onClick={(e) => { e.preventDefault(); ui.openTrip(t.id); }}>{t.mawb || t.no}</a>{t.airline ? ` · ${t.airline}` : ""} · flight <b className="mono">{t.plate}</b></p>
          : <p className="note">Vehicle <b className="mono">{t.plate}</b> · trip <a href="#" onClick={(e) => { e.preventDefault(); ui.openTrip(t.id); }}>{t.no}</a> · driver {t.driver || "—"}</p>)}
        {s.runner_name && <p className="note">Delivery person <b>{s.runner_name}</b>{s.runner_phone ? ` · ${s.runner_phone}` : ""} · given {fmtDate(s.runner_out_at)}{s.runner_by ? ` by ${s.runner_by}` : ""}{s.runner_settled_at ? ` · delivered, TZS ${tzs(s.runner_amount || 0)} handed in ${fmtDate(s.runner_settled_at)}` : " · still out"}</p>}
        <div className="actions">
          {s.status === "received" && can("load") && <button className="btn" onClick={() => ui.go("trips")}>{air ? "Add to a MAWB" : "Load onto a vehicle"}</button>}
          {s.status === "arrived" && !releasing && <GiveToRunner s={s} />}
          {s.status === "arrived" && can("dispatch") && (settled(s) || can("pay")) && !releasing && !noPrice(s) && <button className="btn primary" onClick={() => setReleasing(true)}>{s.pay === "unpaid" ? `Take TZS ${tzs(balanceOf(s))} & release` : "Release goods to customer"}</button>}
          {s.status === "collected" && can("undo") && <button className="btn sm" onClick={() => P({ status: "arrived", collected_at: null, collected_by: null })}>Undo collected</button>}
        </div>
        {releasing && s.status === "arrived" && <ReleaseForm s={s} onDone={() => setReleasing(false)} />}
        {s.status === "collected" && <p className="note">Collected {fmtDate(s.collected_at)}{s.collected_by ? " · released by " + s.collected_by : ""}</p>}
      </div>
      <DeliveryNoteCard s={s} />

      <PaymentCard s={s} />

      {s.status === "arrived" && s.pay === "unpaid" && (
        <div className="card"><h3>Payment reminder</h3>
          <p className="note" style={{ marginTop: 0 }}>Waiting since {fmtDate(s.arrived_at)}. Send this if the customer hasn&apos;t come to pay and collect.</p>
          <NotifyBlock s={s} kind="reminder" to="receiver" />
          <ReminderAuto s={s} />
        </div>
      )}
      {(s.status === "arrived" || s.status === "collected") && (
        <div className="card"><h3>Arrival notice</h3><NotifyBlock s={s} kind="arrived" to="receiver" />
          <details style={{ marginTop: 10 }}><summary className="sub" style={{ cursor: "pointer" }}>Also tell the sender</summary><NotifyBlock s={s} kind="arrived" to="sender" /></details>
        </div>
      )}
      {["transit", "arrived", "collected"].includes(s.status) && <div className="card"><h3>Departure notice</h3><NotifyBlock s={s} kind="departed" to="receiver" /></div>}
      <div className="card"><h3>Goods received notice</h3><NotifyBlock s={s} kind="received" to="receiver" />
        <details style={{ marginTop: 10 }}><summary className="sub" style={{ cursor: "pointer" }}>Send receipt to the sender</summary><NotifyBlock s={s} kind="received" to="sender" /></details>
      </div>
      <div className="card"><h3>Receipt and stickers</h3><Slip s={s} company={company} />
        <PrintActions s={s} />
      </div>
      {!!s.edit_log?.length && (
        <div className="card"><h3>Changes after saving</h3>
          <ul className="editlog">{[...s.edit_log].reverse().map((e, i) => (
            <li key={i}><div className="sub">{fmtDate(e.at)} · {e.by}</div>
              {Object.entries(e.changes).map(([k, [a, b]]) => <div key={k}><b>{k}</b>: {a ? <><s>{a}</s> → </> : null}{b}</div>)}
            </li>))}
          </ul>
        </div>
      )}
      <ShipmentClaims s={s} />
      {can("delete") && (
        <div className="card"><h3>Record</h3>
          {confirmDel
            ? <div className="confirm">Delete {s.no} permanently? <button className="btn sm danger" onClick={async () => { ui.close(); if (await remove("shipments", s.id)) toast("Consignment deleted"); }}>Delete</button><button className="btn sm" onClick={() => setConfirmDel(false)}>Keep</button></div>
            : <button className="btn sm danger" onClick={() => setConfirmDel(true)}>Delete consignment</button>}
        </div>
      )}
    </>
  );
}

/** Money spent on this trip (TRA, Mizani, fuel, ...) and what is left after rent and expenses. */
function TripExpenses({ trip: t }: { trip: Trip }) {
  const { expenses, hasExpenses, can, tripShips } = useStore();
  const ui = useUi();
  const [adding, setAdding] = useState(false);
  if (!hasExpenses || !can("expenses")) return null;
  const L = tripExpenses(expenses, t.id).sort((a, b) => a.spent_on.localeCompare(b.spent_on) || a.created_at.localeCompare(b.created_at));
  const spent = sumExp(L);
  const x = tripTotals(tripShips(t));
  const rent = Number(t.rent_cost || 0);
  const net = x.billed - rent - spent;
  return (
    <div className="card"><div className="ph" style={{ marginBottom: 4 }}><h3 style={{ margin: 0 }}>Trip expenses{L.length ? ` · TZS ${tzs(spent)}` : ""}</h3>
      {can("receive") && !adding && <button className="btn sm" onClick={() => setAdding(true)}>+ Add expenses</button>}</div>
      {adding && <div style={{ margin: "8px 0 12px" }}><ExpenseBatch trip={t} onDone={() => setAdding(false)} /></div>}
      {L.map((e) => (
        <button className="texp-row" key={e.id} onClick={() => ui.openExpense(e.id)}>
          <span style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}><span className="xp-badge xb-trip">{catBadge(e.category)}</span><span style={{ minWidth: 0 }}><b>{e.category}</b><div className="sub">{[e.paid_to, fmtDay(e.spent_on + "T12:00:00"), regShort(e.station)].filter(Boolean).join(" · ")}</div></span></span>
          <b className="num">{tzs(e.amount)}</b>
        </button>
      ))}
      {!L.length && !adding && <p className="sub" style={{ margin: "4px 0 0" }}>No expenses yet. Add TRA, Mizani, fuel, driver allowance and other charges for this trip.</p>}
      <div className="tnet">
        <div><div className="lbl">Collections</div><div className="v num">{tzs(x.billed)}</div></div>
        <div><div className="lbl">Rent</div><div className="v num">{rent ? tzs(rent) : "—"}</div></div>
        <div><div className="lbl">Expenses</div><div className="v num">{tzs(spent)}</div></div>
        <div><div className="lbl">Left after costs</div><div className="v num" style={{ color: net < 0 ? "var(--bad)" : "var(--good)" }}>{tzs(net)}</div></div>
      </div>
    </div>
  );
}

/** On the road: take consignments off this truck and put them on another truck (breakdown, transfer). */
function MoveToTruck({ trip: t }: { trip: Trip }) {
  const { tripShips, trips, vehicles, insert, patch, me, toast, company } = useStore();
  const ui = useUi();
  const air = isAir(company);
  const onTruck = tripShips(t).filter((s) => s.status === "transit");
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string[]>([]);
  const [to, setTo] = useState("");
  const [nt, setNt] = useState({ plate: "", driver: "", driver_phone: "" });
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const others = trips.filter((x) => x.id !== t.id && (x.status === "loading" || x.status === "departed"))
    .sort((a, b) => (a.dest === t.dest ? 0 : 1) - (b.dest === t.dest ? 0 : 1) || (a.status === "departed" ? 0 : 1) - (b.status === "departed" ? 0 : 1));
  if (air || !onTruck.length) return null;
  const all = pick.length === onTruck.length;
  const toggle = (id: string) => setPick((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  async function move() {
    if (!pick.length) return setErr("Tick the consignments to move.");
    let target = others.find((x) => x.id === to) || null;
    const at = new Date().toISOString();
    setBusy(true); setErr("");
    if (to === "new") {
      const plate = nt.plate.trim().toUpperCase().replace(/\s+/g, " ");
      if (!plate) { setBusy(false); return setErr("Enter the plate number of the new truck."); }
      if (plateKey(plate) === plateKey(t.plate)) { setBusy(false); return setErr("That is the same truck."); }
      if (trips.some((x) => plateKey(x.plate) === plateKey(plate) && x.status !== "arrived")) { setBusy(false); return setErr(`${plate} already has an open trip. Pick it from the list instead.`); }
      const saved = vehicles.find((v) => plateKey(v.plate) === plateKey(plate));
      target = await insert<Trip>("trips", {
        no: `TRIP-${at.slice(2, 10).replace(/-/g, "")}-${t.dest}-${Math.floor(Math.random() * 900) + 100}`,
        plate, driver: nt.driver.trim() || saved?.driver || "", driver_phone: nt.driver_phone.trim() || saved?.driver_phone || "",
        target: 0, target_set_by: null, origin: t.origin, dest: t.dest,
        status: "departed", departed_at: at, departed_by: me.full_name, created_by: me.id, created_by_name: me.full_name,
      });
      if (!target) { setBusy(false); return; }
    }
    if (!target) { setBusy(false); return setErr("Choose the truck that takes the goods."); }
    const status = target.status === "departed" ? "transit" : "loaded";
    const why = reason.trim();
    let ok = 0;
    for (const s of onTruck.filter((x) => pick.includes(x.id))) {
      const entry = { at, by: me.full_name, changes: { Truck: [t.plate, `${target.plate}${why ? ` (${why})` : ""}`] as [string, string] } };
      if (await patch<Shipment>("shipments", s.id, { trip_id: target.id, status, ...(status === "loaded" ? { loaded_at: at, transit_at: null } : {}), edit_log: [...(s.edit_log || []), entry] })) ok++;
    }
    setBusy(false);
    if (!ok) return;
    toast(`${ok} consignment${ok === 1 ? "" : "s"} moved from ${t.plate} to ${target.plate}.`);
    setPick([]); setOpen(false); setTo(""); setNt({ plate: "", driver: "", driver_phone: "" }); setReason("");
    if (ok === onTruck.length) ui.openTrip(target.id);
  }

  return (
    <div className="card"><h3>Move goods to another truck</h3>
      {!open ? <>
        <p className="sub" style={{ margin: "0 0 8px" }}>Truck broke down or goods change trucks on the way? Take consignments off {t.plate} and put them on another truck.</p>
        <button className="btn" onClick={() => setOpen(true)}>Move goods…</button>
      </> : <>
        <label className="check" style={{ fontWeight: 600 }}><input type="checkbox" checked={all} onChange={() => setPick(all ? [] : onTruck.map((s) => s.id))} /> All {onTruck.length} consignments on {t.plate}</label>
        <div className="movelist">{onTruck.map((s) => (
          <label key={s.id} className="check"><input type="checkbox" checked={pick.includes(s.id)} onChange={() => toggle(s.id)} />
            <span><span className="mono">{s.no}</span> · <b>{goodsLabel(s)}</b> · {s.pkgs} pkg<div className="sub">{s.r_name} · {regShort(s.dest)}</div></span>
          </label>))}
        </div>
        <label className="f" style={{ marginTop: 10 }}>Move to
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose a truck…</option>
            <option value="new">A new truck (enter its plate)</option>
            {others.map((x) => <option key={x.id} value={x.id}>{x.plate} · {regShort(x.origin)} → {regShort(x.dest)} · {x.status === "departed" ? "on the road" : "loading"}</option>)}
          </select>
        </label>
        {to === "new" && (
          <div className="fields" style={{ marginTop: 10 }}>
            <label className="f">Plate number<input value={nt.plate} onChange={(e) => setNt({ ...nt, plate: e.target.value })} placeholder="T 123 ABC" list="move-plates" /></label>
            <datalist id="move-plates">{vehicles.map((v) => <option key={v.id} value={v.plate} />)}</datalist>
            <label className="f">Driver<input value={nt.driver} onChange={(e) => setNt({ ...nt, driver: e.target.value })} /></label>
            <label className="f">Driver phone<input value={nt.driver_phone} onChange={(e) => setNt({ ...nt, driver_phone: e.target.value })} inputMode="tel" /></label>
          </div>
        )}
        <label className="f" style={{ marginTop: 10 }}>Reason <small>optional</small><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. breakdown at Morogoro" /></label>
        <div className="err" role="alert">{err}</div>
        <div className="actions">
          <button className="btn primary" onClick={move} disabled={busy || !pick.length || !to}>{busy ? "Moving…" : `Move ${pick.length || ""} consignment${pick.length === 1 ? "" : "s"}`}</button>
          <button className="btn" onClick={() => { setOpen(false); setErr(""); }}>Cancel</button>
        </div>
        <p className="note">Each consignment keeps a record of the move (shown under &quot;Changes after saving&quot;). Goods put on a truck that is still loading go back to &quot;Loaded&quot;.</p>
      </>}
    </div>
  );
}

export function TripSheet({ id }: { id: string }) {
  const { tripById, tripShips, shipments, can, patch, patchMany, remove, me, toast, company } = useStore();
  const ui = useUi();
  const [confirm, setConfirm] = useState<"" | "depart" | "arrive" | "del">("");
  const arriveTrip = useArriveTrip();
  const t = tripById(id);
  const [target, setTarget] = useState(String(t?.target || ""));
  const [rent, setRent] = useState(String(t?.rent_cost || ""));
  const [lq, setLq] = useState("");
  if (!t) return <div className="sheet-h"><p className="sub">This trip no longer exists.</p><button className="btn sm" onClick={ui.close}>Close</button></div>;
  const list = tripShips(t);
  const air = isAir(company);
  const TL = tripStatusList(air);
  const idx = TL.findIndex((x) => x[0] === t.status);
  const times: Record<string, string | null> = { loading: t.created_at, departed: t.departed_at, arrived: t.arrived_at };
  const n = pkgsOf(list);
  const full = t.target > 0 && tripTotals(list).billed >= t.target;
  const now = () => new Date().toISOString();
  const waitingAll = shipments.filter((s) => s.status === "received" && s.origin === t.origin)
    .sort((a, b) => (a.dest === t.dest ? 0 : 1) - (b.dest === t.dest ? 0 : 1) || a.received_at.localeCompare(b.received_at));
  const waiting = lq.trim() ? waitingAll.filter((s) => shipMatches(s, lq)) : waitingAll;

  const depart = async () => {
    setConfirm("");
    const at = now();
    if (await patch<Trip>("trips", t.id, { status: "departed", departed_at: at, departed_by: me.full_name })) {
      await patchMany("shipments", list.map((s) => s.id), { status: "transit", transit_at: at });
      toast(`${air ? `MAWB ${t.mawb || t.no}` : t.plate} departed. ${company.sms_auto?.departed ? "Departure SMS are being sent." : "Send the departure notices."}`);
      smsAfter(list.map((s) => s.id), "departed", toast);
    }
  };
  const arrive = async () => { setConfirm(""); await arriveTrip(t); };

  return (
    <>
      <div className="sheet-h">
        <div><div className="lbl">{air ? `Master air waybill${t.plate && t.plate !== "TBA" ? ` · flight ${t.plate}` : ""}` : `Trip ${t.no}`}</div><h2><span className="mono">{air ? t.mawb || t.plate : t.plate}</span> · {regShort(t.origin)} → {regShort(t.dest)}</h2></div>
        <button className="btn sm" onClick={ui.close}>Close</button>
      </div>
      <div className="card">
        <div className="steps">{TL.map(([k, l], i) => <div key={k} className={i <= idx ? "done" : ""}>{l}<small>{times[k] ? fmtDay(times[k]) : " "}</small></div>)}</div>
        <dl className="kv" style={{ marginTop: 12 }}>
          {air ? <>
            <dt>Airline</dt><dd>{t.airline || "—"}</dd>
            <dt>Flight</dt><dd className="mono">{t.plate && t.plate !== "TBA" ? t.plate : "—"}</dd>
          </> : <dt>Driver</dt>}{!air && <dd>{t.driver || "—"} {t.driver_phone && <>· <span className="mono">{prettyPhone(t.driver_phone)}</span></>}</dd>}
          <dt>{air ? "Started by" : "Loaded by"}</dt><dd>{t.created_by_name || "—"}</dd>
          {t.departed_by && <><dt>Dispatched by</dt><dd>{t.departed_by}</dd></>}
          {t.ownership && !air && <><dt>Truck</dt><dd>{t.ownership === "rental" ? <>Rental{t.owner_name ? ` · owner ${t.owner_name}` : ""} · rent TZS {tzs(t.rent_cost || 0)} this trip</> : "Our own truck"}</dd></>}
        </dl>
        {t.ownership === "rental" && can("settings") && (
          <div className="actions" style={{ alignItems: "center" }}>
            <span className="sub">Rent this trip TZS</span>
            <input type="number" min={0} step={10000} value={rent} onChange={(e) => setRent(e.target.value)} style={{ width: 140 }} aria-label="Trip rent cost" />
            <button className="btn sm" onClick={async () => { if (await patch<Trip>("trips", t.id, { rent_cost: Number(rent) || 0 })) toast("Rent saved"); }}>Save rent</button>
          </div>
        )}
        <div style={{ marginTop: 12 }}><Meter trip={t} /></div>
        {can("target") && (
          <div className="actions" style={{ alignItems: "center" }}>
            <span className="sub">Target TZS</span>
            <input type="number" min={0} step={10000} value={target} onChange={(e) => setTarget(e.target.value)} style={{ width: 150 }} aria-label="Trip target" />
            <button className="btn sm primary" onClick={async () => { if (await patch<Trip>("trips", t.id, { target: Number(target) || 0, target_set_by: me.full_name })) toast("Trip target saved"); }}>Save target</button>
          </div>
        )}
        {t.target_set_by && <p className="note">Target set by {t.target_set_by}</p>}
      </div>
      <TripSummary trip={t} />
      <TripExpenses trip={t} />

      {t.status === "loading" && can("dispatch") && (
        <div className="card"><h3>Dispatch</h3>
          {full ? <p style={{ margin: "0 0 8px" }}><b>This {air ? "MAWB" : "truck"} has reached its collection target.</b> Close loading and send departure notices.</p>
            : <p className="sub" style={{ margin: "0 0 8px" }}>You can dispatch before the target is reached.</p>}
          {confirm === "depart"
            ? <div className="confirm go">Mark {air ? `MAWB ${t.mawb || t.no}` : t.plate} as departed with {list.length} consignment{list.length === 1 ? "" : "s"}? <button className="btn sm go" onClick={depart}>Yes, departed</button><button className="btn sm" onClick={() => setConfirm("")}>Not yet</button></div>
            : <button className="btn go" onClick={() => setConfirm("depart")} disabled={!list.length}>{air ? "Close MAWB & mark flight departed" : <>Close loading &amp; mark departed</>}</button>}
          {!list.length && can("delete") && (
            <div className="actions">
              {confirm === "del"
                ? <div className="confirm">Delete this empty trip? <button className="btn sm danger" onClick={async () => { ui.close(); await remove("trips", t.id); }}>Delete</button><button className="btn sm" onClick={() => setConfirm("")}>Keep</button></div>
                : <button className="btn sm danger" onClick={() => setConfirm("del")}>Delete empty trip</button>}
            </div>
          )}
        </div>
      )}
      {t.status === "departed" && can("dispatch") && (
        <div className="card"><h3>Arrival</h3>
          {confirm === "arrive"
            ? <div className="confirm go">Mark {air ? `MAWB ${t.mawb || t.no}` : t.plate} as {air ? "landed" : "arrived"} in {regShort(t.dest)}? <button className="btn sm primary" onClick={arrive}>Yes, {air ? "landed" : "arrived"}</button><button className="btn sm" onClick={() => setConfirm("")}>Not yet</button></div>
            : <button className="btn primary" onClick={() => setConfirm("arrive")}>Mark {air ? "landed" : "arrived"} in {regShort(t.dest)}</button>}
          <p className="note">All consignments on this {air ? "MAWB" : "vehicle"} move to &quot;{air ? "Landed" : "Arrived"}&quot; and arrival notices become ready.</p>
        </div>
      )}
      {t.status === "departed" && can("dispatch") && <MoveToTruck trip={t} />}
      {t.status === "arrived" && <FoundOnTrip trip={t} />}
      {t.status === "arrived" && <BulkNotices trip={t} kind="arrived" />}
      {t.status !== "loading" && <BulkNotices trip={t} kind="departed" />}

      {t.status === "loading" && (
        <>
          <div className="card"><h3>On this {air ? "MAWB" : "vehicle"} · {list.length}</h3>
            {list.map((s) => (
              <div className="lrow" key={s.id}>
                <div><span className="mono">{s.no}</span> · <b>{goodsLabel(s)}</b> · {s.pkgs} {air ? `pcs · ${kgFmt(cwOf(s))} kg` : "pkg"} · TZS {tzs(s.charge)}
                  <div className="sub">{s.r_name} · {regShort(s.dest)}{s.dest !== t.dest && <span style={{ color: "var(--amber)" }}> · drop on the way</span>}</div>
                </div>
                {can("load") && <button className="btn sm" onClick={() => patch<Shipment>("shipments", s.id, { status: "received", trip_id: null, loaded_at: null })}>Unload</button>}
              </div>
            ))}
            {!list.length && <p className="sub">Nothing loaded yet. Add consignments from the list below.</p>}
          </div>
          {can("load") && (
            <div className="card"><h3>Waiting at {regShort(t.origin)} · {lq.trim() ? `${waiting.length} of ${waitingAll.length}` : waitingAll.length}</h3>
              {waitingAll.length > 0 && (
                <div className="actions load-search" style={{ marginTop: 0 }}>
                  <div className="searchbox"><Icon name="search" /><input type="search" value={lq} onChange={(e) => setLq(e.target.value)} placeholder="Search name, phone or waybill" aria-label="Search consignments to load" /></div>
                  {lq && <button className="btn sm" onClick={() => setLq("")}>Clear</button>}
                </div>
              )}
              {waiting.map((s) => (
                <div className="lrow" key={s.id}>
                  <div><span className="mono">{s.no}</span> · <b>{goodsLabel(s)}</b> · {s.pkgs} {air ? `pcs · ${kgFmt(cwOf(s))} kg` : "pkg"} · TZS {tzs(s.charge)}
                    <div className="sub">{s.s_name ? `${s.s_name} → ` : ""}{s.r_name} <span className="mono">{prettyPhone(s.r_phone)}</span> · <b style={{ color: s.dest === t.dest ? "var(--good)" : "var(--muted)" }}>{regShort(s.dest)}</b> · {noPrice(s) ? <span className="pill no-price">No amount</span> : PAY_LABEL[s.pay]}</div>
                  </div>
                  <button className="btn sm primary" onClick={() => patch<Shipment>("shipments", s.id, { status: "loaded", trip_id: t.id, loaded_at: now() })}>{air ? "Add" : "Load"}</button>
                </div>
              ))}
              {!waiting.length && <p className="sub">{lq.trim() && waitingAll.length ? <>Nothing waiting matches &quot;{lq.trim()}&quot;.</> : <>No consignments waiting at this {air ? "warehouse" : "office"}.</>}</p>}
            </div>
          )}
        </>
      )}
      {t.status !== "loading" && (
        <div className="card"><h3>Manifest · {list.length} consignments, {n} {air ? `pieces, ${kgFmt(list.reduce((a, x) => a + cwOf(x), 0))} kg` : "packages"}</h3>
          <div className="actions" style={{ marginTop: 0 }}><button className="btn sm" onClick={() => downloadManifest(t, list, company)}>Manifest (PDF)</button></div>
          <div className="ledger" style={{ border: 0 }}><table className="small manifest" style={{ minWidth: 0 }}>
            <thead><tr><th>Waybill</th><th>Sender → receiver</th><th>Goods</th><th className="r">Pkgs</th><th className="r">TZS</th><th>Payment</th></tr></thead>
            <tbody>{list.map((s) => (
              <tr key={s.id} className="row" onClick={() => ui.openShip(s.id)}>
                <td className="mono wb">{s.no}{s.found_on_arrival && <span className="tag-found">Found</span>}<div className="sub"><StatusPill s={s.status} /></div></td>
                <td>{s.s_name || "—"} → <b>{s.r_name}</b><div className="sub mono">{prettyPhone(s.r_phone)} · {regShort(s.dest)}</div></td>
                <td>{goodsLabel(s)}</td>
                <td className="r num">{s.pkgs}</td>
                <td className="r num">{tzs(s.charge)}</td>
                <td>{noPrice(s) ? <span className="pill no-price">No amount</span> : <PayPill pay={s.pay} part={isPart(s)} />}</td>
              </tr>))}</tbody>
            <tfoot><tr><td colSpan={3}>Total</td><td className="r num">{n}</td><td className="r num">{tzs(list.reduce((a, s) => a + Number(s.charge || 0), 0))}</td><td /></tr></tfoot>
          </table></div>
        </div>
      )}
    </>
  );
}

/** Print the receipt for the sender and one sticker per package (no amounts, names or phone numbers). */
export function PrintActions({ s }: { s: Shipment }) {
  const { company, toast, accounts } = useStore();
  const prefs = usePrinterPrefs();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false);
  const n = packages(s).length;
  const pdf = prefs?.mode === "pdf";
  const account = accounts.find((a) => a.id === s.account_id)?.name;
  const run = async (kind: PrintKind) => {
    setBusy(true);
    try { toast(await printSlips(kind, s, company, { account })); }
    catch (e) { const m = (e as Error).message; if (m === "NEEDS_PAIRING") { setSetup(true); toast("Choose the printer for this device first.", true); } else toast(m || "Couldn't print. Try again.", true); }
    setBusy(false);
  };
  return (
    <>
      <div className="actions" style={{ marginTop: 20 }}>
        <button className="btn primary" disabled={busy || !prefs} onClick={() => run("receipt")}>{pdf ? "Receipt (PDF)" : "Print receipt"}</button>
        <button className="btn" disabled={busy || !prefs} onClick={() => run("stickers")}>{pdf ? `${n} sticker${n === 1 ? "" : "s"} (PDF)` : `Print ${n} sticker${n === 1 ? "" : "s"}`}</button>
        {!pdf && <button className="btn" disabled={busy} onClick={async () => { setBusy(true); try { await downloadReceipt(s, company, account); } catch { toast("Couldn't make the PDF.", true); } setBusy(false); }}>Receipt PDF</button>}
      </div>
      <p className="note">One receipt for the customer. Stickers are separate: one per package, to paste on the goods, with the waybill number, route, package number and a QR code (no amount, names or phone numbers).</p>
      <div className="printer-line sub">Printer: <b>{prefs ? modeLabel(prefs) : "…"}</b> · <button className="link" onClick={() => setSetup(!setup)} aria-expanded={setup}>{setup ? "Hide printer settings" : "Printer settings"}</button></div>
      {setup && <div className="paybox" style={{ marginTop: 8 }}><PrinterSetup onDone={() => setSetup(false)} /></div>}
    </>
  );
}

/** On a consignment that was found on an arrived truck: where it came from and the Admin's check. */
export function FoundCard({ s }: { s: Shipment }) {
  const { tripById, me, patch, toast, company } = useStore();
  const ui = useUi();
  const t = tripById(s.trip_id);
  const checked = !!s.checked_at;
  return (
    <div className={`card found${checked ? "" : " unchecked"}`}>
      <h3>Found on arrival</h3>
      <p style={{ margin: 0 }}>Not recorded at loading. Found on {t ? <a href="#" className="mono" onClick={(e) => { e.preventDefault(); ui.openTrip(t.id); }}>{t.plate}</a> : `the ${terms(company).vehicle}`} in {regShort(s.dest)} and recorded by <b>{s.created_by_name || "—"}</b> on {fmtDate(s.received_at)}.</p>
      {s.found_note && <p className="sub" style={{ margin: "6px 0 0" }}>&ldquo;{s.found_note}&rdquo;</p>}
      <div className="actions" style={{ alignItems: "center" }}>
        {checked
          ? <span className="pill pay-paid">Checked by {s.checked_by || "Admin"} · {fmtDay(s.checked_at!)}</span>
          : <span className="pill pay-unpaid">Not yet checked by the Admin</span>}
        {me.role === "admin" && !checked && (
          <button className="btn sm primary" onClick={async () => { if (await patch<Shipment>("shipments", s.id, { checked_by: me.full_name, checked_at: new Date().toISOString() })) toast("Marked as checked"); }}>Mark checked</button>
        )}
        {me.role === "admin" && checked && (
          <button className="btn sm" onClick={() => patch<Shipment>("shipments", s.id, { checked_by: null, checked_at: null })}>Undo check</button>
        )}
      </div>
      {me.role === "admin" && !checked && <p className="note">Check the goods, receiver and charge. If the charge is wrong, delete this record and key it in again.</p>}
    </div>
  );
}

/** On an arrived trip: goods found on the truck that weren't recorded at loading, and a button to add more. */
function FoundOnTrip({ trip }: { trip: Trip }) {
  const { tripShips, me, company } = useStore();
  const ui = useUi();
  const found = tripShips(trip).filter((s) => s.found_on_arrival);
  const allowed = canRecordFound(me.role, company);
  if (!allowed && !found.length) return null;
  return (
    <div className="card"><h3>Goods found on this {terms(company).vehicle}{found.length ? ` · ${found.length}` : ""}</h3>
      {found.map((s) => (
        <div className="lrow" key={s.id}>
          <div><a href="#" className="mono" onClick={(e) => { e.preventDefault(); ui.openShip(s.id); }}>{s.no}</a> · {goodsLabel(s)} · {s.pkgs} pkg · TZS {tzs(s.charge)}<div className="sub">{s.r_name} · by {s.created_by_name}</div></div>
          <span className={`pill ${s.checked_at ? "pay-paid" : "pay-unpaid"}`}>{s.checked_at ? "Checked" : "To check"}</span>
        </div>
      ))}
      {allowed
        ? <><button className="btn" onClick={() => ui.recordFound(trip.id)}>Record goods found on this {terms(company).vehicle}</button>
          <p className="note">For goods that came off {trip.plate} but were never recorded at loading. You enter the receiver and the proper charge; {me.role === "admin" ? "your records count as checked." : "the Admin checks each one."}</p></>
        : <p className="note">Only the Admin can record found goods.</p>}
    </div>
  );
}

/** Payment of a consignment: paid / not paid / monthly bill, and discounts before payment. */
function PaymentCard({ s }: { s: Shipment }) {
  const { can, patch, me, toast, accounts, hasExtras, shipPayments, takePayment, hasPart } = useStore();
  const ui = useUi();
  const [method, setMethod] = useState(METHODS[0]);
  const bal = balanceOf(s);
  const [amount, setAmount] = useState("");
  const pays = shipPayments.filter((x) => x.shipment_id === s.id).sort((a, b) => a.paid_at.localeCompare(b.paid_at));
  const [disc, setDisc] = useState<{ open: boolean; amount: string; reason: string }>({ open: false, amount: "", reason: "" });
  const [billTo, setBillTo] = useState("");
  const P = (v: Partial<Shipment>) => patch<Shipment>("shipments", s.id, v);
  const now = () => new Date().toISOString();
  const d = Number(s.discount || 0);
  const gross = Number(s.gross_charge ?? Number(s.charge) + d);
  const acct = accounts.find((a) => a.id === s.account_id);
  const active = accounts.filter((a) => a.active);
  const saveDiscount = async () => {
    const amt = Math.round(Number(disc.amount) || 0);
    if (amt < 0 || amt > gross) return toast(`The discount must be between 0 and TZS ${tzs(gross)}.`, true);
    if (amt > 0 && !disc.reason.trim()) return toast("Write the reason for the discount.", true);
    // The database works out the charge too; sending it keeps the screen right straight away.
    if (await P({ discount: amt, discount_reason: amt ? disc.reason.trim() : "", discount_by: amt ? me.full_name : null, discount_at: amt ? now() : null, gross_charge: gross, charge: gross - amt })) {
      toast(amt ? `Discount of TZS ${tzs(amt)} recorded. New total TZS ${tzs(gross - amt)}.` : "Discount removed.");
      setDisc({ open: false, amount: "", reason: "" });
    }
  };
  return (
    <div className="card"><h3>Payment</h3>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div>
          <span className="mono" style={{ fontSize: 17, fontWeight: 600 }}>TZS {tzs(s.charge)}</span> <PayPill pay={s.pay} part={isPart(s)} />
          {isPart(s) && <div className="sub"><b>TZS {tzs(paidOf(s))}</b> paid · <b style={{ color: "var(--bad)" }}>TZS {tzs(bal)}</b> balance</div>}
          {d > 0 && <div className="sub">TZS {tzs(gross)} − discount TZS {tzs(d)}{s.discount_reason ? ` (“${s.discount_reason}”)` : ""}{s.discount_by ? ` · by ${s.discount_by}` : ""}</div>}
          {s.pay === "paid" && s.paid_at && <div className="sub">{s.method || ""} · {fmtDate(s.paid_at)}{s.paid_by ? " · by " + s.paid_by : ""}</div>}
          {s.pay === "bill" && <div className="sub">On the monthly bill of <a href="#" onClick={(e) => { e.preventDefault(); ui.openAccount(s.account_id!); }}>{acct?.name || "an account"}</a></div>}
        </div>
        {(s.pay === "paid" || isPart(s)) && can("undo") && <button className="btn sm" onClick={() => P({ pay: "unpaid", paid_at: null, method: null, paid_by: null, ...(isPart(s) ? { paid_amount: 0 } : {}) })}>{isPart(s) ? "Clear payments" : "Mark not paid"}</button>}
        {s.pay === "bill" && can("undo") && <button className="btn sm" onClick={() => P({ pay: "unpaid", account_id: null })}>Take off the bill</button>}
        {s.pay === "unpaid" && can("pay") && !noPrice(s) && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {hasPart && <input type="number" min={0} step={500} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={tzs(bal)} style={{ width: 120 }} aria-label="Payment amount" title="Leave empty to pay the full balance" />}
            <select value={method} onChange={(e) => setMethod(e.target.value)} style={{ width: "auto" }} aria-label="Payment method">{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
            <button className="btn primary sm" onClick={async () => {
              const a = amount.trim() === "" ? bal : Math.round(Number(amount) || 0);
              if (!(a > 0) || a > bal) return toast(`Enter an amount from 1 to TZS ${tzs(bal)}.`, true);
              if (await takePayment(s, a, method)) { setAmount(""); toast(a >= bal ? `TZS ${tzs(a)} received. Fully paid.` : `TZS ${tzs(a)} received. Balance TZS ${tzs(bal - a)}.`); }
            }}>{hasPart ? "Record payment" : "Record payment"}</button>
          </div>
        )}
      </div>
      {s.pay === "unpaid" && hasPart && can("pay") && !noPrice(s) && <p className="note" style={{ margin: "6px 0 0" }}>Enter part of the amount for a part payment, or leave it empty to take the full balance.</p>}
      {pays.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div className="lbl">Payments</div>
          {pays.map((x) => <div className="lrow" key={x.id}><div><b className="num">TZS {tzs(x.amount)}</b> <span className="sub">· {x.method || "—"}{x.station ? ` · at ${regShort(x.station)}` : ""}</span><div className="sub">{fmtDate(x.paid_at)}{x.paid_by ? ` · by ${x.paid_by}` : ""}</div></div></div>)}
        </div>
      )}
      {s.pay === "unpaid" && !isPart(s) && can("bill") && hasExtras && active.length > 0 && (
        <div className="actions" style={{ alignItems: "center" }}>
          <span className="sub">or put on a monthly bill:</span>
          <select value={billTo} onChange={(e) => setBillTo(e.target.value)} style={{ width: "auto" }} aria-label="Bill account"><option value="">Choose customer…</option>{active.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <button className="btn sm" disabled={!billTo} onClick={async () => { if (await P({ pay: "bill", account_id: billTo })) toast("Put on the monthly bill"); }}>Put on bill</button>
        </div>
      )}
      {s.pay !== "paid" && can("pay") && hasExtras && !noPrice(s) && (
        disc.open ? (
          <div className="paybox">
            <div className="fields">
              <label className="f">Discount (TZS)<input type="number" min={0} step={500} value={disc.amount} onChange={(e) => setDisc({ ...disc, amount: e.target.value })} aria-label="Discount amount" /></label>
              <label className="f">Reason<input value={disc.reason} onChange={(e) => setDisc({ ...disc, reason: e.target.value })} placeholder="e.g. Regular customer, asked at collection" aria-label="Discount reason" /></label>
            </div>
            <p className="note" style={{ margin: "6px 0 0" }}>Before discount TZS {tzs(gross)} → new total <b>TZS {tzs(Math.max(0, gross - (Number(disc.amount) || 0)))}</b></p>
            <div className="actions"><button className="btn sm primary" onClick={saveDiscount}>Save discount</button><button className="btn sm" onClick={() => setDisc({ open: false, amount: "", reason: "" })}>Cancel</button></div>
          </div>
        ) : <div className="actions"><button className="btn sm" onClick={() => setDisc({ open: true, amount: d ? String(d) : "", reason: s.discount_reason || "" })}>{d ? "Change discount" : "Give a discount"}</button></div>
      )}
    </div>
  );
}

/** Claims on this consignment, and a button to report lost / damaged / broken goods. */
function ShipmentClaims({ s }: { s: Shipment }) {
  const { claims, can, hasExtras } = useStore();
  const ui = useUi();
  if (!hasExtras) return null;
  const mine = claims.filter((c) => c.shipment_id === s.id || (c.waybill && c.waybill === s.no));
  if (!mine.length && !can("claims")) return null;
  return (
    <div className="card"><h3>Problems with these goods</h3>
      {mine.map((c) => (
        <div className="lrow" key={c.id}>
          <div><a href="#" onClick={(e) => { e.preventDefault(); ui.openClaim(c.id); }}><b>{c.customer_name}</b></a> · <span className={`pill claim-${c.kind}`}>{c.kind}</span><div className="sub">compensation TZS {tzs(c.compensation)}</div></div>
        </div>
      ))}
      {can("claims") && <button className="btn sm" onClick={() => ui.reportClaim(s.id)}>Report lost or damaged goods</button>}
    </div>
  );
}

/** Automatic reminders for one consignment: how many went out, and a switch to stop them. */
function ReminderAuto({ s }: { s: Shipment }) {
  const { company, patch, toast, me } = useStore();
  const days = Number(company.sms_auto?.reminder_days || 0);
  if (!days) return null;
  const max = Number(company.sms_auto?.reminder_max || REMINDER_MAX);
  const sent = remindersSent(s);
  const stopped = !!s.no_reminders;
  const toggle = async () => {
    if (await patch<Shipment>("shipments", s.id, { no_reminders: !stopped })) toast(stopped ? "Automatic reminders back on for this consignment." : "Automatic reminders stopped for this consignment.");
  };
  return (
    <div className="rem-auto">
      <span>{stopped ? <>⏸ Automatic reminders <b>stopped</b> for this consignment.</> : sent >= max ? <>Automatic reminders finished: <b>{sent} of {max}</b> sent.</> : <>🔔 Automatic reminder every {days} day{days === 1 ? "" : "s"}: <b>{sent} of {max}</b> sent.</>}</span>
      {me.role !== "ceo" && sent < max && <button className="btn sm" onClick={toggle}>{stopped ? "Restart reminders" : "Stop reminders"}</button>}
    </div>
  );
}
