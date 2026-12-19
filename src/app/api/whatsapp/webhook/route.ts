// app/api/whatsapp/webhook/route.ts
// Shehena WhatsApp bot — Step 2: receive messages and reply (Next.js App Router)

import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";

const GRAPH = "https://graph.facebook.com/v25.0";
const TOKEN = process.env.WHATSAPP_TOKEN!;
const PHONE_ID = process.env.WHATSAPP_PHONE_NUMBER_ID!;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN!;
const APP_SECRET = process.env.WHATSAPP_APP_SECRET!;

// 1) Meta calls GET once to confirm the webhook belongs to you
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === VERIFY_TOKEN) {
    return new NextResponse(p.get("hub.challenge"), { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

// 2) Meta calls POST for every incoming message / status update
export async function POST(req: NextRequest) {
  const raw = await req.text();

  // Check the message really came from Meta
  const sig = req.headers.get("x-hub-signature-256") || "";
  const expected =
    "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(raw).digest("hex");
  if (
    sig.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return new NextResponse("Bad signature", { status: 401 });
  }

  const body = JSON.parse(raw);
  const msg = body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (!msg) return NextResponse.json({ ok: true }); // delivery/read receipts etc.

  const from: string = msg.from; // customer's number, e.g. 255754xxxxxx
  const text: string = (msg.text?.body || "").trim();

  await sendText(from, buildReply(text));
  return NextResponse.json({ ok: true });
}

// Simple menu for now — Step 3 connects this to Shehena's database
function buildReply(text: string): string {
  const t = text.toLowerCase();

  if (t === "1" || t.startsWith("fuatilia")) {
    return "Tuma namba ya mzigo wako (mfano: SHN-1042) ili kuona hali yake.";
  }
  if (/^shn-\d+$/i.test(text)) {
    return `Mzigo ${text.toUpperCase()}: tunaangalia hali yake... (itaunganishwa na Shehena hivi karibuni)`;
  }
  if (t === "2" || t.startsWith("bei")) {
    return "Tuma: mji unaokwenda + uzito. Mfano: Mwanza 200kg";
  }
  if (t === "3") {
    return "Mhudumu atakupigia muda mfupi. Asante!";
  }

  return [
    "Karibu SHEHENA 🚚",
    "Chagua huduma:",
    "1. Fuatilia mzigo",
    "2. Bei ya kusafirisha",
    "3. Ongea na mhudumu",
  ].join("\n");
}

async function sendText(to: string, body: string) {
  const res = await fetch(`${GRAPH}/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body } }),
  });
  if (!res.ok) console.error("WhatsApp send failed:", await res.text());
}
