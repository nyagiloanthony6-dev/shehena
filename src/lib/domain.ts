// Shared types, reference data and helpers for Shehena.

/** agent = branch staff at one destination office (profiles.station) */
export type Role = "admin" | "cashier" | "ceo" | "agent";
export type ShipStatus = "received" | "loaded" | "transit" | "arrived" | "collected";
export type TripStatus = "loading" | "departed" | "arrived";
export type NoticeKind = "received" | "departed" | "arrived" | "reminder" | "collected";
export type NoticeTo = "sender" | "receiver";

export interface Company {
  id: string;
  name: string;
  /** logo picture (data URL), printed on receipts; after migration 0037 */
  logo?: string | null;
  branch: string;
  phone: string;
  default_origin: string;
  message_lang: "sw" | "en";
  payment_instructions: string;
  /** Who may record goods found on an arrived truck: Admin and cashiers, or the Admin only. */
  found_goods_by?: "all" | "admin";
  /** region codes where the company has an office; head office = default_origin */
  offices?: string[];
  /** address and phone of each branch office, by region code (e.g. DOD); the head office uses `branch` and `phone` */
  office_info?: Record<string, OfficeInfo>;
  /** automatic SMS chosen by the company (migration 0027) */
  sms_auto?: SmsAuto;
  /** approved SMS sender name (set by Serengeti Labs), and the name the client asked for (migration 0028) */
  sms_sender?: string | null;
  sms_sender_request?: string | null;
  sms_sender_requested_at?: string | null;
  /** the client's own SMS wording, by "<kind>_<to>" (migration 0029) */
  sms_templates?: Record<string, string>;
  /** WhatsApp account (as named in NextSMS) for this company; empty = the shared one. Set by Serengeti Labs. */
  wa_account?: string | null;
  /** extra features switched on in Settings, e.g. "delivery" (delivery people) */
  features?: string[];
  /** unique Shehena account number (SH10001…) */
  account_no?: string;
  /** road transporter (trucks) or international air cargo consolidator (flights, per-kg charges) */
  mode?: CompanyMode;
  /** air: default price per chargeable kg */
  kg_rate?: number;
  /** air: volume weight = L × W × H (cm) ÷ this, per piece (6000 is the airline standard) */
  vol_divisor?: number;
}
export type OfficeInfo = { address?: string; phone?: string };
/** Address and phone of an office. The head office falls back to the company's branch and phone. */
export function officeInfo(c: Pick<Company, "office_info" | "default_origin" | "branch" | "phone">, code?: string | null): OfficeInfo {
  const o = (code && c.office_info?.[code]) || {};
  const head = code === (c.default_origin || "DAR");
  return { address: o.address?.trim() || (head ? c.branch?.trim() : "") || "", phone: o.phone?.trim() || (head ? c.phone?.trim() : "") || "" };
}
/** "Majengo, near the bus stand · Tel 0754 000 000" for the office in `code`, or "" if nothing is set. */
export function officeLine(c: Pick<Company, "office_info" | "default_origin" | "branch" | "phone">, code?: string | null) {
  const o = officeInfo(c, code);
  return [o.address, o.phone ? "Tel " + o.phone : ""].filter(Boolean).join(" · ");
}
export type CompanyMode = "road" | "air";
export const isAir = (c?: Pick<Company, "mode"> | null) => c?.mode === "air";
/** The company's offices, head office first. */
export const officesOf = (c: Pick<Company, "offices" | "default_origin">) => {
  const list = (c.offices || []).filter((x) => REGIONS.some(([r]) => r === x));
  const head = c.default_origin || "DAR";
  return [head, ...list.filter((x) => x !== head)];
};
export interface Profile {
  id: string;
  company_id: string;
  full_name: string;
  email: string;
  role: Role;
  active: boolean;
  created_at?: string;
  /** branch staff only: the office (region code) they work at */
  station?: string | null;
}
export interface Vehicle {
  id: string;
  company_id: string;
  plate: string;
  driver: string;
  driver_phone: string;
  target: number;
  target_set_by: string | null;
  target_set_at: string | null;
  /** own truck, or rented from an owner (rent per trip or per month) */
  ownership?: Ownership;
  owner_name?: string;
  owner_phone?: string;
  rent_amount?: number;
  rent_basis?: "trip" | "month";
}
export type Ownership = "own" | "rental";
export interface Trip {
  id: string;
  company_id: string;
  no: string;
  plate: string;
  driver: string;
  driver_phone: string;
  target: number;
  target_set_by: string | null;
  origin: string;
  dest: string;
  status: TripStatus;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  departed_at: string | null;
  departed_by: string | null;
  arrived_at: string | null;
  arrived_by: string | null;
  ownership?: Ownership;
  owner_name?: string;
  /** rent paid for this trip (rental trucks) */
  rent_cost?: number;
  /** air: master air waybill and airline (the flight number is kept in `plate`) */
  mawb?: string;
  airline?: string;
}
/** One line of a consignment. `unit` is an optional price per package (charge = unit × pkgs). */
export interface Item {
  name: string;
  pkgs: number;
  kg?: number | null;
  unit?: number | null;
  charge: number;
  /** air: size of one piece in cm, volume weight and chargeable weight of the line (kg), price per kg */
  l?: number | null;
  w?: number | null;
  h?: number | null;
  vol?: number | null;
  cw?: number | null;
  rate?: number | null;
}
export interface Notice {
  kind: NoticeKind;
  to: NoticeTo;
  channel: "WhatsApp" | "SMS";
  at: string;
  by: string;
}
/** One correction to a saved consignment: field → [before, after], shown as text. */
export type EditEntry = { at: string; by: string; changes: Record<string, [string, string]> };

