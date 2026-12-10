"use server";
import { allRows } from "@/lib/all-rows";
import { cleanSender, intlPhone, SMS_TEMPLATES, type WaTemplate } from "@/lib/domain";
import { checkLogin, clearSmsLogin, clearWaSetup, clientBalance, sendTestSms, sendTestWhatsApp, testSmsKey, testSmsLogin } from "@/lib/sms-server";
import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentOwner, type AccountStatus } from "@/lib/owner";
import { billingSettings, refreshStatuses, tripsByMonth, usage } from "@/lib/billing-server";
import { AGENT_DEFAULTS, PRICE_MODELS, perTripFee, priceOf, addDays, dayLabel, commissionLines, periodEnd, refSlug, today, type CommissionKind, type PriceModel } from "@/lib/billing";

type Result = { ok?: string; error?: string };
const STATUSES: AccountStatus[] = ["trial", "active", "overdue", "suspended"];

async function owner() {
  const email = await currentOwner();
  if (!email) throw new Error("Only Serengeti Labs owners can do this.");
  return email;
}
async function audit(by: string, action: string, company_id: string | null, detail: Record<string, unknown> = {}) {
  await supabaseAdmin().from("owner_audit").insert({ owner_email: by, action, company_id, detail });
}
const fail = (e: unknown): Result => ({ error: (e as Error).message || "Something went wrong." });

export async function createCompany(input: {
  name: string; branch: string; phone: string; admin_name: string; admin_email: string; password: string; status: AccountStatus; agent_id?: string; mode?: "road" | "air";
}): Promise<Result> {
  try {
    const by = await owner();
    const name = input.name.trim(), admin_name = input.admin_name.trim(), email = input.admin_email.trim().toLowerCase();
    if (!name || !admin_name) return { error: "Enter the company name and the Admin's full name." };
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email for the Admin." };
    if (input.password.length < 8) return { error: "The temporary password must be at least 8 characters." };
    if (!STATUSES.includes(input.status) || input.status === "suspended") return { error: "Choose Trial or Active." };
    const admin = supabaseAdmin();
    const { data: u, error } = await admin.auth.admin.createUser({ email, password: input.password, email_confirm: true, user_metadata: { full_name: admin_name } });
    if (error || !u.user) return { error: /already|registered|exists/i.test(error?.message || "") ? `${email} already has an account.` : "Could not create the Admin account." };
    const air = input.mode === "air";
    // Air cargo companies start with Guangzhou as origin and Dar es Salaam as destination; the Admin can change these.
    const { data: co, error: cErr } = await admin.from("companies").insert({ name, branch: input.branch.trim(), phone: input.phone.trim(), ...(air ? { mode: "air", default_origin: "CAN", offices: ["CAN", "DAR"] } : {}) }).select("id").single();
    if (cErr || !co) { await admin.auth.admin.deleteUser(u.user.id); return { error: air && /mode/i.test(cErr?.message || "") ? "Run migration 0016_air_cargo.sql in Supabase first." : "Could not create the company." }; }
    const s = await billingSettings();
    // Trial: ends after the trial days. Active: no dates until you record their first payment.
    await admin.from("company_accounts").upsert({
      company_id: co.id, status: input.status, status_changed_at: new Date().toISOString(),
      trial_ends: input.status === "trial" ? addDays(today(), s.trial_days) : null, paid_until: null, auto_status: true,
      agent_id: input.agent_id || null, agent_since: input.agent_id ? today() : null,
    });
    const { error: pErr } = await admin.from("profiles").insert({ id: u.user.id, company_id: co.id, full_name: admin_name, email, role: "admin" });
    if (pErr) {
      await admin.from("companies").delete().eq("id", co.id);
      await admin.auth.admin.deleteUser(u.user.id);
      return { error: "Could not finish setting up the company." };
    }
    await audit(by, "company.create", co.id, { name, admin_email: email, status: input.status, mode: air ? "air" : "road" });
    revalidatePath("/owner");
    return { ok: `${name} is ready. Give ${admin_name} the email ${email} and the temporary password.` };
  } catch (e) { return fail(e); }
}

export async function setCompanyStatus(companyId: string, status: AccountStatus): Promise<Result> {
  try {
    const by = await owner();
    if (!STATUSES.includes(status)) return { error: "Unknown status." };
    const admin = supabaseAdmin();
    const { data: before } = await admin.from("company_accounts").select("status").eq("company_id", companyId).maybeSingle();
    // A status set by hand stays until you switch the account back to automatic.
    const { error } = await admin.from("company_accounts").upsert({ company_id: companyId, status, status_changed_at: new Date().toISOString(), auto_status: false });
    if (error) return { error: "Could not change the status." };
    await audit(by, "company.status", companyId, { from: before?.status || "active", to: status, manual: true });
    revalidatePath("/owner");
    return { ok: (status === "suspended" ? "Company suspended. Its staff can no longer see or change records." : `Status changed to ${status}.`) + " Automatic status is off for this company." };
  } catch (e) { return fail(e); }
}

export async function setCompanyNotes(companyId: string, notes: string): Promise<Result> {
  try {
    const by = await owner();
    const { error } = await supabaseAdmin().from("company_accounts").update({ notes: notes.slice(0, 4000) }).eq("company_id", companyId);
    if (error) return { error: "Could not save the notes." };
    await audit(by, "company.notes", companyId);
    revalidatePath("/owner");
    return { ok: "Notes saved." };
  } catch (e) { return fail(e); }
}

export async function resetStaffPassword(userId: string, password: string): Promise<Result> {
  try {
    const by = await owner();
    if (password.length < 8) return { error: "The temporary password must be at least 8 characters." };
    const admin = supabaseAdmin();
    const { data: p } = await admin.from("profiles").select("company_id, full_name, email").eq("id", userId).maybeSingle();
    if (!p) return { error: "Staff member not found." };
    const { error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) return { error: "Could not set the password." };
    await audit(by, "staff.password_reset", p.company_id, { email: p.email });
    return { ok: `New temporary password set for ${p.full_name} (${p.email}).` };
  } catch (e) { return fail(e); }
}

export async function setSignupOpen(open: boolean): Promise<Result> {
  try {
    const by = await owner();
    const { error } = await supabaseAdmin().from("platform_settings").update({ signup_open: open }).eq("id", 1);
    if (error) return { error: "Could not change sign-up." };
    await audit(by, open ? "signup.open" : "signup.close", null);
    revalidatePath("/owner");
    return { ok: open ? "New companies can register themselves again." : "Self sign-up closed. Only you can add companies now." };
  } catch (e) { return fail(e); }
}

