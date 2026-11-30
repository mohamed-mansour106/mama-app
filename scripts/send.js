// Reads due reminders from Firestore (pushQueue) as the scheduler account and sends Web Push.
const webpush = require("web-push");
const fs = require("fs");
const cfg = fs.readFileSync("firebase-config.js", "utf8");
const KEY = /apiKey:\s*"([^"]+)"/.exec(cfg)[1], PROJECT = /projectId:\s*"([^"]+)"/.exec(cfg)[1];
const EMAIL = "mama-scheduler@mama-app.invalid";
webpush.setVapidDetails("mailto:" + EMAIL, "BJXzY6cZK_5EDFlq90jfqca4bpdrbWcAemsxLpcaCtxOw-2LdtpxQ4Au7dsf_WV141ge88gVxr67zzD5wvEjODY", process.env.VAPID_PRIVATE_KEY);
const base = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents/pushQueue";
const dec = (v) => ("stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue : "booleanValue" in v ? v.booleanValue : "mapValue" in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)])) : null);
(async () => {
  const lr = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + KEY, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: process.env.SCHED_PASSWORD, returnSecureToken: true }) });
  const lj = await lr.json(); if (!lj.idToken) { console.log("login failed", lj.error && lj.error.message); process.exit(1); }
  const H = { authorization: "Bearer " + lj.idToken, "content-type": "application/json" };
  const r = await fetch(base + "?pageSize=300", { headers: H }); const j = await r.json();
  if (j.error) { console.log("read failed", j.error.status); process.exit(1); }
  const now = Date.now(); let sent = 0, dropped = 0;
  const patch = (name, fields) => fetch("https://firestore.googleapis.com/v1/" + name + "?" + Object.keys(fields).map((k) => "updateMask.fieldPaths=" + k).join("&"), { method: "PATCH", headers: H, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "boolean" ? { booleanValue: v } : { stringValue: v }])) }) });
  for (const d of j.documents || []) {
    const o = Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, dec(v)]));
    let due = null, mark = null;
    if (o.kind === "a" && !o.sent && o.fireAt <= now && now - o.fireAt < 24 * 36e5) { due = true; mark = { sent: true }; }
    if (o.kind === "m" && o.times) {
      const local = new Date(now - o.tz * 6e4), day = local.toISOString().slice(0, 10), hm = local.toISOString().slice(11, 16);
      for (const t of o.times.split(",")) {
        const mins = (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3))) - (Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
        if (mins >= 0 && mins <= 60 && o.lastSent !== day + " " + t) { due = true; mark = { lastSent: day + " " + t }; break; }
      }
    }
    if (!due || !o.sub) continue;
    try { await webpush.sendNotification(o.sub, JSON.stringify({ title: o.title, body: o.body, tag: d.name.split("/").pop() }), { TTL: 3600 }); sent++; await patch(d.name, mark); }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { dropped++; await fetch("https://firestore.googleapis.com/v1/" + d.name, { method: "DELETE", headers: H }); } else console.log("send error", e.statusCode); }
  }
  console.log("docs", (j.documents || []).length, "sent", sent, "dropped", dropped);
})();