export interface Shipment {
  id: string;
  company_id: string;
  no: string;
  s_name: string;
  s_phone: string;
  r_name: string;
  r_phone: string;
  item: string;
  pkgs: number;
  kg: number | null;
  origin: string;
  dest: string;
  charge: number;
  /** paid at the counter, unpaid (due on collection), or on a customer's monthly bill */
  pay: Pay;
  /** paid so far (part payments at the origin and/or destination); balance = charge − paid_amount */
  paid_amount?: number;
  /** delivery person (casual worker) who took the goods to the customer; settled when they handed in the money */
  runner_name?: string;
  runner_phone?: string;
  runner_out_at?: string | null;
  runner_by?: string | null;
  runner_settled_at?: string | null;
  runner_amount?: number;
  runner_id?: string | null;
  /** last correction made after saving, and the full history of corrections (migration 0021) */
  edited_at?: string | null;
  edited_by?: string | null;
  edit_log?: EditEntry[];
  account_id?: string | null;
  /** charge before discount; `charge` is what the customer owes after the discount */
  gross_charge?: number | null;
  discount?: number;
  discount_reason?: string;
  discount_by?: string | null;
  discount_at?: string | null;
  method: string | null;
  paid_at: string | null;
  paid_by: string | null;
  notes: string;
  status: ShipStatus;
  trip_id: string | null;
  received_at: string;
  loaded_at: string | null;
  transit_at: string | null;
  arrived_at: string | null;
  collected_at: string | null;
  collected_by: string | null;
  notices: Notice[];
  /** staff stopped automatic payment reminders for this consignment */
  no_reminders?: boolean;
  items?: Item[];
  /** Found on an arrived truck without having been recorded at loading. */
  /** delivery note: who collected the goods at the destination */
  dn_no?: string | null;
  collector_name?: string;
  collector_phone?: string;
  collector_id?: string;
  collect_note?: string;
  found_on_arrival?: boolean;
  found_note?: string;
  checked_by?: string | null;
  checked_at?: string | null;
  created_by: string | null;
  created_by_name: string | null;
}

export type Pay = "paid" | "unpaid" | "bill";
/** One payment towards a consignment (part or full), with where it was taken. */
export interface ShipPayment { id: string; company_id: string; shipment_id: string; amount: number; method: string; station: string | null; paid_at: string; paid_by: string | null }
/** Money received so far for a consignment. */
export const paidOf = (s: Partial<Pick<Shipment, "pay" | "charge" | "paid_amount">>) =>
  s.pay === "paid" ? Number(s.charge || 0) : s.pay === "unpaid" ? Math.min(Number(s.paid_amount || 0), Number(s.charge || 0)) : 0;
/** What is still to be paid at the counter (not counting monthly bills). */
export const balanceOf = (s: Partial<Pick<Shipment, "pay" | "charge" | "paid_amount">>) =>
  s.pay === "unpaid" ? Math.max(0, Number(s.charge || 0) - Number(s.paid_amount || 0)) : 0;
/** Part paid: some money received, balance still due. */
export const isPart = (s: Partial<Pick<Shipment, "pay" | "paid_amount">>) => s.pay === "unpaid" && Number(s.paid_amount || 0) > 0;
export const sumPaid = (list: Shipment[]) => list.reduce((a, s) => a + paidOf(s), 0);
export const sumBalance = (list: Shipment[]) => list.reduce((a, s) => a + balanceOf(s), 0);
/** A delivery person (casual worker) on the company's list. */
export interface Runner { id: string; company_id: string; name: string; phone: string; station: string | null; active: boolean; created_at: string }
export const hasFeature = (c: Pick<Company, "features"> | null | undefined, f: string) => !!c?.features?.includes(f);
/** Extra features a company can switch on in Settings. */
export const FEATURES: [string, string, string][] = [
  ["delivery", "Delivery people", "Casual workers who take arrived goods to customers and bring back the money. Adds a Delivery people page."],
  ["require_id", "Require an ID when releasing goods", "Staff must enter the ID type and number of the person collecting. When off, the ID is optional."],
];
/** Out with a delivery person and not settled yet. */
/** Saved without a charge ("price later"): the price must be added by editing before release. */
export const noPrice = (s: Pick<Shipment, "charge" | "pay">) => !(Number(s.charge) > 0) && s.pay !== "paid";
/** Name or a dash, for consignments saved without one. */
export const nameOr = (n: string | null | undefined) => (n && n.trim()) || "—";
/** Can this person correct a saved consignment? Collected goods: Admin only. */
export const canEditShip = (s: Pick<Shipment, "status">, role: string, canReceive: boolean) =>
  (role === "admin" || canReceive) && (s.status !== "collected" || role === "admin");
/** Plate in a comparable form: "t 186 dnh" and "T186-DNH" both become "T186DNH". */
export const plateKey = (p: string | null | undefined) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Trip id → plate key and trip number, for searching consignments by truck. */
export const tripSearchIndex = (trips: Pick<Trip, "id" | "plate" | "no">[]) => {
  const m = new Map<string, string>();
  for (const t of trips) m.set(t.id, `${plateKey(t.plate)} ${plateKey(t.no)}`);
  return m;
};
/** Does this consignment's truck (plate or trip number) match the search? Needs at least 3 letters/digits. */
export const truckMatches = (idx: Map<string, string>, tripId: string | null | undefined, q: string) => {
  const k = plateKey(q);
  return k.length >= 3 && !!tripId && (idx.get(tripId) || "").replace(/ /g, "|").split("|").some((part) => part.includes(k));
};
export const isOut = (s: Shipment) => !!s.runner_name && !s.runner_settled_at && s.status === "arrived";
/** Nothing to collect at the counter: paid, or charged to a monthly bill. */
export const settled = (s: Pick<Shipment, "pay">) => s.pay === "paid" || s.pay === "bill";
export const PAY_LABEL: Record<Pay, string> = { paid: "Paid", unpaid: "Not paid", bill: "Monthly bill" };

/** A customer who pays monthly (mteja wa bili). */
export interface BillAccount { id: string; company_id: string; name: string; phone: string; notes: string; active: boolean; created_at: string; created_by_name: string | null; station?: string | null }
export interface BillPayment { id: string; company_id: string; account_id: string; amount: number; paid_on: string; method: string; reference: string; note: string; recorded_by: string | null; created_at: string }
/** Changamoto: lost, damaged or broken goods and the compensation owed to the customer. */
export type ClaimKind = "lost" | "damaged" | "broken" | "other";
export const CLAIM_KINDS: [ClaimKind, string, string][] = [
  ["lost", "Lost", "Umepotea"], ["damaged", "Damaged", "Umeharibika"], ["broken", "Broken", "Umevunjika"], ["other", "Other", "Nyingine"],
];
export interface Claim {
  id: string; company_id: string; shipment_id: string | null; waybill: string; customer_name: string; customer_phone: string;
  kind: ClaimKind; description: string; goods_value: number; compensation: number; reported_on: string; closed: boolean;
  created_at: string; created_by_name: string | null; station?: string | null;
}
export interface ClaimPayment { id: string; company_id: string; claim_id: string; amount: number; paid_on: string; method: string; reference: string; recorded_by: string | null; created_at: string }

