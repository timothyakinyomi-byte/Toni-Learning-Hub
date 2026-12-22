// Comment approval for /moderate/. The password lives only in the Netlify
// environment variable COMMENTS_PASSWORD. If it is missing, everything is refused.
import { createHash, timingSafeEqual } from "node:crypto";
import { getStore } from "../vendor/blobs.mjs";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
const hash = (s) => createHash("sha256").update(s).digest();
const KEY = /^[pc]\/(dd|cv|wr)-\d{4}-\d{2}-\d{2}\/\d+-[0-9a-f]{8}$/;

export default async (req) => {
  const want = Netlify.env.get("COMMENTS_PASSWORD") || "";
  if (want.length < 10) return json({ error: "No password is set in Netlify yet (it needs 10 characters or more)." }, 503);
  let b;
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  if (!timingSafeEqual(hash(String(b?.password ?? "")), hash(want))) return json({ error: "Wrong password" }, 401);

  const store = getStore({ name: "hub", consistency: "strong" });
  const load = async (prefix) => {
    const keys = (await store.list({ prefix })).blobs.map((x) => x.key);
    keys.sort((x, y) => (x.split("/")[2] < y.split("/")[2] ? 1 : -1));
    const rows = await Promise.all(keys.slice(0, 200).map(async (key) => ({ key, ...(await store.get(key, { type: "json" })) })));
    return rows.filter((r) => r.text);
  };

  if (b.action === "approve" || b.action === "delete") {
    if (!KEY.test(b.key || "")) return json({ error: "Bad request" }, 400);
    if (b.action === "approve") {
      const c = await store.get(b.key, { type: "json" });
      if (!c || !b.key.startsWith("p/")) return json({ error: "That comment is no longer waiting." }, 404);
      await store.setJSON("c/" + b.key.slice(2), c);
    }
    await store.delete(b.key);
  } else if (b.action !== "list") return json({ error: "Bad request" }, 400);

  const [pending, approved] = await Promise.all([load("p/"), load("c/")]);
  return json({ pending, approved });
};

export const config = {
  path: "/api/moderate",
  method: "POST",
  rateLimit: { windowSize: 60, windowLimit: 30, aggregateBy: ["ip", "domain"] },
};
