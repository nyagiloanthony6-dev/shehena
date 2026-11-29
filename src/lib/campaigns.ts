import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { platformSms } from "@/lib/sms-server";

/** Allowed sending hours for marketing SMS, Tanzania time (08:00–19:00). */
export const QUIET = { from: 8, to: 19 };
export const tzHour = (d = new Date()) => (d.getUTCHours() + 3) % 24;
export const inSendingHours = (d = new Date()) => process.env.MK_ANY_HOUR === "1" || (tzHour(d) >= QUIET.from && tzHour(d) < QUIET.to);

/** Fill the blanks for one person. */
/** {name} = the full name as saved, {first} = first word only, {company} = company name. */
export const fillCampaign = (body: string, v: { name?: string; company?: string }) => {
  const full = (v.name || "").trim().replace(/\s+/g, " ");
  return body
    .replace(/\{name\}/g, full || "Ndugu")
    .replace(/\{first\}/g, full.split(" ")[0] || "Ndugu")
    .replace(/\{company\}/g, (v.company || "").trim() || "kampuni yako")
    .replace(/[ \t]{2,}/g, " ").trim();
};

/**
 * Send the next pending messages of a campaign until the time budget runs out.
 * Safe to call again: each message is claimed before it is sent.
 */
export async function runCampaign(id: string, budgetMs = 20_000) {
  const admin = supabaseAdmin();
  const start = Date.now();
  const { data: c } = await admin.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!c || c.status === "done" || c.status === "cancelled") return { done: true, sent: c?.sent || 0, failed: c?.failed || 0, left: 0 };
  if (c.status === "scheduled") await admin.from("campaigns").update({ status: "sending" }).eq("id", id).eq("status", "scheduled");
  let sent = 0, failed = 0, parts = 0;
  while (Date.now() - start < budgetMs) {
    const { data: batch } = await admin.from("campaign_messages").select("id, phone, body").eq("campaign_id", id).eq("status", "pending").order("id").limit(10);
    if (!batch?.length) break;
    for (const m of batch) {
      if (Date.now() - start > budgetMs) break;
      // Claim it first so two runners never send the same SMS.
      const { data: claimed } = await admin.from("campaign_messages").update({ status: "skipped", error: "sending" }).eq("id", m.id).eq("status", "pending").select("id");
      if (!claimed?.length) continue;
      const r = await platformSms(m.phone, m.body, `mk-${String(id).slice(0, 8)}-${m.id}`);
      if (!r.ok && /not connected/i.test(r.error)) {
        await admin.from("campaign_messages").update({ status: "pending", error: "" }).eq("id", m.id);
        return { done: false, sent, failed, left: -1, error: r.error };
      }
      await admin.from("campaign_messages").update({ status: r.ok ? "sent" : "failed", error: r.ok ? "" : r.error, provider_id: r.id, parts: r.ok ? r.parts : 0, sent_at: new Date().toISOString() }).eq("id", m.id);
      if (r.ok) { sent++; parts += r.parts; } else failed++;
    }
  }
  // Totals from the rows (correct even if two runs overlapped).
  const count = async (st: string) => (await admin.from("campaign_messages").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", st)).count || 0;
  const [s, f, left] = await Promise.all([count("sent"), count("failed"), count("pending")]);
  const { data: pr } = await admin.from("campaign_messages").select("parts").eq("campaign_id", id).eq("status", "sent");
  const total = (pr || []).reduce((a, x) => a + Number(x.parts || 0), 0);
  await admin.from("campaigns").update({ sent: s, failed: f, parts: total, ...(left === 0 ? { status: "done", finished_at: new Date().toISOString() } : {}) }).eq("id", id);
  return { done: left === 0, sent: s, failed: f, left, parts: total };
}