export const SYSTEM = "Shehena";
/** Footer printed on every receipt, sticker and delivery note. */
export const POWERED_BY = "Powered by SHEHENA - Serengeti Labs";
export const WEBSITE = "www.shehenacargo.co.tz";

export const REGIONS: [string, string][] = [
  ["ARU", "Arusha"], ["DAR", "Dar es Salaam"], ["DOD", "Dodoma"], ["GEI", "Geita"], ["IRI", "Iringa"],
  ["KAG", "Kagera (Bukoba)"], ["KAT", "Katavi (Mpanda)"], ["KIG", "Kigoma"], ["KLM", "Kilimanjaro (Moshi)"],
  ["LIN", "Lindi"], ["MNY", "Manyara (Babati)"], ["MAR", "Mara (Musoma)"], ["MBY", "Mbeya"], ["MOR", "Morogoro"],
  ["MTW", "Mtwara"], ["MWZ", "Mwanza"], ["NJO", "Njombe"], ["PWA", "Pwani (Kibaha)"], ["RUK", "Rukwa (Sumbawanga)"],
  ["RUV", "Ruvuma (Songea)"], ["SHY", "Shinyanga"], ["SIM", "Simiyu (Bariadi)"], ["SIN", "Singida"],
  ["SON", "Songwe (Vwawa)"], ["TAB", "Tabora"], ["TAN", "Tanga"], ["ZNZ", "Zanzibar"],
  // Air cargo origins (international); shown to air cargo companies only.
  ["CAN", "Guangzhou (China)"], ["YIW", "Yiwu (China)"], ["SZX", "Shenzhen (China)"], ["PVG", "Shanghai (China)"],
  ["HKG", "Hong Kong"], ["DXB", "Dubai (UAE)"], ["IST", "Istanbul (Turkey)"], ["BOM", "Mumbai (India)"],
  ["DEL", "New Delhi (India)"], ["NBO", "Nairobi (Kenya)"], ["JNB", "Johannesburg (South Africa)"], ["LHR", "London (UK)"],
];
/** International (air) origins. */
export const INTL = new Set(["CAN", "YIW", "SZX", "PVG", "HKG", "DXB", "IST", "BOM", "DEL", "NBO", "JNB", "LHR"]);
/** The places a company can pick from: road companies only Tanzanian regions; air companies all. */
export const regionsFor = (c?: Pick<Company, "mode"> | null) => isAir(c) ? REGIONS : REGIONS.filter(([r]) => !INTL.has(r));
export const METHODS = ["Cash", "M-Pesa", "Mixx by Yas", "Airtel Money", "HaloPesa", "Bank"];
export const STATUS: [ShipStatus, string][] = [
  ["received", "At office"], ["loaded", "Loaded"], ["transit", "In transit"], ["arrived", "Arrived"], ["collected", "Collected"],
];
export const TSTATUS: [TripStatus, string][] = [["loading", "Loading"], ["departed", "On the road"], ["arrived", "Arrived"]];
/** Air cargo words for the same steps: goods go on a master air waybill (MAWB), fly, and land. */
export const STATUS_AIR: [ShipStatus, string][] = [
  ["received", "At warehouse"], ["loaded", "On MAWB"], ["transit", "In the air"], ["arrived", "Landed"], ["collected", "Collected"],
];
export const TSTATUS_AIR: [TripStatus, string][] = [["loading", "Building MAWB"], ["departed", "In the air"], ["arrived", "Landed"]];
export const statusList = (air?: boolean) => (air ? STATUS_AIR : STATUS);
export const tripStatusList = (air?: boolean) => (air ? TSTATUS_AIR : TSTATUS);
/** Words that differ between road and air companies. */
export function terms(c?: Pick<Company, "mode"> | null) {
  return isAir(c)
    ? { vehicle: "flight", Vehicle: "Flight", vehicles: "flights", Vehicles: "Flights", plate: "Flight number", bay: "Flights", start: "Start a MAWB",
        onRoad: "In the air", arrived: "Landed", arrive: "Mark landed", depart: "Mark departed", waybill: "HAWB", manifest: "AIR CARGO MANIFEST", receipt: "AIR CARGO RECEIPT", loadVerb: "add to a MAWB" }
    : { vehicle: "truck", Vehicle: "Truck", vehicles: "trucks", Vehicles: "Trucks", plate: "Plate number", bay: "Loading bay", start: "Start loading a truck",
        onRoad: "On the road", arrived: "Arrived", arrive: "Mark arrived", depart: "Mark departed", waybill: "Waybill", manifest: "TRUCK MANIFEST", receipt: "CARGO RECEIPT", loadVerb: "load onto a truck" };
}

// ---- air cargo weights
/** Volume weight of a line: L × W × H (cm) ÷ divisor × pieces. */
export const volumeKg = (l: number, w: number, h: number, pieces: number, divisor = 6000) =>
  l > 0 && w > 0 && h > 0 ? (l * w * h / (divisor || 6000)) * Math.max(1, pieces) : 0;
/** Airlines charge by the next half kilo. */
export const halfUp = (kg: number) => Math.ceil(kg * 2 - 1e-9) / 2;
/** Chargeable weight: the higher of actual and volume weight, rounded up to the half kilo. */
export const chargeableKg = (actual: number, volume: number) => halfUp(Math.max(actual || 0, volume || 0));
export const kgFmt = (n: number | null | undefined) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 1 });
/** Total chargeable kg of a consignment (actual kg for road or older records). */
export const cwOf = (s: Partial<Shipment>) => itemsOf(s).reduce((a, i) => a + Number(i.cw ?? i.kg ?? 0), 0);
export const ROLES: Record<Role, string> = { admin: "Admin", cashier: "Cashier", ceo: "CEO", agent: "Branch staff" };

