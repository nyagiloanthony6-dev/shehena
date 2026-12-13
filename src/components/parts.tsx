"use client";
import { useEffect, useState } from "react";
import { qr } from "./stickers";
import { useStore } from "./store";
import { useUi } from "./CargoApp";
import { sendSmsNow } from "@/app/app/sms-actions";
import { smsAfter } from "./sms";
export { smsAfter };
import { canRecordFound, sumPaid, sumBalance, balanceOf, isPart, paidOf,
  PAY_LABEL, type Pay, cwOf, isAir, kgFmt, terms, fmtDate, fmtDay, goodsLabel, intlPhone, itemsOf, message, pkgsOf, prettyPhone, regName, regShort, stLabel, tLabel, tzs,
  type Company, type NoticeKind, type NoticeTo, type Shipment, type Trip,
  POWERED_BY, WEBSITE,
  officeLine,
} from "@/lib/domain";

export const StatusPill = ({ s }: { s: string }) => { const { company } = useStore(); return <span className={`pill st-${s}`}>{stLabel(s, isAir(company))}</span>; };
export const TripPill = ({ s }: { s: string }) => { const { company } = useStore(); return <span className={`pill st-${s}`}>{tLabel(s, isAir(company))}</span>; };
/** Second line under a trip's plate: the driver for trucks; the MAWB and airline for flights. */
export const tripSub = (t: Trip) => t.mawb || t.airline ? [t.mawb ? `MAWB ${t.mawb}` : "", t.airline].filter(Boolean).join(" · ") : t.driver || "";
export const PayPill = ({ pay, long, part }: { pay: Pay; long?: boolean; part?: boolean }) => (
  part && pay === "unpaid"
    ? <span className="pill pay-part">{long ? "Part paid – balance due on collection" : "Part paid"}</span>
    : <span className={`pill pay-${pay}`}>{pay === "unpaid" && long ? "Not paid – due on collection" : PAY_LABEL[pay]}</span>
);
export const Example = () => null;



/** Mark a truck arrived: the trip and every consignment still in transit on it. */
export function useArriveTrip() {
  const { patch, patchMany, tripShips, me, toast, company } = useStore();
  return async (t: Trip) => {
    const at = new Date().toISOString();
    if (await patch<Trip>("trips", t.id, { status: "arrived", arrived_at: at, arrived_by: me.full_name })) {
      const ids = tripShips(t).filter((s) => s.status === "transit").map((s) => s.id);
      await patchMany("shipments", ids, { status: "arrived", arrived_at: at });
      toast(`${t.plate} ${isAir(company) ? "landed" : "arrived"}. ${company.sms_auto?.arrived ? "Arrival SMS are being sent." : "Send the arrival notices."}`);
      smsAfter(ids, "arrived", toast);
      return true;
    }
    return false;
  };
}

export function tripTotals(list: Shipment[]) {
  const billed = list.reduce((a, x) => a + Number(x.charge || 0), 0);
  const paid = sumPaid(list);
  return {
    n: list.length, pkgs: pkgsOf(list), billed, paid, cw: list.reduce((a, x) => a + cwOf(x), 0),
    due: sumBalance(list),
    senders: new Set(list.map((x) => intlPhone(x.s_phone))).size,
    receivers: new Set(list.map((x) => intlPhone(x.r_phone))).size,
    unpaidN: list.filter((x) => x.pay === "unpaid").length,
    onBill: list.filter((x) => x.pay === "bill").reduce((a, x) => a + Number(x.charge || 0), 0),
  };
}

export function Meter({ trip, compact }: { trip: Trip; compact?: boolean }) {
  const { tripShips } = useStore();
  const n = tripTotals(tripShips(trip)).billed;
  const tg = Number(trip.target) || 0;
  if (!tg) return <div className="meterlbl"><span>TZS <b className="num">{tzs(n)}</b> loaded</span><span>No target set</span></div>;
  const pct = Math.min(100, (n / tg) * 100);
  const full = n >= tg;
  return (
    <>
      <div className="meterlbl">
        <span>TZS <b className="num">{tzs(n)}</b> of <span className="num">{tzs(tg)}</span>{compact ? "" : " target"}</span>
        {full ? <span className="fullflag">TARGET REACHED</span>
          : <span>{Math.round((n / tg) * 100)}%{compact ? "" : ` · TZS ${tzs(tg - n)} to go`}</span>}
      </div>
      <div className={`meter${full ? " full" : ""}`} role="img" aria-label={`TZS ${tzs(n)} of ${tzs(tg)} target`}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </>
  );
}

