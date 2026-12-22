// Reactions and comments for the Toni☆ Learning Hub.
// Each reaction is its own record, so simultaneous taps never overwrite each other.
// New comments are held as "pending" until approved on /moderate/.
import { getStore } from "../vendor/blobs.mjs";

const KINDS = ["love", "blessed", "learned", "welldone"];
const POST = /^(dd|cv|wr)-(\d{4}-\d{2}-\d{2})$/;
const VISITOR = /^[a-z0-9]{16,40}$/;
const MAX_PENDING = 200;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const validPost = (p) => {
  const m = POST.exec(p || "");
  if (!m) return false;
  const t = Date.parse(m[2] + "T00:00:00Z");
  return t >= Date.parse("2026-12-01T00:00:00Z") && t <= Date.now() + 36 * 3600e3;
};

const clean = (s, max) =>
  String(s ?? "")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);

export default async (req) => {
  const store = getStore({ name: "hub", consistency: "strong" });

  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    const post = q.get("post");
    const visitor = q.get("v") || "";
    if (!validPost(post)) return json({ error: "Unknown post" }, 400);
    const [r, c] = await Promise.all([
      store.list({ prefix: `r/${post}/` }),
      store.list({ prefix: `c/${post}/` }),
    ]);
    const counts = Object.fromEntries(KINDS.map((k) => [k, 0]));
    const mine = [];
    for (const { key } of r.blobs) {
      const [, , kind, who] = key.split("/");
      if (kind in counts) counts[kind]++;
      if (who === visitor) mine.push(kind);
    }
    const keys = c.blobs.map((b) => b.key).sort().slice(-100);
    const comments = (await Promise.all(keys.map((k) => store.get(k, { type: "json" }))))
      .filter(Boolean)
      .map(({ name, text, at }) => ({ name, text, at }));
    return json({ counts, mine, comments });
  }

  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(req.url).host) return json({ error: "Not allowed" }, 403);
  const raw = await req.text();
  if (raw.length > 8000) return json({ error: "Too long" }, 413);
  let b;
  try { b = JSON.parse(raw); } catch { return json({ error: "Bad request" }, 400); }
  if (!b || !validPost(b.post)) return json({ error: "Unknown post" }, 400);

  if (b.action === "react") {
    if (!KINDS.includes(b.kind) || !VISITOR.test(b.v || "")) return json({ error: "Bad request" }, 400);
    const key = `r/${b.post}/${b.kind}/${b.v}`;
    if (b.on) await store.set(key, "1");
    else await store.delete(key);
    return json({ ok: true });
  }

  if (b.action === "comment") {
    if (b.website) return json({ ok: true }); // hidden field, only bots fill it
    const name = clean(b.name, 40).replace(/\n/g, " ");
    const text = clean(b.text, 600);
    if (!name || text.length < 2) return json({ error: "Please add your name and a comment." }, 400);
    const { blobs } = await store.list({ prefix: "p/" });
    if (blobs.length >= MAX_PENDING) return json({ error: "Comments are full right now. Please try again later." }, 503);
    const at = new Date().toISOString();
    const id = `${at.replace(/[^0-9]/g, "")}-${crypto.randomUUID().slice(0, 8)}`;
    await store.setJSON(`p/${b.post}/${id}`, { name, text, at });
    return json({ ok: true });
  }
  return json({ error: "Bad request" }, 400);
};

export const config = {
  path: "/api/hub",
  method: ["GET", "POST"],
  rateLimit: { windowSize: 60, windowLimit: 80, aggregateBy: ["ip", "domain"] },
};