export async function setAnnouncement(text: string): Promise<Result> {
  try {
    const by = await owner();
    const announcement = text.trim().slice(0, 500);
    const { error } = await supabaseAdmin().from("platform_settings")
      .update({ announcement, announcement_updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) return { error: "Could not save the announcement." };
    await audit(by, announcement ? "announcement.set" : "announcement.clear", null, announcement ? { text: announcement } : {});
    revalidatePath("/owner");
    return { ok: announcement ? "Announcement shown to all clients." : "Announcement removed." };
  } catch (e) { return fail(e); }
}

const LEAD_STATUSES = ["new", "contacted", "demo", "won", "lost"];
export async function setLeadStatus(id: number, status: string): Promise<Result> {
  try {
    const by = await owner();
    if (!LEAD_STATUSES.includes(status)) return { error: "Unknown status." };
    const { error } = await supabaseAdmin().from("leads").update({ status }).eq("id", id);
    if (error) return { error: "Could not update the request." };
    await audit(by, "lead.status", null, { lead: id, status });
    revalidatePath("/owner");
    return { ok: "Request updated." };
  } catch (e) { return fail(e); }
}

// ---------------- billing

export async function setAutoStatus(companyId: string): Promise<Result> {
  try {
    const by = await owner();
    const { error } = await supabaseAdmin().from("company_accounts").update({ auto_status: true }).eq("company_id", companyId);
    if (error) return { error: "Could not switch to automatic." };
    await audit(by, "billing.auto", companyId);
    const ch = await refreshStatuses(companyId);
    revalidatePath("/owner");
    return { ok: ch.length ? `Automatic again. Status is now ${ch[0].to}.` : "Automatic again. Status follows payments and the trial date." };
  } catch (e) { return fail(e); }
}

const isDay = (s: string | null | undefined) => !s || /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function setAccountBilling(companyId: string, input: {
  custom_fee?: number | null; price_model?: PriceModel; price_rate?: number | null; price_min?: number | null;
  trial_ends: string | null; paid_until: string | null;
}): Promise<Result> {
  try {
    const by = await owner();
    if (!isDay(input.trial_ends) || !isDay(input.paid_until)) return { error: "Enter dates as day / month / year." };
    const model = input.price_model;
    if (model && !(model in PRICE_MODELS)) return { error: "Choose how this client pays." };
    const rate = input.price_rate == null ? null : Number(input.price_rate), min = input.price_min == null ? null : Number(input.price_min);
    if (model && model !== "list" && !(rate != null && rate >= 0)) return { error: model === "flat" ? "Enter the monthly fee." : "Enter the price." };
    if (min != null && !(min >= 0)) return { error: "The minimum must be 0 or more." };
    if (input.custom_fee != null && !(input.custom_fee >= 0)) return { error: "The custom fee must be 0 or more." };
    const admin = supabaseAdmin();
    const { data: before } = await admin.from("company_accounts").select("*").eq("company_id", companyId).maybeSingle();
    const dates = { trial_ends: input.trial_ends || null, paid_until: input.paid_until || null };
    // custom_fee mirrors a flat fee so older screens and reports keep working.
    const price = model
      ? { price_model: model, price_rate: model === "list" ? null : rate, price_min: model === "per_truck" || model === "per_trip" ? (min || null) : null, custom_fee: model === "flat" ? rate : null }
      : input.custom_fee !== undefined ? { custom_fee: input.custom_fee } : {};
    const next = { ...price, ...dates };
    let { error } = await admin.from("company_accounts").update(next).eq("company_id", companyId);
    if (error && /price_/.test(error.message)) {
      if (model === "per_truck" || model === "per_trip") return { error: "Per-trip and per-truck prices need migration 0023_client_pricing.sql. Run it in Supabase first." };
      ({ error } = await admin.from("company_accounts").update({ custom_fee: model === "flat" ? rate : null, ...dates }).eq("company_id", companyId));
    }
    if (error) return { error: "Could not save the billing details." };
    await audit(by, "billing.account", companyId, { before, after: next });
    const ch = await refreshStatuses(companyId);
    revalidatePath("/owner");
    return { ok: "Billing details saved." + (ch.length ? ` Status is now ${ch[0].to}.` : "") };
  } catch (e) { return fail(e); }
}

export async function recordPayment(input: {
  companyId: string; months: number; amount: number; setup_fee?: number; from: string; method: string; reference: string; paid_on: string;
}): Promise<Result> {
  try {
    const by = await owner();
    const months = Math.round(Number(input.months)), amount = Number(input.amount);
    if (!(months >= 1 && months <= 36)) return { error: "Choose 1 to 36 months." };
    if (!(amount > 0)) return { error: "Enter the amount received." };
    const setup_fee = Number(input.setup_fee || 0);
    if (!(setup_fee >= 0) || setup_fee > amount) return { error: "The setup fee can't be more than the amount received." };
    if (!input.from || !isDay(input.from) || !isDay(input.paid_on)) return { error: "Enter the start date and the date paid." };
    const admin = supabaseAdmin();
    const period_to = periodEnd(input.from, months);
    const { data: acc } = await admin.from("company_accounts").select("paid_until, agent_id, agent_since").eq("company_id", input.companyId).maybeSingle();
    const { data: earlier } = await admin.from("billing_payments").select("amount, setup_fee").eq("company_id", input.companyId);
    const paid_on = input.paid_on || today();
    const use = (await usage(input.companyId))[input.companyId];
    const trucks = use?.plates.length || 0;
    // Per-trip clients pay for the trips in the months the payment covers; record that count.
    const { data: price } = await admin.from("company_accounts").select("*").eq("company_id", input.companyId).maybeSingle();
    let trips = use?.trips || 0;
    if (price && priceOf(price).model === "per_trip") {
      // The same calendar-month count the payment form showed.
      const byMonth = (await tripsByMonth(input.companyId, 40))[input.companyId] || {};
      trips = perTripFee(byMonth, input.from, months, 0).lines.reduce((a, l) => a + l.trips, 0);
    }
    const row = {
      company_id: input.companyId, amount, setup_fee, months, period_from: input.from, period_to,
      method: input.method.trim().slice(0, 40), reference: input.reference.trim().slice(0, 80), paid_on, recorded_by: by,
    };
    let { data: pay, error } = await admin.from("billing_payments").insert({ ...row, trucks, trips }).select("id").single();
    // Older databases may not have the trips (0023) or trucks (0013) columns yet.
    if (error && /trips/i.test(error.message)) ({ data: pay, error } = await admin.from("billing_payments").insert({ ...row, trucks }).select("id").single());
    if (error && /trucks/i.test(error.message)) ({ data: pay, error } = await admin.from("billing_payments").insert(row).select("id").single());
    if (error || !pay) return { error: "Could not record the payment." };
    // The salesperson who brought this client earns on it, at their rates today.
    let earned = 0;
    if (acc?.agent_id) {
      const { data: agent } = await admin.from("sales_agents").select("*").eq("id", acc.agent_id).maybeSingle();
      if (agent) {
        const first = !(earlier || []).some((p) => Number(p.amount) - Number(p.setup_fee || 0) > 0);
        const lines = commissionLines(
          { signing_pct: Number(agent.signing_pct), setup_pct: Number(agent.setup_pct), commission_pct: Number(agent.commission_pct), commission_months: Number(agent.commission_months) },
          { amount, setup_fee, months, paid_on }, first, acc.agent_since || paid_on);
        if (lines.length) {
          await admin.from("commissions").insert(lines.map((l) => ({ ...l, agent_id: agent.id, company_id: input.companyId, payment_id: pay.id, earned_on: paid_on })));
          earned = lines.reduce((a, l) => a + l.amount, 0);
          await audit(by, "agent.earned", input.companyId, { agent: agent.name, amount: earned });
        }
      }
    }
    const paid_until = acc?.paid_until && acc.paid_until > period_to ? acc.paid_until : period_to;
    // A payment puts the account back on automatic status.
    await admin.from("company_accounts").update({ paid_until, auto_status: true }).eq("company_id", input.companyId);
    await audit(by, "billing.payment", input.companyId, { amount, months, from: input.from, to: period_to, reference: input.reference.trim() });
    await refreshStatuses(input.companyId);
    revalidatePath("/owner");
    return { ok: `Payment of TZS ${amount.toLocaleString("en-US")} recorded. Paid until ${dayLabel(paid_until)}.` + (earned ? ` Commission TZS ${earned.toLocaleString("en-US")} added for the salesperson.` : "") };
  } catch (e) { return fail(e); }
}

export async function deletePayment(id: number | string): Promise<Result> {
  try {
    const by = await owner();
    const admin = supabaseAdmin();
    const { data: p } = await admin.from("billing_payments").select("*").eq("id", id).maybeSingle();
    if (!p) return { error: "Payment not found." };
    // Commission earned on this payment: drop it if not yet paid out, otherwise take it back from the next payout.
    const { data: lines } = await admin.from("commissions").select("*").eq("payment_id", id);
    for (const l of lines || []) {
      if (l.payout_id == null) await admin.from("commissions").delete().eq("id", l.id);
      else await admin.from("commissions").insert({ agent_id: l.agent_id, company_id: l.company_id, kind: "adjustment", amount: -Number(l.amount), note: `Payment removed (was ${l.kind})`, earned_on: today() });
    }
    const { error } = await admin.from("billing_payments").delete().eq("id", id);
    if (error) return { error: "Could not remove the payment." };
    // Paid-until goes back to the latest remaining payment.
    const { data: rest } = await admin.from("billing_payments").select("period_to").eq("company_id", p.company_id).order("period_to", { ascending: false }).limit(1);
    await admin.from("company_accounts").update({ paid_until: rest?.[0]?.period_to || null }).eq("company_id", p.company_id);
    await audit(by, "billing.payment_removed", p.company_id, { amount: Number(p.amount), months: p.months, from: p.period_from, to: p.period_to, reference: p.reference });
    await refreshStatuses(p.company_id);
    revalidatePath("/owner");
    return { ok: "Payment removed." };
  } catch (e) { return fail(e); }
}

export async function savePricing(input: { truck_price: number; min_fee: number }): Promise<Result> {
  try {
    const by = await owner();
    const truck_price = Math.round(Number(input.truck_price)), min_fee = Math.round(Number(input.min_fee));
    if (!(truck_price > 0)) return { error: "Enter the price per truck." };
    if (!(min_fee >= 0)) return { error: "The minimum monthly fee must be 0 or more." };
    const { error } = await supabaseAdmin().from("platform_settings").update({ truck_price, min_fee }).eq("id", 1);
    if (error) return { error: /truck_price|min_fee|column/i.test(error.message) ? "Run migration 0013_per_truck_pricing.sql in Supabase first." : "Could not save the price." };
    await audit(by, "billing.pricing", null, { truck_price, min_fee });
    revalidatePath("/owner");
    return { ok: "Price saved. New fees apply to the next payment you record." };
  } catch (e) { return fail(e); }
}

export async function saveBillingSettings(input: { trial_days: number; grace_days: number; auto_suspend: boolean; billing_instructions: string }): Promise<Result> {
  try {
    const by = await owner();
    const trial_days = Math.round(Number(input.trial_days)), grace_days = Math.round(Number(input.grace_days));
    if (!(trial_days >= 0 && trial_days <= 365)) return { error: "Trial days must be 0 to 365." };
    if (!(grace_days >= 0 && grace_days <= 90)) return { error: "Grace days must be 0 to 90." };
    const next = { trial_days, grace_days, auto_suspend: !!input.auto_suspend, billing_instructions: input.billing_instructions.trim().slice(0, 500) };
    const { error } = await supabaseAdmin().from("platform_settings").update(next).eq("id", 1);
    if (error) return { error: "Could not save the billing settings." };
    await audit(by, "billing.settings", null, next);
    await refreshStatuses();
    revalidatePath("/owner");
    return { ok: "Billing settings saved." };
  } catch (e) { return fail(e); }
}

// ---------------- sales team

type AgentInput = { name: string; phone: string; email: string; ref_code: string; signing_pct: number; setup_pct: number; commission_pct: number; commission_months: number; notes: string; active?: boolean };
function cleanAgent(a: AgentInput) {
  const v = {
    name: a.name.trim().slice(0, 80), phone: a.phone.trim().slice(0, 30), email: a.email.trim().toLowerCase().slice(0, 120),
    ref_code: refSlug(a.ref_code || a.name), notes: (a.notes || "").trim().slice(0, 2000),
    signing_pct: Number(a.signing_pct), setup_pct: Number(a.setup_pct), commission_pct: Number(a.commission_pct), commission_months: Math.round(Number(a.commission_months)),
    ...(a.active === undefined ? {} : { active: !!a.active }),
  };
  if (!v.name) return { error: "Enter the salesperson's name." };
  if (v.ref_code.length < 2) return { error: "The link code needs at least 2 letters or numbers." };
  if (!(v.signing_pct >= 0 && v.signing_pct <= 300)) return { error: "Signing bonus must be 0–300% of the first month." };
  if (!(v.setup_pct >= 0 && v.setup_pct <= 100) || !(v.commission_pct >= 0 && v.commission_pct <= 100)) return { error: "Percentages must be 0–100." };
  if (!(v.commission_months >= 0 && v.commission_months <= 120)) return { error: "Commission months must be 0–120." };
  return { v };
}

export async function saveAgent(id: number | string | null, input: AgentInput): Promise<Result> {
  try {
    const by = await owner();
    const c = cleanAgent({ ...AGENT_DEFAULTS, ...input });
    if ("error" in c) return { error: c.error };
    const admin = supabaseAdmin();
    const { data: clash } = await admin.from("sales_agents").select("id").eq("ref_code", c.v!.ref_code).maybeSingle();
    if (clash && String(clash.id) !== String(id)) return { error: `The link code "${c.v!.ref_code}" is already used by another salesperson.` };
    const { error } = id == null
      ? await admin.from("sales_agents").insert(c.v!)
      : await admin.from("sales_agents").update(c.v!).eq("id", id);
    if (error) return { error: "Could not save the salesperson." };
    await audit(by, id == null ? "agent.create" : "agent.update", null, { name: c.v!.name, ref: c.v!.ref_code });
    revalidatePath("/owner");
    return { ok: id == null ? `${c.v!.name} added. Share their link so their demo requests and sign-ups are credited to them.` : "Salesperson saved." };
  } catch (e) { return fail(e); }
}

export async function assignAgent(companyId: string, agentId: number | string | null): Promise<Result> {
  try {
    const by = await owner();
    const admin = supabaseAdmin();
    const { data: acc } = await admin.from("company_accounts").select("agent_id").eq("company_id", companyId).maybeSingle();
    if (String(acc?.agent_id ?? "") === String(agentId ?? "")) return { ok: "No change." };
    const { error } = await admin.from("company_accounts").update({ agent_id: agentId, agent_since: agentId == null ? null : today() }).eq("company_id", companyId);
    if (error) return { error: "Could not change the salesperson." };
    await audit(by, "agent.assign", companyId, { agent: agentId });
    revalidatePath("/owner");
    return { ok: agentId == null ? "No salesperson for this client now." : "Salesperson set. They earn on payments recorded from today." };
  } catch (e) { return fail(e); }
}

export async function addAgentLine(agentId: number | string, kind: CommissionKind, amount: number, note: string): Promise<Result> {
  try {
    const by = await owner();
    if (kind !== "allowance" && kind !== "adjustment") return { error: "Choose allowance or adjustment." };
    const n = Number(amount);
    if (!n || (kind === "allowance" && n < 0)) return { error: "Enter an amount." };
    const { error } = await supabaseAdmin().from("commissions").insert({ agent_id: agentId, kind, amount: n, note: note.trim().slice(0, 200), earned_on: today() });
    if (error) return { error: "Could not add the line." };
    await audit(by, "agent.line", null, { agent: agentId, kind, amount: n, note });
    revalidatePath("/owner");
    return { ok: `${kind === "allowance" ? "Allowance" : "Adjustment"} added.` };
  } catch (e) { return fail(e); }
}

export async function deleteAgentLine(id: number | string): Promise<Result> {
  try {
    const by = await owner();
    const admin = supabaseAdmin();
    const { data: l } = await admin.from("commissions").select("*").eq("id", id).maybeSingle();
    if (!l) return { error: "Line not found." };
    if (l.payout_id != null) return { error: "That line is already paid out. Add an adjustment instead." };
    if (l.payment_id != null) return { error: "That line comes from a client payment. Remove the payment instead, or add an adjustment." };
    await admin.from("commissions").delete().eq("id", id);
    await audit(by, "agent.line_removed", null, { agent: l.agent_id, kind: l.kind, amount: Number(l.amount) });
    revalidatePath("/owner");
    return { ok: "Line removed." };
  } catch (e) { return fail(e); }
}

/** Pay an agent everything they're owed: every unpaid line is settled by this payout. */
export async function recordPayout(agentId: number | string, input: { method: string; reference: string; paid_on: string }): Promise<Result> {
  try {
    const by = await owner();
    if (!isDay(input.paid_on)) return { error: "Enter the date paid." };
    const admin = supabaseAdmin();
    const { data: open } = await admin.from("commissions").select("id, amount").eq("agent_id", agentId).is("payout_id", null);
    const total = (open || []).reduce((a, l) => a + Number(l.amount), 0);
    if (!open?.length || total <= 0) return { error: "Nothing is owed to this salesperson right now." };
    const { data: po, error } = await admin.from("agent_payouts").insert({
      agent_id: agentId, amount: total, paid_on: input.paid_on || today(), method: input.method.trim().slice(0, 40), reference: input.reference.trim().slice(0, 80), recorded_by: by,
    }).select("id").single();
    if (error || !po) return { error: "Could not record the payout." };
    await admin.from("commissions").update({ payout_id: po.id }).in("id", open.map((l) => l.id));
    await audit(by, "agent.payout", null, { agent: agentId, amount: total });
    revalidatePath("/owner");
    return { ok: `Payout of TZS ${total.toLocaleString("en-US")} recorded. Download the statement for their records.` };
  } catch (e) { return fail(e); }
}

export async function deletePayout(id: number | string): Promise<Result> {
  try {
    const by = await owner();
    const admin = supabaseAdmin();
    const { data: po } = await admin.from("agent_payouts").select("*").eq("id", id).maybeSingle();
    if (!po) return { error: "Payout not found." };
    await admin.from("commissions").update({ payout_id: null }).eq("payout_id", id);
    await admin.from("agent_payouts").delete().eq("id", id);
    await audit(by, "agent.payout_removed", null, { agent: po.agent_id, amount: Number(po.amount) });
    revalidatePath("/owner");
    return { ok: "Payout removed. Its lines are owed again." };
  } catch (e) { return fail(e); }
}

// ---------------- truck activity (read only)

export type TripMoney = { id: string; no: string; date: string; route: string; status: string; consignments: number; charged: number; paid: number; bill: number; unpaid: number };
export type TruckRow = { plate: string; ownership: string; trips: number; consignments: number; packages: number; charged: number; paid: number; bill: number; unpaid: number; rent: number; last: string; list: TripMoney[] };
/**
 * A client's trucks for one month (YYYY-MM, Tanzania time): trips loaded per plate, and what the
 * consignments on those trips were charged, paid, put on monthly bills or still owed.
 */
export async function truckActivity(companyId: string, month: string): Promise<{ rows?: TruckRow[]; error?: string }> {
  try {
    await owner();
    if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Choose a month." };
    const [y, m] = month.split("-").map(Number);
    const from = new Date(Date.UTC(y, m - 1, 1) - 3 * 3600e3).toISOString();
    const to = new Date(Date.UTC(y, m, 1) - 3 * 3600e3).toISOString();
    const admin = supabaseAdmin();
    const { data: trips, error } = await allRows<Record<string, any>>((a, b) => admin.from("trips").select("*").eq("company_id", companyId).gte("created_at", from).lt("created_at", to).order("id").range(a, b));
    if (error) return { error: "Couldn't load the trips." };
    const inMonth = (trips || []).filter((t) => t.created_at < to);
    const ids = inMonth.map((t) => t.id);
    const ships: { trip_id: string; charge: number; pay: string; pkgs: number; paid_amount?: number }[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { data } = await allRows<(typeof ships)[number]>((a, b) => admin.from("shipments").select("*").in("trip_id", chunk).order("id").range(a, b));
      ships.push(...data);
    }
    const rows = new Map<string, TruckRow>();
    for (const t of inMonth) {
      const key = String(t.plate || "").toUpperCase().replace(/[^A-Z0-9]/g, "") || "?";
      const r = rows.get(key) || { plate: String(t.plate || "?").trim().toUpperCase(), ownership: t.ownership || "own", trips: 0, consignments: 0, packages: 0, charged: 0, paid: 0, bill: 0, unpaid: 0, rent: 0, last: t.created_at, list: [] as TripMoney[] };
      r.trips++; r.rent += Number(t.rent_cost || 0);
      if (t.ownership === "rental") r.ownership = "rental";
      if (t.created_at > r.last) r.last = t.created_at;
      const trip: TripMoney = { id: t.id, no: String(t.no || ""), date: t.created_at, route: [t.origin, t.dest].filter(Boolean).join(" → "), status: String(t.status || ""), consignments: 0, charged: 0, paid: 0, bill: 0, unpaid: 0 };
      for (const s of ships.filter((x) => x.trip_id === t.id)) {
        const c = Number(s.charge || 0);
        trip.consignments++; r.packages += Number(s.pkgs || 0); trip.charged += c;
        // Part payments count as paid; the rest is still owed.
        const part = s.pay === "unpaid" ? Math.min(Number(s.paid_amount || 0), c) : 0;
        if (s.pay === "paid") trip.paid += c; else if (s.pay === "bill") trip.bill += c; else { trip.paid += part; trip.unpaid += c - part; }
      }
      r.consignments += trip.consignments; r.charged += trip.charged; r.paid += trip.paid; r.bill += trip.bill; r.unpaid += trip.unpaid;
      r.list.push(trip);
      rows.set(key, r);
    }
    for (const r of rows.values()) r.list.sort((a, b) => b.date.localeCompare(a.date));
    return { rows: [...rows.values()].sort((a, b) => b.charged - a.charged || b.trips - a.trips) };
  } catch (e) { return { error: (e as Error).message }; }
}

// ---------------- delete a company (suspended only)

/**
 * Permanently delete a suspended client: its staff sign-ins and all its data. Serengeti Labs'
 * payment records stay (with the company's name) and so do salesperson commissions.
 * `typedName` must match the company name, as a guard against mistakes.
 */
export async function deleteCompany(companyId: string, typedName: string): Promise<Result> {
  try {
    const by = await owner();
    const admin = supabaseAdmin();
    const [{ data: co }, { data: acc }, { data: staff }] = await Promise.all([
      admin.from("companies").select("id, name").eq("id", companyId).maybeSingle(),
      admin.from("company_accounts").select("status").eq("company_id", companyId).maybeSingle(),
      admin.from("profiles").select("id, email").eq("company_id", companyId),
    ]);
    if (!co) return { error: "That company no longer exists." };
    if (acc?.status !== "suspended") return { error: "Suspend the company first. Only suspended companies can be deleted." };
    if (typedName.trim().toLowerCase() !== String(co.name).trim().toLowerCase()) return { error: `Type the company name exactly: ${co.name}` };
    if ((staff || []).some((p) => String(p.email || "").toLowerCase() === by.toLowerCase())) return { error: "You can't delete your own company from here." };
    // Keep the payment records: they must survive the delete (migration 0015).
    const { error: keepErr } = await admin.from("billing_payments").update({ company_name: co.name }).eq("company_id", companyId);
    if (keepErr) return { error: "Run migration 0015_delete_company.sql in Supabase first, so your payment records are kept." };
    const { count: ships } = await admin.from("shipments").select("id", { count: "exact", head: true }).eq("company_id", companyId);
    // Staff sign-ins first, so their emails can be used again; their profiles go with them.
    for (const p of staff || []) await admin.auth.admin.deleteUser(p.id);
    const { error } = await admin.from("companies").delete().eq("id", companyId);
    if (error) return { error: "Staff sign-ins were removed, but the company could not be deleted. Try again." };
    await audit(by, "company.delete", null, { name: co.name, staff: (staff || []).length, consignments: ships || 0 });
    revalidatePath("/owner");
    return { ok: `${co.name} deleted, with ${(staff || []).length} staff sign-in${(staff || []).length === 1 ? "" : "s"} and ${ships || 0} consignment${ships === 1 ? "" : "s"}. Your payment records are kept.` };
  } catch (e) { return fail(e); }
}

/** Add an SMS bundle a client paid for (negative SMS corrects a mistake). */
export async function addSmsBundle(company_id: string, input: { sms: number; amount: number; method: string; reference: string; note: string }): Promise<Result> {
  try {
    const by = await owner();
    const sms = Math.round(Number(input.sms));
    if (!sms) return { error: "Enter the number of SMS." };
    const amount = Math.max(0, Math.round(Number(input.amount) || 0));
    const admin = supabaseAdmin();
    const { error } = await admin.from("sms_topups").insert({ company_id, sms, amount, method: input.method.trim(), reference: input.reference.trim(), note: input.note.trim(), recorded_by: by });
    if (error) return { error: /sms_topups/.test(error.message) ? "Run migration 0027_sms.sql in Supabase first." : "Could not save the bundle." };
    const { data: left } = await admin.rpc("sms_give", { p_company: company_id, p_n: sms });
    await audit(by, "sms_bundle", company_id, { sms, amount });
    revalidatePath("/owner");
    return { ok: `${sms > 0 ? "Added" : "Removed"} ${Math.abs(sms).toLocaleString("en-US")} SMS. Balance now ${Number(left ?? 0).toLocaleString("en-US")}.` };
  } catch (e) { return fail(e); }
}

/** Set (approve) a client's SMS sender name, after it is registered with NextSMS. Empty = use the shared name. */
export async function setSmsSender(company_id: string, name: string): Promise<Result> {
  try {
    const by = await owner();
    const n = name.trim() ? cleanSender(name) : "";
    if (name.trim() && !n) return { error: "Use 3 to 15 letters or numbers." };
    const { error } = await supabaseAdmin().from("companies").update({ sms_sender: n || null }).eq("id", company_id);
    if (error) return { error: /sms_sender/.test(error.message) ? "Run migration 0028_sms_sender.sql in Supabase first." : "Could not save." };
    await audit(by, "sms_sender", company_id, { sender: n || null });
    revalidatePath("/owner");
    return { ok: n ? `SMS for this client now go out as "${n}".` : "This client now uses the shared sender name." };
  } catch (e) { return fail(e); }
}

/** Standard price per SMS (TZS), or a special price for one client (null = standard). Shown to clients. */
export async function saveSmsPrice(price: number, company_id?: string | null): Promise<Result> {
  try {
    const by = await owner();
    const p = price === null || Number.isNaN(Number(price)) ? null : Math.round(Number(price) * 100) / 100;
    if (!company_id && !(p !== null && p > 0)) return { error: "Enter the price per SMS." };
    if (company_id && p !== null && !(p > 0)) return { error: "Enter a price above 0, or leave it empty for the standard price." };
    const admin = supabaseAdmin();
    const { error } = company_id
      ? await admin.from("company_accounts").update({ sms_price: p }).eq("company_id", company_id)
      : await admin.from("platform_settings").update({ sms_price: p }).eq("id", 1);
    if (error) return { error: /sms_price/.test(error.message) ? "Run migration 0030_sms_price.sql in Supabase first." : "Could not save the price." };
    await audit(by, "sms_price", company_id || null, { price: p });
    revalidatePath("/owner");
    return { ok: company_id ? (p ? `This client now pays TZS ${p} per SMS.` : "This client now pays the standard SMS price.") : `Standard SMS price saved: TZS ${p} per SMS.` };
  } catch (e) { return fail(e); }
}

/** Send a test SMS from the owner console to check the NextSMS connection and sender name. */
export async function ownerTestSms(phone: string, sender?: string, company_id?: string): Promise<Result> {
  try {
    await owner();
    const p = intlPhone(phone);
    if (!/^255[67]\d{8}$/.test(p)) return { error: "Enter a valid Tanzanian mobile number, e.g. 0712 345 678." };
    const from = sender?.trim() ? cleanSender(sender) : "";
    if (sender?.trim() && !from) return { error: "Sender names are 3 to 15 letters or numbers." };
    const r = await sendTestSms(p, `Shehena test SMS ${new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Dar_es_Salaam", hour: "2-digit", minute: "2-digit" })}: the SMS connection works.`, from || undefined, company_id || null);
    if (!r.ok) return { error: `Not sent${from ? ` as "${from}"` : ""}: ${r.error}` };
    return { ok: `Test SMS sent to ${phone}${from ? ` as "${from}"` : ""}${process.env.NEXTSMS_TEST === "1" ? " (TEST MODE: NextSMS accepts it but doesn't deliver it)" : ""}. It should arrive within a minute.` };
  } catch (e) { return fail(e); }
}

/** Connect NextSMS from the owner console: test the login, then save it (server-only table). */
export async function connectNextSms(username: string, password: string, apiKey?: string): Promise<Result> {
  try {
    const by = await owner();
    const key = (apiKey || "").trim();
    const u = username.trim();
    if (!key && (!u || !password)) return { error: "Enter the NextSMS username and password, or an API key." };
    const t = key ? await testSmsKey(key) : await testSmsLogin(u, password);
    if (t.error || t.balance === null) return { error: (t.error || "NextSMS did not accept this login.").replace("Check the username and password.", key ? "Check the API key." : "Check the username and password.") };
    const scheme = key && "scheme" in t ? (t as { scheme: string }).scheme : "";
    const stored = key ? key.replace(/^(basic|bearer)\s+/i, "") : password;
    const { error } = await supabaseAdmin().from("sms_provider").upsert({ id: 1, username: key ? (scheme === "basic" ? "__key__" : "__bearer__") : u, password: stored, connected_at: new Date().toISOString(), connected_by: by });
    if (error) return { error: /sms_provider/.test(error.message) ? "Run migration 0031_sms_provider.sql in Supabase first." : "Login works, but it could not be saved." };
    clearSmsLogin();
    await audit(by, "sms_connect", null, { method: key ? "api key" : "login", username: key ? "" : u });
    revalidatePath("/owner");
    return { ok: `Connected to NextSMS · ${t.balance.toLocaleString("en-US")} SMS left.` };
  } catch (e) { return fail(e); }
}
/** Remove the login saved in the owner console (Shehena then uses Vercel's, if any). */
export async function disconnectNextSms(): Promise<Result> {
  try {
    const by = await owner();
    await supabaseAdmin().from("sms_provider").delete().eq("id", 1);
    clearSmsLogin();
    await audit(by, "sms_disconnect", null, {});
    revalidatePath("/owner");
    return { ok: "NextSMS login removed." };
  } catch (e) { return fail(e); }
}

/** Connect a client's own NextSMS API key (one key per client under your NextSMS account). */
export async function connectClientSms(company_id: string, apiKey: string): Promise<Result> {
  try {
    const by = await owner();
    if (!apiKey.trim()) return { error: "Paste this client's NextSMS API key." };
    const t = await checkLogin("", "", apiKey);
    if (t.error || !t.store) return { error: t.error || "NextSMS did not accept this API key." };
    const { error } = await supabaseAdmin().from("sms_client_logins").upsert({ company_id, username: t.store.username, secret: t.store.secret, connected_at: new Date().toISOString(), connected_by: by });
    if (error) return { error: /sms_client_logins/.test(error.message) ? "Run migration 0032_sms_client_logins.sql in Supabase first." : "The key works, but it could not be saved." };
    await audit(by, "sms_client_key", company_id, { connected: true });
    revalidatePath("/owner");
    return { ok: `API key connected for this client${t.balance !== null ? ` · ${t.balance.toLocaleString("en-US")} SMS on it` : ""}. Their SMS now go out with this key.` };
  } catch (e) { return fail(e); }
}
/** Remove a client's own API key (they then use your main NextSMS login). */
export async function disconnectClientSms(company_id: string): Promise<Result> {
  try {
    const by = await owner();
    await supabaseAdmin().from("sms_client_logins").delete().eq("company_id", company_id);
    await audit(by, "sms_client_key", company_id, { connected: false });
    revalidatePath("/owner");
    return { ok: "Client API key removed. Their SMS use your main NextSMS login." };
  } catch (e) { return fail(e); }
}
/** Check a client's API key and its NextSMS balance. */
export async function checkClientSms(company_id: string): Promise<Result> {
  try {
    await owner();
    const r = await clientBalance(company_id);
    if (!r) return { error: "This client has no API key yet." };
    if (r.error) return { error: r.error.replace("Check the username and password.", "Check the API key.") };
    return { ok: `✓ Key works${r.balance !== null ? ` · ${r.balance.toLocaleString("en-US")} SMS on it` : ""}.` };
  } catch (e) { return fail(e); }
}

const waName = (v: string) => (v || "").trim().replace(/\s+/g, " ").slice(0, 60);
/** WhatsApp: the shared account name in NextSMS and the approved template (name + text) for each message. */
export async function saveWhatsApp(account: string, templates: Record<string, WaTemplate>): Promise<Result> {
  try {
    const by = await owner();
    const clean: Record<string, WaTemplate> = {};
    for (const t of SMS_TEMPLATES) {
      const x = templates[t.key];
      const name = (x?.name || "").trim().replace(/\s+/g, "_").slice(0, 80);
      if (name) clean[t.key] = { name, text: (x?.text || "").trim().slice(0, 1024) };
    }
    const { error } = await supabaseAdmin().from("platform_settings").update({ wa_account: waName(account), wa_templates: clean }).eq("id", 1);
    if (error) return { error: /wa_/.test(error.message) ? "Run migration 0033_whatsapp.sql in Supabase first." : "Could not save." };
    clearWaSetup();
    await audit(by, "whatsapp", null, { account: waName(account), templates: Object.keys(clean) });
    revalidatePath("/owner");
    return { ok: `WhatsApp saved: ${Object.keys(clean).length} message${Object.keys(clean).length === 1 ? "" : "s"} ready. Clients can now choose WhatsApp in Settings › SMS.` };
  } catch (e) { return fail(e); }
}
/** A client's own WhatsApp account (empty = the shared one). */
export async function setClientWaAccount(company_id: string, account: string): Promise<Result> {
  try {
    const by = await owner();
    const a = waName(account);
    const { error } = await supabaseAdmin().from("companies").update({ wa_account: a || null }).eq("id", company_id);
    if (error) return { error: /wa_account/.test(error.message) ? "Run migration 0033_whatsapp.sql in Supabase first." : "Could not save." };
    await audit(by, "wa_account", company_id, { account: a || null });
    revalidatePath("/owner");
    return { ok: a ? `This client's WhatsApp now goes out from "${a}".` : "This client uses the shared WhatsApp account." };
  } catch (e) { return fail(e); }
}
/** Send one test WhatsApp (sample values), with a client's key and account if given. */
export async function ownerTestWhatsApp(phone: string, key: string, company_id?: string, account?: string): Promise<Result> {
  try {
    await owner();
    const p = intlPhone(phone);
    if (!/^255[67]\d{8}$/.test(p)) return { error: "Enter a Tanzanian mobile number, e.g. 0713 123 105." };
    const r = await sendTestWhatsApp(p, key, company_id || null, account?.trim() || undefined);
    if (!r.ok) return { error: `WhatsApp not sent: ${r.error}` };
    return { ok: `Test WhatsApp sent to ${phone}. Check the phone.` };
  } catch (e) { return fail(e); }
}

/* ---------------- Messages: marketing SMS to clients and prospects ---------------- */
export type Audience = { kind: "clients" | "prospects" | "paste"; statuses: string[]; paste?: string };
type Person = { phone: string; name: string; company: string };

/** Who gets a message, worked out on the server (opt-outs and duplicates removed). */
async function audiencePeople(a: Audience): Promise<{ people: Person[]; optedOut: number; invalid: number }> {
  const admin = supabaseAdmin();
  const raw: Person[] = [];
  if (a.kind === "clients") {
    const [{ data: cos }, { data: accs }, { data: staff }] = await Promise.all([
      admin.from("companies").select("id, name, phone"),
      admin.from("company_accounts").select("company_id, status"),
      admin.from("profiles").select("company_id, full_name, role, active").eq("role", "admin"),
    ]);
    const st = Object.fromEntries((accs || []).map((x) => [x.company_id, x.status]));
    for (const c of cos || []) {
      if (a.statuses.length && !a.statuses.includes(st[c.id] || "")) continue;
      const boss = (staff || []).find((p) => p.company_id === c.id && p.active);
      raw.push({ phone: c.phone || "", name: boss?.full_name || "", company: c.name || "" });
    }
  } else if (a.kind === "prospects") {
    const { data: leads } = await admin.from("leads").select("name, company, phone, status");
    for (const l of leads || []) if (!a.statuses.length || a.statuses.includes(l.status)) raw.push({ phone: l.phone || "", name: l.name || "", company: l.company || "" });
  } else {
    for (const line of (a.paste || "").split(/\r?\n/)) {
      const t = line.trim(); if (!t) continue;
      const m = t.match(/(\+?\d[\d\s-]{8,}\d)/);
      if (!m) { raw.push({ phone: "", name: t, company: "" }); continue; }
      const rest = t.replace(m[1], "").replace(/^[\s,;:-]+|[\s,;:-]+$/g, "");
      const [name = "", company = ""] = rest.split(/\s*[,;]\s*/);
      raw.push({ phone: m[1], name, company });
    }
  }
  const { data: out } = await admin.from("sms_optout").select("phone");
  const blocked = new Set((out || []).map((x) => x.phone));
  const seen = new Set<string>(); const people: Person[] = []; let optedOut = 0, invalid = 0;
  for (const p of raw) {
    const ph = intlPhone(p.phone);
    if (!/^255[67]\d{8}$/.test(ph)) { invalid++; continue; }
    if (blocked.has(ph)) { optedOut++; continue; }
    if (seen.has(ph)) continue;
    seen.add(ph); people.push({ ...p, phone: ph });
  }
  return { people, optedOut, invalid };
}

/** How many people a message would reach, and its cost in SMS. */
export async function previewCampaign(a: Audience, body: string): Promise<Result & { count?: number; optedOut?: number; invalid?: number; sms?: number; sample?: string }> {
  try {
    await owner();
    const { people, optedOut, invalid } = await audiencePeople(a);
    const { fillCampaign } = await import("@/lib/campaigns");
    const { smsParts } = await import("@/lib/domain");
    const sms = people.reduce((n, p) => n + smsParts(fillCampaign(body, p)), 0);
    return { ok: "", count: people.length, optedOut, invalid, sms, sample: people[0] ? fillCampaign(body, people[0]) : "" };
  } catch (e) { return fail(e); }
}

/** Create a send: now (08:00–19:00) or at a set time. The browser then sends it in batches. */
export async function createCampaign(a: Audience, body: string, label: string, at?: string): Promise<Result & { id?: string; count?: number }> {
  try {
    const by = await owner();
    const text = body.trim();
    if (text.length < 10) return { error: "Write the message first." };
    if (text.length > 612) return { error: "Keep it under 4 SMS (612 characters)." };
    const { fillCampaign, inSendingHours, QUIET, tzHour } = await import("@/lib/campaigns");
    let when: string | null = null;
    if (at) {
      const d = new Date(at);
      if (Number.isNaN(d.getTime()) || d.getTime() < Date.now() - 60_000) return { error: "Pick a time in the future." };
      if (tzHour(d) < QUIET.from || tzHour(d) >= QUIET.to) return { error: `Pick a time between ${QUIET.from}:00 and ${QUIET.to}:00.` };
      when = d.toISOString();
    } else if (!inSendingHours()) return { error: `Marketing SMS go out between ${QUIET.from}:00 and ${QUIET.to}:00 only. Schedule it for tomorrow morning instead.` };
    const { people } = await audiencePeople(a);
    if (!people.length) return { error: "Nobody to send to: no valid phone numbers in this group." };
    if (people.length > 5000) return { error: "That's over 5,000 people. Split it into smaller groups." };
    const admin = supabaseAdmin();
    const { data: c, error } = await admin.from("campaigns").insert({ created_by: by, audience: label.slice(0, 200), body: text, sender: process.env.NEXTSMS_SENDER_ID || "SHEHENA", scheduled_for: when, status: when ? "scheduled" : "sending", recipients: people.length }).select("id").single();
    if (error || !c) return { error: /campaigns/.test(error?.message || "") ? "Run migration 0035_campaigns.sql in Supabase first." : "Could not save the message." };
    for (let i = 0; i < people.length; i += 500) {
      const { error: e2 } = await admin.from("campaign_messages").insert(people.slice(i, i + 500).map((p) => ({ campaign_id: c.id, phone: p.phone, name: p.name, body: fillCampaign(text, p) })));
      if (e2) { await admin.from("campaigns").delete().eq("id", c.id); return { error: "Could not save the list of people." }; }
    }
    await audit(by, "campaign", null, { id: c.id, audience: label, people: people.length, at: when });
    revalidatePath("/owner");
    const who = `${people.length} ${people.length === 1 ? "person" : "people"}`;
    return { ok: when ? `Scheduled for ${who}.` : `Sending to ${who}…`, id: c.id, count: people.length };
  } catch (e) { return fail(e); }
}

/** Send the next batch of a campaign (called by the Messages page until it is done). */
export async function sendCampaignBatch(id: string): Promise<Result & { done?: boolean; sent?: number; failed?: number; left?: number }> {
  try {
    await owner();
    const { runCampaign } = await import("@/lib/campaigns");
    const r = await runCampaign(id, 8_000);
    if ("error" in r && r.error) return { error: r.error as string };
    if (r.done) revalidatePath("/owner");
    return { ok: r.done ? `Done: ${r.sent} sent${r.failed ? `, ${r.failed} failed` : ""}.` : "", ...r };
  } catch (e) { return fail(e); }
}

export async function cancelCampaign(id: string): Promise<Result> {
  try {
    const by = await owner();
    const admin = supabaseAdmin();
    await admin.from("campaign_messages").update({ status: "skipped", error: "cancelled" }).eq("campaign_id", id).eq("status", "pending");
    await admin.from("campaigns").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("id", id).in("status", ["scheduled", "sending"]);
    await audit(by, "campaign_cancel", null, { id });
    revalidatePath("/owner");
    return { ok: "Stopped. Messages already sent can't be called back." };
  } catch (e) { return fail(e); }
}

/** One test SMS to your own phone, with your name filled in. */
export async function testCampaign(phone: string, body: string): Promise<Result> {
  try {
    await owner();
    const p = intlPhone(phone);
    if (!/^255[67]\d{8}$/.test(p)) return { error: "Enter a Tanzanian mobile number." };
    const { fillCampaign } = await import("@/lib/campaigns");
    const { platformSms } = await import("@/lib/sms-server");
    const r = await platformSms(p, fillCampaign(body, { name: "Tonny Nyagilo", company: "Serengeti Labs" }), `mk-test-${Date.now()}`);
    return r.ok ? { ok: `Test sent to ${phone} (${r.parts} SMS).` } : { error: `Not sent: ${r.error}` };
  } catch (e) { return fail(e); }
}

/** Numbers that asked to stop (one per line). */
export async function addOptouts(text: string, note = ""): Promise<Result> {
  try {
    const by = await owner();
    const phones = [...new Set(text.split(/[\s,;]+/).map(intlPhone).filter((p) => /^255[67]\d{8}$/.test(p)))];
    if (!phones.length) return { error: "No valid numbers." };
    const { error } = await supabaseAdmin().from("sms_optout").upsert(phones.map((phone) => ({ phone, note: note.slice(0, 100) })));
    if (error) return { error: /sms_optout/.test(error.message) ? "Run migration 0035_campaigns.sql in Supabase first." : "Could not save." };
    await audit(by, "sms_optout", null, { added: phones.length });
    revalidatePath("/owner");
    return { ok: `${phones.length} number${phones.length === 1 ? "" : "s"} will never get marketing SMS.` };
  } catch (e) { return fail(e); }
}
export async function removeOptout(phone: string): Promise<Result> {
  try {
    const by = await owner();
    await supabaseAdmin().from("sms_optout").delete().eq("phone", phone);
    await audit(by, "sms_optout", null, { removed: phone });
    revalidatePath("/owner");
    return { ok: "Removed from the opt-out list." };
  } catch (e) { return fail(e); }
}

/* ---------------- Prospects (leads) entered by you or your sales team ---------------- */
export type NewLead = { name: string; company: string; phone: string; region: string; trucks: string; notes: string; source: string; status?: string };
const cleanLead = (l: NewLead) => ({
  name: (l.name || "").trim().slice(0, 80), company: (l.company || "").trim().slice(0, 100), phone: (l.phone || "").replace(/[^\d+ ]/g, "").trim().slice(0, 20),
  region: (l.region || "").trim().slice(0, 40), trucks: (l.trucks || "").trim().slice(0, 10), notes: (l.notes || "").trim().slice(0, 500),
  source: (l.source || "visit").trim().toLowerCase().slice(0, 40), status: LEAD_STATUSES.includes(l.status || "") ? l.status! : "new",
});
/** Add one prospect (a transporter you visited, called or who was referred). */
export async function addLead(l: NewLead): Promise<Result> {
  try {
    const by = await owner();
    const x = cleanLead(l);
    if (!x.name && !x.company) return { error: "Enter the person's name or the company." };
    if (!/^255[67]\d{8}$/.test(intlPhone(x.phone))) return { error: "Enter a valid mobile number, e.g. 0713 123 105." };
    const admin = supabaseAdmin();
    const ph = intlPhone(x.phone);
    x.phone = "0" + ph.slice(3);
    const { data: have } = await admin.from("leads").select("id, name, company, phone");
    const dup = (have || []).find((h) => intlPhone(h.phone) === ph);
    if (dup) return { error: `This number is already a prospect: ${dup.company || dup.name}.` };
    const { error } = await admin.from("leads").insert({ ...x, name: x.name || x.company, message: "" });
    if (error) return { error: "Could not save the prospect." };
    await audit(by, "lead.add", null, { company: x.company, source: x.source });
    revalidatePath("/owner");
    return { ok: `${x.company || x.name} added to your prospects.` };
  } catch (e) { return fail(e); }
}
/** Add many prospects at once: one per line, "phone, name, company, region, trucks". */
export async function importLeads(text: string, source: string): Promise<Result> {
  try {
    const by = await owner();
    const admin = supabaseAdmin();
    const { data: have } = await admin.from("leads").select("phone");
    const seen = new Set((have || []).map((h) => intlPhone(h.phone)));
    const rows: ReturnType<typeof cleanLead>[] = []; let bad = 0, dup = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const m = line.match(/(\+?\d[\d\s-]{8,}\d)/);
      const ph = m ? intlPhone(m[1]) : "";
      if (!/^255[67]\d{8}$/.test(ph)) { bad++; continue; }
      if (seen.has(ph)) { dup++; continue; }
      seen.add(ph);
      const [name = "", company = "", region = "", trucks = ""] = line.replace(m![1], "").split(/[,;\t]/).map((s) => s.trim()).filter(Boolean);
      rows.push(cleanLead({ name: name || company || "Prospect", company, phone: "0" + ph.slice(3), region, trucks, notes: "", source }));
    }
    if (!rows.length) return { error: `Nothing to add${dup ? ` (${dup} already in your prospects)` : ""}${bad ? ` (${bad} without a valid number)` : ""}.` };
    const { error } = await admin.from("leads").insert(rows.map((r) => ({ ...r, message: "" })));
    if (error) return { error: "Could not save the list." };
    await audit(by, "lead.import", null, { added: rows.length, source });
    revalidatePath("/owner");
    return { ok: `${rows.length} prospect${rows.length === 1 ? "" : "s"} added${dup ? ` · ${dup} already there` : ""}${bad ? ` · ${bad} skipped (no valid number)` : ""}.` };
  } catch (e) { return fail(e); }
}
/** Notes on a prospect (what was discussed, next step). */
export async function saveLeadNotes(id: number, notes: string): Promise<Result> {
  try {
    const by = await owner();
    const { error } = await supabaseAdmin().from("leads").update({ notes: notes.trim().slice(0, 1000) }).eq("id", id);
    if (error) return { error: "Could not save." };
    await audit(by, "lead.notes", null, { lead: id });
    revalidatePath("/owner");
    return { ok: "Notes saved." };
  } catch (e) { return fail(e); }
}