export function TripCard({ trip, onOpen }: { trip: Trip; onOpen: (id: string) => void }) {
  const { tripShips, company } = useStore();
  const air = isAir(company);
  const x = tripTotals(tripShips(trip));
  return (
    <div className="trip" tabIndex={0} role="button" onClick={() => onOpen(trip.id)} onKeyDown={(e) => e.key === "Enter" && onOpen(trip.id)}>
      <div className="top"><span className="plate">{trip.plate}{trip.ownership === "rental" && <span className="tag-rental">Rental</span>}</span><TripPill s={trip.status} /></div>
      <div className="route">{regShort(trip.origin)}<i>→</i>{regShort(trip.dest)}</div>
      <div className="sub">{trip.no} · {tripSub(trip) || (air ? "No MAWB yet" : "No driver")}</div>
      <div className="tline">
        <span><b>{x.senders}</b> customer{x.senders === 1 ? "" : "s"}</span>
        <span><b>{x.pkgs}</b> {air ? "pcs" : "pkgs"}</span>
        {air && <span><b>{kgFmt(x.cw)}</b> kg</span>}
        <span>TZS <b>{tzs(x.billed)}</b></span>
        {x.due > 0 && <span style={{ color: "var(--bad)" }}>TZS <b style={{ color: "inherit" }}>{tzs(x.due)}</b> unpaid</span>}
      </div>
      <Meter trip={trip} compact />
      <div className="sub">
        {trip.status === "loading" ? `Started ${fmtDate(trip.created_at)}` : trip.status === "departed" ? `${air ? "Departed" : "Left"} ${fmtDate(trip.departed_at)}` : `${air ? "Landed" : "Arrived"} ${fmtDate(trip.arrived_at)}`}
      </div>
    </div>
  );
}

export function TripSummary({ trip }: { trip: Trip }) {
  const { tripShips, company } = useStore();
  const x = tripTotals(tripShips(trip));
  const air = isAir(company);
  return (
    <div className="tsum" aria-label="Load summary">
      <div><div className="lbl">Customers</div><div className="v">{x.senders}</div><div className="s">{x.receivers} receiver{x.receivers === 1 ? "" : "s"} · {x.n} consignment{x.n === 1 ? "" : "s"}</div></div>
      {air
        ? <div><div className="lbl">Chargeable weight</div><div className="v">{kgFmt(x.cw)}</div><div className="s">kg · {x.pkgs} pieces on this MAWB</div></div>
        : <div><div className="lbl">Packages</div><div className="v">{x.pkgs}</div><div className="s">on this truck</div></div>}
      <div><div className="lbl">Total collections</div><div className="v">{tzs(x.billed)}</div><div className="s">TZS · {tzs(x.paid)} paid</div></div>
      <div className={x.due ? "due" : ""}><div className="lbl">To collect</div><div className="v">{tzs(x.due)}</div><div className="s">TZS on delivery · {x.unpaidN} unpaid</div></div>
    </div>
  );
}