export type Perm = "receive" | "pay" | "load" | "dispatch" | "notify" | "delete" | "settings" | "undo" | "reports" | "target" | "accounts" | "claims" | "money" | "openAccount" | "bill" | "expenses";
const PERMS: Record<Role, Perm[]> = {
  // accounts = open/close monthly bill customers; claims = record claims and payments
  // money = see monthly bills and claims
  admin: ["receive", "pay", "load", "dispatch", "notify", "delete", "settings", "undo", "reports", "target", "accounts", "claims", "money", "openAccount", "bill", "expenses"],
  // head-office cashier: no monthly bills or claims (those are handled at the destination offices)
  cashier: ["receive", "pay", "load", "dispatch", "notify", "expenses"],
  ceo: ["reports", "target", "money", "expenses"],
  // branch staff: their office's arrivals and the goods they receive; nothing else
  // (bills and claims for their own office: the database limits them to it)
  agent: ["receive", "pay", "load", "dispatch", "notify", "claims", "money", "openAccount", "bill", "expenses"],
};
export const can = (role: Role | undefined, p: Perm) => !!role && PERMS[role].includes(p);
/** Recording goods found on arrival: the Admin always; cashiers unless the Admin restricted it. */
export const canRecordFound = (role: Role | undefined, company: Pick<Company, "found_goods_by">) =>
  role === "admin" || ((role === "cashier" || role === "agent") && company.found_goods_by !== "admin");

export const regName = (c: string) => (REGIONS.find((r) => r[0] === c) || [c, c])[1];
export const regShort = (c: string) => regName(c).replace(/ \(.*\)/, "");
export const stLabel = (s: string, air?: boolean) => (statusList(air).find((x) => x[0] === s) || [s, s])[1];
export const tLabel = (s: string, air?: boolean) => (tripStatusList(air).find((x) => x[0] === s) || [s, s])[1];

export const tzs = (n: number | string | null | undefined) => Number(n || 0).toLocaleString("en-US");
export function fmtDate(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) + " " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
export const fmtDay = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "";

/**
 * Phone in international digits. Tanzanian local numbers (0712…, 712…) become 255…;
 * numbers typed with a country code (+86…, 0086…) keep it.
 */
export function intlPhone(p?: string | null) {
  const raw = String(p || "").trim();
  let d = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return d;
  if (d.startsWith("00")) return d.slice(2);
  if (d.startsWith("0") && d.length === 10) d = "255" + d.slice(1);
  else if (d.length === 9) d = "255" + d;
  return d;
}
/** A Tanzanian mobile number (can get SMS). */
export const validPhone = (p: string) => /^255[67]\d{8}$/.test(intlPhone(p));
/** Any phone number, Tanzanian or foreign (e.g. a Chinese +86 number): 8 to 15 digits. */
export const validAnyPhone = (p: string) => validPhone(p) || /^[1-9]\d{7,14}$/.test(intlPhone(p));
export function prettyPhone(p?: string | null) {
  const d = intlPhone(p);
  if (d.length === 12 && d.startsWith("255")) return `+${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 9)} ${d.slice(9)}`;
  if (d.length === 13 && d.startsWith("86")) return `+86 ${d.slice(2, 5)} ${d.slice(5, 9)} ${d.slice(9)}`;
  if (/^\+|^00/.test(String(p || "").trim()) && d.length >= 8) return `+${d}`;
  return String(p || "");
}
export function ymd() {
  const t = new Date();
  return String(t.getFullYear()).slice(2) + String(t.getMonth() + 1).padStart(2, "0") + String(t.getDate()).padStart(2, "0");
}
/** The item lines of a consignment; older single-item consignments become one line. */
export const itemsOf = (s: Partial<Shipment>): Item[] =>
  s.items && s.items.length ? s.items : [{ name: s.item || "", pkgs: Number(s.pkgs || 0), kg: s.kg ?? null, charge: Number(s.charge || 0) }];
