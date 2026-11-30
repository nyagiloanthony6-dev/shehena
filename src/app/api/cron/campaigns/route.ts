import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { inSendingHours, runCampaign } from "@/lib/campaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Every 15 minutes: send scheduled marketing SMS that are due (only 08:00–19:00 Tanzania time). */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  // 503 tells the owner the schedule can't run because CRON_SECRET is missing in Vercel.
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set in Vercel" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  if (!inSendingHours()) return NextResponse.json({ ok: true, skipped: "outside sending hours" });
  const admin = supabaseAdmin();
  const now = new Date().toISOString();
  const { data } = await admin.from("campaigns").select("id, status, scheduled_for").in("status", ["scheduled", "sending"]).order("created_at").limit(5);
  const due = (data || []).filter((c) => c.status === "sending" || !c.scheduled_for || c.scheduled_for <= now);
  const out: Record<string, unknown> = {};
  const start = Date.now();
  for (const c of due) {
    const left = 50_000 - (Date.now() - start);
    if (left < 5_000) break;
    out[c.id] = await runCampaign(c.id, left);
  }
  return NextResponse.json({ ok: true, ran: out });
}