/* ---------------- Your own message templates (Messages page) ---------------- */
export type MyTemplate = { id: string; label: string; text: string };
async function myTemplates(): Promise<MyTemplate[] | null> {
  const { data, error } = await supabaseAdmin().from("platform_settings").select("mk_templates").eq("id", 1).maybeSingle();
  if (error || !data || !("mk_templates" in data)) return null;
  return Array.isArray(data.mk_templates) ? (data.mk_templates as MyTemplate[]) : [];
}
/** Save a template (new, or replace the one with the same id). */
export async function saveMyTemplate(t: { id?: string; label: string; text: string }): Promise<Result> {
  try {
    const by = await owner();
    const label = (t.label || "").trim().slice(0, 60), text = (t.text || "").trim().slice(0, 612);
    if (!label) return { error: "Give the template a name." };
    if (text.length < 10) return { error: "Write the message first." };
    const list = await myTemplates();
    if (list === null) return { error: "Run migration 0036_my_templates.sql in Supabase first." };
    const id = t.id || `t${Date.now().toString(36)}`;
    const next = list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? { id, label, text } : x)) : [{ id, label, text }, ...list].slice(0, 50);
    const { error } = await supabaseAdmin().from("platform_settings").update({ mk_templates: next }).eq("id", 1);
    if (error) return { error: "Could not save the template." };
    await audit(by, "mk_template", null, { label });
    revalidatePath("/owner");
    return { ok: `Template “${label}” saved.` };
  } catch (e) { return fail(e); }
}
export async function deleteMyTemplate(id: string): Promise<Result> {
  try {
    const by = await owner();
    const list = await myTemplates();
    if (list === null) return { error: "Run migration 0036_my_templates.sql in Supabase first." };
    const { error } = await supabaseAdmin().from("platform_settings").update({ mk_templates: list.filter((x) => x.id !== id) }).eq("id", 1);
    if (error) return { error: "Could not delete." };
    await audit(by, "mk_template", null, { deleted: id });
    revalidatePath("/owner");
    return { ok: "Template deleted." };
  } catch (e) { return fail(e); }
}