/** Short goods description for lists: "Cartons of cooking oil +2 more". */
export function goodsLabel(s: Partial<Shipment>) {
  const L = itemsOf(s);
  return L.length > 1 ? `${L[0].name} +${L.length - 1} more` : L[0]?.name || s.item || "";
}
export const pkgsOf = (list: Shipment[]) => list.reduce((a, s) => a + Number(s.pkgs || 0), 0);
export const sumCharge = (list: Shipment[]) => list.reduce((a, s) => a + Number(s.charge || 0), 0);
export const initials = (name: string) =>
  (name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/** Customer message text, Kiswahili or English, for each notice type. */
export function message(s: Shipment, kind: NoticeKind, to: NoticeTo, company: Company, plate?: string): string;
export function message(s: Shipment, kind: NoticeKind, to: NoticeTo, company: Company, plate: string, want: "vars"): Record<string, string>;
export function message(s: Shipment, kind: NoticeKind, to: NoticeTo, company: Company, plate = "", want?: "vars"): string | Record<string, string> {
  const sw = company.message_lang !== "en";
  const co = company.name || SYSTEM;
  const ph = company.phone?.trim() || "";
  // Names are optional when goods are received; use a polite word instead of a blank.
  const who = sw ? "mteja" : "customer";
  s = { ...s, s_name: s.s_name?.trim() || who, r_name: s.r_name?.trim() || who };
  const lines = itemsOf(s);
  const items = lines.length > 1
    ? `${lines.map((l) => `${l.name} (${l.pkgs})`).join(", ")}; ${sw ? "jumla vifurushi" : "total packages"} ${s.pkgs}`
    : `${s.item}, ${sw ? "vifurushi" : "packages"} ${s.pkgs}`;
  const payLine = noPrice(s)
    ? (sw ? "Malipo: kiasi kitathibitishwa na ofisi." : "Payment: the amount will be confirmed by our office.")
    : s.pay === "paid"
    ? (sw ? `Malipo: TZS ${tzs(s.charge)} - IMELIPWA.` : `Payment: TZS ${tzs(s.charge)} - PAID.`)
    : s.pay === "bill" ? (sw ? `Malipo: kwenye bili ya mwezi - TZS ${tzs(s.charge)}.` : `Payment: on your monthly bill - TZS ${tzs(s.charge)}.`)
    : isPart(s)
      ? (sw ? `Malipo: UMELIPA TZS ${tzs(paidOf(s))}, BAKI TZS ${tzs(balanceOf(s))} ilipwe wakati wa kuchukua.` : `Payment: TZS ${tzs(paidOf(s))} PAID, balance TZS ${tzs(balanceOf(s))} due on collection.`)
      : (sw ? `Malipo: HAIJALIPWA - TZS ${tzs(s.charge)} ilipwe wakati wa kuchukua.` : `Payment: NOT PAID - TZS ${tzs(s.charge)} due on collection.`);
  const O = regShort(s.origin), D = regShort(s.dest);
  const air = isAir(company);
  if (plate === "TBA") plate = "";
  const veh = sw ? (air ? "ndege" : "gari") : (air ? "flight" : "vehicle");
  const day = fmtDay(s.transit_at || new Date().toISOString());
  const off = officeInfo(company, s.dest);
  const vars: Record<string, string> = {
    receiver: s.r_name, sender: s.s_name, waybill: s.no, goods: items, packages: String(s.pkgs),
    from: O, to: D, truck: plate, date: fmtDay(new Date().toISOString()), departed: day, arrived: s.arrived_at ? fmtDay(s.arrived_at) : "",
    total: `TZS ${tzs(s.charge)}`, due: `TZS ${tzs(balanceOf(s))}`, paid: `TZS ${tzs(paidOf(s))}`, payment: payLine,
    pay_how: company.payment_instructions?.trim() || "", company: co, phone: ph,
    office: off.address || "", office_phone: off.phone || ph, collected_by: s.collector_name || s.r_name,
  };
  if (want === "vars") return vars;
  // The client's own wording, if they wrote one for this message.
  const tpl = company.sms_templates?.[`${kind}_${to}`]?.trim();
  if (tpl) return fillTemplate(tpl, vars);
  if (kind === "received" && to === "sender") return sw
    ? `Habari ${s.s_name}, tumepokea mzigo wako (${items}) kwenda kwa ${s.r_name}, ${D}. Namba ya risiti: ${s.no}. ${payLine} Asante kwa kutumia ${co}.${ph ? " Simu: " + ph : ""}`
    : `Hello ${s.s_name}, we have received your goods (${items}) for ${s.r_name}, ${D}. Receipt no: ${s.no}. ${payLine} Thank you for using ${co}.${ph ? " Tel: " + ph : ""}`;
  if (kind === "received") return sw
    ? `Habari ${s.r_name}, mzigo wako (${items}) kutoka kwa ${s.s_name} umepokelewa ${O} na utasafirishwa kwenda ${D}. Namba ya mzigo: ${s.no}. ${payLine} ${co}${ph ? ", simu: " + ph : ""}`
    : `Hello ${s.r_name}, your goods (${items}) from ${s.s_name} have been received in ${O} and will be sent to ${D}. Waybill no: ${s.no}. ${payLine} ${co}${ph ? ", tel: " + ph : ""}`;
  if (kind === "departed") return sw
    ? `Habari ${s.r_name}, mzigo wako namba ${s.no} (${items}) umepakiwa kwenye ${veh} ${plate} na umeondoka ${O} ${day} kuelekea ${D}. Tutakujulisha ukifika. ${co}${ph ? ", simu: " + ph : ""}`
    : `Hello ${s.r_name}, your goods, waybill ${s.no} (${items}), are loaded on ${veh} ${plate} and left ${O} on ${day} for ${D}. We will notify you on arrival. ${co}${ph ? ", tel: " + ph : ""}`;
  if (kind === "collected" && to === "receiver") return sw
    ? `Habari ${s.r_name}, mzigo wako namba ${s.no} (${items}) kutoka kwa ${s.s_name} umechukuliwa ofisini ${D} ${fmtDay(s.collected_at || new Date().toISOString())}${s.collector_name && s.collector_name !== s.r_name ? ` na ${s.collector_name}` : ""}. Asante kwa kutumia ${co}.${ph ? " Simu: " + ph : ""}`
    : `Hello ${s.r_name}, your goods, waybill ${s.no} (${items}) from ${s.s_name}, were collected at our ${D} office on ${fmtDay(s.collected_at || new Date().toISOString())}${s.collector_name && s.collector_name !== s.r_name ? ` by ${s.collector_name}` : ""}. Thank you for using ${co}.${ph ? " Tel: " + ph : ""}`;
  if (kind === "collected") return sw
    ? `Habari ${s.s_name}, mzigo namba ${s.no} (${items}) uliotuma kwa ${s.r_name} umechukuliwa ${D}${s.collector_name ? ` na ${s.collector_name}` : ""}. Asante kwa kutumia ${co}.${ph ? " Simu: " + ph : ""}`
    : `Hello ${s.s_name}, waybill ${s.no} (${items}) you sent to ${s.r_name} has been collected in ${D}${s.collector_name ? ` by ${s.collector_name}` : ""}. Thank you for using ${co}.${ph ? " Tel: " + ph : ""}`;
  if (kind === "arrived" && to === "sender") return sw
    ? `Habari ${s.s_name}, mzigo namba ${s.no} (${items}) uliotuma kwa ${s.r_name} umefika ${D}. ${co}${ph ? ", simu: " + ph : ""}`
    : `Hello ${s.s_name}, waybill ${s.no} (${items}) you sent to ${s.r_name} has arrived in ${D}. ${co}${ph ? ", tel: " + ph : ""}`;
  const due = `TZS ${tzs(balanceOf(s))}${isPart(s) ? (sw ? ` (baki; umeshalipa TZS ${tzs(paidOf(s))})` : ` (balance; TZS ${tzs(paidOf(s))} already paid)`) : ""}`;
  const how = company.payment_instructions?.trim();
  // Collection happens at the destination office: give its address and phone.
  const dOff = officeInfo(company, s.dest);
  const dph = dOff.phone || ph;
  const whereSw = dOff.address ? `Ofisi yetu ${D}: ${dOff.address}. ` : "";
  const whereEn = dOff.address ? `Our ${D} office: ${dOff.address}. ` : "";
  if (kind === "reminder") return sw
    ? `Kumbusho: Habari ${s.r_name}, mzigo wako namba ${s.no} (${items}) upo ofisini ${D} tangu ${fmtDay(s.arrived_at)}. Kiasi cha kulipa ni ${due}.${how ? ` Lipa kupitia: ${how}.` : ""} Baada ya kulipa, fika na kitambulisho kuuchukua. ${whereSw}${co}${dph ? ", simu: " + dph : ""}`
    : `Reminder: Hello ${s.r_name}, your goods, waybill ${s.no} (${items}), have been waiting at our ${D} office since ${fmtDay(s.arrived_at)}. Amount due: ${due}.${how ? ` Pay via: ${how}.` : ""} After paying, come with ID to collect. ${whereEn}${co}${dph ? ", tel: " + dph : ""}`;
  if (s.pay === "bill") return sw
    ? `Habari ${s.r_name}, mzigo wako namba ${s.no} (${items}) umefika ${D}${plate ? ` kwa ${veh} ` + plate : ""}. Malipo yapo kwenye bili ya mwezi. Tafadhali fika ofisini kuuchukua ukiwa na kitambulisho na namba hii. ${whereSw}${co}${dph ? ", simu: " + dph : ""}`
    : `Hello ${s.r_name}, your goods, waybill ${s.no} (${items}), have arrived in ${D}${plate ? ` on ${veh} ` + plate : ""}. The charge is on the monthly bill. Please come to our office with ID and this number to collect. ${whereEn}${co}${dph ? ", tel: " + dph : ""}`;
  if (s.pay !== "paid") return sw
    ? `Habari ${s.r_name}, mzigo wako namba ${s.no} (${items}) umefika ${D}${plate ? ` kwa ${veh} ` + plate : ""}. Kiasi cha kulipa ni ${due}.${how ? ` Tafadhali lipia kupitia: ${how}.` : " Tafadhali lipia ofisini."} Baada ya kulipa, fika ofisini na kitambulisho na namba ya mzigo ili kuuchukua. ${whereSw}${co}${dph ? ", simu: " + dph : ""}`
    : `Hello ${s.r_name}, your goods, waybill ${s.no} (${items}), have arrived in ${D}${plate ? ` on ${veh} ` + plate : ""}. Amount due: ${due}.${how ? ` Please pay via: ${how}.` : " Please pay at our office."} Once paid, come to our office with ID and this waybill number to collect. ${whereEn}${co}${dph ? ", tel: " + dph : ""}`;
  return sw
    ? `Habari ${s.r_name}, mzigo wako namba ${s.no} (${items}) umefika ${D}${plate ? ` kwa ${veh} ` + plate : ""}. Malipo ya TZS ${tzs(s.charge)} yamekamilika. Tafadhali fika ofisini kuuchukua ukiwa na kitambulisho na namba hii. ${whereSw}${co}${dph ? ", simu: " + dph : ""}`
    : `Hello ${s.r_name}, your goods, waybill ${s.no} (${items}), have arrived in ${D}${plate ? ` on ${veh} ` + plate : ""}. Payment of TZS ${tzs(s.charge)} is complete. Please come to our office with ID and this number to collect. ${whereEn}${co}${dph ? ", tel: " + dph : ""}`;
}

export function niceStep(max: number) {
  const raw = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** Does a consignment match a search by waybill (dashes/spaces ignored), sender or receiver name, phone (any 4+ digits, 0/255 prefix ignored) or goods? */
export function shipMatches(s: Partial<Shipment>, q: string) {
  const ql = q.trim().toLowerCase();
  if (!ql) return true;
  if ([s.no, s.s_name, s.r_name, s.item, ...itemsOf(s).map((l) => l.name)].join(" ").toLowerCase().includes(ql)) return true;
  const k = plateKey(ql);
  if (k.length >= 3 && plateKey(s.no).includes(k)) return true;
  const qd = ql.replace(/\D/g, "").replace(/^(255|0)/, "");
  return qd.length >= 4 && (intlPhone(s.s_phone).includes(qd) || intlPhone(s.r_phone).includes(qd));
}

/** A saved customer (migration 0025). One per phone number; `created_at` is the registration date. */
export interface Customer {
  id: string;
  company_id: string;
  /** 255XXXXXXXXX */
  phone: string;
  name: string;
  notes: string;
  created_at: string;
  updated_at?: string | null;
  updated_by?: string | null;
}
/** A customer with their activity, worked out from the consignments. */
export interface CustomerRow {
  id: string | null;
  phone: string;
  name: string;
  notes: string;
  registered: string;
  sent: number;
  received: number;
  last: string;
  /** charges on consignments they sent or received (each consignment once) */
  value: number;
  /** balance still to pay on their consignments that are not paid */
  unpaid: number;
  names: string[];
}
/**
 * Every customer: the saved list plus anyone on a consignment who isn't saved yet
 * (before migration 0025, or a consignment saved a moment ago). Newest registration first.
 */
export function customerRows(shipments: Shipment[], customers: Customer[]): CustomerRow[] {
  const m = new Map<string, CustomerRow>();
  const get = (phone: string, at: string) => {
    let r = m.get(phone);
    if (!r) { r = { id: null, phone, name: "", notes: "", registered: at, sent: 0, received: 0, last: at, value: 0, unpaid: 0, names: [] }; m.set(phone, r); }
    return r;
  };
  // Oldest first so the latest name wins.
  const list = [...shipments].sort((a, b) => a.received_at.localeCompare(b.received_at));
  for (const s of list) {
    const sp = intlPhone(s.s_phone), rp = intlPhone(s.r_phone);
    const money = (r: CustomerRow) => { r.value += Number(s.charge || 0); if (s.pay === "unpaid") r.unpaid += balanceOf(s); };
    for (const [ph, nm, role] of [[sp, s.s_name, "s"], [rp, s.r_name, "r"]] as const) {
      if (ph.length < 9) continue;
      const r = get(ph, s.received_at);
      if (s.received_at < r.registered) r.registered = s.received_at;
      if (s.received_at > r.last) r.last = s.received_at;
      if (role === "s") r.sent++; else r.received++;
      const n = (nm || "").trim();
      if (n) { r.name = n; if (!r.names.includes(n)) r.names.push(n); }
      if (role === "s" || sp !== rp) money(r);
    }
  }
  for (const c of customers) {
    const r = get(c.phone, c.created_at);
    r.id = c.id; r.notes = c.notes || "";
    if (c.name?.trim()) r.name = c.name.trim();
    if (c.created_at < r.registered || !r.sent && !r.received) r.registered = c.created_at;
    if (!r.sent && !r.received) r.last = "";
  }
  return [...m.values()].sort((a, b) => b.registered.localeCompare(a.registered));
}
/** The consignments a customer sent or received, newest first. */
export const customerShips = (shipments: Shipment[], phone: string) =>
  shipments.filter((s) => intlPhone(s.s_phone) === phone || intlPhone(s.r_phone) === phone).sort((a, b) => b.received_at.localeCompare(a.received_at));

/** Money spent (migration 0026): on a trip (TRA, Mizani, ...) or by an office (wages, security, ...). */
export interface Expense {
  id: string;
  company_id: string;
  kind: "office" | "trip";
  trip_id: string | null;
  /** office (region code) that paid */
  station: string;
  category: string;
  description: string;
  amount: number;
  method: string;
  paid_to: string;
  reference: string;
  /** YYYY-MM-DD */
  spent_on: string;
  created_at: string;
  created_by: string | null;
  created_by_name: string;
  updated_at?: string | null;
  updated_by?: string | null;
}
/** Suggested categories; staff can also type their own. */
export const EXPENSE_CATS: Record<Expense["kind"], string[]> = {
  trip: ["TRA", "Mizani (weighbridge)", "Fuel", "Driver allowance", "Turnboy allowance", "Road toll / parking", "Police / fines", "Loading", "Offloading", "Repairs", "Other trip charge"],
  office: ["Wages", "Day workers (vibarua)", "Security", "City council (Jiji)", "Rent", "Electricity / water", "Airtime / internet", "Stationery / printing", "Transport", "Tea / food", "Petty cash", "Other"],
};
export const sumExp = (L: Pick<Expense, "amount">[]) => L.reduce((a, e) => a + Number(e.amount || 0), 0);
/** Expenses of a trip. */
export const tripExpenses = (all: Expense[], tripId: string) => all.filter((e) => e.trip_id === tripId);

/** One payment on a consignment and the office that took it. */
export type PayPlace = { station: string; amount: number; at: string; method: string; by: string | null; where: "origin" | "dest" | "other" };
/** Payments of each consignment, by shipment id. */
export const paysByShip = (pays: ShipPayment[]) => pays.reduce<Record<string, ShipPayment[]>>((m, p) => { (m[p.shipment_id] ||= []).push(p); return m; }, {});
/**
 * Where the money for a consignment was taken. Uses the payment records; for payments made
 * before they were kept, a payment after arrival counts as the destination office, otherwise the origin.
 */
export function moneyIn(s: Shipment, rows?: ShipPayment[]): PayPlace[] {
  const where = (st: string): PayPlace["where"] => (st === s.origin ? "origin" : st === s.dest ? "dest" : "other");
  if (rows?.length) return rows.map((p) => { const st = p.station || s.origin; return { station: st, amount: Number(p.amount), at: p.paid_at, method: p.method || s.method || "", by: p.paid_by, where: where(st) }; });
  const amount = s.pay === "paid" ? Number(s.charge || 0) : Number(s.paid_amount || 0);
  if (!(amount > 0) || s.pay === "bill") return [];
  const at = s.paid_at || s.received_at;
  const st = s.arrived_at && at >= s.arrived_at ? s.dest : s.origin;
  return [{ station: st, amount, at, method: s.method || "", by: s.paid_by || null, where: where(st) }];
}

/** Which SMS Shehena sends by itself for a company. */
/** How an automatic message goes out: SMS, WhatsApp, or both. */
export type Channel = "sms" | "wa" | "both";
export type SmsAuto = { /** per message (e.g. received_receiver, departed_receiver): sms (default), wa or both */ channels?: Record<string, Channel>; received_receiver?: boolean; received_sender?: boolean; departed?: boolean; arrived?: boolean; collected_receiver?: boolean; /** older setting, read as collected_receiver */ collected_sender?: boolean; reminder_days?: number; /** most reminders per consignment (default 5) */ reminder_max?: number };
export const SMS_EVENTS: { key: keyof SmsAuto; kind: NoticeKind; to: NoticeTo; label: string; help: string }[] = [
  { key: "received_receiver", kind: "received", to: "receiver", label: "Goods received → receiver", help: "Waybill number, goods and destination, when goods are saved" },
  { key: "received_sender", kind: "received", to: "sender", label: "Goods received → sender", help: "Receipt number and payment, when goods are saved" },
  { key: "departed", kind: "departed", to: "receiver", label: "Truck departed → receiver", help: "Goods are on the way, with the truck plate" },
  { key: "arrived", kind: "arrived", to: "receiver", label: "Goods arrived → receiver", help: "Ready to collect: office address, phone and amount to pay" },
  { key: "collected_receiver", kind: "collected", to: "receiver", label: "Goods collected → receiver", help: "Confirms the goods were collected, when and by whom" },
];
/** Number of SMS a text needs: 160 characters (70 with emoji or special letters), or 153/67 per part when longer. */
export function smsParts(text: string) {
  const gsm = /^[\n\r\x20-\x7E£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¡ÄÖÑÜ§¿äöñüà€]*$/.test(text);
  const n = text.length, one = gsm ? 160 : 70, many = gsm ? 153 : 67;
  return n <= one ? 1 : Math.ceil(n / many);
}

/** An SMS sender name: 3-15 letters, numbers, spaces, dots or dashes, as registered with the SMS provider. Returns the cleaned name or "". */
/** A sender name, kept exactly as typed (NextSMS: capital letters matter). */
export function cleanSender(v: string) {
  const s = (v || "").replace(/[^A-Za-z0-9 .\-&_]/g, "").replace(/\s+/g, " ").trim();
  return s.length >= 3 && s.length <= 15 && /[A-Za-z]/.test(s) ? s : "";
}

/** Blanks clients can use in their SMS wording. */
export const SMS_BLANKS: [string, string][] = [
  ["receiver", "Receiver's name"], ["sender", "Sender's name"], ["waybill", "Waybill / receipt number"], ["goods", "Goods and packages"],
  ["packages", "Number of packages"], ["from", "Origin town"], ["to", "Destination town"], ["truck", "Truck plate"],
  ["due", "Amount still to pay"], ["total", "Total charge"], ["paid", "Amount paid"], ["payment", "Payment line (paid / not paid / balance)"],
  ["pay_how", "How to pay (from Company settings)"], ["office", "Destination office address"], ["office_phone", "Destination office phone"],
  ["company", "Your company name"], ["phone", "Your company phone"], ["date", "Today's date"], ["departed", "Departure date"],
  ["arrived", "Arrival date"], ["collected_by", "Who collected"],
];
/** Fill {blanks} in a client's template; unknown blanks are left as typed. */
export function fillTemplate(tpl: string, v: Record<string, string>) {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k] ?? "" : m)).replace(/[ \t]{2,}/g, " ").replace(/\s+([.,])/g, "$1").trim();
}
/** Blanks in a template that Shehena doesn't know (typos). */
export const unknownBlanks = (tpl: string) => [...new Set([...tpl.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => !SMS_BLANKS.some(([b]) => b === k)))];
/** The messages a client can reword, with Shehena's standard wording as a starting point. */
export const SMS_TEMPLATES: { key: string; kind: NoticeKind; to: NoticeTo; label: string; sw: string; en: string }[] = [
  { key: "received_receiver", kind: "received", to: "receiver", label: "Goods received → receiver",
    sw: "Habari {receiver}, mzigo wako ({goods}) kutoka kwa {sender} umepokelewa {from} na utasafirishwa kwenda {to}. Namba ya mzigo: {waybill}. {payment} {company}, simu: {phone}",
    en: "Hello {receiver}, your goods ({goods}) from {sender} have been received in {from} and will be sent to {to}. Waybill no: {waybill}. {payment} {company}, tel: {phone}" },
  { key: "received_sender", kind: "received", to: "sender", label: "Goods received → sender",
    sw: "Habari {sender}, tumepokea mzigo wako ({goods}) kwenda kwa {receiver}, {to}. Namba ya risiti: {waybill}. {payment} Asante kwa kutumia {company}. Simu: {phone}",
    en: "Hello {sender}, we have received your goods ({goods}) for {receiver}, {to}. Receipt no: {waybill}. {payment} Thank you for using {company}. Tel: {phone}" },
  { key: "departed_receiver", kind: "departed", to: "receiver", label: "Truck departed → receiver",
    sw: "Habari {receiver}, mzigo wako namba {waybill} ({goods}) umepakiwa kwenye gari {truck} na umeondoka {from} {departed} kuelekea {to}. Tutakujulisha ukifika. {company}, simu: {phone}",
    en: "Hello {receiver}, your goods, waybill {waybill} ({goods}), are loaded on vehicle {truck} and left {from} on {departed} for {to}. We will notify you on arrival. {company}, tel: {phone}" },
  { key: "arrived_receiver", kind: "arrived", to: "receiver", label: "Goods arrived → receiver",
    sw: "Habari {receiver}, mzigo wako namba {waybill} ({goods}) umefika {to}. {payment} Fika ofisini na kitambulisho na namba ya mzigo ili kuuchukua. Ofisi yetu {to}: {office}. {company}, simu: {office_phone}",
    en: "Hello {receiver}, your goods, waybill {waybill} ({goods}), have arrived in {to}. {payment} Come to our office with ID and this waybill number to collect. Our {to} office: {office}. {company}, tel: {office_phone}" },
  { key: "reminder_receiver", kind: "reminder", to: "receiver", label: "Reminder → receiver",
    sw: "Kumbusho: Habari {receiver}, mzigo wako namba {waybill} ({goods}) upo ofisini {to} tangu {arrived}. Kiasi cha kulipa ni {due}. Fika na kitambulisho kuuchukua. {company}, simu: {office_phone}",
    en: "Reminder: Hello {receiver}, your goods, waybill {waybill} ({goods}), have been waiting at our {to} office since {arrived}. Amount due: {due}. Come with ID to collect. {company}, tel: {office_phone}" },
  { key: "collected_receiver", kind: "collected", to: "receiver", label: "Goods collected → receiver",
    sw: "Habari {receiver}, mzigo wako namba {waybill} ({goods}) kutoka kwa {sender} umechukuliwa ofisini {to} {date} na {collected_by}. Asante kwa kutumia {company}. Simu: {phone}",
    en: "Hello {receiver}, your goods, waybill {waybill} ({goods}) from {sender}, were collected at our {to} office on {date} by {collected_by}. Thank you for using {company}. Tel: {phone}" },
];