export function Slip({ s, company, servedBy, account }: { s: Partial<Shipment>; company: Company; servedBy?: string; account?: string }) {
  const pay = (s.pay || "unpaid") as Pay;
  const disc = Number(s.discount || 0);
  const gross = Number(s.gross_charge ?? (Number(s.charge || 0) + disc));
  const head = officeLine(company, s.origin || company.default_origin) || [company.branch, company.phone ? "Tel " + company.phone : ""].filter(Boolean).join(" · ");
  const collect = s.dest ? officeLine(company, s.dest) : "";
  const lines = itemsOf(s);
  const air = isAir(company);
  const cw = cwOf(s);
  return (
    <div className="slip">
      <div className="co">{company.name || "Your company"}</div>
      {head && <div className="sub">{collect && s.origin ? `${regShort(s.origin)}: ` : ""}{head}</div>}
      {collect && <div className="sub">{regShort(s.dest || "")}: {collect}</div>}
      <div className="lbl" style={{ marginTop: 12 }}>{air ? "Air cargo receipt · HAWB no." : "Cargo receipt · Waybill no."}</div>
      <div className="no">{s.no || "—"}</div>
      <dl>
        <dt>Date</dt><dd>{fmtDate(s.received_at || new Date().toISOString())}</dd>
        <dt>Sender</dt><dd>{s.s_name || "—"}<br /><span className="mono sub">{prettyPhone(s.s_phone)}</span></dd>
        <dt>Receiver</dt><dd>{s.r_name || "—"}<br /><span className="mono sub">{prettyPhone(s.r_phone)}</span></dd>
        <dt>Route</dt><dd>{regName(s.origin || "")} → {regName(s.dest || "")}</dd>
      </dl>
      <hr />
      {air ? (
        <table className="slip-items">
          <thead><tr><th>Item</th><th className="num">Pcs</th><th className="num">Chg. kg</th><th className="num">TZS</th></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i}><td>{l.name || "—"}{l.rate ? <div className="sub">{kgFmt(l.kg)} kg actual · {kgFmt(l.vol)} vol · @ {tzs(l.rate)}/kg</div> : null}</td><td className="num">{l.pkgs}</td><td className="num">{kgFmt(l.cw ?? l.kg)}</td><td className="num">{tzs(l.charge)}</td></tr>)}</tbody>
        </table>
      ) : lines.length > 1 ? (
        <table className="slip-items">
          <thead><tr><th>Item</th><th className="num">Pkgs</th><th className="num">TZS</th></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i}><td>{l.name || "—"}</td><td className="num">{l.pkgs}</td><td className="num">{tzs(l.charge)}</td></tr>)}</tbody>
        </table>
      ) : null}
      <dl>
        {lines.length > 1 || air ? null : <><dt>Item</dt><dd>{s.item || "—"}</dd></>}
        <dt>{air ? "Pieces" : lines.length > 1 ? "Total packages" : "Packages"}</dt><dd className="num">{s.pkgs || "—"}</dd>
        {air ? <><dt>Actual weight</dt><dd className="num">{kgFmt(s.kg)} kg</dd><dt>Chargeable weight</dt><dd className="num">{kgFmt(cw)} kg</dd></>
          : s.kg ? <><dt>Weight</dt><dd className="num">{s.kg} kg</dd></> : null}
        {s.notes ? <><dt>Notes</dt><dd>{s.notes}</dd></> : null}
      </dl>
      <hr />
      {disc > 0 && (
        <dl>
          <dt>Subtotal</dt><dd className="num">TZS {tzs(gross)}</dd>
          <dt>Discount</dt><dd className="num">− TZS {tzs(disc)}{s.discount_reason ? <span className="sub"> · {s.discount_reason}</span> : null}</dd>
        </dl>
      )}
      <div className="big"><span>{disc > 0 ? "Total to pay" : lines.length > 1 ? "Total charge" : "Charge"}</span><b>TZS {tzs(s.charge)}</b></div>
      <div className="big" style={{ marginTop: 6 }}><span>Payment</span>
        <span className={`pill pay-${isPart(s) ? "part" : pay}`}>{pay === "paid" ? "Paid" + (s.method ? " · " + s.method : "") : pay === "bill" ? `Monthly bill${account ? " · " + account : ""}` : isPart(s) ? "Part paid" : "Not paid – due on collection"}</span>
      </div>
      {isPart(s) && <dl style={{ marginTop: 8 }}><dt>Paid now</dt><dd className="num">TZS {tzs(paidOf(s))}{s.method ? ` · ${s.method}` : ""}</dd><dt>Balance</dt><dd className="num"><b>TZS {tzs(balanceOf(s))}</b> due on collection</dd></dl>}
      <p className="sub" style={{ margin: "12px 0 0" }}>Served by {s.created_by_name || servedBy || "—"}. Keep this receipt. The receiver collects with ID and the waybill number.</p>
      <p className="sub" style={{ margin: "8px 0 0", textAlign: "center", fontSize: 11 }}>{POWERED_BY}<br />{WEBSITE}</p>
    </div>
  );
}