/** Change a prospect's details (name, company, phone, route, trucks, how we met, notes). */
export async function updateLead(id: number, l: NewLead): Promise<Result> {
  try {
    const by = await owner();
    const x = cleanLead(l);
    if (!x.name && !x.company) return { error: "Enter the person's name or the company." };
    const ph = intlPhone(x.phone);
    if (!/^255[67]\d{8}$/.test(ph)) return { error: "Enter a valid mobile number, e.g. 0713 123 105." };
    const admin = supabaseAdmin();
    const { data: have } = await admin.from("leads").select("id, name, company, phone");
    const dup = (have || []).find((h) => h.id !== id && intlPhone(h.phone) === ph);
    if (dup) return { error: `This number already belongs to another prospect: ${dup.company || dup.name}.` };
    const { status: _s, ...rest } = x; void _s;
    const { error } = await admin.from("leads").update({ ...rest, name: x.name || x.company, phone: "0" + ph.slice(3) }).eq("id", id);
    if (error) return { error: "Could not save the changes." };
    await audit(by, "lead.edit", null, { lead: id, company: x.company });
    revalidatePath("/owner");
    return { ok: `${x.company || x.name} updated.` };
  } catch (e) { return fail(e); }
}

/** Who got a campaign's SMS, and why some didn't. */
export async function campaignDetail(id: string): Promise<Result & { rows?: { phone: string; name: string; status: string; error: string; sent_at: string | null }[] }> {
  try {
    await owner();
    const { data, error } = await supabaseAdmin().from("campaign_messages").select("phone, name, status, error, sent_at").eq("campaign_id", id).order("id").limit(2000);
    if (error) return { error: "Could not load the list." };
    return { ok: "", rows: (data || []) as never };
  } catch (e) { return fail(e); }
}

