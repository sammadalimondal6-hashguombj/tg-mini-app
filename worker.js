// Cloudflare Worker: Variables -> BOT_TOKEN (Secret), CHANNEL (@yourchannel); D1 binding -> DB
const cors = {"Access-Control-Allow-Origin": "*"};
const reply = (data, status = 200) => Response.json(data, {status, headers: cors});
const enc = new TextEncoder();

async function hmac(key, text) {
  const k = await crypto.subtle.importKey("raw", key, {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}

// Telegram থেকে আসল ইউজার কিনা যাচাই
async function verify(initData, token) {
  const p = new URLSearchParams(initData);
  const hash = p.get("hash");
  p.delete("hash");
  const check = [...p].map(([k, v]) => k + "=" + v).sort().join("\n");
  const secret = await hmac(enc.encode("WebAppData"), token);
  const hex = [...await hmac(secret, check)].map(b => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash || Date.now() / 1000 - Number(p.get("auth_date")) > 86400) return null;
  return {user: JSON.parse(p.get("user")), ref: Number(p.get("start_param")) || 0};
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return reply({error: "POST only"}, 405);
    try {
      const {initData, action} = await request.json();
      const auth = await verify(initData, env.BOT_TOKEN);
      if (!auth) return reply({error: "Telegram থেকে অ্যাপটি আবার খুলুন"}, 401);
      const {user, ref} = auth;
      const db = env.DB;
      const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
      const one = (sql, ...args) => db.prepare(sql).bind(...args).first();

      const added = await run("INSERT OR IGNORE INTO users (id, name) VALUES (?, ?)", user.id, user.first_name);
      if (added.meta.changes && ref && ref !== user.id)
        await run("UPDATE users SET points = points + 100, refs = refs + 1 WHERE id = ?", ref);

      const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10); // ভারতীয় সময়
      let message = "";

      if (action === "daily") {
        const r = await run("UPDATE users SET points = points + 10, last_daily = ? WHERE id = ? AND last_daily != ?", today, user.id, today);
        message = r.meta.changes ? "১০ পয়েন্ট যোগ হলো" : "আজকের চেক-ইন হয়ে গেছে";
      }
      if (action === "task") {
        const url = `https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMember?chat_id=${env.CHANNEL}&user_id=${user.id}`;
        const m = await (await fetch(url)).json();
        if (!["member", "administrator", "creator"].includes(m.result?.status)) {
          message = "আগে চ্যানেলে যোগ দিন";
        } else {
          const r = await run("INSERT OR IGNORE INTO done (uid, task) VALUES (?, 'join')", user.id);
          if (r.meta.changes) await run("UPDATE users SET points = points + 50 WHERE id = ?", user.id);
          message = "টাস্ক সম্পন্ন";
        }
      }

      const u = await one("SELECT * FROM users WHERE id = ?", user.id);
      const task = await one("SELECT 1 AS x FROM done WHERE uid = ? AND task = 'join'", user.id);
      return reply({id: u.id, name: u.name, points: u.points, refs: u.refs, dailyDone: u.last_daily === today, taskDone: !!task, message});
    } catch (e) {
      return reply({error: "সার্ভারে সমস্যা হয়েছে"}, 500);
    }
  }
};