export async function downloadReceipt(s: Shipment, company: Company, account?: string) {
  (await receiptDoc(s, company, account)).save(`Receipt-${s.no}.pdf`);
}

/** The 80 mm receipt as a PDF document (first page), so stickers can be added after it. */
export async function receiptDoc(s: Shipment, company: Company, account?: string) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: [80, 186 + (company.logo ? 20 : 0) + (officeLine(company, s.dest) ? 12 : 0) + Math.max(0, itemsOf(s).length - 1) * 6] });
  let y = 10;
  { const { pdfLogo } = await import("@/lib/logo"); const lg = await pdfLogo(doc, company.logo, 6, 5, 68, 16, "center"); if (lg.h) y = 5 + lg.h + 6; }
  const L = 6, W = 68;
  const line = (t: string, sz = 9, b = false) => {
    doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(sz);
    const w = doc.splitTextToSize(String(t), W); doc.text(w, L, y); y += w.length * sz * 0.42 + 1.6;
  };
  const pair = (k: string, v: string) => {
    doc.setFontSize(8.5); doc.setFont("helvetica", "normal"); doc.text(k, L, y);
    const w = doc.splitTextToSize(String(v), 44); doc.setFont("helvetica", "bold"); doc.text(w, L + 24, y); y += w.length * 3.8 + 1.2;
  };
  const dash = () => { doc.setLineDashPattern([1, 1], 0); doc.line(L, y, L + W, y); y += 4; };
  line((company.name || "Shehena").toUpperCase(), 13, true);
  const here = officeLine(company, s.origin) || [company.branch, company.phone ? "Tel " + company.phone : ""].filter(Boolean).join(" · ");
  const there = s.dest !== s.origin ? officeLine(company, s.dest) : "";
  line((there && here ? `${regShort(s.origin)}: ` : "") + (here || " "), 8);
  if (there) line(`${regShort(s.dest)}: ${there}`, 8);
  y += 2;
  const air = isAir(company);
  line(air ? "AIR CARGO RECEIPT - HAWB" : "CARGO RECEIPT", 8, true); line(s.no, 12, true); y += 1;
  pair("Date", fmtDate(s.received_at)); pair("Sender", [s.s_name, prettyPhone(s.s_phone)].filter(Boolean).join(", ") || "-");
  pair("Receiver", [s.r_name, prettyPhone(s.r_phone)].filter(Boolean).join(", ")); pair("Route", `${regName(s.origin)} to ${regName(s.dest)}`);
  dash();
  const lines = itemsOf(s);
  if (air) {
    doc.setFontSize(8); doc.setFont("helvetica", "bold");
    doc.text("Item", L, y); doc.text("Pcs", L + 36, y, { align: "right" }); doc.text("Chg kg", L + 50, y, { align: "right" }); doc.text("TZS", L + W, y, { align: "right" }); y += 4;
    doc.setFont("helvetica", "normal");
    for (const l of lines) {
      const w = doc.splitTextToSize(l.name, 28); doc.text(w, L, y);
      doc.text(String(l.pkgs), L + 36, y, { align: "right" }); doc.text(kgFmt(l.cw ?? l.kg), L + 50, y, { align: "right" }); doc.text(tzs(l.charge), L + W, y, { align: "right" });
      y += w.length * 3.6 + 1;
      if (l.rate) { doc.setFontSize(7); doc.text(`${kgFmt(l.kg)} kg actual, ${kgFmt(l.vol)} kg volume, @ ${tzs(l.rate)}/kg`, L, y); doc.setFontSize(8); y += 3.6; }
    }
    y += 1.5; pair("Pieces", String(s.pkgs)); pair("Actual weight", `${kgFmt(s.kg)} kg`); pair("Chargeable", `${kgFmt(cwOf(s))} kg`);
  } else if (lines.length > 1) {
    doc.setFontSize(8); doc.setFont("helvetica", "bold");
    doc.text("Item", L, y); doc.text("Pkgs", L + 46, y, { align: "right" }); doc.text("TZS", L + W, y, { align: "right" }); y += 4;
    doc.setFont("helvetica", "normal");
    for (const l of lines) {
      const w = doc.splitTextToSize(l.name, 38); doc.text(w, L, y);
      doc.text(String(l.pkgs), L + 46, y, { align: "right" }); doc.text(tzs(l.charge), L + W, y, { align: "right" });
      y += w.length * 3.6 + 1;
    }
    y += 1.5; pair("Total packages", String(s.pkgs));
  } else { pair("Item", s.item); pair("Packages", String(s.pkgs)); } if (s.kg && !air) pair("Weight", s.kg + " kg"); if (s.notes) pair("Notes", s.notes); dash();
  const disc = Number(s.discount || 0);
  if (disc > 0) { pair("Subtotal", "TZS " + tzs(s.gross_charge ?? Number(s.charge) + disc)); pair("Discount", "- TZS " + tzs(disc) + (s.discount_reason ? ` (${s.discount_reason})` : "")); }
  pair(disc > 0 ? "Total to pay" : lines.length > 1 ? "Total charge" : "Charge", "TZS " + tzs(s.charge));
  pair("Payment", s.pay === "paid" ? "PAID" + (s.method ? ` (${s.method})` : "") : s.pay === "bill" ? "MONTHLY BILL" + (account ? ` (${account})` : "") : isPart(s) ? `PART PAID - TZS ${tzs(paidOf(s))}${s.method ? ` (${s.method})` : ""}` : "NOT PAID - due on collection");
  if (isPart(s)) pair("Balance", `TZS ${tzs(balanceOf(s))} due on collection`);
  if (s.found_on_arrival) pair("Note", `Found on arrival at ${regShort(s.dest)}, recorded at destination`);
  if (s.runner_name && !s.runner_settled_at) pair("Delivery by", `${s.runner_name}${s.runner_phone ? ", " + s.runner_phone : ""}`);
  pair("Served by", s.created_by_name || "-"); dash();
  // Waybill QR, the same as on the thermal receipt: scanned to find the consignment at collection.
  { const img = await qr(s.no); y += 1; doc.addImage(img, "PNG", 40 - 12, y, 24, 24); y += 28; }
  line("Keep this receipt. The receiver collects with ID and the waybill number.", 7.5);
  y += 1; doc.setFont("helvetica", "normal"); doc.setFontSize(7);
  doc.text(POWERED_BY, 40, y, { align: "center" }); doc.text(WEBSITE, 40, y + 3.4, { align: "center" }); y += 7;
  return doc;
}