/* ---------------- A client's month-by-month summary ---------------- */
export type MonthRow = { month: string; consignments: number; billed: number; collected: number; trips: number; trucks: number };
/** Each calendar month (Tanzania time) since the client joined: consignments, billed, collected, trips, trucks used. */
export async function clientMonths(company_id: string): Promise<Result & { months?: MonthRow[] }> {
  try {
    await owner();
    const { monthOf, normPlate } = await import("@/lib/billing");
    const admin = supabaseAdmin();
    const [{ data: ships }, { data: trips }] = await Promise.all([
      allRows<{ received_at: string; charge: number; pay: string; paid_at: string | null }>((a, b) => admin.from("shipments").select("id, received_at, charge, pay, paid_at").eq("company_id", company_id).order("id").range(a, b)),
      allRows<{ created_at: string; plate: string }>((a, b) => admin.from("trips").select("id, created_at, plate").eq("company_id", company_id).order("id").range(a, b)),
    ]);
    const m: Record<string, MonthRow & { plates: Set<string> }> = {};
    const row = (k: string) => (m[k] ||= { month: k, consignments: 0, billed: 0, collected: 0, trips: 0, trucks: 0, plates: new Set() });
    for (const s of ships) {
      const r = row(monthOf(s.received_at)); r.consignments++; r.billed += Number(s.charge || 0);
      if (s.pay === "paid" && s.paid_at) row(monthOf(s.paid_at)).collected += Number(s.charge || 0);
    }
    for (const t of trips) { const r = row(monthOf(t.created_at)); r.trips++; const p = normPlate(t.plate); if (p) r.plates.add(p); }
    const months = Object.values(m).map(({ plates, ...r }) => ({ ...r, trucks: plates.size })).sort((a, b) => b.month.localeCompare(a.month));
    return { ok: "", months };
  } catch (e) { return fail(e); }
}