/** A Meta-approved WhatsApp template registered in NextSMS for one message. */
export type WaTemplate = { name: string; text: string };
/** Placeholders in an approved WhatsApp template text: {receiver} or {{receiver}}. */
export const waBlanks = (text: string) => [...new Set([...(text || "").matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]))];
/** WhatsApp values can't be empty or hold line breaks / tabs / long runs of spaces. */
export const waValue = (v: string) => (v || "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 900) || "-";
/** Channel key for a message: the same key as its template (e.g. departed_receiver). */
export const msgKey = (kind: NoticeKind, to: NoticeTo) => `${kind}_${to}`;
/** Suggested WhatsApp templates (Meta: utility; must not start or end with a placeholder). */
export const WA_SUGGESTED: Record<string, { name: string; text: string }> = {
  received_receiver: { name: "shehena_received_receiver", text: "Habari {receiver}, mzigo wako ({goods}) kutoka kwa {sender} umepokelewa {from} kwenda {to}. Namba ya mzigo: {waybill}. {payment} Ujumbe kutoka {company}, asante." },
  received_sender: { name: "shehena_received_sender", text: "Habari {sender}, tumepokea mzigo wako ({goods}) kwenda kwa {receiver}, {to}. Namba ya risiti: {waybill}. {payment} Asante kwa kutumia {company}." },
  departed_receiver: { name: "shehena_departed", text: "Habari {receiver}, mzigo wako namba {waybill} umepakiwa kwenye gari {truck} na umeondoka {from} kuelekea {to}. Ujumbe kutoka {company}, tutakujulisha ukifika." },
  arrived_receiver: { name: "shehena_arrived", text: "Habari {receiver}, mzigo wako namba {waybill} ({goods}) umefika {to}. {payment} Fika ofisini {office}, simu {office_phone}, ukiwa na kitambulisho. Ujumbe kutoka {company}, asante." },
  reminder_receiver: { name: "shehena_reminder", text: "Kumbusho: Habari {receiver}, mzigo wako namba {waybill} upo ofisini {to} tangu {arrived}. Kiasi cha kulipa ni {due}. Ujumbe kutoka {company}, tafadhali fika kuuchukua." },
  collected_receiver: { name: "shehena_collected", text: "Habari {receiver}, mzigo wako namba {waybill} umechukuliwa ofisini {to} tarehe {date} na {collected_by}. Asante kwa kutumia {company}." },
};
/** Payment reminders: at most this many per consignment unless the client changes it. */
export const REMINDER_MAX = 5;
/** Automatic reminders already sent for a consignment. */
export const remindersSent = (s: Pick<Shipment, "notices">) => (s.notices || []).filter((n) => n.kind === "reminder").length;