async function copy(text: string, toast: (m: string, e?: boolean) => void) {
  try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { toast("Copy isn't available here.", true); }
}

/** WhatsApp / SMS / Copy buttons; tapping WhatsApp or SMS logs the notice on the consignment. */
export function SendButtons({ s, kind, to }: { s: Shipment; kind: NoticeKind; to: NoticeTo }) {
  const { company, me, can, patch, toast, tripById } = useStore();
  const [busy, setBusy] = useState(false);
  if (!can("notify")) return null;
  // After update 0027 Shehena sends the SMS itself (from the company's SMS balance).
  const gateway = "sms_auto" in company;
  const phone = to === "sender" ? s.s_phone : s.r_phone;
  const txt = message(s, kind, to, company, tripById(s.trip_id)?.plate);
  const p = intlPhone(phone);
  const log = (channel: "WhatsApp" | "SMS") =>
    patch<Shipment>("shipments", s.id, { notices: [...(s.notices || []), { kind, to, channel, at: new Date().toISOString(), by: me.full_name }] });
  return (
    <>
      <a className="btn wa sm" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${p}?text=${encodeURIComponent(txt)}`} onClick={() => log("WhatsApp")}>WhatsApp</a>
      {gateway
        ? <button className="btn sm" disabled={busy} onClick={async () => { setBusy(true); const r = await sendSmsNow(s.id, kind, to); setBusy(false); toast(r.ok || r.error || "", !r.ok); }}>{busy ? "Sending…" : "Send SMS"}</button>
        : <a className="btn sm" href={`sms:+${p}?body=${encodeURIComponent(txt)}`} onClick={() => log("SMS")}>SMS</a>}
      <button className="btn sm" onClick={() => copy(txt, toast)}>Copy</button>
    </>
  );
}

export const sentLog = (s: Shipment, kind: NoticeKind, to: NoticeTo) => (s.notices || []).filter((n) => n.kind === kind && n.to === to);

export function NotifyBlock({ s, kind, to }: { s: Shipment; kind: NoticeKind; to: NoticeTo }) {
  const { company, tripById } = useStore();
  const phone = to === "sender" ? s.s_phone : s.r_phone;
  const name = to === "sender" ? s.s_name : s.r_name;
  const logs = sentLog(s, kind, to);
  return (
    <>
      <div className="to"><b>{to === "sender" ? "Sender" : "Receiver"}:</b> {name ? <>{name} · </> : null}<span className="mono">{prettyPhone(phone)}</span></div>
      <div className="msg">{message(s, kind, to, company, tripById(s.trip_id)?.plate)}</div>
      <div className="actions"><SendButtons s={s} kind={kind} to={to} /></div>
      {logs.length
        ? <ul className="log">{logs.map((n, i) => <li key={i}>✓ {(n as { auto?: boolean }).auto ? `SMS sent by ${n.by || "Shehena"}` : `Opened in ${n.channel} by ${n.by || "staff"}`} · {fmtDate(n.at)}</li>)}</ul>
        : <p className="note">Not sent yet.</p>}
    </>
  );
}

export function BulkNotices({ trip, kind }: { trip: Trip; kind: "departed" | "arrived" }) {
  const { tripShips, can, toast, company } = useStore();
  const list = [...tripShips(trip)].sort((a, b) => (a.pay === "unpaid" ? 0 : 1) - (b.pay === "unpaid" ? 0 : 1));
  const done = list.filter((s) => sentLog(s, kind, "receiver").length).length;
  const unpaid = list.filter((s) => s.pay === "unpaid");
  const unpaidAmt = unpaid.reduce((a, s) => a + Number(s.charge || 0), 0);
  return (
    <div className="card">
      <h3>{kind === "departed" ? "Departure notices" : "Arrival notices"} · <span className="num">{done} of {list.length}</span> sent</h3>
      {kind === "arrived" && unpaid.length > 0 && (
        <p style={{ margin: "0 0 8px", color: "var(--bad)" }}><b>{unpaid.length} receiver{unpaid.length === 1 ? " still owes" : "s still owe"} TZS {tzs(unpaidAmt)}.</b> Their message tells them the amount and how to pay before collecting.</p>
      )}
      <p className="note" style={{ marginTop: 0 }}>Tap WhatsApp or SMS for each receiver. The message opens ready to send.</p>
      {list.map((s) => {
        const l = sentLog(s, kind, "receiver");
        return (
          <div className="nrow" key={s.id}>
            <div style={{ minWidth: 0 }}>
              <b>{s.r_name}</b> <span className="mono sub">{prettyPhone(s.r_phone)}</span>
              <div className="sub"><span className="mono">{s.no}</span> · {goodsLabel(s)} · {s.pkgs} pkg{kind === "arrived" && <> · {s.pay === "unpaid" ? <span style={{ color: "var(--bad)" }}>Owes TZS {tzs(balanceOf(s))}{isPart(s) ? " (part paid)" : ""}</span> : <span style={{ color: "var(--good)" }}>{PAY_LABEL[s.pay]}</span>}</>}</div>
              {l.length ? <span className="tick">✓ Sent via {l[l.length - 1].channel}</span> : <span className="pending">Not sent</span>}
            </div>
            <div className="actions" style={{ margin: 0 }}><SendButtons s={s} kind={kind} to="receiver" /></div>
          </div>
        );
      })}
      {!list.length && <p className="sub">No consignments on this {terms(company).vehicle}.</p>}
      {list.length > 0 && can("notify") && (
        <>
          <div className="actions"><button className="btn sm" onClick={() => copy(list.map((s) => "+" + intlPhone(s.r_phone)).join(", "), toast)}>Copy all receiver numbers</button></div>
          <p className="note">For a bulk SMS service, paste the numbers there and send one message.</p>
        </>
      )}
    </div>
  );
}

export { fmtDay };

/** Trucks loaded, departed or arrived on a chosen day, with their totals. */
export function TrucksByDate({ initial = "departed" }: { initial?: "loaded" | "departed" | "arrived" }) {
  const { trips, tripShips, can, company } = useStore();
  const ui = useUi();
  const arrive = useArriveTrip();
  const W = terms(company), air = isAir(company);
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const [day, setDay] = useState(() => local(new Date()));
  const [basis, setBasis] = useState(initial);
  const field = (t: Trip) => (basis === "loaded" ? t.created_at : basis === "departed" ? t.departed_at : t.arrived_at);
  const list = trips.filter((t) => { const v = field(t); return !!v && local(new Date(v)) === day; })
    .sort((a, b) => String(field(a)).localeCompare(String(field(b))));
  const all = list.flatMap(tripShips);
  const step = (n: number) => { const d = new Date(day + "T12:00:00"); d.setDate(d.getDate() + n); setDay(local(d)); };
  return (
    <div className="panel bydate">
      <div className="ph" style={{ flexWrap: "wrap", gap: 8 }}>
        <div><h2>{W.Vehicles} by date</h2><div className="sub">{list.length} {W.vehicle}{list.length === 1 ? "" : "s"} · {all.length} consignments · {pkgsOf(all)} packages · TZS {tzs(all.reduce((a, s) => a + Number(s.charge || 0), 0))}</div></div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <div className="chips">{(["loaded", "departed", "arrived"] as const).map((k) => <button key={k} className="chip" aria-pressed={basis === k} onClick={() => setBasis(k)}>{k === "loaded" ? (air ? "Started" : "Loaded") : k === "departed" ? "Departed" : W.arrived}</button>)}</div>
          <button className="btn sm" onClick={() => step(-1)} aria-label="Previous day">‹</button>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} style={{ width: "auto" }} aria-label="Date" />
          <button className="btn sm" onClick={() => step(1)} aria-label="Next day">›</button>
        </div>
      </div>
      {list.length ? (
        <div className="ledger" style={{ border: 0, marginTop: 8 }}><table className="small" style={{ minWidth: 0 }}>
          <thead><tr><th>{W.Vehicle}</th><th>Route</th><th>Status</th><th className="r">Cons.</th><th className="r">Pkgs</th><th className="r">TZS</th><th className="r">To collect</th><th /></tr></thead>
          <tbody>{list.map((t) => { const L = tripShips(t), x = tripTotals(L); return (
            <tr key={t.id} className="row" onClick={() => ui.openTrip(t.id)}>
              <td><span className="mono wb" style={{ fontWeight: 600 }}>{t.plate}</span><div className="sub">{tripSub(t) || "—"}</div></td>
              <td>{regShort(t.origin)} → {regShort(t.dest)}<div className="sub">{fmtDate(field(t)).slice(-5)}</div></td>
              <td><TripPill s={t.status} /></td>
              <td className="r num">{x.n}</td><td className="r num">{x.pkgs}</td><td className="r num">{tzs(x.billed)}</td>
              <td className="r num" style={x.unpaidN ? { color: "var(--bad)" } : undefined}>{tzs(sumBalance(L))}</td>
              <td className="r" onClick={(e) => e.stopPropagation()}>{t.status === "departed" && can("dispatch") && <button className="btn sm primary" onClick={async () => { if (await arrive(t)) ui.openTrip(t.id); }}>{W.arrive}</button>}</td>
            </tr>); })}</tbody>
        </table></div>
      ) : <p className="quiet">No {W.vehicles} {basis === "loaded" && air ? "started" : basis === "arrived" && air ? "landed" : basis} on this date.</p>}
    </div>
  );
}

/**
 * Goods that came off an arrived truck but were not on its manifest: pick the truck (arrived in the
 * last 30 days, at this office for branch staff) and record them with a proper charge and receipt.
 */
export function FoundPicker({ label = "Record found goods", primary = false }: { label?: string; primary?: boolean }) {
  const { trips, me, company } = useStore();
  const ui = useUi();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("");
  if (!canRecordFound(me.role, company)) return null;
  const W = terms(company);
  const list = trips.filter((t) => t.status === "arrived" && (!me.station || t.dest === me.station) && Date.now() - new Date(t.arrived_at || 0).getTime() < 30 * 864e5)
    .sort((a, b) => (b.arrived_at || "").localeCompare(a.arrived_at || ""));
  if (!open) return <button className={`btn sm${primary ? " primary" : ""}`} type="button" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <span className="runner-give">
      {list.length ? <>
        <select value={id} onChange={(e) => setId(e.target.value)} autoFocus aria-label={`Arrived ${W.vehicle}`} style={{ width: "auto", minWidth: 220 }}>
          <option value="">Which {W.vehicle} were they found on?</option>
          {list.map((t) => <option key={t.id} value={t.id}>{t.plate} · {regShort(t.origin)} → {regShort(t.dest)} · arrived {fmtDate(t.arrived_at).slice(0, 11)}</option>)}
        </select>
        <button className="btn sm primary" type="button" disabled={!id} onClick={() => { setOpen(false); ui.recordFound(id); }}>Record goods</button>
      </> : <span className="sub">No {W.vehicle} has arrived{me.station ? ` at ${regShort(me.station)}` : ""} in the last 30 days.</span>}
      <button className="btn sm" type="button" onClick={() => setOpen(false)}>Cancel</button>
    </span>
  );
}

/** Page through a long list. Resets to page 1 when `resetKey` changes (new search or filter). */
/** Rows per page; 0 means all rows on one page. */
const PAGE_SIZES = [25, 50, 100, 200, 1000, 0];
const SIZE_KEY = "shehena.pageSize";
export function usePaged<T>(items: T[], resetKey: string, initialSize = 50) {
  // Rows per page is remembered on this device.
  const [size, setSizeState] = useState(initialSize);
  useEffect(() => {
    try { const v = localStorage.getItem(SIZE_KEY); const n = Number(v); if (v !== null && v !== "" && PAGE_SIZES.includes(n)) setSizeState(n); } catch { /* private mode */ }
  }, []);
  const setSize = (n: number) => { setSizeState(n); try { localStorage.setItem(SIZE_KEY, String(n)); } catch { /* private mode */ } };
  const [page, setPage] = useState(1);
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) { setKey(resetKey); setPage(1); }
  const per = size || Math.max(1, items.length); // "All"
  const pages = Math.max(1, Math.ceil(items.length / per));
  const cur = Math.min(page, pages);
  return {
    rows: items.slice((cur - 1) * per, cur * per),
    pager: { page: cur, pages, size, total: items.length, setPage, setSize: (n: number) => { setSize(n); setPage(1); } },
  };
}

type PagerState = ReturnType<typeof usePaged>["pager"];

/** "Showing 1–50 of 1,284", page numbers, Previous / Next and rows per page. Hidden when one page is enough. */
export function Pager({ pager, label = "consignments" }: { pager: PagerState; label?: string }) {
  const { page, pages, size, total, setPage, setSize } = pager;
  if (total <= 25) return null;
  const go = (n: number) => { setPage(n); if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" }); };
  const nums: (number | "…")[] = [];
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  const per = size || total;
  const a = (page - 1) * per + 1, b = Math.min(total, page * per);
  return (
    <nav className="pager" aria-label={`Pages of ${label}`}>
      <span className="sub">Showing <b>{a.toLocaleString("en-US")}–{b.toLocaleString("en-US")}</b> of {total.toLocaleString("en-US")}</span>
      {pages > 1 && (
        <div className="pages">
          <button className="btn sm" disabled={page === 1} onClick={() => go(page - 1)}>‹ Previous</button>
          {nums.map((n, i) => n === "…"
            ? <span key={`g${i}`} className="sub gap">…</span>
            : <button key={n} className={`btn sm pg${n === page ? " on" : ""}`} aria-current={n === page ? "page" : undefined} onClick={() => go(n)}>{n}</button>)}
          <button className="btn sm" disabled={page === pages} onClick={() => go(page + 1)}>Next ›</button>
        </div>
      )}
      <label className="perpage"><span className="sub">Per page</span>
        <select value={size} onChange={(e) => setSize(Number(e.target.value))} style={{ width: "auto" }}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n ? n.toLocaleString("en-US") : "All"}</option>)}
        </select>
      </label>
    </nav>
  );
}
