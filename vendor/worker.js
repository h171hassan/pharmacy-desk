var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/telegram_link.js
var codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
var te = new TextEncoder();
function dbFor(env) {
  return env.rawDB || env.DB;
}
__name(dbFor, "dbFor");
function tenantId(env, user) {
  return Number(user?.tenant_id || env.tenant_id || 1);
}
__name(tenantId, "tenantId");
function botToken(env) {
  return String(env.TELEGRAM_BOT_TOKEN || "").trim();
}
__name(botToken, "botToken");
function botUsername(env) {
  const value = String(env.TELEGRAM_BOT_USERNAME || "").trim().replace(/^@/, "");
  return /^[A-Za-z0-9_]{5,32}$/.test(value) ? value : "";
}
__name(botUsername, "botUsername");
function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
__name(toHex, "toHex");
async function hashCode(code2) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(code2))));
}
__name(hashCode, "hashCode");
function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let out = "";
  for (const byte of bytes) out += codeAlphabet[byte % codeAlphabet.length];
  return out;
}
__name(newCode, "newCode");
function sameSecret(actual, expected) {
  if (!actual || !expected || actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < actual.length; i++) mismatch |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}
__name(sameSecret, "sameSecret");
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}
__name(json, "json");
async function telegramSend(env, chatId, text) {
  const token = botToken(env);
  if (!token) return { sent: false, note: "Telegram bot is not configured." };
  if (env.TELEGRAM_DRY_RUN === "1") return { sent: true, dryRun: true };
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: String(chatId),
        text: String(text).slice(0, 4e3),
        disable_web_page_preview: true
      })
    });
    const body = await response.json().catch(() => ({}));
    return { sent: response.ok && body.ok === true, status: response.status };
  } catch {
    return { sent: false, note: "Telegram request failed." };
  }
}
__name(telegramSend, "telegramSend");
async function telegramLinkStatus(env, user) {
  const tid = tenantId(env, user);
  const row = await dbFor(env).prepare(
    `SELECT linked_at FROM telegram_user_links WHERE tenant_id=? AND user_id=? LIMIT 1`
  ).bind(tid, Number(user.id)).first();
  return {
    ok: true,
    linked: !!row,
    linked_at: row?.linked_at || null,
    bot_username: botUsername(env),
    bot_configured: !!botToken(env) && !!botUsername(env)
  };
}
__name(telegramLinkStatus, "telegramLinkStatus");
async function createTelegramLinkCode(env, user) {
  const username = botUsername(env);
  if (!botToken(env) || !username) {
    return { ok: false, status: 503, error: "Telegram linking is not configured yet." };
  }
  const tid = tenantId(env, user);
  const uid = Number(user.id);
  const db = dbFor(env);
  const existing = await db.prepare(
    `SELECT chat_id FROM telegram_user_links WHERE tenant_id=? AND user_id=? LIMIT 1`
  ).bind(tid, uid).first();
  if (existing) return { ok: false, status: 409, code: "already_linked", error: "This account is already linked. Unlink it before connecting another Telegram account." };
  const code2 = newCode();
  const digest = await hashCode(code2);
  await db.prepare(
    `UPDATE telegram_link_codes SET consumed_at=datetime('now') WHERE tenant_id=? AND user_id=? AND consumed_at IS NULL`
  ).bind(tid, uid).run();
  await db.prepare(
    `INSERT INTO telegram_link_codes(code_hash,tenant_id,user_id,expires_at) VALUES(?,?,?,datetime('now','+10 minutes'))`
  ).bind(digest, tid, uid).run();
  const saved = await db.prepare(
    `SELECT expires_at FROM telegram_link_codes WHERE code_hash=?`
  ).bind(digest).first();
  return {
    ok: true,
    code: code2,
    expires_at: saved?.expires_at || null,
    bot_username: username,
    start_url: `https://t.me/${username}?start=${code2}`
  };
}
__name(createTelegramLinkCode, "createTelegramLinkCode");
async function unlinkTelegramAccount(env, user) {
  const tid = tenantId(env, user);
  const uid = Number(user.id);
  const db = dbFor(env);
  const result = await db.prepare(
    `DELETE FROM telegram_user_links WHERE tenant_id=? AND user_id=?`
  ).bind(tid, uid).run();
  await db.prepare(
    `DELETE FROM telegram_link_codes WHERE tenant_id=? AND user_id=?`
  ).bind(tid, uid).run();
  return { ok: true, unlinked: Number(result?.meta?.changes || 0) > 0 };
}
__name(unlinkTelegramAccount, "unlinkTelegramAccount");
async function sendLinkReply(env, chatId, text) {
  return telegramSend(env, chatId, text);
}
__name(sendLinkReply, "sendLinkReply");
async function resolveLink(env, code2, chatId) {
  const db = dbFor(env);
  const digest = await hashCode(code2);
  const row = await db.prepare(
    `SELECT c.tenant_id,c.user_id,c.consumed_at
       FROM telegram_link_codes c
       JOIN users u ON u.id=c.user_id AND u.tenant_id=c.tenant_id
      WHERE c.code_hash=? AND c.expires_at>datetime('now') AND u.active=1
      LIMIT 1`
  ).bind(digest).first();
  if (!row) {
    const stale = await db.prepare(
      `SELECT expires_at,consumed_at FROM telegram_link_codes WHERE code_hash=? LIMIT 1`
    ).bind(digest).first();
    if (stale && stale.consumed_at) return { ok: false, message: "\u0627\u0644\u0643\u0648\u062F \u062F\u0647 \u0627\u062A\u0633\u062A\u062E\u062F\u0645 \u0642\u0628\u0644 \u0643\u062F\u0647. \u0627\u0639\u0645\u0644 \u0643\u0648\u062F \u062C\u062F\u064A\u062F \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0645\u0648\u0642\u0639 (\u0627\u0644\u0631\u0628\u0637 \u0628\u062D\u0633\u0627\u0628\u0643) \u0648\u0627\u0628\u0639\u062A \u0627\u0644\u062C\u062F\u064A\u062F." };
    if (stale) return { ok: false, message: "\u0627\u0644\u0643\u0648\u062F \u062F\u0647 \u0627\u0646\u062A\u0647\u062A \u0635\u0644\u0627\u062D\u064A\u062A\u0647 \u2014 \u0643\u0644 \u0643\u0648\u062F \u0635\u0627\u0644\u062D \u0661\u0660 \u062F\u0642\u0627\u064A\u0642 \u0628\u0633. \u0627\u0639\u0645\u0644 \u0643\u0648\u062F \u062C\u062F\u064A\u062F \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0645\u0648\u0642\u0639 \u0648\u0627\u0636\u063A\u0637 \u0644\u064A\u0646\u0643 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u0627\u0644\u062C\u062F\u064A\u062F." };
    return { ok: false, message: "\u0627\u0644\u0643\u0648\u062F \u063A\u064A\u0631 \u0635\u062D\u064A\u062D. \u0627\u0646\u0633\u062E \u0627\u0644\u0643\u0648\u062F \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0645\u0648\u0642\u0639 (\u0627\u0644\u0631\u0628\u0637 \u0628\u062D\u0633\u0627\u0628\u0643) \u0632\u064A \u0645\u0627 \u0647\u0648 \u0628\u0627\u0644\u0638\u0628\u0637\u060C \u0623\u0648 \u0627\u0633\u062A\u062E\u062F\u0645 \u0644\u064A\u0646\u0643 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u0627\u0644\u0644\u064A \u0628\u064A\u0638\u0647\u0631 \u0645\u0639\u0627\u0647." };
  }
  const tid = Number(row.tenant_id);
  const uid = Number(row.user_id);
  const linkedChat = await db.prepare(
    `SELECT tenant_id,user_id FROM telegram_user_links WHERE chat_id=? LIMIT 1`
  ).bind(String(chatId)).first();
  const linkedUser = await db.prepare(
    `SELECT chat_id FROM telegram_user_links WHERE tenant_id=? AND user_id=? LIMIT 1`
  ).bind(tid, uid).first();
  if (linkedChat && Number(linkedChat.tenant_id) === tid && Number(linkedChat.user_id) === uid) {
    await db.prepare(
      `UPDATE telegram_link_codes SET consumed_at=COALESCE(consumed_at,datetime('now')) WHERE code_hash=?`
    ).bind(digest).run();
    return { ok: true, alreadyLinked: true };
  }
  if (row.consumed_at) return { ok: false, message: "\u0627\u0644\u0643\u0648\u062F \u0627\u062A\u0633\u062A\u062E\u062F\u0645 \u0642\u0628\u0644 \u0643\u062F\u0647. \u0627\u0631\u062C\u0639 \u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0648\u0627\u0637\u0644\u0628 \u0643\u0648\u062F\u064B\u0627 \u062C\u062F\u064A\u062F\u064B\u0627." };
  if (linkedChat) {
    return { ok: false, message: "\u062D\u0633\u0627\u0628 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u062F\u0647 \u0645\u0631\u0628\u0648\u0637 \u0628\u0645\u0633\u062A\u062E\u062F\u0645 \u062A\u0627\u0646\u064A. \u0627\u0633\u062A\u062E\u062F\u0645 \u062D\u0633\u0627\u0628 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u0645\u062E\u062A\u0644\u0641 \u0623\u0648 \u0627\u0641\u0635\u0644 \u0627\u0644\u0631\u0628\u0637 \u0627\u0644\u0633\u0627\u0628\u0642 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645." };
  }
  if (linkedUser) {
    return { ok: false, message: "\u062D\u0633\u0627\u0628 \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u062F\u0647 \u0645\u0631\u0628\u0648\u0637 \u0628\u062D\u0633\u0627\u0628 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u062A\u0627\u0646\u064A. \u0627\u0641\u0635\u0644 \u0627\u0644\u0631\u0628\u0637 \u0627\u0644\u062D\u0627\u0644\u064A \u0645\u0646 \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0623\u0648\u0644." };
  }
  try {
    await db.prepare(
      `INSERT INTO telegram_user_links(chat_id,tenant_id,user_id) VALUES(?,?,?)`
    ).bind(String(chatId), tid, uid).run();
    await db.prepare(
      `UPDATE telegram_link_codes SET consumed_at=datetime('now') WHERE code_hash=? AND consumed_at IS NULL`
    ).bind(digest).run();
    return { ok: true, alreadyLinked: false };
  } catch {
    const byChat = await db.prepare(
      `SELECT tenant_id,user_id FROM telegram_user_links WHERE chat_id=? LIMIT 1`
    ).bind(String(chatId)).first();
    const byUser = await db.prepare(
      `SELECT chat_id FROM telegram_user_links WHERE tenant_id=? AND user_id=? LIMIT 1`
    ).bind(tid, uid).first();
    if (byChat && Number(byChat.tenant_id) === tid && Number(byChat.user_id) === uid) {
      await db.prepare(
        `UPDATE telegram_link_codes SET consumed_at=COALESCE(consumed_at,datetime('now')) WHERE code_hash=?`
      ).bind(digest).run();
      return { ok: true, alreadyLinked: true };
    }
    if (byChat) {
      return { ok: false, message: "\u062D\u0633\u0627\u0628 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u062F\u0647 \u0645\u0631\u0628\u0648\u0637 \u0628\u0645\u0633\u062A\u062E\u062F\u0645 \u062A\u0627\u0646\u064A. \u0627\u0633\u062A\u062E\u062F\u0645 \u062D\u0633\u0627\u0628 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u0645\u062E\u062A\u0644\u0641 \u0623\u0648 \u0627\u0641\u0635\u0644 \u0627\u0644\u0631\u0628\u0637 \u0627\u0644\u0633\u0627\u0628\u0642 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645." };
    }
    if (byUser) {
      return { ok: false, message: "\u062D\u0633\u0627\u0628 \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u062F\u0647 \u0645\u0631\u0628\u0648\u0637 \u0628\u062D\u0633\u0627\u0628 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u062A\u0627\u0646\u064A. \u0627\u0641\u0635\u0644 \u0627\u0644\u0631\u0628\u0637 \u0627\u0644\u062D\u0627\u0644\u064A \u0645\u0646 \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0623\u0648\u0644." };
    }
    return { ok: false, message: "\u0645\u0627\u0642\u062F\u0631\u0646\u0627\u0634 \u0646\u0643\u0645\u0644 \u0627\u0644\u0631\u0628\u0637. \u0627\u0637\u0644\u0628 \u0643\u0648\u062F\u064B\u0627 \u062C\u062F\u064A\u062F\u064B\u0627 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u062A\u0637\u0628\u064A\u0642." };
  }
}
__name(resolveLink, "resolveLink");
async function handleTelegramWebhook(req, env) {
  const expected = String(env.TELEGRAM_WEBHOOK_SECRET || "");
  const supplied = String(req.headers.get("X-Telegram-Bot-Api-Secret-Token") || "");
  if (expected.length < 32 || !/^[A-Za-z0-9_-]{32,256}$/.test(expected) || !sameSecret(supplied, expected)) return json({ ok: false }, 403);
  if (!botToken(env)) return json({ ok: false }, 503);
  const length = Number(req.headers.get("content-length") || 0);
  if (length > 65536) return json({ ok: false }, 413);
  let update;
  try {
    update = await req.json();
  } catch {
    return json({ ok: false }, 400);
  }
  const message = update?.message;
  const chat = message?.chat;
  if (chat?.type !== "private" || chat?.id == null || String(message?.from?.id ?? "") !== String(chat.id)) return json({ ok: true });
  const text = String(message?.text || "").trim();
  const match = text.match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{16,64}))?\s*$/);
  if (!match) {
    await sendLinkReply(env, chat.id, "\u0627\u0641\u062A\u062D \u0631\u0627\u0628\u0637 \u0627\u0644\u0631\u0628\u0637 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u062B\u0645 \u0627\u0636\u063A\u0637 Start \u0647\u0646\u0627.");
    return json({ ok: true });
  }
  const code2 = match[1];
  if (!code2) {
    await sendLinkReply(env, chat.id, "\u0627\u0641\u062A\u062D \u0631\u0627\u0628\u0637 \u0627\u0644\u0631\u0628\u0637 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0644\u0628\u062F\u0621 \u0631\u0628\u0637 \u062D\u0633\u0627\u0628\u0643.");
    return json({ ok: true });
  }
  const result = await resolveLink(env, code2, chat.id);
  const reply = result.ok ? "\u2705 \u062A\u0645 \u0631\u0628\u0637 \u062D\u0633\u0627\u0628\u0643 \u0628\u0646\u062C\u0627\u062D. \u0647\u062A\u0648\u0635\u0644\u0643 \u062A\u0646\u0628\u064A\u0647\u0627\u062A \u062D\u0633\u0627\u0628\u0643 \u0647\u0646\u0627." : `\u062A\u0639\u0630\u0631 \u0631\u0628\u0637 \u0627\u0644\u062D\u0633\u0627\u0628: ${result.message}`;
  await sendLinkReply(env, chat.id, reply);
  return json({ ok: true });
}
__name(handleTelegramWebhook, "handleTelegramWebhook");
async function sendTelegramToLinkedUsers(env, text, { role = "", branchId = null, userId = null, tenantIds = null } = {}) {
  const token = botToken(env);
  if (!token) return { sent: false, attempts: 0, note: "Telegram bot is not configured." };
  const db = dbFor(env);
  const tids = [...new Set((tenantIds || [tenantId(env)]).map(Number).filter((n) => n > 0))];
  if (!tids.length) return { sent: false, attempts: 0 };
  const recipients = [];
  for (const tid of tids) {
    const clauses = ["l.tenant_id=?", "u.tenant_id=l.tenant_id", "u.active=1"];
    const binds = [tid];
    if (userId != null) {
      clauses.push("u.id=?");
      binds.push(Number(userId));
    } else if (role === "manager") {
      clauses.push("u.role IN ('owner','manager')");
    } else if (role) {
      clauses.push("u.role=?");
      binds.push(role);
    }
    if (branchId != null) {
      clauses.push("(u.branch_id=? OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.tenant_id=u.tenant_id AND ub.user_id=u.id AND ub.branch_id=?))");
      binds.push(Number(branchId), Number(branchId));
    }
    const rows = await db.prepare(
      `SELECT l.chat_id FROM telegram_user_links l JOIN users u ON u.id=l.user_id WHERE ${clauses.join(" AND ")} ORDER BY u.id LIMIT 250`
    ).bind(...binds).all();
    for (const row of rows.results || []) recipients.push(String(row.chat_id));
  }
  const uniqueChats = [...new Set(recipients)];
  if (!uniqueChats.length) return { sent: false, attempts: 0, note: "No linked recipients." };
  const results = await Promise.all(uniqueChats.map((chat) => telegramSend(env, chat, text)));
  const sent = results.filter((result) => result.sent).length;
  return { sent: sent > 0, sent_count: sent, attempts: uniqueChats.length };
}
__name(sendTelegramToLinkedUsers, "sendTelegramToLinkedUsers");

// src/apkver.js
async function inflateRaw(bytes) {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
__name(inflateRaw, "inflateRaw");
function findManifestEntry(u8, dv) {
  let eocd = -1;
  const last = u8.length - 22;
  for (let i = last; i >= 0 && i >= last - 66e3; i--) {
    if (dv.getUint32(i, true) === 101010256) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 33639248) return null;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const cmtLen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    if (name === "AndroidManifest.xml") return { method, compSize, lho };
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return null;
}
__name(findManifestEntry, "findManifestEntry");
function parseAxml(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = /* @__PURE__ */ __name((o) => dv.getUint16(o, true), "u16");
  const u32 = /* @__PURE__ */ __name((o) => dv.getUint32(o, true), "u32");
  if (data.length < 8 || u16(0) !== 3) return null;
  let off = 8, strings = [], resmap = [];
  while (off + 8 <= data.length) {
    const ctype = u16(off), hsize = u16(off + 2), csize = u32(off + 4);
    if (csize <= 0 || off + csize > data.length) break;
    if (ctype === 1) {
      const cnt = u32(off + 8), flags = u32(off + 16), sstart = u32(off + 20);
      const base = off + sstart, utf8 = !!(flags & 256);
      const dec = new TextDecoder("utf-8");
      for (let i = 0; i < cnt; i++) {
        let so = base + u32(off + 28 + 4 * i);
        if (so <= 0 || so >= data.length) {
          strings.push("");
          continue;
        }
        if (utf8) {
          let n = data[so++];
          if (n & 128) so++;
          let blen = data[so++];
          if (blen & 128) {
            blen = (blen & 127) << 8 | data[so++];
          }
          strings.push(dec.decode(data.subarray(so, so + blen)));
        } else {
          let n = u16(so);
          so += 2;
          if (n & 32768) {
            const n2 = u16(so);
            so += 2;
            n = (n & 32767) << 16 | n2;
          }
          strings.push(new TextDecoder("utf-16le").decode(data.subarray(so, so + 2 * n)));
        }
      }
    } else if (ctype === 384) {
      for (let i = 0; i < (csize - hsize) / 4; i++) resmap.push(u32(off + hsize + 4 * i));
    } else if (ctype === 258) {
      const nmIdx = u32(off + 20);
      const tag = nmIdx < strings.length ? strings[nmIdx] : "";
      if (tag === "manifest") {
        const acount = u16(off + 28), astart = u16(off + 24);
        const out = { code: 0, name: "" };
        for (let a = 0; a < acount; a++) {
          const ao = off + 16 + astart + a * 20;
          if (ao + 20 > data.length) break;
          const nm = u32(ao + 4), raw = u32(ao + 8);
          const dtype = data[ao + 15], val = u32(ao + 16);
          const aname = nm < strings.length ? strings[nm] : "";
          const rid = nm < resmap.length ? resmap[nm] : 0;
          const isCode = aname === "versionCode" || rid === 16843291;
          const isName = aname === "versionName" || rid === 16843292;
          if (isCode) out.code = dtype === 3 && raw < strings.length ? parseInt(strings[raw], 10) || 0 : val;
          if (isName) out.name = dtype === 3 && raw < strings.length ? strings[raw] : String(val);
        }
        return out.code > 0 ? out : null;
      }
    }
    off += csize;
  }
  return null;
}
__name(parseAxml, "parseAxml");
async function apkVersion(buf) {
  try {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 1e3) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const ent = findManifestEntry(u8, dv);
    if (!ent) return null;
    const lh = ent.lho;
    if (lh + 30 > u8.length || dv.getUint32(lh, true) !== 67324752) return null;
    const nl = dv.getUint16(lh + 26, true), el = dv.getUint16(lh + 28, true);
    const start = lh + 30 + nl + el;
    const raw = u8.subarray(start, start + ent.compSize);
    let data;
    if (ent.method === 0) data = raw;
    else if (ent.method === 8) data = await inflateRaw(raw);
    else return null;
    return parseAxml(data);
  } catch (e) {
    return null;
  }
}
__name(apkVersion, "apkVersion");

// src/index.js
var enc = new TextEncoder();
var __name2 = /* @__PURE__ */ __name((fn, _n) => fn, "__name");
var json2 = /* @__PURE__ */ __name((o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", ...h } }), "json");
var err = /* @__PURE__ */ __name((m, s = 400) => json2({ ok: false, error: m }, s), "err");
var errX = /* @__PURE__ */ __name((m, s, x = {}) => json2({ ok: false, error: m, ...x }, s), "errX");
var NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex" };
function clientIp(req) {
  return String(req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0] || "0.0.0.0").trim().slice(0, 60);
}
__name(clientIp, "clientIp");
function cacheUrl(env, key) {
  const base = env && env._base || "";
  if (!/^https?:\/\//.test(base)) return null;
  return base + "/__cache/" + encodeURIComponent(key);
}
__name(cacheUrl, "cacheUrl");
async function cacheGet(env, key) {
  try {
    const u = cacheUrl(env, key);
    if (!u) return null;
    const c = caches.default || await caches.open("pharmacy");
    const r = await c.match(u);
    if (!r) {
      if (env._d1) env._d1.cm = (env._d1.cm || 0) + 1;
      return null;
    }
    const v = await r.json();
    if (env._d1) env._d1.ch = (env._d1.ch || 0) + 1;
    return v;
  } catch (e) {
    if (env._d1) env._d1.cerr = "G:" + String(e && e.message || e).slice(0, 100);
    return null;
  }
}
__name(cacheGet, "cacheGet");
async function cachePut(env, key, val, ttl) {
  try {
    const u = cacheUrl(env, key);
    if (!u) return;
    const c = caches.default || await caches.open("pharmacy");
    await c.put(u, new Response(JSON.stringify(val), { headers: { "content-type": "application/json", "cache-control": "max-age=" + ttl } }));
  } catch (e) {
    if (env._d1) env._d1.cerr = "P:" + String(e && e.message || e).slice(0, 100);
  }
}
__name(cachePut, "cachePut");
async function cacheDel(env, key) {
  try {
    const u = cacheUrl(env, key);
    if (!u) return;
    const c = caches.default || await caches.open("pharmacy");
    await c.delete(u);
  } catch (e) {
  }
}
__name(cacheDel, "cacheDel");
var DEFAULT_REL = { android: { platform: "android", version: "1.9.0", version_code: 1035, url: "/dl/pharmacy_native-1.9.0.apk", notes: "", size: 12076044 }, windows: { platform: "windows", version: "1.9.0", version_code: 1035, url: "/dl/pharmacy_native-1.9.0-windows.zip", notes: "", size: 16094826 } };
function releaseFile(rel, platform) {
  if (rel && rel.url && /^\/dl\//.test(rel.url)) return rel.url;
  const kind = String(platform || "").startsWith("windows") ? "windows" : "android";
  const def = DEFAULT_REL[platform] || DEFAULT_REL[kind];
  const v = rel && rel.version || def.version;
  return "/dl/pharmacy_native-" + v + (kind === "windows" ? "-windows.zip" : ".apk");
}
__name(releaseFile, "releaseFile");
var REL_COLS = "platform,version,version_code,url,notes,size,sha256,created_at,file_id";
async function sha256Hex(buf) {
  try {
    const d = await crypto.subtle.digest("SHA-256", buf);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}
__name(sha256Hex, "sha256Hex");
function concatBytes(list) {
  let n = 0;
  for (const b of list) n += b.byteLength;
  const out = new Uint8Array(n);
  let o = 0;
  for (const b of list) {
    out.set(b, o);
    o += b.byteLength;
  }
  return out;
}
__name(concatBytes, "concatBytes");
async function assetHeadOk(env, name, base) {
  try {
    const r = await env.ASSETS.fetch(new URL("/" + name, base).toString(), { method: "HEAD" });
    return !!r.ok;
  } catch {
    return false;
  }
}
__name(assetHeadOk, "assetHeadOk");
async function releasePartNames(env, assetName, base) {
  const names = [];
  for (let i = 1; i <= 6; i++) {
    const nm = assetName + ".part" + i;
    if (!await assetHeadOk(env, nm, base)) break;
    names.push(nm);
  }
  return names;
}
__name(releasePartNames, "releasePartNames");
async function releaseFullBytes(env, assetName, base) {
  const r = await env.ASSETS.fetch(new URL("/" + assetName, base).toString());
  if (r.ok) {
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.byteLength) return b;
  }
  const parts = await releasePartNames(env, assetName, base);
  if (!parts.length) return null;
  const bufs = [];
  for (const p of parts) {
    const rr = await env.ASSETS.fetch(new URL("/" + p, base).toString());
    if (!rr.ok) return null;
    bufs.push(new Uint8Array(await rr.arrayBuffer()));
  }
  return concatBytes(bufs);
}
__name(releaseFullBytes, "releaseFullBytes");
async function releaseAssetOk(env, rel, platform) {
  try {
    if (!rel || !rel.version) return false;
    if (rel.file_id) {
      if (!env.FILES) return false;
      const m = await env.FILES.prepare("SELECT id,size,chunks FROM app_files WHERE id=?").bind(String(rel.file_id)).first();
      if (!m || !Number(m.chunks)) return false;
      if (rel.size && Number(rel.size) !== Number(m.size)) return false;
      return true;
    }
    const file = releaseFile(rel, platform);
    const assetName = file.replace(/^\/dl\//, "dl/");
    const base = env && env._base || "https://local.invalid";
    const buf = await releaseFullBytes(env, assetName, base);
    if (!buf || !buf.byteLength) return false;
    if (rel.size && Number(rel.size) !== buf.byteLength) return false;
    if (rel.sha256) {
      const d = await sha256Hex(buf);
      if (!d || d.toLowerCase() !== String(rel.sha256).toLowerCase()) return false;
    }
    return true;
  } catch {
    return false;
  }
}
__name(releaseAssetOk, "releaseAssetOk");
async function goodRelease(env, platform) {
  const ck = "relok:" + platform;
  const c = await cacheGet(env, ck);
  if (c && c.version) return c;
  let rows = [];
  try {
    const rs = await (env.rawDB || env.DB).prepare(`SELECT ${REL_COLS} FROM app_releases WHERE platform=? AND COALESCE(verified,0)=1 ORDER BY id DESC LIMIT 5`).bind(platform).all();
    rows = rs && rs.results || [];
  } catch {
    rows = [];
  }
  for (const r of rows) {
    if (await releaseAssetOk(env, r, platform)) {
      await cachePut(env, ck, r, 60);
      return r;
    }
  }
  const def = DEFAULT_REL[platform] || null;
  if (def) {
    await cachePut(env, ck, def, 60);
    return def;
  }
  return null;
}
__name(goodRelease, "goodRelease");
function latinOf(v) {
  return String(v || "").replace(/[^A-Za-z]/g, "");
}
__name(latinOf, "latinOf");
function codeLetters(name, slug) {
  let L = latinOf(name);
  if (L.length < 2) L = latinOf(slug);
  if (L.length < 2) L = latinOf(slug) + "XX";
  return (L[0] + L[L.length - 1]).toUpperCase();
}
__name(codeLetters, "codeLetters");
function serialPad(n) {
  return String(n).padStart(n > 99 ? 3 : 2, "0");
}
__name(serialPad, "serialPad");
function barcodePrefixFromCode(code2) {
  let h = 7;
  for (const ch of String(code2 || "")) h = (h * 131 + ch.charCodeAt(0)) % 1000003;
  return String(1e3 + h % 9e3);
}
__name(barcodePrefixFromCode, "barcodePrefixFromCode");
async function allocTenantCode(rawEnv, name, slug) {
  const letters = codeLetters(name, slug);
  let n = ((await one(rawEnv, `SELECT COUNT(*) c FROM tenants`).catch(() => null))?.c || 0) + 1;
  for (let i = 0; i < 300; i++, n++) {
    const cand = letters + serialPad(n);
    const ex = await one(rawEnv, `SELECT id FROM tenants WHERE code=?`, cand).catch(() => null);
    if (!ex) return cand;
  }
  return null;
}
__name(allocTenantCode, "allocTenantCode");
async function allocBarcodePrefixFor(rawEnv, code2) {
  const base = barcodePrefixFromCode(code2);
  for (let i = 0; i < 800; i++) {
    const cand = String(1e3 + (+base - 1e3 + i) % 9e3);
    const ex = await one(rawEnv, `SELECT id FROM tenants WHERE barcode_prefix=?`, cand).catch(() => null);
    if (!ex) return cand;
  }
  return null;
}
__name(allocBarcodePrefixFor, "allocBarcodePrefixFor");
async function tenantCodeOf(rawEnv, tid) {
  try {
    return await one(rawEnv, `SELECT code,slug,barcode_prefix FROM tenants WHERE id=?`, +tid || 1);
  } catch {
    return null;
  }
}
__name(tenantCodeOf, "tenantCodeOf");
async function tenantById(rawEnv, id) {
  const k = "t:id:" + id;
  const c = await cacheGet(rawEnv, k);
  if (c && c.id) return c;
  const r = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, id);
  if (r) await cachePut(rawEnv, k, r, 30);
  return r;
}
__name(tenantById, "tenantById");
async function tenantIdBySlug(rawEnv, slug) {
  const k = "t:sid:" + slug;
  const c = await cacheGet(rawEnv, k);
  if (c && c.id) return c.id;
  const r = await one(rawEnv, `SELECT id FROM tenants WHERE slug=?`, slug);
  if (r) await cachePut(rawEnv, k, r, 600);
  return r ? r.id : null;
}
__name(tenantIdBySlug, "tenantIdBySlug");
async function bustTenant(env, id) {
  if (id) await cacheDel(env, "t:id:" + id);
}
__name(bustTenant, "bustTenant");
async function rateLimit(env, key, limit, windowSec) {
  const now = Math.floor(Date.now() / 1e3), win = String(Math.floor(now / windowSec)), k = key + ":" + windowSec;
  try {
    const db = env.rawDB || env.DB;
    await db.prepare(`INSERT INTO api_rate(key,window,count) VALUES(?,?,1) ON CONFLICT(key,window) DO UPDATE SET count=count+1`).bind(k, win).run();
    const row = await db.prepare(`SELECT count FROM api_rate WHERE key=? AND window=?`).bind(k, win).first();
    if (Math.random() < 0.02) db.prepare(`DELETE FROM api_rate WHERE window<?`).bind(String(Math.floor(now / 60) - 1440)).run().catch(() => {
    });
    return { ok: (row?.count || 0) <= limit, count: row?.count || 0, resetIn: windowSec - now % windowSec };
  } catch {
    return { ok: true, count: 0, resetIn: 0 };
  }
}
__name(rateLimit, "rateLimit");
function normAr(v) {
  return String(v || "").toLowerCase().replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "\u0627").replace(/ى/g, "\u064A").replace(/ة/g, "\u0647").replace(/[٠-٩]/g, (d) => String("\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d))).replace(/\s+/g, " ").trim();
}
__name(normAr, "normAr");
var todayStr = /* @__PURE__ */ __name(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(/* @__PURE__ */ new Date()), "todayStr");
var addDays = /* @__PURE__ */ __name((d, n) => new Date((/* @__PURE__ */ new Date(d + "T00:00:00Z")).getTime() + n * 864e5).toISOString().slice(0, 10), "addDays");
var PLAN_SEED = [
  ["trial", "\u062A\u062C\u0631\u064A\u0628\u064A\u0629 (\u0661\u0664 \u064A\u0648\u0645)", 14, 0, 1, 5, 2, 0, 0, "monthly", 0],
  ["monthly", "\u0634\u0647\u0631\u064A\u0629", 30, 500, 1, 5, 2, 250, 150, "monthly", 1],
  ["quarterly", "\u0631\u0628\u0639 \u0633\u0646\u0648\u064A\u0629", 90, 1500, 1, 5, 2, 250, 150, "monthly", 2],
  ["semiannual", "\u0646\u0635 \u0633\u0646\u0648\u064A\u0629", 180, 3e3, 1, 5, 2, 250, 150, "monthly", 3],
  ["annual", "\u0633\u0646\u0648\u064A\u0629", 365, 6e3, 1, 5, 2, 250, 150, "monthly", 4],
  ["lifetime", "\u062F\u0627\u0626\u0645\u0629", 0, 15e3, 1, 5, 2, 5e3, 1500, "once", 5]
];
var DEFAULT_ACCOUNTS = [["1000", "\u0627\u0644\u0623\u0635\u0648\u0644", "asset"], ["1010", "\u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0648\u0627\u0644\u062E\u0632\u0646\u0629", "asset"], ["1020", "\u0627\u0644\u0628\u0646\u0643 \u0648\u0627\u0644\u0645\u062D\u0627\u0641\u0638 \u0648\u0627\u0644\u0643\u0631\u0648\u062A", "asset"], ["1030", "\u0627\u0644\u0645\u062E\u0632\u0648\u0646", "asset"], ["1040", "\u0630\u0645\u0645 \u0627\u0644\u0639\u0645\u0644\u0627\u0621 (\u0622\u062C\u0644)", "asset"], ["1050", "\u0645\u0633\u062A\u062D\u0642\u0627\u062A \u0627\u0644\u062A\u0623\u0645\u064A\u0646", "asset"], ["2000", "\u0627\u0644\u062E\u0635\u0648\u0645", "liability"], ["2010", "\u0630\u0645\u0645 \u0627\u0644\u0645\u0648\u0631\u062F\u064A\u0646", "liability"], ["2020", "\u0631\u0648\u0627\u062A\u0628 \u0645\u0633\u062A\u062D\u0642\u0629", "liability"], ["3000", "\u062D\u0642\u0648\u0642 \u0627\u0644\u0645\u0644\u0643\u064A\u0629", "equity"], ["3010", "\u0631\u0623\u0633 \u0627\u0644\u0645\u0627\u0644", "equity"], ["3020", "\u0627\u0644\u0623\u0631\u0628\u0627\u062D \u0627\u0644\u0645\u062D\u062A\u062C\u0632\u0629", "equity"], ["4000", "\u0627\u0644\u0625\u064A\u0631\u0627\u062F\u0627\u062A", "revenue"], ["4010", "\u0645\u0628\u064A\u0639\u0627\u062A \u0627\u0644\u0623\u062F\u0648\u064A\u0629", "revenue"], ["4020", "\u0625\u064A\u0631\u0627\u062F\u0627\u062A \u062A\u0648\u0635\u064A\u0644 \u0648\u0623\u062E\u0631\u0649", "revenue"], ["5000", "\u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A", "expense"], ["5010", "\u062A\u0643\u0644\u0641\u0629 \u0627\u0644\u0628\u0636\u0627\u0639\u0629 \u0627\u0644\u0645\u0628\u0627\u0639\u0629", "expense"], ["5020", "\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u062A\u0634\u063A\u064A\u0644", "expense"], ["5030", "\u0631\u0648\u0627\u062A\u0628 \u0648\u0639\u0645\u0648\u0644\u0627\u062A", "expense"], ["5040", "\u062E\u0635\u0648\u0645\u0627\u062A \u0648\u0645\u0631\u062A\u062C\u0639\u0627\u062A", "expense"], ["5050", "\u062E\u0635\u0648\u0645\u0627\u062A \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A", "expense"]];
var PLANS_DDL = `CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY,name_ar TEXT NOT NULL,days INTEGER NOT NULL DEFAULT 0,price REAL NOT NULL DEFAULT 0,currency TEXT DEFAULT 'EGP',max_branches INTEGER NOT NULL DEFAULT 1,max_users INTEGER NOT NULL DEFAULT 5,max_devices INTEGER NOT NULL DEFAULT 2,addon_branch_price REAL DEFAULT 0,addon_device_price REAL DEFAULT 0,addon_mode TEXT DEFAULT 'monthly',sort INTEGER DEFAULT 0,active INTEGER DEFAULT 1)`;
async function ensurePlans(rawEnv) {
  try {
    await run(rawEnv, PLANS_DDL);
    for (const c of ["price REAL DEFAULT 0", "addon_branches INTEGER DEFAULT 0", "addon_devices INTEGER DEFAULT 0", "addon_amount REAL DEFAULT 0", "plan_id TEXT"]) {
      try {
        await run(rawEnv, `ALTER TABLE licenses ADD COLUMN ${c}`);
      } catch {
      }
    }
    for (const r of PLAN_SEED) {
      await run(rawEnv, `INSERT OR IGNORE INTO plans(id,name_ar,days,price,max_branches,max_users,max_devices,addon_branch_price,addon_device_price,addon_mode,sort) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, ...r);
    }
  } catch (e) {
  }
}
__name(ensurePlans, "ensurePlans");
async function getPlans(rawEnv) {
  await ensurePlans(rawEnv);
  try {
    return await all(rawEnv, `SELECT * FROM plans WHERE active=1 ORDER BY sort`);
  } catch {
    return [];
  }
}
__name(getPlans, "getPlans");
async function getPlan(rawEnv, id) {
  const ps = await getPlans(rawEnv);
  return ps.find((p) => p.id === id) || null;
}
__name(getPlan, "getPlan");
function planQuote(p, addonB, addonD) {
  const b = Math.max(0, +addonB || 0), d = Math.max(0, +addonD || 0);
  const months = p.addon_mode === "once" ? 1 : Math.max(1, Math.round((+p.days || 0) / 30));
  const addons = (+p.addon_branch_price || 0) * b * months + (+p.addon_device_price || 0) * d * months;
  return {
    price: +p.price || 0,
    addons,
    months,
    branches: b,
    devices: d,
    total: (+p.price || 0) + addons,
    max_branches: (+p.max_branches || 0) + b,
    max_users: +p.max_users || 0,
    max_devices: (+p.max_devices || 0) + d
  };
}
__name(planQuote, "planQuote");
var planDefaultExp = /* @__PURE__ */ __name((plan) => plan === "free" ? addDays(todayStr(), 29) : plan === "trial" ? addDays(todayStr(), 13) : plan === "standard" || plan === "pro" ? addDays(todayStr(), 364) : "", "planDefaultExp");
var num = /* @__PURE__ */ __name((v) => Number(v) || 0, "num");
var InputError = class extends Error {
  static {
    __name(this, "InputError");
  }
  constructor(m) {
    super(m);
    this.status = 400;
  }
};
var AR_DIGITS = "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669";
var NUM_LABELS = { price_box: "\u0633\u0639\u0631 \u0627\u0644\u0639\u0644\u0628\u0629", price_strip: "\u0633\u0639\u0631 \u0627\u0644\u0634\u0631\u064A\u0637", price_tablet: "\u0633\u0639\u0631 \u0627\u0644\u0642\u0631\u0635", price_unit: "\u0633\u0639\u0631 \u0627\u0644\u0648\u062D\u062F\u0629", units_per_box: "\u0639\u062F\u062F \u0627\u0644\u0648\u062D\u062F\u0627\u062A \u0641\u064A \u0627\u0644\u0639\u0644\u0628\u0629", strips_per_box: "\u0639\u062F\u062F \u0627\u0644\u0634\u0631\u0627\u0626\u0637 \u0641\u064A \u0627\u0644\u0639\u0644\u0628\u0629", tablets_per_strip: "\u0639\u062F\u062F \u0627\u0644\u0623\u0642\u0631\u0627\u0635 \u0641\u064A \u0627\u0644\u0634\u0631\u064A\u0637", min_stock: "\u062D\u062F \u0627\u0644\u0637\u0644\u0628", qty_strips: "\u0627\u0644\u0643\u0645\u064A\u0629", cost_strip: "\u0627\u0644\u062A\u0643\u0644\u0641\u0629", bonus_qty: "\u0643\u0645\u064A\u0629 \u0627\u0644\u0628\u0648\u0646\u0635", amount: "\u0627\u0644\u0645\u0628\u0644\u063A", credit_limit: "\u062D\u062F \u0627\u0644\u0627\u0626\u062A\u0645\u0627\u0646", balance: "\u0627\u0644\u0631\u0635\u064A\u062F", loyalty_points: "\u0646\u0642\u0627\u0637 \u0627\u0644\u0648\u0644\u0627\u0621", refill_days: "\u0645\u062F\u0629 \u0627\u0644\u0635\u0631\u0641", product_id: "\u0627\u0644\u0635\u0646\u0641", supplier_id: "\u0627\u0644\u0645\u0648\u0631\u062F", branch_id: "\u0627\u0644\u0641\u0631\u0639", customer_id: "\u0627\u0644\u0639\u0645\u064A\u0644", discount_percent: "\u0646\u0633\u0628\u0629 \u0627\u0644\u062E\u0635\u0645", opening_cash: "\u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629", counted_cash: "\u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0627\u0644\u0645\u0639\u062F\u0648\u062F\u0629", points: "\u0627\u0644\u0646\u0642\u0627\u0637", qty_boxes: "\u0639\u062F\u062F \u0627\u0644\u0639\u0644\u0628", cost_box: "\u0633\u0639\u0631 \u0627\u0644\u0639\u0644\u0628\u0629", bonus_boxes: "\u0639\u0644\u0628 \u0627\u0644\u0628\u0648\u0646\u0635" };
function numIn(v, label, opt = {}) {
  const name = label || "\u0627\u0644\u0642\u064A\u0645\u0629";
  if (v === void 0 || v === null || String(v).trim() === "") {
    if (opt.def !== void 0) return opt.def;
    throw new InputError("\u0642\u064A\u0645\u0629 \xAB" + name + "\xBB \u0645\u0637\u0644\u0648\u0628\u0629");
  }
  let t = typeof v === "number" ? String(v) : String(v).trim().replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
  t = t.replace(/٫/g, ".").replace(/,/g, "");
  const n = Number(t);
  if (!Number.isFinite(n)) throw new InputError("\xAB" + name + "\xBB \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 \u0631\u0642\u0645");
  if (opt.min !== void 0 && n < opt.min) throw new InputError("\xAB" + name + "\xBB \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 " + opt.min + " \u0623\u0648 \u0623\u0643\u062B\u0631");
  if (opt.max !== void 0 && n > opt.max) throw new InputError("\xAB" + name + "\xBB \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 " + opt.max + " \u0623\u0648 \u0623\u0642\u0644");
  return n;
}
__name(numIn, "numIn");
var b64 = /* @__PURE__ */ __name((b) => btoa(String.fromCharCode(...new Uint8Array(b))), "b64");
var unb64 = /* @__PURE__ */ __name((s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), "unb64");
async function hashPw(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const h = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 1e5, hash: "SHA-256" }, k, 256);
  return `pbkdf2$100000$${b64(salt)}$${b64(h)}`;
}
__name(hashPw, "hashPw");
async function verifyPw(pw, stored) {
  try {
    const [, it, s, h] = stored.split("$");
    const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
    const d = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64(s), iterations: +it, hash: "SHA-256" }, k, 256);
    return b64(d) === h;
  } catch {
    return false;
  }
}
__name(verifyPw, "verifyPw");

// ===== سحب تفاضلي (since) — مضاف 2026-12-26 =====
function syncNow() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
__name(syncNow, "syncNow");
function normSince(v) {
  const s2 = String(v == null ? "" : v).trim();
  if (!s2) return null;
  let t = Date.parse(s2);
  if (!Number.isFinite(t) && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s2)) t = Date.parse(s2.replace(" ", "T") + "Z");
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}
__name(normSince, "normSince");
var DELTA_TABLES = new Set(["products", "batches", "customers", "suppliers"]);
function sinceSqlOf(iso) {
  return String(iso || "").slice(0, 19).replace("T", " ");
}
__name(sinceSqlOf, "sinceSqlOf");
async function syncEpoch(env) {
  try {
    const r = await env.DB.prepare(`SELECT value FROM sync_meta WHERE key='epoch'`).first();
    return r && r.value ? String(r.value) : "";
  } catch (e) {
    return "";
  }
}
__name(syncEpoch, "syncEpoch");
async function syncDeletedIds(env, table, sinceIso) {
  try {
    const r = await env.DB.prepare(`SELECT row_id FROM sync_changes WHERE tbl=? AND deleted=1 AND at>=?`).bind(table, sinceIso).all();
    return (r.results || []).map((x) => +x.row_id);
  } catch (e) {
    return [];
  }
}
__name(syncDeletedIds, "syncDeletedIds");
// ===== نهاية السحب التفاضلي =====
var cookie = /* @__PURE__ */ __name((req, n) => {
  const m = (req.headers.get("cookie") || "").match(new RegExp(n + "=([^;]+)"));
  return m ? decodeURIComponent(m[1]) : null;
}, "cookie");
async function auth(req, env) {
  const t = cookie(req, "pharm_session");
  if (!t) return null;
  const u = await env.DB.prepare(`SELECT u.id,u.name,u.email,u.role,u.phone,u.branch_id,u.tenant_id,u.is_super,COALESCE(u.avatar,'') avatar FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>datetime('now') AND u.active=1`).bind(t).first();
  if (!u) return null;
  try {
    await env.DB.prepare(`UPDATE sessions SET expires_at=datetime('now','+30 days') WHERE token=? AND expires_at<datetime('now','+25 days')`).bind(t).run();
  } catch (e) {
  }
  if (!u.is_super) {
    try {
      const s = await env.DB.prepare(`SELECT value FROM settings WHERE tenant_id=1 AND key='install_owner_email'`).first();
      if (s && String(s.value || "").trim() && String(s.value).trim().toLowerCase() === String(u.email || "").trim().toLowerCase()) u.is_super = 1;
    } catch {
    }
  }
  return u;
}
__name(auth, "auth");
var TENANT_TABLES = new Set("credit_overrides users suppliers products batches customers insurance_companies shifts sales sale_items returns return_items purchase_orders po_items supplier_payments customer_payments claims chronic_meds expenses stock_movements stocktakes stocktake_items branches offers delivery_agents online_orders online_order_items rx_requests complaints stock_transfers stock_transfer_items branch_prices user_branches controlled_register journal_entries journal_lines attendance absences salary_items payrolls audit_log notifications backups loyalty_tx settings accounts coupons warehouses notification_reads".split(" "));
function tenantSql(sql, tid) {
  const inserts = [];
  const qBefore = /* @__PURE__ */ __name((idx) => (sql.slice(0, idx).match(/\?/g) || []).length, "qBefore");
  let out = sql;
  const im = out.match(/^\s*INSERT(\s+OR\s+\w+)?\s+INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\(/i);
  if (im && TENANT_TABLES.has(im[2]) && !/\btenant_id\b/.test(im[3])) {
    const colEnd = out.indexOf(")", out.indexOf("("));
    let depth = 0, end = -1;
    const vStart = out.toUpperCase().indexOf("VALUES", colEnd);
    const pStart = out.indexOf("(", vStart);
    for (let i = pStart; i < out.length; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") {
        depth--;
        if (!depth) {
          end = i;
          break;
        }
      }
    }
    if (end > 0) {
      const bindIdx = qBefore(end);
      out = out.slice(0, colEnd) + ",tenant_id" + out.slice(colEnd, end) + ",?" + out.slice(end);
      inserts.push([bindIdx, tid]);
      sql = out;
    }
  }
  out = "";
  let last = 0;
  const re = /\b(FROM|JOIN)\s+(\w+)(\s+(?:AS\s+)?([A-Za-z_]\w*))?/gi;
  let m;
  const reserved = /* @__PURE__ */ new Set(["where", "join", "left", "right", "inner", "cross", "on", "group", "order", "limit", "union", "set", "values"]);
  while (m = re.exec(sql)) {
    if (!TENANT_TABLES.has(m[2])) continue;
    if (m[1].toUpperCase() === "FROM" && /DELETE\s*$/i.test(sql.slice(0, m.index))) continue;
    let alias = m[4] && !reserved.has(m[4].toLowerCase()) ? m[4] : "";
    const consumed = alias ? m[0].length : m[0].length - (m[3] ? m[3].length : 0);
    out += sql.slice(last, m.index) + m[1] + " (SELECT * FROM " + m[2] + " WHERE tenant_id=?)" + (alias ? " " + alias : "");
    inserts.push([qBefore(m.index), tid]);
    last = m.index + consumed;
    re.lastIndex = last;
  }
  out += sql.slice(last);
  sql = out;
  const um = sql.match(/^\s*(UPDATE|DELETE\s+FROM)\s+(\w+)/i);
  if (um && TENANT_TABLES.has(um[2])) {
    const wm = sql.match(/\bWHERE\b/i);
    if (wm) {
      const rest = sql.slice(wm.index + 5);
      sql = sql.slice(0, wm.index) + "WHERE (" + rest + ") AND tenant_id=?";
    } else sql = sql + " WHERE tenant_id=?";
    inserts.push([9999, tid]);
  }
  return { sql, inserts };
}
__name(tenantSql, "tenantSql");
function tenantEnv(env, tid) {
  const DB = { prepare(sql) {
    const t = tenantSql(sql, tid);
    const stmt = env.DB.prepare(t.sql);
    return {
      bind(...b) {
        const binds = [...b];
        const sorted = [...t.inserts].sort((a, c) => a[0] - c[0]);
        let off = 0;
        for (const [idx, val] of sorted) {
          binds.splice(Math.min(idx + off, binds.length), 0, val);
          off++;
        }
        return stmt.bind(...binds);
      },
      all: /* @__PURE__ */ __name(() => stmt.bind(...t.inserts.map((x) => x[1])).all(), "all"),
      first: /* @__PURE__ */ __name(() => stmt.bind(...t.inserts.map((x) => x[1])).first(), "first"),
      run: /* @__PURE__ */ __name(() => stmt.bind(...t.inserts.map((x) => x[1])).run(), "run")
    };
  } };
  return { ...env, DB, tenant_id: tid, rawDB: env.DB };
}
__name(tenantEnv, "tenantEnv");
var RANK = { cashier: 1, pharmacist: 2, manager: 3, owner: 4 };
var can = /* @__PURE__ */ __name((u, r) => u && RANK[u.role] >= RANK[r], "can");
function d1note(env, meta) {
  try {
    if (env && env._d1) {
      env._d1.q++;
      env._d1.rows += +(meta || {}).rows_read || 0;
    }
  } catch {
  }
}
__name(d1note, "d1note");
async function all(env, sql, ...b) {
  const r = await env.DB.prepare(sql).bind(...b).all();
  d1note(env, r.meta);
  return r.results;
}
__name(all, "all");
async function one(env, sql, ...b) {
  const r = await env.DB.prepare(sql).bind(...b).all();
  d1note(env, r.meta);
  return (r.results || [])[0] || null;
}
__name(one, "one");
// (بند ١ v1.2.8) الكوبون: توحيد التاريخ وفحص الكود في مكان واحد على مستوى
// الملف. قبل كده كان فيه نسختين: نسخة في مسار البيع بتنادي دالة معرّفة في
// نطاق تاني (`couponDate`) فكل بيع بكوبون كان بيرمي ReferenceError ويرجع 500،
// ونسخة تانية في المعاينة. دلوقتي الاتنين بيستخدموا نفس القواعد والرسائل.
function couponDateOf(v) {
  if (!v) return "";
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}
__name(couponDateOf, "couponDateOf");
async function couponCheck(env, codeStr, subtotal) {
  if (!codeStr) return { disc: 0 };
  const cp = await one(env, `SELECT * FROM coupons WHERE upper(code)=upper(?) AND active=1`, codeStr);
  if (!cp) return { error: "كود الخصم غير صحيح" };
  const minT = Number(cp.min_total || 0);
  if (minT > 0 && subtotal < minT) return { error: "الحد الأدنى للكود " + minT.toFixed(2) + " ج.م" };
  if (cp.max_uses && cp.used_count >= cp.max_uses) return { error: "انتهت استخدامات الكود" };
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const startDate = couponDateOf(cp.starts_at);
  if (startDate && startDate > today) return { error: "الكود لسه ما بدأش" };
  const expDate = couponDateOf(cp.expires_at);
  if (expDate && expDate < today) return { error: "انتهت صلاحية الكود" };
  const disc = cp.discount_amount > 0 ? cp.discount_amount : subtotal * (Number(cp.discount_percent) || 0) / 100;
  return { disc, coupon: cp };
}
__name(couponCheck, "couponCheck");
// (بند ٥ v1.2.8) كل سطح فيه أرقام مصروفات أو ربح (دفتر النقدية، دفتر الحسابات،
// فحص المحاسبة، سجل التدقيق) بيمر على نفس قاعدة see_profit_min_role بدل ما
// كل واحد يفتح للمدير من بابه.
function profitMinRoleOf(st) {
  const r = st && st.see_profit_min_role;
  return ["cashier", "pharmacist", "manager", "owner"].includes(r) ? r : "owner";
}
__name(profitMinRoleOf, "profitMinRoleOf");
async function profitAllowed(env, user) {
  // (قرار حسن ٣٠ ديسمبر ٢٠٢٦) المدير بيشوف كل حاجة زي المالك بالظبط — مفيش
  // عنصر مخفي عنه ولا صفر مزيف. الكاشير والصيدلي زي ما هم (الإعداد
  // see_profit_min_role بيتطبّق عليهم زي الأول).
  const role = String(user && user.role || "");
  if (role === "owner" || role === "manager") return true;
  const st = await getSettings(env).catch(() => ({}));
  return can(user, profitMinRoleOf(st));
}
__name(profitAllowed, "profitAllowed");
async function run(env, sql, ...b) {
  const r = await env.DB.prepare(sql).bind(...b).run();
  d1note(env, r.meta);
  return r;
}
__name(run, "run");
var code = /* @__PURE__ */ __name((p, t) => {
  const tid = +t || 0;
  return p + "-" + (tid > 1 ? tid + "-" : "") + Date.now().toString(36).toUpperCase() + "-" + Math.floor(Math.random() * 900 + 100);
}, "code");
async function audit(env, user, action, entity = "", entityId = "", details = "") {
  try {
    await run(env, `INSERT INTO audit_log(user_id,user_name,branch_id,action,entity,entity_id,details,ip) VALUES(?,?,?,?,?,?,?,?)`, user?.id || null, user?.name || "", user?.branch_id || null, action, entity, String(entityId), String(details).slice(0, 500), user?.ip || null);
  } catch {
  }
}
__name(audit, "audit");
function pemToBuf(pem) {
  const b = String(pem).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(b);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}
__name(pemToBuf, "pemToBuf");
function jwtB64(x) {
  let s = "";
  if (typeof x === "string") {
    s = x;
  } else {
    const u = new Uint8Array(x);
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  }
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(jwtB64, "jwtB64");
async function fcmToken(env) {
  const key = "fcm:tok";
  const c = await cacheGet(env, key);
  if (c && c.t && c.e > Date.now()) return c.t;
  const now = Math.floor(Date.now() / 1e3);
  const unsigned = jwtB64(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + jwtB64(JSON.stringify({ iss: env.FCM_CLIENT_EMAIL, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const k = await crypto.subtle.importKey("pkcs8", pemToBuf(env.FCM_PRIVATE_KEY), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(unsigned));
  const jwt = unsigned + "." + jwtB64(sig);
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=" + encodeURIComponent(jwt) });
  const j = await res.json().catch(() => ({}));
  if (!j.access_token) throw new Error("fcm_auth:" + (j.error || res.status));
  await cachePut(env, key, { t: j.access_token, e: Date.now() + Math.max(300, Math.min(3e3, j.expires_in || 3600) - 120) * 1e3 }, 3e3);
  return j.access_token;
}
__name(fcmToken, "fcmToken");
async function pushFail(env, reason) {
  try {
    const day = todayStr(), k = "pushfail:" + (+env.tenant_id || 1) + ":" + String(reason).slice(0, 40) + ":" + day;
    if (await cacheGet(env, k)) return;
    await cachePut(env, k, 1, 86400);
    await audit(env, { name: "push", branch_id: null }, "push_failed", "device_tokens", "", String(reason).slice(0, 200));
  } catch {
  }
}
__name(pushFail, "pushFail");
async function pushTo(env, payload) {
  try {
    const tid = +env.tenant_id || 1;
    const rows = await all(env, `SELECT id,device_id,platform,token FROM device_tokens WHERE tenant_id=? AND active=1`, tid).catch(() => []);
    if (!rows.length) return { sent: 0, queued: 0 };
    let sent = 0, queued = 0, tok = null;
    for (const r of rows) {
      if (String(r.platform) === "windows") {
        await run(env, `INSERT INTO push_queue(tenant_id,device_id,type,ref_id,title,body) VALUES(?,?,?,?,?,?)`, tid, r.device_id, String(payload.type || ""), String(payload.id || ""), String(payload.title || ""), String(payload.body || "")).catch(() => null);
        queued++;
        continue;
      }
      if (!r.token) continue;
      try {
        if (!tok) tok = await fcmToken(env);
        const res = await fetch("https://fcm.googleapis.com/v1/projects/" + env.FCM_PROJECT_ID + "/messages:send", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ message: { token: r.token, data: { type: String(payload.type || ""), id: String(payload.id || ""), title: String(payload.title || ""), body: String(payload.body || "") }, android: { priority: "HIGH" } } }) });
        if (res.ok) {
          sent++;
        } else {
          const t = await res.text();
          if (res.status === 404 || /UNREGISTERED|NOT_FOUND|registration token/i.test(t)) {
            await run(env, `UPDATE device_tokens SET active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?`, r.id).catch(() => null);
          } else await pushFail(env, "fcm_" + res.status + "_" + t.slice(0, 80));
        }
      } catch (e) {
        await pushFail(env, "fcm_err_" + String(e && e.message || e));
      }
    }
    if (queued) await run(env, `DELETE FROM push_queue WHERE tenant_id=? AND id NOT IN (SELECT id FROM push_queue WHERE tenant_id=? ORDER BY id DESC LIMIT 100)`, tid, tid).catch(() => null);
    return { sent, queued };
  } catch (e) {
    await pushFail(env, "push_err_" + String(e && e.message || e));
    return { sent: 0, queued: 0 };
  }
}
__name(pushTo, "pushTo");
async function notify(env, title, body = "", role = "", branchId = null, userId = null, type = "info", targetTab = "", targetId = "", dedupeKey = "") {
  let tg = null;
  try {
    tg = await sendTelegramToLinkedUsers(env, "\u{1F514} " + title + (body ? "\n" + body : ""), { role, branchId, userId });
  } catch {
  }
  try {
    await pushTo(env, { type: targetTab || "alert", id: targetId, title, body });
  } catch {
  }
  return tg;
}
__name(notify, "notify");
// (بند ١١) نص تعريف الربح الواحد — بيرجع مع اللوحة والتقرير عشان الشاشة
// تعرض تعريف الرقم اللي بتعرضه، مش رقم من غير تعريف.
var PROFIT_NOTE = "\u0631\u0628\u062D \u0627\u0644\u0628\u064A\u0639 = (\u0633\u0639\u0631 \u0627\u0644\u0628\u0646\u062F \u0628\u0639\u062F \u062E\u0635\u0645 \u0627\u0644\u0633\u0637\u0631 \u2212 \u0627\u0644\u062A\u0643\u0644\u0641\u0629) \u00D7 \u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u0635\u0627\u0641\u064A\u0629 \u0628\u0639\u062F \u0627\u0644\u0645\u0631\u062A\u062C\u0639\u0627\u062A\u060C \u0644\u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0643\u062A\u0645\u0644\u0629 \u0648\u0627\u0644\u0645\u0631\u062A\u062C\u0639 \u0627\u0644\u062C\u0632\u0626\u064A \u2014 \u0646\u0641\u0633 \u0627\u0644\u0631\u0642\u0645 \u0641\u064A \u0643\u0644 \u0627\u0644\u0634\u0627\u0634\u0627\u062A.";
var SETTINGS_DEFAULTS = {
  // (بند ٧ v1.3.6) إصدار شكل الإعدادات — بيرفع من شاشة الإعدادات/الـAPI،
  // والأجهزة بتقراه من /api/local/update فتمسح كاشها القديم وتجيب الجديد.
  settings_version: "0",
  pharmacy_name: "",
  phone: "",
  address: "",
  commercial_register: "",
  tax_number: "",
  pharmacy_logo: "",
  license_number: "",
  currency: "EGP",
  delivery_fee: "30",
  receipt_footer: "\u0634\u0643\u0631\u064B\u0627 \u0644\u0632\u064A\u0627\u0631\u062A\u0643\u0645 \u2014 \u0628\u0627\u0644\u0634\u0641\u0627\u0621 \u0627\u0644\u0639\u0627\u062C\u0644",
  cashier_pin_enabled: "1",
  max_discount_percent_cashier: "5",
  max_discount_percent_pharmacist: "10",
  max_discount_percent_manager: "100",
  max_discount_percent_owner: "100",
  cancel_invoice_min_role: "manager",
  cancel_invoice_max_amount_cashier: "0",
  cancel_invoice_max_amount_pharmacist: "0",
  cancel_invoice_max_amount_manager: "0",
  return_min_role: "pharmacist",
  return_max_amount_cashier: "0",
  return_max_amount_pharmacist: "0",
  return_max_amount_manager: "0",
  price_change_max_percent_cashier: "0",
  price_change_max_percent_pharmacist: "5",
  price_change_max_percent_manager: "100",
  price_change_approval_required: "1",
  tax_rate: "0",
  tax_included: "1",
  invoice_prefix: "",
  next_invoice_number: "1",
  invoice_number_padding: "6",
  receipt_show_tax: "1",
  receipt_show_customer: "1",
  einvoice_enabled: "0",
  einvoice_activity_code: "",
  einvoice_branch_code: "0",
  einvoice_environment: "test",
  fefo_required: "1",
  expiry_alert_days: "90",
  default_reorder_point: "5",
  allow_zero_stock_sale: "0",
  sell_by_box: "1",
  sell_by_strip: "1",
  sell_by_tablet: "1",
  default_tablets_per_strip: "10",
  default_price_source: "strip",
  price_rounding: "0",
  discount_approval_required: "0",
  receipt_printer_name: "",
  receipt_width: "80",
  receipt_font: "12",
  cash_drawer_enabled: "0",
  cash_drawer_open_on_sale: "0",
  label_printer_name: "",
  label_size: "38x25",
  scanner_prefix: "",
  scanner_suffix: "Enter",
  scanner_min_length: "4",
  scanner_max_interval: "50",
  install_owner_email: "",
  backup_auto: "1",
  backup_retention_days: "30",
  backup_location: "server",
  notify_expiry: "1",
  notify_shortages: "1",
  notify_daily_report: "0",
  barcode_prefix: "200",
  notify_branch_alerts: "1",
  notify_branch_ids: "",
  notify_shift_variance: "1",
  absence_deduction_per_day: "",
  attendance_require_pin: "0",
  // (ميزة ٦) صلاحيات أدق — الدور الأدنى لكل عملية، والقرار في السيرفر مش الواجهة.
  see_profit_min_role: "owner",
  alerts_min_role: "owner",
  price_change_min_role: "manager",
  cancel_invoice_min_role: "manager",
  notify_channel: "internal",
  notify_whatsapp_number: "",
  notify_webhook_url: "",
  integration_einvoice_status: "not_connected",
  integration_payment_gateway: "none",
  integration_payment_status: "not_connected",
  integration_sms_provider: "",
  integration_sms_status: "not_connected",
  integration_api_key: ""
};
var SETTINGS_SECRET = /* @__PURE__ */ new Set(["integration_api_key", "notify_webhook_url", "notify_telegram_bot_token"]);
var ENC_PREFIX = "enc:v1:";
var _encKey = null;
async function settingsKey(env) {
  if (!env || !env.SETTINGS_ENC_KEY) return null;
  if (!_encKey) _encKey = await crypto.subtle.importKey("raw", unb64(String(env.SETTINGS_ENC_KEY).trim()), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return _encKey;
}
__name(settingsKey, "settingsKey");
async function encSecret(env, plain) {
  const v = String(plain ?? "");
  if (!v) return "";
  const k = await settingsKey(env);
  if (!k) return v;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(v)));
  return ENC_PREFIX + b64(iv) + ":" + b64(ct);
}
__name(encSecret, "encSecret");
async function decSecret(env, val) {
  const v = String(val ?? "");
  if (!v.startsWith(ENC_PREFIX)) return v;
  const k = await settingsKey(env);
  if (!k) return "";
  try {
    const [ivB, ctB] = v.slice(ENC_PREFIX.length).split(":");
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(ivB) }, k, unb64(ctB));
    return new TextDecoder().decode(pt);
  } catch {
    return "";
  }
}
__name(decSecret, "decSecret");
async function settingsRows(env) {
  const tid = +env.tenant_id || 1, key = "set:" + tid;
  const c = await cacheGet(env, key);
  if (Array.isArray(c)) return c;
  const rows = await all(env, `SELECT key,value FROM settings`).catch(() => []);
  await cachePut(env, key, rows, 60);
  return rows;
}
__name(settingsRows, "settingsRows");
async function getSettings(env) {
  const rows = await settingsRows(env);
  const st = { ...SETTINGS_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  for (const k of SETTINGS_SECRET) if (st[k]) st[k] = await decSecret(env, st[k]);
  return st;
}
__name(getSettings, "getSettings");
var LEGACY_TELEGRAM_SETTINGS = /* @__PURE__ */ new Set(["notify_telegram_phone", "notify_telegram_bot_token", "notify_telegram_bot_username", "notify_telegram_chat_id"]);
function publicSettings(st, user) {
  const m = { ...st };
  for (const k of SETTINGS_SECRET) {
    if (!can(user, "manager")) delete m[k];
    else m[k] = m[k] ? "\u2022\u2022\u2022\u2022" : "";
  }
  for (const k of LEGACY_TELEGRAM_SETTINGS) delete m[k];
  return m;
}
__name(publicSettings, "publicSettings");
async function saveSetting(env, k, v) {
  const val = SETTINGS_SECRET.has(k) ? await encSecret(env, v) : String(v ?? "");
  await run(env, `INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value`, k, val);
}
__name(saveSetting, "saveSetting");
var roleLimit = /* @__PURE__ */ __name((st, prefix, role) => {
  const v = st[prefix + "_" + role];
  return v === void 0 || v === "" ? null : num(v);
}, "roleLimit");
async function verifyApproval(env, pin) {
  if (!pin) return null;
  const us = await all(env, `SELECT id,name,role,pin_hash FROM users WHERE active=1 AND role IN('manager','owner') AND pin_hash<>''`);
  for (const u of us) if (await verifyPw(String(pin), u.pin_hash)) return u;
  return null;
}
__name(verifyApproval, "verifyApproval");
async function verifyApprover(env, pin, pw) {
  const pinS = String(pin || "").trim(), pwS = String(pw || "");
  if (!pinS && !pwS) return null;
  const us = await all(env, `SELECT id,name,role,pin_hash,password_hash FROM users WHERE active=1 AND role IN('manager','owner')`).catch(() => []);
  for (const u of us) {
    if (pinS && u.pin_hash && await verifyPw(pinS, u.pin_hash)) return u;
    if (pwS && !u.pin_hash && u.password_hash && await verifyPw(pwS, u.password_hash)) return u;
  }
  return null;
}
__name(verifyApprover, "verifyApprover");
var roundTo = /* @__PURE__ */ __name((v, step) => step > 0 ? Math.round(v / step) * step : Math.round(v * 100) / 100, "roundTo");
async function dailyReportText(env, st) {
  st = st || await getSettings(env);
  const days = [30, 60, 90].includes(+st.expiry_alert_days) ? +st.expiry_alert_days : 90;
  const rows = await all(env, `SELECT COALESCE(branch_id,1) branch_id,COUNT(*) n,ROUND(COALESCE(ROUND(SUM(total),2),0),2) total FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now') GROUP BY COALESCE(branch_id,1)`).catch(() => []);
  const counts = await all(env, `SELECT br.id,(SELECT COUNT(*) FROM products p WHERE p.active=1 AND COALESCE(NULLIF(p.min_stock,''),0)>0 AND (COALESCE((SELECT SUM(b.qty_strips) FROM batches b WHERE b.product_id=p.id AND b.branch_id=br.id AND b.expiry_date>=date('now')),0)/MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)))<=COALESCE(NULLIF(p.min_stock,''),0)) low,(SELECT COUNT(*) FROM batches b WHERE b.branch_id=br.id AND b.qty_strips>0 AND b.expiry_date<=date('now','+'||?||' days')) exp FROM branches br WHERE br.active=1`, days).catch(() => []);
  const branches = await branchScope(env, st);
  const byId = Object.fromEntries(rows.map((r) => [String(r.branch_id), r]));
  const cnt = Object.fromEntries(counts.map((r) => [String(r.id), r]));
  const d = await dashboard(env);
  const lines = branches.map((b) => {
    const r = byId[String(b.id)] || { n: 0, total: 0 };
    const c = cnt[String(b.id)] || { low: 0, exp: 0 };
    return "\u2022 " + b.name + ": " + r.n + " \u0641\u0627\u062A\u0648\u0631\u0629 \xB7 " + (+r.total || 0).toFixed(2) + " \u062C.\u0645 \xB7 \u0646\u0648\u0627\u0642\u0635 " + c.low + " \xB7 \u0635\u0644\u0627\u062D\u064A\u0629 \u0642\u0631\u064A\u0628\u0629 " + c.exp;
  });
  const other = rows.filter((r) => !branches.some((b) => String(b.id) === String(r.branch_id)));
  if (other.length) lines.push("\u2022 \u0628\u062F\u0648\u0646 \u0641\u0631\u0639: " + other.reduce((a, r) => a + (+r.n || 0), 0) + " \u0641\u0627\u062A\u0648\u0631\u0629 \xB7 " + other.reduce((a, r) => a + (+r.total || 0), 0).toFixed(2) + " \u062C.\u0645");
  return `\u{1F4CA} \u0627\u0644\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u064A\u0648\u0645\u064A \u2014 ${st.pharmacy_name || "\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629"} (${todayStr()})
\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A: ${d.today.total} \u062C.\u0645 (${d.today.n} \u0641\u0627\u062A\u0648\u0631\u0629)
\u0643\u0627\u0634 ${d.today.cash} \xB7 \u0643\u0627\u0631\u062A ${d.today.card} \xB7 \u0645\u062D\u0641\u0638\u0629 ${d.today.wallet} \xB7 \u0622\u062C\u0644 ${d.today.credit} \xB7 \u062A\u0623\u0645\u064A\u0646 ${d.today.insurance}

\u062D\u0633\u0628 \u0627\u0644\u0641\u0631\u0639:
${lines.join("\n")}`;
}
__name(dailyReportText, "dailyReportText");
var normPhone = /* @__PURE__ */ __name((v) => {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(2);
  if (d.startsWith("0")) d = "20" + d.slice(1);
  return d;
}, "normPhone");
async function branchScope(env, st) {
  const allB = await all(env, `SELECT id,name FROM branches WHERE active=1 ORDER BY id`).catch(() => []);
  const sel = String(st.notify_branch_ids || "").split(",").map((x) => +String(x).trim()).filter(Boolean);
  return sel.length ? allB.filter((b) => sel.includes(+b.id)) : allB;
}
__name(branchScope, "branchScope");
function monthRange(period) {
  const [ys, ms] = String(period || "").split("-");
  const y = +ys, m = +ms;
  if (!y || !m) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: y + "-" + String(m).padStart(2, "0") + "-01", end: y + "-" + String(m).padStart(2, "0") + "-" + String(last).padStart(2, "0") };
}
__name(monthRange, "monthRange");
function overlapDays(from, to, period) {
  const r = monthRange(period);
  if (!r) return 0;
  const a = from > r.start ? from : r.start, b = to < r.end ? to : r.end;
  if (!a || !b || a > b) return 0;
  const d = (/* @__PURE__ */ new Date(b + "T00:00:00Z") - /* @__PURE__ */ new Date(a + "T00:00:00Z")) / 864e5;
  return Math.round(d) + 1;
}
__name(overlapDays, "overlapDays");
async function absenceDeductionFor(env, userId, period, st = null) {
  st = st || await getSettings(env);
  const r = monthRange(period);
  if (!r) return { days: 0, amount: 0, per_day: 0 };
  const rows = await all(env, `SELECT from_date,to_date FROM absences WHERE user_id=? AND paid=0 AND kind='absent' AND from_date<=? AND to_date>=?`, userId, r.end, r.start).catch(() => []);
  let days = 0;
  for (const x of rows) days += overlapDays(String(x.from_date || "").slice(0, 10), String(x.to_date || x.from_date || "").slice(0, 10), period);
  const u = await one(env, `SELECT salary FROM users WHERE id=?`, userId).catch(() => null);
  const per = num(st.absence_deduction_per_day) > 0 ? num(st.absence_deduction_per_day) : num(u?.salary) / 30;
  return { days, amount: Math.round(days * per * 100) / 100, per_day: Math.round(per * 100) / 100 };
}
__name(absenceDeductionFor, "absenceDeductionFor");
async function recalcPayrollAbsence(env, userId, period) {
  const p = await one(env, `SELECT * FROM payrolls WHERE user_id=? AND period=?`, userId, period).catch(() => null);
  if (!p || p.status !== "draft") return;
  const abs = await absenceDeductionFor(env, userId, period);
  const net = Math.round((num(p.base_salary) + num(p.commission) + num(p.bonus) - num(p.deductions) - abs.amount) * 100) / 100;
  await run(env, `UPDATE payrolls SET absence_deduction=?,net=? WHERE id=?`, abs.amount, net, p.id);
}
__name(recalcPayrollAbsence, "recalcPayrollAbsence");
async function recalcPayrollItems(env, userId, period) {
  const rows = await all(env, `SELECT kind,amount FROM salary_items WHERE user_id=? AND period=?`, userId, period).catch(() => []);
  let bonus = 0, ded = 0;
  for (const r of rows) {
    const a = num(r.amount);
    if (a >= 0) bonus += a;
    else ded += -a;
  }
  bonus = Math.round(bonus * 100) / 100;
  ded = Math.round(ded * 100) / 100;
  const p = await one(env, `SELECT * FROM payrolls WHERE user_id=? AND period=?`, userId, period).catch(() => null);
  if (!p || p.status !== "draft") return { bonus, deductions: ded, applied: false };
  const net = Math.round((num(p.base_salary) + num(p.commission) + bonus - ded - num(p.absence_deduction)) * 100) / 100;
  await run(env, `UPDATE payrolls SET bonus=?,deductions=?,net=? WHERE id=?`, bonus, ded, net, p.id);
  return { bonus, deductions: ded, net, applied: true };
}
__name(recalcPayrollItems, "recalcPayrollItems");
async function transferItemsText(env, transferId) {
  const items = await all(env, `SELECT ti.qty_strips,p.name,p.strips_per_box FROM stock_transfer_items ti JOIN products p ON p.id=ti.product_id WHERE ti.transfer_id=? ORDER BY p.name`, transferId).catch(() => []);
  return items.map((i) => "\u2022 " + i.name + ": " + i.qty_strips + " \u0634\u0631\u064A\u0637" + (num(i.strips_per_box) > 1 ? " (" + Math.round(i.qty_strips / num(i.strips_per_box) * 100) / 100 + " \u0639\u0644\u0628\u0629)" : "")).join("\n");
}
__name(transferItemsText, "transferItemsText");
async function telegramTransfer(env, st, branchId, text) {
  return sendTelegramToLinkedUsers(env, text, { branchId });
}
__name(telegramTransfer, "telegramTransfer");
async function telegramAlertsText(env, st) {
  const days = [30, 60, 90].includes(+st.expiry_alert_days) ? +st.expiry_alert_days : 90;
  const grouped = String(st.notify_branch_alerts ?? "1") === "1";
  const branches = await branchScope(env, st);
  const parts = [];
  for (const br of branches) {
    const sec = [];
    if (st.notify_shortages === "1") {
      const rows = await all(env, `SELECT p.name,COALESCE(NULLIF(p.min_stock,''),0) min_stock,MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)) spb,COALESCE((SELECT SUM(qty_strips) FROM batches b WHERE b.product_id=p.id AND b.branch_id=? AND b.expiry_date>=date('now')),0) stock FROM products p WHERE p.active=1 AND COALESCE(NULLIF(p.min_stock,''),0)>0 AND (stock/spb)<=COALESCE(NULLIF(p.min_stock,''),0) ORDER BY stock,p.name LIMIT 10`, br.id).catch(() => []);
      if (rows.length) sec.push("\u26A0\uFE0F \u0646\u0648\u0627\u0642\u0635 (" + rows.length + (rows.length === 10 ? "+" : "") + "):\n" + rows.map((r) => "\u2022 " + r.name + ": " + Math.round(r.stock / (r.spb || 1) * 10) / 10 + " \u0639\u0644\u0628\u0629 (" + r.stock + " \u0634\u0631\u064A\u0637) \u2014 \u062D\u062F " + r.min_stock + " \u0639\u0644\u0628\u0629").join("\n"));
    }
    if (st.notify_expiry === "1") {
      const rows = await all(env, `SELECT p.name,b.batch_no,b.expiry_date,b.qty_strips FROM batches b JOIN products p ON p.id=b.product_id WHERE b.branch_id=? AND b.qty_strips>0 AND b.expiry_date<=date('now','+'||?||' days') ORDER BY b.expiry_date LIMIT 10`, br.id, days).catch(() => []);
      if (rows.length) sec.push("\u23F3 \u0635\u0644\u0627\u062D\u064A\u0629 \u062E\u0644\u0627\u0644 " + days + " \u064A\u0648\u0645 (" + rows.length + (rows.length === 10 ? "+" : "") + "):\n" + rows.map((r) => "\u2022 " + r.name + (r.batch_no ? " (" + r.batch_no + ")" : "") + ": " + r.qty_strips + " \u0634\u0631\u064A\u0637 \u2014 " + r.expiry_date).join("\n"));
    }
    if (String(st.notify_shift_variance ?? "1") === "1") {
      const rows = await all(env, `SELECT u.name user_name,sh.difference,sh.closed_at FROM shifts sh LEFT JOIN users u ON u.id=sh.user_id WHERE sh.branch_id=? AND sh.status='closed' AND sh.closed_at>=datetime('now','-1 day') AND ABS(COALESCE(sh.difference,0))>0.004 ORDER BY sh.id DESC LIMIT 10`, br.id).catch(() => []);
      if (rows.length) sec.push("\u{1F4B0} \u0641\u0631\u0648\u0642 \u0639\u0647\u062F\u0629 (" + rows.length + "):\n" + rows.map((r) => "\u2022 " + (r.user_name || "\u0648\u0631\u062F\u064A\u0629") + ": " + (r.difference > 0 ? "\u0632\u064A\u0627\u062F\u0629 " : "\u0639\u062C\u0632 ") + Math.abs(r.difference).toFixed(2) + " \u062C.\u0645").join("\n"));
    }
    if (sec.length) parts.push((grouped ? "\u{1F3E5} " + br.name + " (#" + br.id + ")\n" : "") + sec.join("\n\n"));
  }
  const pend = await one(env, `SELECT (SELECT COUNT(*) FROM rx_requests WHERE status='pending') rx,(SELECT COUNT(*) FROM online_orders WHERE status='new') ord,(SELECT COUNT(*) FROM complaints WHERE status IN('new','open','in_progress')) comp,(SELECT COUNT(*) FROM chronic_meds WHERE active=1 AND next_refill<=date('now','+7 days')) chronic,(SELECT COUNT(*) FROM claims WHERE status='pending') claims`).catch(() => null);
  if (pend) {
    const L = [];
    if (+pend.rx) L.push("\u2022 \u0631\u0648\u0634\u062A\u0627\u062A \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0629: " + pend.rx);
    if (+pend.ord) L.push("\u2022 \u0637\u0644\u0628\u0627\u062A \u062A\u0648\u0635\u064A\u0644 \u062C\u062F\u064A\u062F\u0629: " + pend.ord);
    if (+pend.comp) L.push("\u2022 \u0634\u0643\u0627\u0648\u0649 \u062A\u062D\u062A\u0627\u062C \u0645\u062A\u0627\u0628\u0639\u0629: " + pend.comp);
    if (+pend.chronic) L.push("\u2022 \u0623\u0645\u0631\u0627\u0636 \u0645\u0632\u0645\u0646\u0629 \u062E\u0644\u0627\u0644 7 \u0623\u064A\u0627\u0645: " + pend.chronic);
    if (+pend.claims) L.push("\u2022 \u0645\u0637\u0627\u0644\u0628\u0627\u062A \u062A\u0623\u0645\u064A\u0646 \u0645\u0639\u0644\u0642\u0629: " + pend.claims);
    if (L.length) parts.push("\u{1F4CB} \u0645\u062A\u0627\u0628\u0639\u0629 \u064A\u0648\u0645\u064A\u0629\n" + L.join("\n"));
  }
  if (!parts.length) return "";
  return "\u{1F514} \u062A\u0646\u0628\u064A\u0647\u0627\u062A \u0627\u0644\u0641\u0631\u0648\u0639 \u2014 " + (st.pharmacy_name || "\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629") + " (" + todayStr() + ")\n\n" + parts.join("\n\n") + "\n\n\u2014 \u0631\u0633\u0627\u0644\u0629 \u0648\u0627\u062D\u062F\u0629 \u0644\u0644\u0645\u0627\u0644\u0643 \u0645\u062C\u0645\u0651\u0639\u0629 \u0645\u0646 " + branches.length + " \u0641\u0631\u0639";
}
__name(telegramAlertsText, "telegramAlertsText");
async function sendTelegramAlerts(env) {
  const st = await getSettings(env);
  const text = await telegramAlertsText(env, st);
  if (!text) return { sent: false, channel: "telegram", note: "\u0644\u0627 \u0646\u0648\u0627\u0642\u0635 \u0648\u0644\u0627 \u062A\u0646\u0628\u064A\u0647\u0627\u062A \u0635\u0644\u0627\u062D\u064A\u0629 \u0627\u0644\u064A\u0648\u0645" };
  const r = await sendTelegramToLinkedUsers(env, text, { role: "owner" });
  return { ...r, channel: "telegram", text };
}
__name(sendTelegramAlerts, "sendTelegramAlerts");
async function sendExternalReport(env) {
  const st = await getSettings(env);
  const text = await dailyReportText(env, st);
  if (st.notify_channel === "telegram") {
    const r2 = await sendTelegramToLinkedUsers(env, text, { role: "owner" });
    return { ...r2, channel: "telegram", text };
  }
  if (st.notify_channel === "internal") return { sent: false, channel: "internal", text, note: "\u0627\u0644\u062A\u0642\u0631\u064A\u0631 \u062F\u0627\u062E\u0644 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0641\u0642\u0637 \u2014 \u0627\u062E\u062A\u0631 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u0623\u0648 \u0627\u0636\u0628\u0637 \u0645\u0632\u0648\u062F Webhook \u0644\u0644\u0625\u0631\u0633\u0627\u0644" };
  if (!st.notify_webhook_url) return { sent: false, channel: st.notify_channel, text, note: "\u0644\u0645 \u064A\u064F\u0631\u0633\u0644: \u0644\u0627 \u064A\u0648\u062C\u062F Webhook \u0645\u0631\u0628\u0648\u0637 \u0644\u0645\u0632\u0648\u062F \u0627\u0644\u0631\u0633\u0627\u0626\u0644" };
  const payload = { channel: st.notify_channel, to: st.notify_whatsapp_number, phone: st.notify_whatsapp_number, text };
  const r = await fetch(st.notify_webhook_url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  return { sent: r.ok, status: r.status, channel: st.notify_channel, text, note: r.ok ? "\u0623\u064F\u0631\u0633\u0644 \u0639\u0628\u0631 Webhook \u0627\u0644\u0645\u0632\u0648\u062F" : "\u0627\u0644\u0645\u0632\u0648\u062F \u0631\u062F " + r.status };
}
__name(sendExternalReport, "sendExternalReport");
var r2c = /* @__PURE__ */ __name((x) => Math.round(num(x) * 100) / 100, "r2c");
async function journal(env, user, source, ref, description, lines, branchId = null) {
  const clean = (lines || []).filter((l) => Math.abs(num(l[1])) > 4e-3 || Math.abs(num(l[2])) > 4e-3);
  const d = r2c(clean.reduce((a, l) => a + num(l[1]), 0)), c = r2c(clean.reduce((a, l) => a + num(l[2]), 0));
  if (clean.length < 2) throw Object.assign(new Error("\u0642\u064A\u062F \u0646\u0627\u0642\u0635: \u0644\u0627\u0632\u0645 \u0628\u0646\u062F\u064A\u0646 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 (" + source + " " + String(ref || "") + ")"), { code: "journal_incomplete" });
  if (Math.abs(d - c) > 0.02) throw Object.assign(new Error("\u0642\u064A\u062F \u063A\u064A\u0631 \u0645\u062A\u0648\u0627\u0632\u0646: \u0645\u062F\u064A\u0646 " + d + " \u2260 \u062F\u0627\u0626\u0646 " + c + " (" + source + " " + String(ref || "") + ")"), { code: "journal_unbalanced" });
  const refv = String(ref || "");
  if (refv) {
    const ex = await one(env, `SELECT id FROM journal_entries WHERE source=? AND ref=?`, source, refv).catch(() => null);
    if (ex) return ex.id;
  }
  const r = await run(env, `INSERT INTO journal_entries(code,branch_id,source,ref,description,created_by) VALUES(?,?,?,?,?,?)`, code("JE", env.tenant_id), branchId || user?.branch_id || 1, source, refv, description, user?.id || null);
  for (const l of clean) await run(env, `INSERT INTO journal_lines(entry_id,account_code,debit,credit,note) VALUES(?,?,?,?,?)`, r.meta.last_row_id, l[0], r2c(l[1]), r2c(l[2]), l[3] || "");
  return r.meta.last_row_id;
}
__name(journal, "journal");
async function safeJournal(env, user, source, ref, description, lines, branchId = null) {
  try {
    return await journal(env, user, source, ref, description, lines, branchId);
  } catch (e) {
    await audit(env, user, "journal_failed", "journal_entries", 0, (source + " " + String(ref || "") + " \u2014 " + String(e?.message || e)).slice(0, 300)).catch(() => {
    });
    return null;
  }
}
__name(safeJournal, "safeJournal");
async function postStockLedger(env, user, o) {
  const qty = r2c(o && o.qty), cost = r2c(o && o.cost);
  if (!(qty > 0) || !(cost > 0)) return null;
  const val = r2c(qty * cost);
  if (val <= 4e-3) return null;
  const pb = await one(env, `SELECT COUNT(*) n FROM batches WHERE product_id=? AND id<>?`, o.productId, o.batchId).catch(() => null);
  const pm = await one(env, `SELECT COUNT(*) n FROM stock_movements WHERE product_id=? AND COALESCE(batch_id,0)<>?`, o.productId, o.batchId).catch(() => null);
  // أول استلام لصنف بيتسجل رصيد افتتاحي (3010) — لكن لو الاستلام من مورد
  // محدد فهو شراء بدين (2010)، وإلا الدفتر مش هيطابق أرصدة الموردين.
  // (بند ٨ v1.2.9) قرار حسن: أول إضافة لأي صنف = رصيد افتتاحي حتى لو اتحدد
  // مورد. المخزون الافتتاحي مش دين على الصيدلية، واللي بيخلق المستحق هو أمر
  // شراء مستلم بس (مسار /api/purchase-orders/:id/receive بيحدّث رصيد المورد
  // بنفسه، فمش بيتأثر بالتعديل ده).
  const first = num(pb && pb.n) === 0 && num(pm && pm.n) === 0;
  const name = String(o.name || "").slice(0, 120);
  const ref = "batch:" + o.batchId;
  if (first) {
    await run(env, `INSERT OR IGNORE INTO accounts(code,name,type) VALUES('3010','\u0623\u0631\u0635\u062F\u0629 \u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629 / \u0631\u0623\u0633 \u0627\u0644\u0645\u0627\u0644','equity')`).catch(() => {
    });
    return await journal(env, user, "opening", ref, "\u0631\u0635\u064A\u062F \u0627\u0641\u062A\u062A\u0627\u062D\u064A \u2014 " + name, [["1030", val, 0], ["3010", 0, val]], o.branchId);
  }
  // لو الاستلام اتدفع نقدًا/بنك (pay_from) يبقى مش مديونية على المورد حتى لو
  // فيه supplier_id — وإلا بيتسجل دين وهمي على المورد.
  const paidFrom = String(o.payFrom || "").trim();
  const creditAcct = o.supplierId && !paidFrom ? "2010" : paidFrom === "bank" ? "1020" : "1010";
  const posted = await journal(env, user, "purchase", ref, "\u0625\u0636\u0627\u0641\u0629 \u0645\u062E\u0632\u0648\u0646 \u2014 " + name, [["1030", val, 0], [creditAcct, 0, val]], o.branchId);
  // \u0627\u0644\u0634\u0631\u0627\u0621 \u0627\u0644\u0645\u0633\u062C\u0644 \u0639\u0644\u0649 \u0627\u0644\u0645\u0648\u0631\u062F \u0644\u0627\u0632\u0645 \u064A\u0632\u0648\u062F \u0631\u0635\u064A\u062F\u0647 \u0643\u0645\u0627 \u064A\u0632\u0648\u062F \u062D\u0633\u0627\u0628 2010 \u2014 \u0645\u0646 \u063A\u064A\u0631 \u0643\u062F\u0647 \u0627\u0644\u062F\u0641\u062A\u0631 \u064A\u0642\u0648\u0644 950 \u0648\u0627\u0644\u0645\u0648\u0631\u062F\u064A\u0646 \u064A\u0642\u0648\u0644\u0648\u0627 50.
  if (o.supplierId && creditAcct === "2010" && val > 4e-3) await run(env, `UPDATE suppliers SET balance=balance+? WHERE id=?`, val, o.supplierId);
  return posted;
}
__name(postStockLedger, "postStockLedger");
async function journalSale(env, user, sale, branchId) {
  const items = await all(env, `SELECT qty_strips,returned_qty,cost_strip FROM sale_items WHERE sale_id=?`, sale.id).catch(() => []);
  const cogs = r2c(items.reduce((a, i) => a + num(i.cost_strip) * Math.max(0, num(i.qty_strips) - num(i.returned_qty)), 0));
  const tax = r2c(sale.tax_amount), sub = num(sale.subtotal), disc = num(sale.discount), rev = r2c(sub - tax), rnd = r2c(sale.rounding_amount);
  const lines = [
    ["1010", num(sale.paid_cash), 0],
    ["1020", num(sale.paid_card) + num(sale.paid_wallet), 0],
    ["1040", num(sale.paid_credit), 0],
    ["1050", num(sale.paid_insurance), 0],
    ["5040", disc, 0],
    ["4010", 0, rev],
    ["2030", 0, tax],
    ["5010", cogs, 0],
    ["1030", 0, cogs]
  ];
  if (rnd > 0) lines.push(["4020", 0, rnd]);
  else if (rnd < 0) lines.push(["4020", -rnd, 0]);
  return await safeJournal(env, user, "sale", sale.code, "\u0641\u0627\u062A\u0648\u0631\u0629 \u0628\u064A\u0639 " + sale.code, lines, branchId || sale.branch_id);
}
__name(journalSale, "journalSale");
async function journalExpense(env, user, ex) {
  const amt = r2c(ex.amount);
  if (amt <= 0) return null;
  return await safeJournal(env, user, "expense", String(ex.id), "\u0645\u0635\u0631\u0648\u0641 " + (ex.category || ""), [["5020", amt, 0], [String(ex.method || "cash") === "bank" ? "1020" : "1010", 0, amt]], ex.branch_id);
}
__name(journalExpense, "journalExpense");
async function journalCustomerPayment(env, user, pay) {
  const amt = r2c(pay.amount);
  if (amt <= 0) return null;
  const cpAcc = String(pay.method || "cash").toLowerCase() === "cash" ? "1010" : "1020";
  const recv = r2c(Math.min(amt, pay.receivable === void 0 ? amt : Math.max(0, num(pay.receivable))));
  const adv = r2c(amt - recv);
  const lines = [[cpAcc, amt, 0]];
  if (recv > 4e-3) lines.push(["1040", 0, recv]);
  if (adv > 4e-3) {
    await run(env, `INSERT OR IGNORE INTO accounts(code,name,type) VALUES('2040','\u062F\u0641\u0639\u0627\u062A \u0645\u0642\u062F\u0645\u0629 \u0645\u0646 \u0627\u0644\u0639\u0645\u0644\u0627\u0621','liability')`).catch(() => {
    });
    lines.push(["2040", 0, adv]);
  }
  return await safeJournal(env, user, "customer_payment", String(pay.id), "\u062A\u062D\u0635\u064A\u0644 \u0645\u0646 \u0639\u0645\u064A\u0644", lines, pay.branch_id);
}
__name(journalCustomerPayment, "journalCustomerPayment");
async function journalSupplierPayment(env, user, pay) {
  const amt = r2c(pay.amount);
  if (amt <= 0) return null;
  const spAcc = ["bank", "wallet", "card"].includes(String(pay.method || "cash").toLowerCase()) ? "1020" : "1010";
  return await safeJournal(env, user, "supplier_payment", String(pay.id), "\u0633\u062F\u0627\u062F \u0644\u0645\u0648\u0631\u062F", [["2010", amt, 0], [spAcc, 0, amt]], pay.branch_id);
}
__name(journalSupplierPayment, "journalSupplierPayment");
async function journalPurchase(env, user, po) {
  const amt = r2c(po.total);
  if (amt <= 0) return null;
  const items = await all(env, `SELECT product_id,qty_boxes,bonus_boxes,cost_box FROM po_items WHERE po_id=?`, po.id).catch(() => []);
  // طلب شراء دايماً من مورد: بيتحاسب كشراء بدين، مش رصيد افتتاحي.
  const first = new Set(po && po.supplier_id ? [] : po && po._firstProducts || []);
  const bonusVal = r2c(items.reduce((a, i) => a + num(i.bonus_boxes) * num(i.cost_box), 0));
  const inv = r2c(amt + bonusVal);
  let cap = 0, pay = 0, capBonus = 0, payBonus = 0;
  for (const i of items) {
    const v = r2c(num(i.qty_boxes) * num(i.cost_box)), bv = r2c(num(i.bonus_boxes) * num(i.cost_box));
    if (first.has(+i.product_id)) {
      cap = r2c(cap + v);
      capBonus = r2c(capBonus + bv);
    } else {
      pay = r2c(pay + v);
      payBonus = r2c(payBonus + bv);
    }
  }
  const diff = r2c(amt - r2c(cap + pay));
  if (Math.abs(diff) > 4e-3) pay = r2c(pay + diff);
  const lines = [["1030", inv, 0]];
  if (cap > 4e-3) lines.push(["3010", 0, cap]);
  if (pay > 4e-3) lines.push(["2010", 0, pay]);
  if (bonusVal > 4e-3) {
    await run(env, `INSERT OR IGNORE INTO accounts(code,name,type) VALUES('5050','\u062E\u0635\u0648\u0645\u0627\u062A \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A','expense')`).catch(() => {
    });
    lines.push(["5050", 0, bonusVal]);
  }
  po._capTotal = cap;
  po._payTotal = pay;
  return await safeJournal(env, user, "purchase", po.code, "\u0627\u0633\u062A\u0644\u0627\u0645 \u0623\u0645\u0631 \u0634\u0631\u0627\u0621 " + po.code, lines, po.branch_id);
}
__name(journalPurchase, "journalPurchase");
async function journalReturn(env, user, retId, sale, total, cogs, branchId, refundMethod) {
  const taxRate = num(sale.tax_rate), taxPart = taxRate > 0 ? r2c(total * taxRate / (100 + taxRate)) : 0;
  const rm = String(refundMethod || "cash").toLowerCase();
  const cashAcct = rm === "credit" ? "1040" : rm === "card" || rm === "wallet" ? "1020" : "1010";
  // (بند ٤ v1.3.0) الخصم (كوبون/عرض) بيتسجل مدين على 5040 وقت البيع، والمرتجع
  // كان بيرجّع الإيراد بالصافي بس — فبعد مرتجع كامل يفضل 1.20 في مجمل الربح.
  // بنعكس حصة الخصم المكافئ للجزء المرتجع، فيبقى الإيراد والخصم صفر.
  const saleNet = num(sale.subtotal) - num(sale.discount);
  const discShare = saleNet > 4e-3 ? r2c(num(sale.discount) * ((r2c(total) - taxPart) / saleNet)) : 0;
  const lines = [
    ["4010", r2c(r2c(total) - taxPart + discShare), 0],
    ["2030", taxPart, 0],
    [cashAcct, 0, r2c(total)],
    ["1030", r2c(cogs), 0],
    ["5010", 0, r2c(cogs)]
  ];
  if (discShare > 4e-3) lines.push(["5040", 0, discShare]);
  return await safeJournal(env, user, "return", String(retId), "\u0645\u0631\u062A\u062C\u0639 " + sale.code, lines, branchId || sale.branch_id);
}
__name(journalReturn, "journalReturn");
async function journalStocktake(env, user, stId, value, branchId) {
  const v = r2c(value);
  if (Math.abs(v) < 5e-3) return null;
  const lines = v > 0 ? [["1030", v, 0], ["4020", 0, v]] : [["5010", -v, 0], ["1030", 0, -v]];
  return await safeJournal(env, user, "stocktake", String(stId), "\u062A\u0633\u0648\u064A\u0629 \u062C\u0631\u062F", lines, branchId);
}
__name(journalStocktake, "journalStocktake");
async function journalShift(env, user, sh) {
  const diff = r2c(sh.difference);
  if (Math.abs(diff) < 5e-3) return null;
  const lines = diff > 0 ? [["1010", diff, 0], ["4020", 0, diff]] : [["5020", -diff, 0], ["1010", 0, -diff]];
  return await safeJournal(env, user, "shift", String(sh.id), "\u0641\u0631\u0642 \u0639\u0647\u062F\u0629 \u0648\u0631\u062F\u064A\u0629 " + String(sh.id), lines, sh.branch_id);
}
__name(journalShift, "journalShift");
async function journalClaim(env, user, cl) {
  const amt = r2c(cl.amount);
  if (amt <= 0) return null;
  return await safeJournal(env, user, "claim", String(cl.id), "\u062A\u062D\u0635\u064A\u0644 \u0645\u0637\u0627\u0644\u0628\u0629 \u062A\u0623\u0645\u064A\u0646 " + String(cl.reference || ""), [["1010", amt, 0], ["1050", 0, amt]], null);
}
__name(journalClaim, "journalClaim");
async function userBranches(env, user) {
  if (user.role === "owner") return await all(env, `SELECT id FROM branches WHERE active=1`);
  const r = await all(env, `SELECT branch_id id FROM user_branches WHERE user_id=?`, user.id);
  return r.length ? r : [{ id: user.branch_id || 1 }];
}
__name(userBranches, "userBranches");
async function allowedBranch(env, user, bid) {
  const id = +bid || user.branch_id || 1;
  const bs = await userBranches(env, user);
  return bs.some((x) => +x.id === id) ? id : null;
}
__name(allowedBranch, "allowedBranch");
function ean13(base12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += +base12[i] * (i % 2 ? 3 : 1);
  return base12 + (10 - sum % 10) % 10;
}
__name(ean13, "ean13");
async function nextBarcode(env) {
  const tid = +env.tenant_id || 1;
  const tr = await tenantCodeOf(env, tid);
  const pre = String(tr && tr.barcode_prefix || "2000").replace(/\D/g, "").padEnd(4, "0").slice(0, 4);
  let seq = +((await one(env, `SELECT value FROM settings WHERE key='next_barcode_number'`).catch(() => null))?.value || 0) || 0;
  for (let i = 0; i < 5e3; i++) {
    seq++;
    const bc = ean13(pre + String(seq).padStart(8, "0"));
    const ex = await one(env, `SELECT id FROM products WHERE TRIM(barcode)=?`, bc).catch(() => null);
    if (!ex) {
      await saveSetting(env, "next_barcode_number", String(seq));
      return bc;
    }
  }
  return ean13(pre + String(Date.now() % 1e8).padStart(8, "0"));
}
__name(nextBarcode, "nextBarcode");
async function genBarcode(env, id) {
  return await nextBarcode(env);
}
__name(genBarcode, "genBarcode");
async function barcodeTaken(env, bc, id) {
  const v = String(bc || "").trim();
  if (!v) return null;
  return await one(env, `SELECT id,name FROM products WHERE TRIM(barcode)=? AND id<>?`, v, +id || 0).catch(() => null);
}
__name(barcodeTaken, "barcodeTaken");
async function ensureBarcodes(env) {
  const rows = await all(env, `SELECT id FROM products WHERE barcode IS NULL OR TRIM(barcode)=''`);
  for (const r of rows) await run(env, `UPDATE products SET barcode=? WHERE id=?`, await genBarcode(env, r.id), r.id);
  return rows.length;
}
__name(ensureBarcodes, "ensureBarcodes");
// (بند ٣ v1.4.0) القائمة كانت ٣٠ جدول بس، فجداول زي stocktakes و shifts
// و claims ماكانتش بتتدخل النسخة ولا بتتمسح في الاسترجاع — فبيانات بعد
// النسخة كانت بتفضل. بقت كل جداول المستأجر ما عدا backups نفسها.
var BACKUP_TABLES = Array.from(TENANT_TABLES).filter((t) => t !== "backups");
async function makeBackup(env, user, kind = "manual") {
  const period = todayStr();
  const out = { exported_at: (/* @__PURE__ */ new Date()).toISOString(), kind, period, tenant_id: env.tenant_id || 1, tables: {} };
  for (const t of BACKUP_TABLES) {
    try {
      out.tables[t] = await all(env, `SELECT * FROM ${t}`);
    } catch {
      out.tables[t] = [];
    }
  }
  if (out.tables.users) out.tables.users = out.tables.users.map(({ password_hash, pin_hash, ...u }) => u);
  if (out.tables.settings) out.tables.settings = out.tables.settings.filter((r2) => !SETTINGS_SECRET.has(r2.key));
  const data = JSON.stringify(out);
  const r = await run(
    env,
    `INSERT INTO backups(label,kind,period,size,data,created_by) VALUES(?,?,?,?,?,?)`,
    (kind === "daily" ? "\u0646\u0633\u062E\u0629 \u064A\u0648\u0645\u064A\u0629 \u062A\u0644\u0642\u0627\u0626\u064A\u0629 " : kind === "monthly" ? "\u0646\u0633\u062E\u0629 \u0634\u0647\u0631\u064A\u0629 " : "\u0646\u0633\u062E\u0629 \u064A\u062F\u0648\u064A\u0629 ") + period,
    kind,
    period,
    data.length,
    data,
    user?.id || null
  );
  await run(env, `DELETE FROM backups WHERE kind='daily' AND id NOT IN(SELECT id FROM backups WHERE kind='daily' ORDER BY id DESC LIMIT 30)`);
  await run(env, `DELETE FROM backups WHERE kind='monthly' AND id NOT IN(SELECT id FROM backups WHERE kind='monthly' ORDER BY id DESC LIMIT 12)`);
  return { id: r.meta.last_row_id, period, size: data.length };
}
__name(makeBackup, "makeBackup");
async function dailyBackup(env, user) {
  try {
    const st = Object.fromEntries((await all(env, `SELECT key,value FROM settings`)).map((r) => [r.key, r.value]));
    if (st.backup_auto === "0") return null;
    const period = todayStr();
    const ex = await one(env, `SELECT id FROM backups WHERE kind='daily' AND period=? ORDER BY id DESC`, period);
    if (ex) return { exists: true, id: ex.id, period, kind: "daily" };
    const b = await makeBackup(env, user, "daily");
    return { created: true, kind: "daily", ...b };
  } catch {
    return null;
  }
}
__name(dailyBackup, "dailyBackup");
var b64url = /* @__PURE__ */ __name((b) => b64(b).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""), "b64url");
var unb64url = /* @__PURE__ */ __name((s) => unb64(s.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - s.length % 4) % 4)), "unb64url");
var LICENSE_PUBLIC_JWK = { kty: "EC", crv: "P-256", x: "uZDmDrHD5syZjBPJNpt08B2oVNqQJEAU7eMRxNw9xg8", y: "EDQDWi67wg6PUfNdyckCADN2N25cP7qpllwKZ9L6UaE" };
var _licPub = null;
var _licPriv = null;
async function licensePublicKey() {
  if (!_licPub) _licPub = await crypto.subtle.importKey("jwk", LICENSE_PUBLIC_JWK, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return _licPub;
}
__name(licensePublicKey, "licensePublicKey");
async function licensePrivateKey(env) {
  if (!env || !env.LICENSE_PRIVATE_KEY) throw new Error("\u0625\u0635\u062F\u0627\u0631 \u0627\u0644\u0645\u0641\u0627\u062A\u064A\u062D \u0645\u0646 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0627\u0644\u0633\u062D\u0627\u0628\u064A \u0641\u0642\u0637");
  if (!_licPriv) _licPriv = await crypto.subtle.importKey("jwk", JSON.parse(env.LICENSE_PRIVATE_KEY), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return _licPriv;
}
__name(licensePrivateKey, "licensePrivateKey");
async function signLicense(env, payload) {
  const body = b64url(enc.encode(JSON.stringify({ ...payload, v: 2 })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await licensePrivateKey(env), enc.encode("PHARM2." + body));
  return "PHARM2." + body + "." + b64url(sig);
}
__name(signLicense, "signLicense");
async function verifyLicenseKey(env, key) {
  try {
    const parts = String(key || "").trim().split(".");
    if (parts.length !== 3 || parts[0] !== "PHARM2") return null;
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await licensePublicKey(), unb64url(parts[2]), enc.encode("PHARM2." + parts[1]));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
    return payload && payload.uid && payload.v === 2 ? payload : null;
  } catch {
    return null;
  }
}
__name(verifyLicenseKey, "verifyLicenseKey");
function licenseTypeOf(payload, row) {
  const t = String(payload?.typ || payload?.type || row?.license_type || "").toLowerCase();
  if (t === "cloud" || t === "local") return t;
  return row && row.tenant_id > 1 ? "cloud" : "local";
}
__name(licenseTypeOf, "licenseTypeOf");
var validEmail = /* @__PURE__ */ __name((v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v || "").trim()), "validEmail");
async function ensureLocalOwner(env, payload) {
  const email = String(payload?.owner_email || "").trim().toLowerCase(), hash = String(payload?.owner_pw_hash || "");
  if (!validEmail(email) || !hash.startsWith("pbkdf2$")) return null;
  const ex = await one(env, `SELECT id FROM users WHERE email=?`, email).catch(() => null);
  if (ex) return ex.id;
  const owners = await one(env, `SELECT COUNT(*) n FROM users WHERE role='owner'`).catch(() => ({ n: 0 }));
  if (owners && owners.n > 0) return null;
  const br = await one(env, `SELECT id FROM branches ORDER BY id LIMIT 1`).catch(() => null);
  const r = await run(
    env,
    `INSERT INTO users(tenant_id,name,email,password_hash,role,phone,branch_id) VALUES(1,?,?,?,'owner','',?)`,
    String(payload.owner_name || payload.client || "\u0645\u0627\u0644\u0643 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629").slice(0, 120),
    email,
    hash,
    br?.id || 1
  );
  try {
    await run(env, `INSERT OR IGNORE INTO user_branches(tenant_id,user_id,branch_id) VALUES(1,?,?)`, r.meta.last_row_id, br?.id || 1);
  } catch {
  }
  try {
    await run(env, `INSERT INTO settings(tenant_id,key,value) VALUES(1,'pharmacy_name',?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=CASE WHEN settings.value IN('','\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629') THEN excluded.value ELSE settings.value END`, String(payload.client || ""));
  } catch {
  }
  return r.meta.last_row_id;
}
__name(ensureLocalOwner, "ensureLocalOwner");
async function migrateLicenseTypes(rawEnv) {
  let rows = [];
  try {
    rows = await all(rawEnv, `SELECT * FROM licenses WHERE license_uid<>'OWNER-GRANDFATHER'`);
  } catch {
    return;
  }
  for (const r of rows) {
    const typ = r.tenant_id > 1 ? "cloud" : "local";
    let payload = null;
    try {
      payload = JSON.parse(new TextDecoder().decode(unb64url(String(r.license_key || "").split(".")[1])));
    } catch {
    }
    if (payload && payload.typ === typ && r.license_type === typ) continue;
    if (!payload || !payload.uid) {
      try {
        await run(rawEnv, `UPDATE licenses SET license_type=? WHERE id=?`, typ, r.id);
      } catch {
      }
      continue;
    }
    try {
      const key = await signLicense(rawEnv, { ...payload, typ, owner_name: payload.owner_name || r.owner_name || "", owner_email: payload.owner_email || r.owner_email || "", owner_pw_hash: payload.owner_pw_hash || r.owner_password_hash || "" });
      await run(rawEnv, `UPDATE licenses SET license_key=?,license_type=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, key, typ, r.id);
      if (r.tenant_id > 1) try {
        await run(rawEnv, `UPDATE tenants SET disabled_key=? WHERE id=? AND disabled_key=?`, key, r.tenant_id, r.license_key);
      } catch {
      }
    } catch {
      try {
        await run(rawEnv, `UPDATE licenses SET license_type=? WHERE id=?`, typ, r.id);
      } catch {
      }
    }
  }
}
__name(migrateLicenseTypes, "migrateLicenseTypes");
async function installationRow(env) {
  try {
    return await one(env, `SELECT * FROM installation WHERE id=1`);
  } catch {
    return null;
  }
}
__name(installationRow, "installationRow");
function licenseState(inst) {
  if (!inst || !inst.license_uid) return { activated: false, valid: false, reason: "not_activated" };
  const today = todayStr();
  const expired = inst.expires_at && inst.expires_at < today;
  return {
    activated: true,
    valid: !expired,
    expired: !!expired,
    grandfather: !!inst.grandfather,
    client_name: inst.client_name,
    plan: inst.plan,
    expires_at: inst.expires_at || "",
    max_branches: inst.max_branches || 0,
    max_users: inst.max_users || 0,
    features: inst.features || "",
    install_id: inst.install_id,
    activated_at: inst.activated_at,
    last_validated_at: inst.last_validated_at,
    grace_days: inst.grace_days || 14,
    days_left: inst.expires_at ? Math.ceil((new Date(inst.expires_at) - new Date(today)) / 864e5) : null
  };
}
__name(licenseState, "licenseState");
function tenantState(tr) {
  if (!tr) return { valid: true, expired: false, effective_status: "active" };
  const today = todayStr();
  const grandfather = tr.id === 1 || tr.plan === "grandfather";
  const expired = !grandfather && !!tr.expires_at && tr.expires_at < today;
  const trial_ended = expired && tr.plan === "trial";
  const pending_delete = !grandfather && tr.status === "pending_delete";
  const pending_activation = !grandfather && tr.status === "pending_activation";
  const suspended = !grandfather && tr.status !== "active" && !pending_delete;
  const disabled = suspended;
  return {
    valid: !expired && !suspended && !pending_delete && !pending_activation,
    expired,
    trial_ended,
    suspended,
    disabled,
    pending_delete,
    pending_activation,
    delete_requested_at: tr.delete_requested_at || null,
    delete_scheduled_at: tr.delete_scheduled_at || null,
    delete_reason: tr.delete_reason || "",
    disable_reason: tr.disable_reason || "",
    disabled_at: tr.disabled_at || null,
    grandfather,
    effective_status: grandfather ? "grandfather" : pending_delete ? "pending_delete" : pending_activation ? "pending_activation" : disabled ? "disabled" : trial_ended ? "trial_ended" : expired ? "expired" : "active",
    plan: tr.plan || "",
    expires_at: tr.expires_at || "",
    tenant_id: tr.id,
    tenant_name: tr.name,
    slug: tr.slug,
    days_left: tr.expires_at ? Math.ceil((new Date(tr.expires_at) - new Date(today)) / 864e5) : null
  };
}
__name(tenantState, "tenantState");
function tenantLockErr(tr) {
  const st = tenantState(tr);
  const msg = st.pending_activation ? "\u062D\u0633\u0627\u0628 \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0627\u062A\u0639\u0645\u0644 \u0648\u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u2014 \u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0645\u0634 \u0647\u062A\u0634\u062A\u063A\u0644 \u063A\u064A\u0631 \u0628\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0641\u0639\u064A\u0644. \u0643\u0644\u0651\u0645\u0646\u0627 \u0648\u0627\u062A\u0633\u0627\u0628 01206705729 \u0648\u0628\u0639\u062A\u0644\u0646\u0627 \u0627\u0633\u0645 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629\u060C \u0648\u0647\u0646\u0628\u0639\u062A\u0644\u0643 \u0627\u0644\u0645\u0641\u062A\u0627\u062D." : st.pending_delete ? "\u26A0\uFE0F \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0645\u062C\u062F\u0648\u0644\u0629 \u0644\u0644\u062D\u0630\u0641 \u0627\u0644\u0646\u0647\u0627\u0626\u064A" + (st.delete_scheduled_at ? " \u0641\u064A " + st.delete_scheduled_at + " UTC" : " \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629") + " \u2014 \u0627\u0644\u062F\u062E\u0648\u0644 \u0644\u0644\u0633\u064A\u0633\u062A\u0645 \u0645\u0645\u0646\u0648\u0639 \u0646\u0647\u0627\u0626\u064A\u064B\u0627 \u0645\u0646 \u062F\u0644\u0648\u0642\u062A\u064A. \u0646\u0632\u0651\u0644 \u0646\u0633\u062E\u062A\u0643 \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629 \u0648\u0645\u0644\u0641\u0627\u062A\u0643 \u0645\u0646 \u0634\u0627\u0634\u0629 \u0627\u0644\u062A\u062D\u0630\u064A\u0631 \u0642\u0628\u0644 \u0645\u0648\u0639\u062F \u0627\u0644\u062D\u0630\u0641\u060C \u0648\u0628\u0639\u062F\u0647 \u0647\u064A\u062A\u062D\u0630\u0641 \u0627\u0644\u0631\u0627\u0628\u0637 \u0648\u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0646\u0647\u0627\u0626\u064A\u064B\u0627." : st.disabled ? "\u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0645\u0639\u0637\u0651\u0644 \u0644\u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643" + (st.disable_reason ? " \u2014 \u0627\u0644\u0633\u0628\u0628: " + st.disable_reason : "") + ". \u0628\u064A\u0627\u0646\u0627\u062A\u0643 \u0645\u062D\u0641\u0648\u0638\u0629 \u0639\u0644\u0649 \u0627\u0644\u0633\u064A\u0631\u0641\u0631. \u062A\u0648\u0627\u0635\u0644 \u0645\u0639 \u0627\u0644\u0645\u0627\u0644\u0643 \u0644\u0644\u062D\u0635\u0648\u0644 \u0639\u0644\u0649 \u0645\u0641\u062A\u0627\u062D \u062C\u062F\u064A\u062F \u0644\u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0648\u0627\u0633\u062A\u0643\u0645\u0627\u0644 \u0627\u0644\u0639\u0645\u0644 \u0628\u0646\u0641\u0633 \u0628\u064A\u0627\u0646\u0627\u062A\u0643." : st.trial_ended ? "\u0627\u0646\u062A\u0647\u062A \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u0627\u0644\u0645\u062C\u0627\u0646\u064A\u0629 \u0644\u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0641\u064A " + tr.expires_at + " \u2014 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0645\u062A\u0648\u0642\u0641 \u0645\u0624\u0642\u062A\u064B\u0627 \u0648\u0628\u064A\u0627\u0646\u0627\u062A\u0643 \u0645\u062D\u0641\u0648\u0638\u0629. \u0623\u062F\u062E\u0644 \u0645\u0641\u062A\u0627\u062D \u062A\u0633\u062C\u064A\u0644 \u062C\u062F\u064A\u062F \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u0644\u0627\u0633\u062A\u0643\u0645\u0627\u0644 \u0627\u0644\u0639\u0645\u0644 \u0628\u0646\u0641\u0633 \u0628\u064A\u0627\u0646\u0627\u062A\u0643." : st.expired ? "\u0627\u0646\u062A\u0647\u0649 \u0627\u0634\u062A\u0631\u0627\u0643 \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0641\u064A " + tr.expires_at + " \u2014 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0645\u062A\u0648\u0642\u0641 \u0645\u0624\u0642\u062A\u064B\u0627 \u0648\u0628\u064A\u0627\u0646\u0627\u062A\u0643 \u0645\u062D\u0641\u0648\u0638\u0629. \u0623\u062F\u062E\u0644 \u0645\u0641\u062A\u0627\u062D \u062A\u062C\u062F\u064A\u062F \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u0644\u0627\u0633\u062A\u0643\u0645\u0627\u0644 \u0627\u0644\u0639\u0645\u0644 \u0628\u0646\u0641\u0633 \u0628\u064A\u0627\u0646\u0627\u062A\u0643." : "\u0647\u0630\u0647 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0645\u0648\u0642\u0648\u0641\u0629 \u062D\u0627\u0644\u064A\u064B\u0627 \u2014 \u062A\u0648\u0627\u0635\u0644 \u0645\u0639 \u0627\u0644\u0645\u0627\u0644\u0643";
  return errX(msg, st.disabled || st.pending_delete ? 403 : 402, { code: st.effective_status, license: { ...st, valid: false, activated: true, client_name: tr.name } });
}
__name(tenantLockErr, "tenantLockErr");
function deviceIdOf(req, b, url) {
  return String(req.headers.get("x-device-id") || b?.install_id || b?.device_id || url?.searchParams.get("device_id") || "").trim().slice(0, 80);
}
__name(deviceIdOf, "deviceIdOf");
async function deviceActivation(rawEnv, tr, dev) {
  const max = tr.max_devices === void 0 || tr.max_devices === null ? 5 : +tr.max_devices;
  const required = tr.id > 1 && tr.activation_required !== 0;
  let rows = [];
  try {
    rows = await all(rawEnv, `SELECT * FROM license_activations WHERE status='active' AND install_id NOT LIKE 'tenant-%' AND (tenant_id=? OR (tenant_id IS NULL AND license_uid=?)) ORDER BY first_seen_at`, tr.id, tr.license_uid || "");
  } catch {
  }
  const mine = dev ? rows.find((r) => r.install_id === dev) : null;
  return { required, activated: !required || !!mine, count: rows.length, max_devices: max, rows };
}
__name(deviceActivation, "deviceActivation");
function deviceGateErr(tr, da) {
  return errX("\u0644\u0627\u0632\u0645 \u062A\u0641\u0639\u0651\u0644 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0639\u0644\u0649 \u0627\u0644\u062C\u0647\u0627\u0632 \u062F\u0647 \u0623\u0648\u0644\u064B\u0627 \u0628\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062E\u0627\u0635 \u0628\u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u2014 \u0646\u0641\u0633 \u0627\u0644\u0645\u0641\u062A\u0627\u062D \u064A\u064F\u0633\u062A\u062E\u062F\u0645 \u0644\u0643\u0644 \u062C\u0647\u0627\u0632 \u0628\u062D\u062F \u0623\u0642\u0635\u0649 " + (da.max_devices || "\u063A\u064A\u0631 \u0645\u062D\u062F\u0648\u062F") + " \u0623\u062C\u0647\u0632\u0629 (\u0627\u0644\u0645\u0641\u0639\u0651\u0644 \u062D\u0627\u0644\u064A\u064B\u0627 " + da.count + ").", 403, { code: "device_activation_required", license: { activated: false, valid: false, device_activation_required: true, device_activated: false, activations: da.count, max_devices: da.max_devices, client_name: tr.name, plan: tr.plan, expires_at: tr.expires_at || "", effective_status: "device_activation_required", tenant_id: tr.id, slug: tr.slug } });
}
__name(deviceGateErr, "deviceGateErr");
async function alertTenantEvent(rawEnv, tr, text) {
  const tenantIds = [...new Set([tr?.id, 1].filter(Boolean))];
  return sendTelegramToLinkedUsers(rawEnv, text, { role: "owner", tenantIds });
}
__name(alertTenantEvent, "alertTenantEvent");
async function purgeTenant(rawEnv, tr) {
  if (!tr || tr.id === 1) return false;
  await alertTenantEvent(rawEnv, tr, "\u{1F5D1}\uFE0F \u0627\u062A\u062D\u0630\u0641\u062A \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u0646\u0647\u0627\u0626\u064A\u064B\u0627 \u0648\u0627\u062A\u0634\u0627\u0644 \u0631\u0627\u0628\u0637\u0647\u0627 \u0648\u0628\u064A\u0627\u0646\u0627\u062A\u0647\u0627 \u0628\u0639\u062F \u0627\u0646\u062A\u0647\u0627\u0621 \u0645\u0647\u0644\u0629 \u0627\u0644\u064024 \u0633\u0627\u0639\u0629.").catch(() => {
  });
  try {
    await run(rawEnv, `DELETE FROM sessions WHERE user_id IN(SELECT id FROM users WHERE tenant_id=?)`, tr.id);
  } catch {
  }
  const order = [...TENANT_TABLES].sort((a, b) => (a === "users" ? 2 : a === "branches" ? 1 : 0) - (b === "users" ? 2 : b === "branches" ? 1 : 0));
  for (let pass = 0; pass < 3; pass++) for (const t of order) {
    try {
      await run(rawEnv, `DELETE FROM ${t} WHERE tenant_id=?`, tr.id);
    } catch {
    }
  }
  try {
    await run(rawEnv, `DELETE FROM license_activations WHERE tenant_id=? OR license_uid=?`, tr.id, tr.license_uid || "");
  } catch {
  }
  try {
    await run(rawEnv, `DELETE FROM licenses WHERE tenant_id=?`, tr.id);
  } catch {
  }
  await run(rawEnv, `DELETE FROM tenants WHERE id=?`, tr.id);
  try {
    await audit(tenantEnv(rawEnv, 1), null, "tenant_purged", "tenants", tr.id, tr.name + " " + tr.slug);
  } catch {
  }
  return true;
}
__name(purgeTenant, "purgeTenant");
async function freeToTrial(env) {
  return [];
  const out = [];
  let rows = [];
  try {
    rows = await all(env, `SELECT * FROM tenants WHERE id>1 AND plan='free' AND status='active' AND expires_at<>'' AND expires_at<?`, todayStr());
  } catch {
    rows = [];
  }
  for (const tr of rows) {
    const newExp = addDays(todayStr(), 13);
    await run(env, `UPDATE tenants SET plan='trial', expires_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`, newExp, tr.id);
    await audit(env, null, "tenant_free_to_trial", "tenants", tr.id, "free -> trial until " + newExp).catch(() => {
    });
    await alertTenantEvent(env, { ...tr, plan: "trial", expires_at: newExp }, "\u{1F381} \u0627\u0646\u062A\u0647\u062A \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u062C\u0627\u0646\u064A\u0629 \u0644\u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u2014 \u0628\u062F\u0623\u062A \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629 (14 \u064A\u0648\u0645) \u0644\u062D\u062F " + newExp + ".").catch(() => {
    });
    out.push({ id: tr.id, name: tr.name, plan: "trial", expires_at: newExp });
  }
  return out;
}
__name(freeToTrial, "freeToTrial");
async function purgeDueTenants(rawEnv) {
  let rows = [];
  try {
    rows = await all(rawEnv, `SELECT * FROM tenants WHERE status='pending_delete' AND delete_scheduled_at IS NOT NULL AND delete_scheduled_at<=?`, (/* @__PURE__ */ new Date()).toISOString());
  } catch {
  }
  for (const tr of rows) await purgeTenant(rawEnv, tr).catch(() => {
  });
  return rows.length;
}
__name(purgeDueTenants, "purgeDueTenants");
function csvOf(rows) {
  if (!rows.length) return "\uFEFF";
  const cols = Object.keys(rows[0]);
  const q = /* @__PURE__ */ __name((v) => '"' + String(v ?? "").replaceAll('"', '""') + '"', "q");
  return "\uFEFF" + cols.map(q).join(",") + "\n" + rows.map((r) => cols.map((c) => q(r[c])).join(",")).join("\n");
}
__name(csvOf, "csvOf");
async function revokedUid(env, uid) {
  try {
    return await one(env, `SELECT * FROM revoked_licenses WHERE license_uid=?`, uid);
  } catch {
    return null;
  }
}
__name(revokedUid, "revokedUid");
async function licenseGate(env) {
  const inst = await installationRow(env);
  const st = licenseState(inst);
  if (st.valid) return null;
  if (!inst) {
    try {
      await one(env, `SELECT id FROM licenses LIMIT 1`);
    } catch {
      return null;
    }
  }
  return err(st.expired ? "\u0627\u0646\u062A\u0647\u062A \u0635\u0644\u0627\u062D\u064A\u0629 \u062A\u0631\u062E\u064A\u0635 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u2014 \u0641\u0639\u0651\u0644 \u0645\u0641\u062A\u0627\u062D \u062A\u0631\u062E\u064A\u0635 \u062C\u062F\u064A\u062F \u0645\u0646 \u0634\u0627\u0634\u0629 \u0627\u0644\u062A\u0641\u0639\u064A\u0644" : "\u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u063A\u064A\u0631 \u0645\u0641\u0639\u0651\u0644 \u2014 \u0623\u062F\u062E\u0644 \u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0639\u0646\u062F \u0623\u0648\u0644 \u062A\u0634\u063A\u064A\u0644", 402);
}
__name(licenseGate, "licenseGate");
async function checkLicenseLimits(env, kind) {
  try {
    const tr = await one(env, `SELECT * FROM tenants WHERE id=?`, env.tenant_id || 1);
    if (tr && tr.id !== 1) {
      if (kind === "branch" && tr.max_branches > 0) {
        const c = await one(env, `SELECT COUNT(*) n FROM branches WHERE active=1`);
        if (c.n >= tr.max_branches) {
          if (tr.plan === "free") return err("\u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u062C\u0627\u0646\u064A\u0629 \u062A\u0634\u0645\u0644 \u0641\u0631\u0639 \u0648\u0627\u062D\u062F \u2014 \u0631\u0642\u0651\u064A \u0627\u0644\u062E\u0637\u0629 \u0644\u0625\u0636\u0627\u0641\u0629 \u0641\u0631\u0648\u0639", 402);
          return err("\u0648\u0635\u0644\u062A \u0644\u062D\u062F \u0627\u0644\u0641\u0631\u0648\u0639 \u0641\u064A \u062A\u0631\u062E\u064A\u0635\u0643 (" + tr.max_branches + ")", 402);
        }
      }
      if (kind === "user" && tr.max_users > 0) {
        const c = await one(env, `SELECT COUNT(*) n FROM users WHERE active=1`);
        if (c.n >= tr.max_users) return err("\u0648\u0635\u0644\u062A \u0644\u062D\u062F \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646 \u0641\u064A \u062A\u0631\u062E\u064A\u0635\u0643 (" + tr.max_users + ")", 402);
      }
      return null;
    }
  } catch {
  }
  const inst = await installationRow(env);
  if (!inst || inst.grandfather) return null;
  if (kind === "branch" && inst.max_branches > 0) {
    const c = await one(env, `SELECT COUNT(*) n FROM branches WHERE active=1`);
    if (c.n >= inst.max_branches) return err("\u0648\u0635\u0644\u062A \u0644\u062D\u062F \u0627\u0644\u0641\u0631\u0648\u0639 \u0641\u064A \u062A\u0631\u062E\u064A\u0635\u0643 (" + inst.max_branches + ") \u2014 \u0631\u0642\u0650\u0651 \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0644\u0625\u0636\u0627\u0641\u0629 \u0641\u0631\u0639", 402);
  }
  if (kind === "user" && inst.max_users > 0) {
    const c = await one(env, `SELECT COUNT(*) n FROM users WHERE active=1`);
    if (c.n >= inst.max_users) return err("\u0648\u0635\u0644\u062A \u0644\u062D\u062F \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646 \u0641\u064A \u062A\u0631\u062E\u064A\u0635\u0643 (" + inst.max_users + ") \u2014 \u0631\u0642\u0650\u0651 \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0644\u0625\u0636\u0627\u0641\u0629 \u0645\u0633\u062A\u062E\u062F\u0645", 402);
  }
  return null;
}
__name(checkLicenseLimits, "checkLicenseLimits");
async function issueTenantRenewal(rawEnv, env, user, tr, b) {
  const plan = String(b.plan || tr.plan || "standard");
  const pk = await getPlan(rawEnv, plan);
  if (pk) {
    const q = planQuote(pk, b.addon_branches, b.addon_devices);
    const expP = pk.days > 0 ? addDays(todayStr(), pk.days - 1) : "";
    const uidP = tr.license_uid || "LIC-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    const payloadP = { v: 1, typ: "cloud", uid: uidP, client: tr.name, place: "", plan: pk.id, exp: expP, max_branches: q.max_branches, max_users: q.max_users, max_devices: q.max_devices, features: [], iat: todayStr(), n: crypto.randomUUID().slice(0, 8) };
    const keyP = await signLicense(rawEnv, payloadP);
    const rowP = await one(rawEnv, `SELECT * FROM licenses WHERE license_uid=?`, uidP).catch(() => null);
    if (rowP) await run(rawEnv, `UPDATE licenses SET client_name=?,plan=?,license_key=?,status='active',expires_at=?,max_branches=?,max_users=?,max_activations=?,tenant_id=?,license_type='cloud',price=?,addon_branches=?,addon_devices=?,addon_amount=?,plan_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, tr.name, pk.id, keyP, expP, q.max_branches, q.max_users, q.max_devices, tr.id, q.total, q.branches, q.devices, q.addons, pk.id, rowP.id);
    else await run(rawEnv, `INSERT INTO licenses(license_uid,client_name,plan,license_key,status,expires_at,max_branches,max_users,max_activations,issued_by,tenant_id,license_type,price,addon_branches,addon_devices,addon_amount,plan_id) VALUES(?,?,?,?,'active',?,?,?,?,?,?,'cloud',?,?,?,?,?)`, uidP, tr.name, pk.id, keyP, expP, q.max_branches, q.max_users, q.max_devices, user.id, tr.id, q.total, q.branches, q.devices, q.addons, pk.id);
    await run(rawEnv, `UPDATE tenants SET status='active',disable_reason='',disabled_at=NULL,disabled_key='',plan=?,license_uid=?,expires_at=?,max_branches=?,max_users=?,max_devices=? WHERE id=?`, pk.id, uidP, expP, q.max_branches, q.max_users, q.max_devices, tr.id);
    await bustTenant(rawEnv, tr.id);
    await audit(env, user, "tenant_renew", "tenants", tr.id, tr.name + " plan=" + pk.id + " price=" + q.total + (expP ? " exp=" + expP : " lifetime")).catch(() => {
    });
    return { license_key: keyP, license_uid: uidP, plan: pk.id, plan_name: pk.name_ar, price: q.total, addons: q.addons, expires_at: expP, max_branches: q.max_branches, max_users: q.max_users, max_devices: q.max_devices };
  }
  let exp = b.expires_at !== void 0 ? String(b.expires_at || "") : tr.expires_at || "";
  if (!exp && plan !== "lifetime") exp = planDefaultExp(plan);
  if (+b.extend_days > 0) {
    exp = tr.expires_at && tr.expires_at >= todayStr() ? addDays(tr.expires_at, +b.extend_days) : addDays(todayStr(), +b.extend_days - 1);
  }
  if (exp && exp < todayStr()) return { error: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0627\u0646\u062A\u0647\u0627\u0621 \u0627\u0644\u062C\u062F\u064A\u062F \u0641\u064A \u0627\u0644\u0645\u0627\u0636\u064A \u2014 \u0627\u062E\u062A\u0631 \u062A\u0627\u0631\u064A\u062E\u064B\u0627 \u0642\u0627\u062F\u0645\u064B\u0627 \u0623\u0648 \u0645\u062F\u0651 \u0627\u0644\u0641\u062A\u0631\u0629" };
  const maxB = b.max_branches !== void 0 && b.max_branches !== "" ? +b.max_branches : tr.max_branches || 0;
  const maxU = b.max_users !== void 0 && b.max_users !== "" ? +b.max_users : tr.max_users || 0;
  const maxD = b.max_devices !== void 0 && b.max_devices !== "" ? +b.max_devices : b.max_activations !== void 0 && b.max_activations !== "" ? +b.max_activations : tr.max_devices === void 0 || tr.max_devices === null ? 5 : +tr.max_devices;
  const uid = tr.license_uid || "LIC-" + crypto.randomUUID().slice(0, 8).toUpperCase();
  const payload = { v: 1, typ: "cloud", uid, client: tr.name, place: "", plan, exp, max_branches: maxB, max_users: maxU, max_devices: maxD, features: [], iat: todayStr(), n: crypto.randomUUID().slice(0, 8) };
  const key = await signLicense(rawEnv, payload);
  const row = await one(rawEnv, `SELECT * FROM licenses WHERE license_uid=?`, uid).catch(() => null);
  if (row) await run(rawEnv, `UPDATE licenses SET client_name=?,plan=?,license_key=?,status='active',expires_at=?,max_branches=?,max_users=?,max_activations=?,tenant_id=?,license_type='cloud',updated_at=CURRENT_TIMESTAMP WHERE id=?`, tr.name, plan, key, exp, maxB, maxU, maxD, tr.id, row.id);
  else await run(rawEnv, `INSERT INTO licenses(license_uid,client_name,plan,license_key,status,expires_at,max_branches,max_users,max_activations,issued_by,tenant_id,license_type) VALUES(?,?,?,?,'active',?,?,?,?,?,?,'cloud')`, uid, tr.name, plan, key, exp, maxB, maxU, maxD, user.id, tr.id);
  const activateNow = b.activate_now === true || b.activate_now === 1 || b.activate_now === "1" || b.activate_now === "on";
  if (activateNow) await run(rawEnv, `UPDATE tenants SET status='active',disable_reason='',disabled_at=NULL,disabled_key='',plan=?,license_uid=?,expires_at=?,max_branches=?,max_users=?,max_devices=? WHERE id=?`, plan, uid, exp, maxB, maxU, maxD, tr.id);
  else if (!tr.license_uid) await run(rawEnv, `UPDATE tenants SET license_uid=? WHERE id=?`, uid, tr.id);
  await bustTenant(env, tr.id);
  await audit(env, user, "tenant_renew", "tenants", tr.id, tr.name + " plan=" + plan + " exp=" + (exp || "lifetime") + (activateNow ? " activate_now" : " key_pending"));
  await alertTenantEvent(rawEnv, tr, "\u{1F511} \u0627\u062A\u0635\u062F\u0631 \u0645\u0641\u062A\u0627\u062D \u062A\u062C\u062F\u064A\u062F \u0644\u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u0628\u062E\u0637\u0629 " + plan + (exp ? " \u0644\u062D\u062F " + exp : " \u062F\u0627\u0626\u0645\u0629") + (activateNow ? " \u0648\u0627\u062A\u0641\u0639\u0651\u0644\u062A \u0641\u0648\u0631\u064B\u0627 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643." : " \u2014 \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0625\u062F\u062E\u0627\u0644 \u0627\u0644\u0639\u0645\u064A\u0644 \u0644\u0644\u0645\u0641\u062A\u0627\u062D.")).catch(() => {
  });
  return { license_key: key, license_uid: uid, plan, expires_at: exp, max_branches: maxB, max_users: maxU, max_devices: maxD, activate_now: activateNow };
}
__name(issueTenantRenewal, "issueTenantRenewal");
var TABLES = {
  products: { min: "pharmacist", fields: ["name", "barcode", "active_ingredient", "category", "form", "manufacturer", "price_box", "price_strip", "strips_per_box", "tablets_per_strip", "price_tablet", "price_unit", "unit_kind", "units_per_box", "min_stock", "requires_rx", "controlled", "active"] },
  suppliers: { min: "manager", fields: ["name", "phone", "email", "address", "bonus_terms", "active"] },
  customers: { min: "cashier", fields: ["name", "phone", "address", "credit_limit", "notes", "active"] },
  insurance_companies: { min: "manager", fields: ["name", "phone", "coverage_percent", "active"] },
  batches: { min: "pharmacist", fields: ["product_id", "supplier_id", "branch_id", "batch_no", "expiry_date", "qty_strips", "cost_strip", "bonus_qty"] },
  chronic_meds: { min: "pharmacist", fields: ["customer_id", "product_id", "dose", "refill_days", "next_refill", "active"] },
  expenses: { min: "manager", fields: ["category", "amount", "method", "note"] }
};
async function dashKey(env, branchId) {
  return "dash:" + (+env.tenant_id || 1) + ":" + (branchId ? String(branchId) : "all");
}
__name(dashKey, "dashKey");
async function bustDash(env, branchId) {
  try {
    await cacheDel(env, await dashKey(env, null));
    if (branchId) await cacheDel(env, await dashKey(env, branchId));
  } catch {
  }
}
__name(bustDash, "bustDash");
async function dashboard(env, branchId = null) {
  const key = await dashKey(env, branchId);
  const cached = await cacheGet(env, key);
  if (cached && cached.today) return cached;
  const _st = await getSettings(env).catch(() => SETTINGS_DEFAULTS);
  const _ed = [30, 60, 90].includes(+_st.expiry_alert_days) ? +_st.expiry_alert_days : 90;
  let dashErr = null;
  const r = await one(env, `SELECT
  (SELECT COUNT(*) FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now')) n,
  -- (بند ٥ v1.3.8) الإجمالي صافي المرتجعات الجزئية: مبيعات اليوم − مرتجعات اليوم.
  -- (بند ١ v1.4.1) المرتجع الكامل بيحوّل حالة الفاتورة لـ'returned' فبتخرج من
  -- مجموع المبيعات أصلاً؛ خصم مرتجعه تاني كان بيخصمه مرتين (34.80 → 22.80).
  -- بنخصم مرتجعات الفواتير اللي لسه محسوبة (partial_return) بس.
  (SELECT ROUND(COALESCE((SELECT SUM(total) FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now')),0)-COALESCE((SELECT SUM(r.total) FROM returns r JOIN sales s2 ON s2.id=r.sale_id WHERE date(r.created_at)=date('now') AND s2.status='partial_return'),0),2)) total,
  -- (بند ٣ v1.4.1) التحصيل صافي مرتجعات نفس الوسيلة (الفاتورة المرتجعة بالكامل خارجة أصلاً).
  (SELECT ROUND(COALESCE((SELECT SUM(paid_cash) FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now')),0)-COALESCE((SELECT SUM(r.total) FROM returns r JOIN sales s2 ON s2.id=r.sale_id WHERE date(r.created_at)=date('now') AND s2.status='partial_return' AND COALESCE(NULLIF(r.refund_method,''),'cash')='cash'),0),2)) cash,
  -- (بند ٣ v1.4.1) التحصيل صافي مرتجعات نفس الوسيلة (الفاتورة المرتجعة بالكامل خارجة أصلاً).
  (SELECT ROUND(COALESCE((SELECT SUM(paid_card) FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now')),0)-COALESCE((SELECT SUM(r.total) FROM returns r JOIN sales s2 ON s2.id=r.sale_id WHERE date(r.created_at)=date('now') AND s2.status='partial_return' AND COALESCE(NULLIF(r.refund_method,''),'cash')='card'),0),2)) card,
  -- (بند ٣ v1.4.1) التحصيل صافي مرتجعات نفس الوسيلة (الفاتورة المرتجعة بالكامل خارجة أصلاً).
  (SELECT ROUND(COALESCE((SELECT SUM(paid_wallet) FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now')),0)-COALESCE((SELECT SUM(r.total) FROM returns r JOIN sales s2 ON s2.id=r.sale_id WHERE date(r.created_at)=date('now') AND s2.status='partial_return' AND COALESCE(NULLIF(r.refund_method,''),'cash')='wallet'),0),2)) wallet,
  -- (بند ٣ v1.4.1) التحصيل صافي مرتجعات نفس الوسيلة (الفاتورة المرتجعة بالكامل خارجة أصلاً).
  (SELECT ROUND(COALESCE((SELECT SUM(paid_credit) FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now')),0)-COALESCE((SELECT SUM(r.total) FROM returns r JOIN sales s2 ON s2.id=r.sale_id WHERE date(r.created_at)=date('now') AND s2.status='partial_return' AND COALESCE(NULLIF(r.refund_method,''),'cash')='credit'),0),2)) credit,
  (SELECT ROUND(COALESCE(SUM(paid_insurance),0),2) FROM sales WHERE status IN('completed','partial_return') AND date(created_at)=date('now')) insurance,
  (SELECT ROUND(COALESCE(SUM((COALESCE(NULLIF(si.price_after,0),si.unit_price)-si.cost_strip)*(si.qty_strips-si.returned_qty)),0),2) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE date(s.created_at)=date('now') AND s.status IN('completed','partial_return')) p,
  (SELECT COUNT(*) FROM batches WHERE qty_strips>0) batches,
  (SELECT COALESCE(SUM(qty_strips*cost_strip),0) FROM batches WHERE qty_strips>0) stock_value,
  (SELECT COUNT(*) FROM batches WHERE qty_strips>0 AND expiry_date<=date('now','+'||?||' days')) expiry,
  -- (بند ٤ v1.4.2) النواقص كانت بتعد التشغيلات المنتهية كأنها مخزون، فالصنف
  -- يطلع «مش ناقص» في اللوحة وناقص في التبويب أو العكس. بقت زي حساب التطبيق:
  -- التشغيلات السارية بس (تاريخ الانتهاء النهاردة أو بعده).
  (SELECT COUNT(*) FROM products pp WHERE pp.active=1 AND COALESCE(NULLIF(pp.min_stock,''),0)>0 AND (COALESCE((SELECT SUM(b.qty_strips) FROM batches b WHERE b.product_id=pp.id AND b.expiry_date>=date('now')),0)/MAX(1,COALESCE(NULLIF(pp.strips_per_box,0),1)))<=COALESCE(NULLIF(pp.min_stock,''),0)) low,
  (SELECT COUNT(*) FROM chronic_meds WHERE active=1 AND next_refill<=date('now','+7 days')) chronic,
  (SELECT COUNT(*) FROM claims WHERE status='pending') claims`, _ed).catch((e) => {
    dashErr = e;
    return null;
  });
  // (بند ٢ v1.3.9) أي خطأ في استعلام اللوحة كان بيرجع أصفار صامتة والخطأ
  // بيتبلع في `.catch`. بقى بيتسجل في اللوج + في الـaudit، والرد بيقول
  // `degraded: true` بدل ما يوهم إن الأرقام صفر.
  if (!r) {
    await audit(env, { id: 0, role: 'system', name: 'dashboard' }, 'dashboard_query_failed', 'sales', 0, 'لوحة المؤشرات رجعت أصفار بسبب خطأ في الاستعلام').catch(() => {});
    console.error('dashboard query failed: ' + String(dashErr && dashErr.message || 'no rows'));
    return { today: { n: 0, total: 0, cash: 0, card: 0, wallet: 0, credit: 0, insurance: 0 }, profit: 0, stock: { batches: 0, value: 0 }, alerts: { expiry: 0, low: 0, chronic: 0, claims: 0 }, week: [], degraded: true, error: String(dashErr && dashErr.message || 'dashboard_query_failed') };
  }
  // (بند ٥ v1.3.8) كل يوم في السلسلة صافي المرتجعات كمان.
  // (بند ٢ v1.4.1) السلسلة كانت بترجع فاضية دايمًا: الاستعلام كان بيعمل
  // GROUP BY date(created_at) والعمود ده مش موجود في الـsubquery (الاسم `d`)،
  // فـSQLite كان بيرمي خطأ والـcatch بيحوّله لـ[] من غير لوج ولا degraded.
  // (بند ١ v1.4.1) والمرتجعات بتتخصم للفواتير اللي لسه محسوبة بس.
  let weekErr = null;
  const week = await all(env, `SELECT d,ROUND(SUM(t),2) total,SUM(n) n FROM (SELECT date(created_at) d,total t,1 n FROM sales WHERE status IN('completed','partial_return') AND created_at>=date('now','-6 days') UNION ALL SELECT date(r.created_at) d,-r.total t,0 n FROM returns r JOIN sales s2 ON s2.id=r.sale_id WHERE r.created_at>=date('now','-6 days') AND s2.status='partial_return') GROUP BY d ORDER BY d`).catch((e) => { weekErr = e; return []; });
  // (بند ١١) تعريف الربح الواحد: ربح البيع = (سعر البند بعد خصم السطر − التكلفة)
  // × الكمية الصافية بعد المرتجعات، للفواتير المكتملة/المرتجع الجزئي. نفس
  // التعبير بالحرف مستخدم في تقرير الأرباح وفي تفاصيل الأصناف، فالأرقام بتتطابق.
  const out = { today: { n: r.n, total: r.total, cash: r.cash, card: r.card, wallet: r.wallet, credit: r.credit, insurance: r.insurance }, profit: r.p, profit_basis: "sales_after_line_discounts", profit_note: PROFIT_NOTE, stock: { batches: r.batches, value: r.stock_value }, alerts: { expiry: r.expiry, low: r.low, chronic: r.chronic, claims: r.claims }, week };
  // (بند ٢ v1.4.1) خطأ الأسبوع يظهر زي خطأ اللوحة: degraded + لوج + سبب.
  if (weekErr) {
    out.degraded = true;
    out.week_error = String(weekErr && weekErr.message || 'week_query_failed');
    try { console.error('dashboard week query failed: ' + out.week_error); } catch (e) {}
    await audit(env, { id: 0, role: 'system', name: 'dashboard' }, 'dashboard_week_failed', 'sales', 0, out.week_error).catch(() => {});
  }
  await cachePut(env, key, out, 45);
  return out;
}
__name(dashboard, "dashboard");
async function offersDiscount(env, lines) {
  const offers = await all(env, `SELECT * FROM offers WHERE active=1 AND discount_percent>0 AND (starts_at='' OR starts_at<=date('now')) AND (ends_at='' OR ends_at>=date('now'))`);
  let total = 0;
  for (const l of lines) {
    let best = 0;
    for (const o of offers) {
      if (o.product_id && +o.product_id === +l.p.id || o.category && l.p.category && o.category === l.p.category) best = Math.max(best, num(o.discount_percent));
    }
    total += (l.qtyUnits !== void 0 ? l.qtyUnits : l.qty) * l.price * best / 100;
  }
  return Math.round(total * 100) / 100;
}
__name(offersDiscount, "offersDiscount");
async function offlineCashier(env, user, b) {
  const em = String(b?.offline_cashier_email || "").toLowerCase();
  if (!em || em === String(user.email || "").toLowerCase()) return user;
  const u = await one(env, `SELECT id,name,email,role,branch_id FROM users WHERE lower(email)=? AND active=1`, em);
  return u || user;
}
__name(offlineCashier, "offlineCashier");
async function checkout(env, user, b, held = false) {
  user = await offlineCashier(env, user, b);
  if (b.client_uuid) {
    const ex = await one(env, `SELECT * FROM sales WHERE client_uuid=?`, b.client_uuid);
    if (ex) return json2({ ok: true, id: ex.id, code: ex.code, total: ex.total, subtotal: ex.subtotal, discount: ex.discount, branch_id: ex.branch_id, duplicate: true });
  }
  const branchId = await allowedBranch(env, user, b.branch_id);
  if (!branchId) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629 \u0644\u0647\u0630\u0627 \u0627\u0644\u0641\u0631\u0639", 403);
  if (!b.items?.length) return err("\u0627\u0644\u0633\u0644\u0629 \u0641\u0627\u0631\u063A\u0629");
  const st = await getSettings(env);
  const shift = await one(env, `SELECT * FROM shifts WHERE user_id=? AND status='open' AND (branch_id=? OR branch_id IS NULL) ORDER BY id DESC`, user.id, branchId);
  let subtotal = 0;
  const lines = [];
  for (const it of b.items) {
    const p = await one(env, `SELECT * FROM products WHERE id=? AND active=1`, it.product_id);
    if (!p) return err("\u0635\u0646\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F");
    const unit = String(it.unit || "strip").toLowerCase();
    const spb = num(p.strips_per_box) || 1, tps = num(p.tablets_per_strip) || num(st.default_tablets_per_strip) || 10, upb = num(p.units_per_box) || 0, kind = String(p.unit_kind || "").toLowerCase();
    const bp = await one(env, `SELECT * FROM branch_prices WHERE branch_id=? AND product_id=?`, branchId, p.id);
    const baseStrip = num(bp?.price_strip ?? p.price_strip), baseBox = num(bp?.price_box ?? p.price_box) || Math.round(baseStrip * spb * 100) / 100;
    let factor = 1, defPrice = baseStrip, unitLabel = "strip";
    if (["box", "\u0639\u0644\u0628\u0629", "\u0639\u0644\u0628\u0647"].includes(unit)) {
      if (String(st.sell_by_box) === "0") return err("\u0627\u0644\u0628\u064A\u0639 \u0628\u0627\u0644\u0639\u0644\u0628\u0629 \u0645\u062A\u0648\u0642\u0641 \u0641\u064A \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A", 403);
      factor = spb;
      defPrice = baseBox;
      unitLabel = "box";
    } else if (["unit", "tablet", "capsule", "vial", "ampoule", "bottle", "\u0642\u0631\u0635", "\u0648\u062D\u062F\u0629", "\u0648\u062D\u062F\u0647", "\u0641\u064A\u0627\u0644", "\u0623\u0645\u0628\u0648\u0644", "\u0627\u0645\u0628\u0648\u0644", "\u0632\u062C\u0627\u062C\u0629", "\u0632\u062C\u0627\u062C\u0647"].includes(unit)) {
      if (String(st.sell_by_tablet) === "0") return err("\u0627\u0644\u0628\u064A\u0639 \u0628\u0627\u0644\u0648\u062D\u062F\u0629 \u0645\u062A\u0648\u0642\u0641 \u0641\u064A \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A", 403);
      if (["tablet", "capsule", "\u0642\u0631\u0635", "\u0643\u0628\u0633\u0648\u0644\u0629", "\u0643\u0628\u0633\u0648\u0644\u0647"].includes(kind)) {
        factor = 1 / tps;
        defPrice = num(p.price_unit) || num(p.price_tablet) || Math.round(baseStrip / tps * 100) / 100;
        unitLabel = "tablet";
      } else {
        factor = upb > 0 ? 1 / upb : 1;
        defPrice = num(p.price_unit) || Math.round(baseBox / Math.max(1, upb || 1) * 100) / 100;
        unitLabel = kind || "unit";
      }
    } else if (["strip", "\u0634\u0631\u064A\u0637"].includes(unit)) {
      if (String(st.sell_by_strip) === "0") return err("\u0627\u0644\u0628\u064A\u0639 \u0628\u0627\u0644\u0634\u0631\u064A\u0637 \u0645\u062A\u0648\u0642\u0641 \u0641\u064A \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A", 403);
    } else return err("\u0648\u062D\u062F\u0629 \u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641\u0629: " + unit);
    const qtyUnits = numIn(it.qty_units !== void 0 && it.qty_units !== null && String(it.qty_units).trim() !== "" ? it.qty_units : it.qty_strips, "\u0627\u0644\u0643\u0645\u064A\u0629", { min: 1e-4 });
    const qty = Math.round(qtyUnits * factor * 1e4) / 1e4;
    const price = it.unit_price !== void 0 && it.unit_price !== null && String(it.unit_price).trim() !== "" ? numIn(it.unit_price, "\u0633\u0639\u0631 \u0627\u0644\u0628\u064A\u0639", { min: 0 }) : defPrice;
    if (Math.abs(price - defPrice) > 1e-3) {
      // (ميزة ٦) تعديل السعر نفسه محتاج دور — مش بس نسبة.
      const minPriceRole = ["cashier", "pharmacist", "manager", "owner"].includes(st.price_change_min_role) ? st.price_change_min_role : "manager";
      if (!can(user, minPriceRole)) {
        return err("\u062a\u0639\u062f\u064a\u0644 \u0633\u0639\u0631 \u0627\u0644\u0628\u0646\u062f \u0645\u062d\u062a\u0627\u062c \u062f\u0648\u0631 " + minPriceRole + " \u0623\u0648 \u0623\u0639\u0644\u0649 \u062d\u0633\u0628 \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a", 403, { code: "price_change_forbidden" });
      }
      const dev = defPrice ? Math.abs(price - defPrice) / defPrice * 100 : 100;
      const lim = roleLimit(st, "price_change_max_percent", user.role);
      if (lim !== null && dev > lim && !can(user, "manager")) {
        const ap = st.price_change_approval_required === "1" ? await verifyApproval(env, b.approval_pin) : null;
        if (!ap) return err("\u062A\u0639\u062F\u064A\u0644 \u0627\u0644\u0633\u0639\u0631 " + dev.toFixed(1) + "% \u064A\u062A\u062C\u0627\u0648\u0632 \u062D\u062F \u062F\u0648\u0631\u0643 (" + lim + "%) \u2014 \u064A\u062D\u062A\u0627\u062C \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u062F\u064A\u0631", 403);
      }
    }
    subtotal += qtyUnits * price;
    lines.push({ p, qty, price, unit: unitLabel, qtyUnits, factor });
  }
  let couponDisc = 0;
  let couponIgnored = "";
  if (b.coupon_code && !held) {
    // (بند ١ v1.2.8) الكود ده كان بيعيد كتابة فحص الكوبون وبينادي
    // `couponDate` اللي معرّفة في نطاق تاني — فكل بيع بكوبون كان بيرمي
    // ReferenceError ويرجع 500 والبيع ما يتمّش. دلوقتي بنستخدم نفس
    // `couponCalc` بتاعة المعاينة: نفس قواعد التاريخ ونفس الرسائل العربية.
    const cq = await couponCheck(env, b.coupon_code, subtotal);
    // (بند ٧ v1.3.3) كوبون غير صالح كان بيرجّع 400 فيوقف البيع كله. الصح:
    // البيع يتم بالكامل من غير الكوبون، والرد يقول للمستخدم إن الكوبون اتجاهل
    // وليه — الكوبون مش سبب كافٍ لضياع فاتورة.
    if (cq.error) couponIgnored = cq.error;
    else couponDisc = cq.disc || 0;
  }
  let loyaltyDisc = 0, loyaltyUsed = 0;
  if (b.loyalty_points && b.customer_id && !held) {
    const cu = await one(env, `SELECT * FROM customers WHERE id=?`, b.customer_id);
    loyaltyUsed = Math.min(Math.floor(numIn(b.loyalty_points, "\u0646\u0642\u0627\u0637 \u0627\u0644\u0648\u0644\u0627\u0621", { min: 0 })), cu?.loyalty_points || 0);
    loyaltyDisc = loyaltyUsed * 0.5;
  }
  const offerDisc = held ? 0 : await offersDiscount(env, lines);
  const manualDisc = numIn(b.discount, "\u0627\u0644\u062E\u0635\u0645", { min: 0, def: 0 });
  const discLim = roleLimit(st, "max_discount_percent", user.role);
  if (!held && manualDisc > 0 && discLim !== null && subtotal > 0 && manualDisc / subtotal * 100 > discLim && !can(user, "manager")) {
    const ap = st.discount_approval_required === "1" ? await verifyApproval(env, b.approval_pin) : null;
    if (!ap) return err("\u0627\u0644\u062E\u0635\u0645 \u0627\u0644\u064A\u062F\u0648\u064A \u064A\u062A\u062C\u0627\u0648\u0632 \u062D\u062F \u062F\u0648\u0631\u0643 (" + discLim + "% \u0645\u0646 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629) \u2014 \u0642\u0644\u0651\u0644 \u0627\u0644\u062E\u0635\u0645 \u0623\u0648 \u0623\u062F\u062E\u0644 \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u062F\u064A\u0631", 403);
  }
  let offerA = offerDisc, manualA = manualDisc, couponA = couponDisc, loyaltyA = loyaltyDisc;
  const rawDisc = offerA + manualA + couponA + loyaltyA;
  // خصم أكبر من الإجمالي: بنرفضه برسالة واضحة. قبل كده كان بيتقلّص بصمت
  // لصفر، فالكاشير يشوف «خصم ٩٩٩» والفاتورة تتسجل بخصم ١٠ من غير ما يعرف.
  if (rawDisc > subtotal + 4e-3 && rawDisc > 0) {
    const sub = Math.round(subtotal * 100) / 100;
    const want = Math.round(rawDisc * 100) / 100;
    return errX("\u0627\u0644\u062e\u0635\u0645 (" + want + " \u062c) \u0623\u0643\u0628\u0631 \u0645\u0646 \u0625\u062c\u0645\u0627\u0644\u064a \u0627\u0644\u0641\u0627\u062a\u0648\u0631\u0629 (" + sub + " \u062c) \u2014 \u0642\u0644\u0651\u0644 \u0627\u0644\u062e\u0635\u0645 \u0623\u0648 \u0631\u0627\u062c\u0639 \u0627\u0644\u0623\u0635\u0646\u0627\u0641", 400, { code: "discount_over_total", subtotal: sub, discount: want });
  }
  const r2 = /* @__PURE__ */ __name((x) => Math.round(x * 100) / 100, "r2");
  offerA = r2(offerA);
  manualA = r2(manualA);
  couponA = r2(couponA);
  loyaltyA = r2(loyaltyA);
  const discount = r2(offerA + manualA + couponA + loyaltyA);
  const discPct = subtotal > 0 ? Math.round(discount / subtotal * 1e4) / 100 : 0;
  const taxRate = Math.max(0, num(st.tax_rate));
  let taxAmount = 0, preTotal = subtotal - discount;
  if (taxRate > 0) taxAmount = st.tax_included === "1" ? preTotal * taxRate / (100 + taxRate) : preTotal * taxRate / 100;
  taxAmount = Math.round(taxAmount * 100) / 100;
  let total = st.tax_included === "1" ? preTotal : preTotal + taxAmount;
  const roundedTotal = roundTo(total, num(st.price_rounding));
  const roundingAmount = Math.round((roundedTotal - total) * 100) / 100;
  total = Math.round(roundedTotal * 100) / 100;
  const pay = { cash: numIn(b.paid_cash, "\u0627\u0644\u0645\u062F\u0641\u0648\u0639 \u0646\u0642\u062F\u064A", { min: 0, def: 0 }), card: numIn(b.paid_card, "\u0627\u0644\u0645\u062F\u0641\u0648\u0639 \u0643\u0627\u0631\u062A", { min: 0, def: 0 }), wallet: numIn(b.paid_wallet, "\u0627\u0644\u0645\u062F\u0641\u0648\u0639 \u0645\u062D\u0641\u0638\u0629", { min: 0, def: 0 }), credit: numIn(b.paid_credit, "\u0627\u0644\u0645\u062F\u0641\u0648\u0639 \u0622\u062C\u0644", { min: 0, def: 0 }), insurance: numIn(b.paid_insurance, "\u0627\u0644\u0645\u062F\u0641\u0648\u0639 \u062A\u0623\u0645\u064A\u0646", { min: 0, def: 0 }) };
  let changeGiven = 0;
  let creditOverride = null;
  if (!held) {
    const paid = r2(Object.values(pay).reduce((a, x) => a + x, 0));
    if (paid < total - 0.01) return err(`\u0627\u0644\u0645\u0628\u0644\u063A \u0627\u0644\u0645\u062F\u0641\u0648\u0639 \u0623\u0642\u0644 \u0645\u0646 \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u2014 \u0627\u0644\u0645\u0637\u0644\u0648\u0628 ${total} \u0648\u0627\u0644\u0645\u062F\u0641\u0648\u0639 ${paid}`);
    changeGiven = r2(Math.max(0, paid - total));
    let chLeft = changeGiven;
    if (chLeft > 0) {
      for (const k of ["cash", "card", "wallet"]) {
        if (chLeft <= 0) break;
        const take = Math.min(pay[k], chLeft);
        pay[k] = r2(pay[k] - take);
        chLeft = r2(chLeft - take);
      }
    }
    if (chLeft > 0) pay.credit = r2(pay.credit - chLeft);
    if (pay.credit > 0) {
      if (!b.customer_id) return err("\u0627\u0644\u0622\u062C\u0644 \u064A\u062D\u062A\u0627\u062C \u0639\u0645\u064A\u0644");
      const c2 = await one(env, `SELECT * FROM customers WHERE id=?`, b.customer_id);
      const cLimit = num(c2.credit_limit), cBal = num(c2.balance), over = r2c(cBal + pay.credit - cLimit);
      if (over > 4e-3) {
        const wantsOverride = !!(b.credit_override || b.override_credit_limit);
        let approver = null;
        if (wantsOverride) approver = await verifyApprover(env, b.approval_pin || b.manager_pin, b.approval_password || b.manager_password);
        if (!approver) return errX(
          "\u062A\u062C\u0627\u0648\u0632 \u0627\u0644\u062D\u062F \u0627\u0644\u0627\u0626\u062A\u0645\u0627\u0646\u064A \u0644\u0644\u0639\u0645\u064A\u0644" + (wantsOverride ? " \u2014 \u0645\u0648\u0627\u0641\u0642\u0629 \u0627\u0644\u0645\u062F\u064A\u0631 \u0645\u0637\u0644\u0648\u0628\u0629: \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0623\u0648 \u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u0627\u0644\u0645\u062F\u064A\u0631/\u0627\u0644\u0645\u0627\u0644\u0643" : ""),
          wantsOverride ? 403 : 400,
          {
            code: wantsOverride ? "credit_override_invalid" : "credit_limit_exceeded",
            customer: { id: c2.id, name: c2.name, phone: c2.phone || "", balance: r2c(cBal), credit_limit: r2c(cLimit) },
            requested_credit: r2c(pay.credit),
            available: r2c(Math.max(0, cLimit - cBal)),
            over,
            can_override: true
          }
        );
        creditOverride = { approver, customer: c2, limit: cLimit, balanceBefore: cBal, credit: r2c(pay.credit) };
      }
    }
    if (pay.insurance > 0 && !b.insurance_company_id) return err("\u0627\u062E\u062A\u0631 \u0634\u0631\u0643\u0629 \u0627\u0644\u062A\u0623\u0645\u064A\u0646");
  }
  const alloc = [];
  for (const l of lines) {
    let need = l.qty;
    const bs = await all(env, `SELECT * FROM batches WHERE product_id=? AND qty_strips>0 AND expiry_date>=date('now') AND (branch_id=? OR branch_id IS NULL) ORDER BY ${st.fefo_required === "1" ? "expiry_date ASC,id ASC" : "received_at ASC,id ASC"}`, l.p.id, branchId);
    for (const bt of bs) {
      if (need <= 0) break;
      const take = Math.min(need, bt.qty_strips);
      alloc.push({ line: l, batch: bt, qty: take });
      need -= take;
    }
    if (need > 1e-4 && !held && st.allow_zero_stock_sale !== "1") {
      const uLbl = l.unit === "box" ? "\u0639\u0644\u0628\u0629" : l.unit === "tablet" ? "\u0642\u0631\u0635" : "\u0634\u0631\u064A\u0637";
      const availStrips = Math.max(0, Math.round((l.qty - need) * 1e3) / 1e3);
      const availUnits = Math.round(availStrips / (l.factor || 1) * 1e3) / 1e3;
      let others = [];
      try {
        others = await all(env, `SELECT COALESCE(b.branch_id,0) branch_id,COALESCE(br.name,'\u0641\u0631\u0639') branch_name,ROUND(SUM(b.qty_strips),3) qty FROM batches b LEFT JOIN branches br ON br.id=b.branch_id WHERE b.product_id=? AND b.expiry_date>=date('now') AND b.qty_strips>0 AND COALESCE(b.branch_id,0)<>? GROUP BY b.branch_id HAVING qty>0`, l.p.id, branchId);
      } catch (e) {
      }
      const spbL = +(l.p.strips_per_box || 1);
      const otherTxt = others.length ? " \u2014 \u0645\u062A\u0648\u0641\u0631 \u0641\u064A " + others.slice(0, 3).map((o) => `${o.branch_name} \u0628\u0643\u0645\u064A\u0629 ${Math.round(o.qty / spbL * 1e3) / 1e3} \u0639\u0644\u0628\u0629 (${o.qty} \u0634\u0631\u064A\u0637)`).join(" \xB7 ") : "";
      return errX(`\u0645\u062E\u0632\u0648\u0646 \u063A\u064A\u0631 \u0643\u0627\u0641\u064D: ${l.p.name} \u2014 \u0627\u0644\u0645\u062A\u0627\u062D \u0641\u064A \u0627\u0644\u0641\u0631\u0639 ${Math.round(availStrips / +(l.p.strips_per_box || 1) * 1e3) / 1e3} \u0639\u0644\u0628\u0629 (${availStrips} \u0634\u0631\u064A\u0637) \u0648\u0627\u0644\u0645\u0637\u0644\u0648\u0628 ${l.qtyUnits} ${uLbl}` + otherTxt, 400, { code: "insufficient_stock", product_id: l.p.id, product_name: l.p.name, available_strips: availStrips, requested_strips: Math.round(l.qty * 1e3) / 1e3, unit: l.unit, available_units: availUnits, requested_units: l.qtyUnits, other_branches: others.map((o) => ({ branch_id: +o.branch_id, branch_name: o.branch_name, qty: +o.qty })) });
    }
    if (need > 1e-4) alloc.push({ line: l, batch: null, qty: need });
  }
  const tid = +env.tenant_id || 1;
  let c;
  if (held) c = code("HOLD", tid);
  else {
    const pad = Math.min(10, Math.max(1, parseInt(st.invoice_number_padding) || 6));
    const trc = await tenantCodeOf(env, tid);
    let prefix = String(trc && trc.code || "").trim().toUpperCase();
    if (!prefix) prefix = String(trc && trc.slug || "").replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 4) || String(st.invoice_prefix || "INV").trim() || "INV";
    let nx = Math.max(1, parseInt(st.next_invoice_number) || 1);
    const rawDb = env.rawDB || env.DB;
    c = prefix + "-" + String(nx).padStart(pad, "0");
    for (let i = 0; i < 60; i++) {
      const dup = await rawDb.prepare(`SELECT id FROM sales WHERE code=?`).bind(c).first();
      if (!dup) break;
      nx++;
      c = prefix + "-" + String(nx).padStart(pad, "0");
    }
    // (بند ٨ v1.2.5) العدّاد ماكانش بيتحفظ: «رقم الفاتورة التالي» يفضل 1
    // بعد كل الفواتير. بنكتب الصف بـtenant_id صريح مع الـUPSERT.
    await run(env, `INSERT INTO settings(tenant_id,key,value) VALUES(1,'next_invoice_number',?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value`, String(nx + 1)).catch(async () => {
      await run(env, `UPDATE settings SET value=? WHERE key='next_invoice_number'`, String(nx + 1)).catch(() => null);
    });
  }
  const earned = !held && b.customer_id ? Math.floor(total / 10) : 0;
  const extraCols = held ? "" : ",coupon_code,loyalty_points_earned,tax_amount,tax_rate,rounding_amount";
  const extraPh = held ? "" : ",?,?,?,?,?";
  // (بند ٨ب v1.3.4) الكوبون اللي اتجاهل مايتخزنش كوده على الفاتورة: كان بيتخزن
  // كود غلط بخصم صفر، فيبان كأنه كوبون مطبّق في التقارير.
  const storedCoupon = couponDisc > 0 ? (b.coupon_code || "") : "";
  const extraVals = held ? [] : [storedCoupon, earned, taxAmount, taxRate, roundingAmount];
  const r = await run(
    env,
    `INSERT INTO sales(code,customer_id,cashier_id,shift_id,status,held_name,subtotal,discount,total,paid_cash,paid_card,paid_wallet,paid_credit,paid_insurance,insurance_company_id,branch_id,client_uuid,offer_discount,manual_discount,coupon_discount,loyalty_discount,discount_percent${extraCols}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?${extraPh})`,
    c,
    b.customer_id || null,
    user.id,
    shift?.id || null,
    held ? "held" : "completed",
    b.held_name || "",
    subtotal,
    discount,
    total,
    pay.cash,
    pay.card,
    pay.wallet,
    pay.credit,
    pay.insurance,
    b.insurance_company_id || null,
    branchId,
    b.client_uuid || "",
    offerA,
    manualA,
    couponA,
    held ? loyaltyA : loyaltyDisc,
    discPct,
    ...extraVals
  );
  const saleId = r.meta.last_row_id;
  for (const a of alloc) {
    const lineRate = subtotal > 0 ? discount / subtotal : 0;
    const unitPriceRaw = a.line.price / Math.max(1e-9, a.line.factor ?? 1);
    const stripPrice = Math.round(unitPriceRaw * 1e4) / 1e4;
    const gross = r2(a.qty * unitPriceRaw);
    const itemDisc = r2(gross * lineRate);
    await run(
      env,
      `INSERT INTO sale_items(sale_id,product_id,batch_id,qty_strips,unit_price,cost_strip,price_before,discount_amount,discount_percent,price_after,offer_share,manual_share,coupon_share,loyalty_share,unit,qty_units,unit_factor) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      saleId,
      a.line.p.id,
      a.batch?.id || null,
      a.qty,
      stripPrice,
      a.batch?.cost_strip || 0,
      stripPrice,
      itemDisc,
      Math.round(lineRate * 1e4) / 100,
      r2(stripPrice * (1 - lineRate)),
      subtotal > 0 ? r2(gross * (offerA / subtotal)) : 0,
      subtotal > 0 ? r2(gross * (manualA / subtotal)) : 0,
      subtotal > 0 ? r2(gross * (couponA / subtotal)) : 0,
      subtotal > 0 ? r2(gross * (loyaltyA / subtotal)) : 0,
      a.line.unit || "strip",
      a.line.qtyUnits ?? a.qty,
      a.line.factor ?? 1
    );
    if (!held && a.batch) {
      await run(env, `UPDATE batches SET qty_strips=qty_strips-? WHERE id=?`, a.qty, a.batch.id);
      await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by,branch_id) VALUES(?,?,'sale',?,?,?,?)`, a.line.p.id, a.batch.id, -a.qty, c, user.id, branchId);
    }
  }
  if (!held) {
    if (pay.credit > 0) await run(env, `UPDATE customers SET balance=balance+? WHERE id=?`, pay.credit, b.customer_id);
    if (pay.insurance > 0) await run(env, `INSERT INTO claims(company_id,sale_id,amount,reference) VALUES(?,?,?,?)`, b.insurance_company_id, saleId, pay.insurance, c);
    // (بند ٨ v1.3.6) العمود ممكن يكون NULL — NULL+1 بيفضل NULL فالكوبون
    // يبان «استخدام 0» بعد البيع.
    if (b.coupon_code && couponDisc > 0) await run(env, `UPDATE coupons SET used_count=COALESCE(used_count,0)+1 WHERE upper(code)=upper(?)`, b.coupon_code);
    if (creditOverride) {
      const cAfter = await one(env, `SELECT balance FROM customers WHERE id=?`, creditOverride.customer.id).catch(() => null);
      await run(
        env,
        `INSERT INTO credit_overrides(sale_id,customer_id,approved_by,approved_by_name,credit_limit,balance_before,credit_amount,balance_after,note) VALUES(?,?,?,?,?,?,?,?,?)`,
        saleId,
        creditOverride.customer.id,
        creditOverride.approver.id,
        String(creditOverride.approver.name || ""),
        creditOverride.limit,
        creditOverride.balanceBefore,
        creditOverride.credit,
        num(cAfter?.balance),
        "\u062A\u062C\u0627\u0648\u0632 \u0627\u0644\u062D\u062F \u0627\u0644\u0627\u0626\u062A\u0645\u0627\u0646\u064A \u0628\u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u062F\u064A\u0631"
      ).catch(() => null);
      await audit(env, user, "credit_override", "sales", saleId, "limit " + creditOverride.limit + " \xB7 balance " + creditOverride.balanceBefore + " + " + creditOverride.credit + " \u2192 " + num(cAfter?.balance) + " \xB7 approved by " + String(creditOverride.approver.name || creditOverride.approver.id)).catch(() => null);
    }
    if (b.customer_id) {
      if (loyaltyUsed > 0) {
        await run(env, `UPDATE customers SET loyalty_points=loyalty_points-? WHERE id=?`, loyaltyUsed, b.customer_id);
        await run(env, `INSERT INTO loyalty_tx(customer_id,points,type,note) VALUES(?,?,'redeem',?)`, b.customer_id, -loyaltyUsed, c);
      }
      if (earned > 0) {
        await run(env, `UPDATE customers SET loyalty_points=loyalty_points+? WHERE id=?`, earned, b.customer_id);
        await run(env, `INSERT INTO loyalty_tx(customer_id,points,type,note) VALUES(?,?,'earn',?)`, b.customer_id, earned, c);
      }
    }
  }
  if (!held) {
    const cogs = alloc.reduce((a, x) => a + x.qty * (x.batch?.cost_strip || 0), 0);
    await run(env, `INSERT OR IGNORE INTO accounts(code,name,type) VALUES('2030','\u0636\u0631\u064A\u0628\u0629 \u0645\u0633\u062A\u062D\u0642\u0629','liability')`).catch(() => {
    });
    await safeJournal(env, user, "sale", c, "\u0641\u0627\u062A\u0648\u0631\u0629 \u0628\u064A\u0639 " + c, [["1010", pay.cash, 0], ["1020", pay.card + pay.wallet, 0], ["1040", pay.credit, 0], ["1050", pay.insurance, 0], ["5040", discount, 0], ["4010", 0, subtotal - (st.tax_included === "1" ? taxAmount : 0)], ["2030", 0, taxAmount], ["5010", cogs, 0], ["1030", 0, cogs], ...roundingAmount > 0 ? [["4020", 0, roundingAmount]] : roundingAmount < 0 ? [["4020", -roundingAmount, 0]] : []], branchId);
    for (const a of alloc) {
      if (a.line.p.controlled) {
        const bal = await one(env, `SELECT COALESCE(SUM(qty_strips),0) q FROM batches WHERE product_id=? AND (branch_id=? OR branch_id IS NULL)`, a.line.p.id, branchId);
        await run(env, `INSERT INTO controlled_register(product_id,batch_id,branch_id,type,qty_strips,balance_after,patient_name,doctor_name,rx_no,sale_id,created_by) VALUES(?,?,?,'dispense',?,?,?,?,?,?,?)`, a.line.p.id, a.batch?.id || null, branchId, -a.qty, bal.q, b.patient_name || "", b.doctor_name || "", b.rx_no || "", saleId, user.id);
      }
    }
    await audit(env, user, "sale", "sales", saleId, c + " " + total);
    await bustDash(env, branchId);
  }
  return json2({ ok: true, id: saleId, code: c, total, subtotal, discount, tax_amount: taxAmount, tax_rate: taxRate, rounding_amount: roundingAmount, offer_discount: offerDisc, coupon_ignored: couponIgnored, credit_override: !!creditOverride, approved_by: creditOverride ? { id: creditOverride.approver.id, name: creditOverride.approver.name } : null, branch_id: branchId, paid: r2(pay.cash + pay.card + pay.wallet + pay.credit + pay.insurance), change: changeGiven, paid_cash: pay.cash, paid_card: pay.card, paid_wallet: pay.wallet, paid_credit: pay.credit, paid_insurance: pay.insurance });
}
__name(checkout, "checkout");
async function returnsList(env, user, url) {
  const from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "", sid = url.searchParams.get("sale_id") || "", cid = url.searchParams.get("cashier_id") || "";
  const cond = ["1=1"], pr = [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
    cond.push("date(r.created_at,'+2 hours')>=?");
    pr.push(from);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    cond.push("date(r.created_at,'+2 hours')<=?");
    pr.push(to);
  }
  if (sid && +sid) {
    cond.push("r.sale_id=?");
    pr.push(+sid);
  }
  if (cid && +cid) {
    cond.push("s.cashier_id=?");
    pr.push(+cid);
  }
  if (user.role === "cashier") {
    cond.push("s.cashier_id=?");
    pr.push(user.id);
  }
  const limit = Math.min(Math.max(+url.searchParams.get("limit") || 100, 1), 500), offset = Math.max(+url.searchParams.get("offset") || 0, 0);
  const rows = await all(env, `SELECT r.*,s.code sale_code,s.created_at sale_date,s.customer_id,c.name customer_name,c.phone customer_phone,u.name cashier_name,COALESCE(s.branch_id,1) branch_id FROM returns r JOIN sales s ON s.id=r.sale_id LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.cashier_id WHERE ${cond.join(" AND ")} ORDER BY r.id DESC LIMIT ? OFFSET ?`, ...pr, limit, offset);
  if (rows.length) {
    const ids = rows.map((x) => x.id);
    const its = await all(env, `SELECT ri.return_id,ri.qty_strips,ri.amount,p.id product_id,p.name product_name,p.barcode,b.batch_no FROM return_items ri JOIN sale_items si ON si.id=ri.sale_item_id JOIN products p ON p.id=si.product_id LEFT JOIN batches b ON b.id=si.batch_id WHERE ri.return_id IN (${ids.map(() => "?").join(",")})`, ...ids);
    const by = {};
    for (const x of its) (by[x.return_id] = by[x.return_id] || []).push({ product_id: x.product_id, product_name: x.product_name, barcode: x.barcode || "", batch_no: x.batch_no || "", qty_strips: +x.qty_strips, unit: "strip", unit_price: r2c(+x.amount / (+x.qty_strips || 1)), total: r2c(+x.amount) });
    for (const r of rows) {
      r.return_no = r.code || "RT-" + String(r.id).padStart(6, "0");
      r.items = by[r.id] || [];
      r.is_cash_customer = !r.customer_id;
      if (!r.customer_name) r.customer_name = "\u0639\u0645\u064A\u0644 \u0646\u0642\u062F\u064A";
      r.customer_phone = r.customer_phone || "";
    }
  }
  const total = await one(env, `SELECT COUNT(*) n,COALESCE(SUM(r.total),0) sum FROM returns r JOIN sales s ON s.id=r.sale_id WHERE ${cond.join(" AND ")}`, ...pr).catch(() => ({ n: rows.length, sum: 0 }));
  return { ok: true, type: "return", rows, limit, offset, total: { count: total?.n || rows.length, sum: r2c(total?.sum || 0) } };
}
__name(returnsList, "returnsList");
function salesFilter(user, url) {
  const q = (url.searchParams.get("q") || "").trim();
  const period = url.searchParams.get("period") || "today";
  const from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "";
  const branchId = url.searchParams.get("branch_id") || "", cashierId = url.searchParams.get("cashier_id") || "";
  const status = url.searchParams.get("status") || "";
  const cond = ["1=1"], params = [];
  const day = `date(s.created_at,'+2 hours')`;
  if (period === "today") cond.push(`${day}=date('now','+2 hours')`);
  else if (period === "week") cond.push(`${day}>=date('now','+2 hours','-6 days')`);
  else if (period === "month") cond.push(`${day}>=date('now','+2 hours','-29 days')`);
  else if (period === "custom") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      cond.push(`${day}>=?`);
      params.push(from);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      cond.push(`${day}<=?`);
      params.push(to);
    }
  }
  if (q) {
    cond.push(`(s.code LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR s.held_name LIKE ? OR u.name LIKE ? OR EXISTS(SELECT 1 FROM sale_items si2 JOIN products p2 ON p2.id=si2.product_id WHERE si2.sale_id=s.id AND p2.name LIKE ?))`);
    const like = "%" + q + "%";
    params.push(like, like, like, like, like, like);
  }
  if (branchId) {
    cond.push(`COALESCE(s.branch_id,1)=?`);
    params.push(+branchId);
  }
  if (user.role === "cashier") {
    cond.push(`s.cashier_id=?`);
    params.push(user.id);
  } else if (cashierId) {
    cond.push(`s.cashier_id=?`);
    params.push(+cashierId);
  }
  if (["completed", "held", "returned", "partial_return"].includes(status)) {
    cond.push(`s.status=?`);
    params.push(status);
  }
  return { where: cond.join(" AND "), params, period, from, to, q, branch_id: branchId, cashier_id: user.role === "cashier" ? String(user.id) : cashierId, status };
}
__name(salesFilter, "salesFilter");
var SALES_FROM = `FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.cashier_id LEFT JOIN branches br ON br.id=COALESCE(s.branch_id,1) LEFT JOIN insurance_companies ic ON ic.id=s.insurance_company_id`;
var UPLOAD_CHUNK = 48 * 1024;
var UPLOAD_MAX = 60 * 1024 * 1024;
function bytesToB64(bytes) {
  let out = "";
  const step = 32768;
  for (let i = 0; i < bytes.length; i += step) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + step, bytes.length)));
  }
  return btoa(out);
}
__name(bytesToB64, "bytesToB64");
function b64ToBytes(str) {
  const bin = atob(String(str || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
__name(b64ToBytes, "b64ToBytes");
function dbFileName(meta, platform) {
  const f = String(meta && meta.filename || "");
  const safe = f.replace(/[^\w.\-]/g, "_");
  return safe || "app." + (platform === "windows" ? "zip" : "apk");
}
__name(dbFileName, "dbFileName");
async function serveDbFile(env, meta, req, platform) {
  const total = Number(meta.size) || 0;
  const h = new Headers();
  h.set("content-type", platform === "windows" ? "application/zip" : "application/vnd.android.package-archive");
  h.set("content-disposition", 'attachment; filename="' + dbFileName(meta, platform) + '"');
  h.set("cache-control", "no-store, max-age=0, must-revalidate");
  h.set("x-release-version", String(meta.version || ""));
  h.set("accept-ranges", "bytes");
  h.set("etag", '"' + String(meta.sha256 || meta.id) + '"');
  const inm = req.headers.get("if-none-match");
  if (inm && inm === h.get("etag")) return new Response(null, { status: 304, headers: h });
  if (total <= 0) return new Response("\u0645\u0644\u0641 \u0641\u0627\u0636\u064A", { status: 404, headers: { "cache-control": "no-store" } });
  let start = 0, end = total - 1, status = 200;
  const rg = req.headers.get("range");
  const mm = rg && /^bytes=(\d*)-(\d*)$/.exec(String(rg).trim());
  if (mm) {
    let s0 = mm[1] === "" ? null : Number(mm[1]), e0 = mm[2] === "" ? null : Number(mm[2]);
    if (s0 === null && e0 !== null) {
      s0 = Math.max(0, total - e0);
      e0 = total - 1;
    } else {
      if (s0 === null) s0 = 0;
      if (e0 === null || e0 >= total) e0 = total - 1;
    }
    if (s0 > e0 || s0 >= total) {
      h.set("content-range", "bytes */" + total);
      return new Response(null, { status: 416, headers: h });
    }
    start = s0;
    end = e0;
    status = 206;
    h.set("content-range", "bytes " + s0 + "-" + e0 + "/" + total);
  }
  const len = end - start + 1;
  h.set("content-length", String(len));
  const first = Math.floor(start / UPLOAD_CHUNK), last = Math.floor(end / UPLOAD_CHUNK);
  const pump = /* @__PURE__ */ __name(async (write) => {
    for (let i = first; i <= last; i += 8) {
      const hi = Math.min(last, i + 7);
      const rs = await env.FILES.prepare("SELECT idx, data FROM app_file_chunks WHERE file_id=? AND idx BETWEEN ? AND ? ORDER BY idx").bind(meta.id, i, hi).all();
      for (const r of rs && rs.results || []) {
        const bytes = b64ToBytes(r.data);
        const base = Number(r.idx) * UPLOAD_CHUNK;
        const s0 = Math.max(0, start - base), e0 = Math.min(bytes.length - 1, end - base);
        if (e0 >= s0) await write(bytes.subarray(s0, e0 + 1));
      }
    }
  }, "pump");
  if (typeof FixedLengthStream !== "undefined") {
    const fls = new FixedLengthStream(len);
    (async () => {
      const w = fls.writable.getWriter();
      try {
        await pump(async (b) => {
          await w.write(b);
        });
        await w.close();
      } catch (e) {
        try {
          await w.abort(e);
        } catch {
        }
      }
    })();
    return new Response(fls.readable, { status, headers: h });
  }
  const out = new Uint8Array(len);
  let off = 0;
  await pump(async (b) => {
    out.set(b, off);
    off += b.length;
  });
  return new Response(out, { status, headers: h });
}
__name(serveDbFile, "serveDbFile");
async function apkAsset(env, name) {
  try {
    if (!env.ASSETS) return new Uint8Array(0);
    const r = await env.ASSETS.fetch(new Request("https://assets.local/" + name));
    if (!r.ok) return new Uint8Array(0);
    return new Uint8Array(await r.arrayBuffer());
  } catch {
    return new Uint8Array(0);
  }
}
__name(apkAsset, "apkAsset");
function crc32(buf) {
  let table = crc32.t;
  if (!table) {
    table = crc32.t = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 4294967295;
  for (const b of buf) crc = table[(crc ^ b) & 255] ^ crc >>> 8;
  return (crc ^ 4294967295) >>> 0;
}
__name(crc32, "crc32");
function makeZip(files) {
  const enc2 = new TextEncoder();
  let offset = 0;
  const parts = [], central = [];
  for (const f of files) {
    const name = enc2.encode(f.name), data = typeof f.data === "string" ? enc2.encode(f.data) : f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 67324752, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 2048, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 33639248, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 2048, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 101010256, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
}
__name(makeZip, "makeZip");
function configuredApk(raw, slug) {
  if (!slug || slug === "main") return raw;
  try {
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    let eocd = -1;
    for (let i = raw.length - 22; i >= 0; i--) {
      if (dv.getUint32(i, true) === 101010256) {
        eocd = i;
        break;
      }
    }
    const cdOff = dv.getUint32(eocd + 16, true);
    const magic = new TextDecoder().decode(raw.slice(cdOff - 16, cdOff));
    if (magic !== "APK Sig Block 42") return raw;
    const bsize = Number(dv.getBigUint64(cdOff - 24, true)), start = cdOff - (bsize + 8);
    const pairs = [];
    let pos = start + 8;
    while (pos < cdOff - 24) {
      const plen = Number(dv.getBigUint64(pos, true)), pid = dv.getUint32(pos + 8, true);
      if (pid !== 1346913073) pairs.push(raw.slice(pos, pos + 8 + plen));
      pos += 8 + plen;
    }
    const val = new TextEncoder().encode(JSON.stringify({ slug, url: "https://pharmacy-system.medicalstore-pharmacy.workers.dev/?t=" + slug }));
    const pair = new Uint8Array(12 + val.length), pdv = new DataView(pair.buffer);
    pdv.setBigUint64(0, BigInt(4 + val.length), true);
    pdv.setUint32(8, 1346913073, true);
    pair.set(val, 12);
    let bodyLen = pairs.reduce((a, x) => a + x.length, 0) + pair.length;
    let total = 8 + bodyLen + 24;
    const pad = -total % 4096;
    const parts = [...pairs, pair];
    if (pad >= 12) {
      const d = new Uint8Array(pad), ddv = new DataView(d.buffer);
      ddv.setBigUint64(0, BigInt(pad - 8), true);
      ddv.setUint32(8, 0, true);
      parts.push(d);
      total += pad;
      bodyLen += pad;
    }
    const block = new Uint8Array(total), bdv = new DataView(block.buffer);
    bdv.setBigUint64(0, BigInt(total - 8), true);
    let off = 8;
    for (const x of parts) {
      block.set(x, off);
      off += x.length;
    }
    bdv.setBigUint64(total - 24, BigInt(total - 8), true);
    block.set(new TextEncoder().encode("APK Sig Block 42"), total - 16);
    const out = new Uint8Array(raw.length + (total - (cdOff - start)));
    out.set(raw.slice(0, start), 0);
    out.set(block, start);
    out.set(raw.slice(cdOff), start + total);
    new DataView(out.buffer).setUint32(eocd + (total - (cdOff - start)) + 16, cdOff + (total - (cdOff - start)), true);
    return out;
  } catch {
    return raw;
  }
}
__name(configuredApk, "configuredApk");
function appPage(slug) {
  return new Response(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>\u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629</title><link rel="icon" href="/icon-192.png"></head>
 <body style="font-family:sans-serif;background:#eef6f3;text-align:center;padding:30px 16px;color:#123">
 <img src="/logo-256.png" width="96" height="96"><h2>\u{1F48A} \u062A\u0637\u0628\u064A\u0642 \u0646\u0638\u0627\u0645 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629</h2>
 <p>\u0647\u0630\u0627 \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0645\u0636\u0628\u0648\u0637 \u0639\u0644\u0649 \u0635\u064A\u062F\u0644\u064A\u062A\u0643: <b>/?t=${slug}</b></p>
 <p><a href="/app/android.apk?t=${slug}" download><button style="font-size:19px;padding:14px 30px;background:#0a7c5c;color:#fff;border:0;border-radius:12px">\u2B07\uFE0F \u062A\u0646\u0632\u064A\u0644 \u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0623\u0646\u062F\u0631\u0648\u064A\u062F</button></a></p>
 <p>\u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0645\u0636\u0628\u0648\u0637 \u0639\u0644\u0649 \u0635\u064A\u062F\u0644\u064A\u062A\u0643 \u0645\u0646 \u0642\u0628\u0644 \u0627\u0644\u062A\u0646\u0632\u064A\u0644. \u0646\u0632\u0651\u0644\u0647 \u0648\u062B\u0628\u0651\u062A\u0647 (\u0627\u0633\u0645\u062D \u0628\u0627\u0644\u062A\u062B\u0628\u064A\u062A \u0645\u0646 \u0645\u0635\u0627\u062F\u0631 \u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641\u0629 \u0625\u0630\u0627 \u0637\u064F\u0644\u0628)\u060C \u0648\u0627\u0641\u062A\u062D\u0647: \u0623\u0648\u0644 \u0645\u0631\u0629 \u0647\u062A\u0638\u0647\u0631 \u0634\u0627\u0634\u0629 <b>\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0641\u0639\u064A\u0644</b>\u060C \u0648\u0628\u0639\u062F \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u062A\u0646\u062A\u0642\u0644 \u0644\u0634\u0627\u0634\u0629 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644.</p>
 </body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}
__name(appPage, "appPage");
function windowsPackage(slug) {
  return Response.redirect("https://pharmacy-system.medicalstore-pharmacy.workers.dev/pharmacy-windows.zip", 302);
}
__name(windowsPackage, "windowsPackage");
var MIN_APP_CODE = 0; // النسخة المحلية: مفيش بوابة تحديث سحابي (patch ٩)
var SENSITIVE_APP_PATH = /^\/api\/(checkout|return|transfers|stocktake\/apply|batches|purchase-orders)(\/|$)/;
var _appMetaCache = { at: 0, val: null };
async function appMeta(env) {
  const now = Date.now();
  if (_appMetaCache.val && now - _appMetaCache.at < 3e5) return _appMetaCache.val;
  let latest_code = 0, latest_name = "", notes = "", android_url = "", windows_url = "";
  try {
    const rs = await (env.rawDB || env.DB).prepare(`SELECT platform,version,version_code,notes,url FROM app_releases WHERE platform IN ('android-arm64','android') AND COALESCE(verified,0)=1 ORDER BY (platform='android-arm64') DESC, id DESC LIMIT 1`).all();
    const row = rs && rs.results && rs.results[0] || null;
    if (row) {
      latest_code = +(row.version_code || 0);
      latest_name = String(row.version || "");
      notes = String(row.notes || "");
      android_url = "/download/android";
    }
  } catch (e) {
  }
  try {
    const w = await goodRelease(env, "windows");
    windows_url = w ? "/download/windows" : "";
  } catch (e) {
  }
  // (v1.3.6) النسخة المحلية بتحط الحد الأدنى في env.MIN_APP_CODE من إصدارها،
  // فالعميل الأقدم من كده بيتقفل من السيرفر نفسه — مش من التطبيق بس.
  const envMin = +(env && env.MIN_APP_CODE || 0) || 0;
  const min_code = Math.max(MIN_APP_CODE || 0, envMin);
  // (بند ٨ v1.4.2) في النسخة المحلية مفيش جدول `app_releases`، فـbootstrap كان
  // بيرجّع latest_code=0 وlatest_name فاضية، وهيدر الدخول x-app-latest-code فاضي
  // رغم إن حمولة 426 صح. بناخد نسخة السيرفر نفسه (env.APP_VERSION/APP_CODE)
  // كمرجع، فيبقى الرقم موجود في كل مكان.
  if (!latest_code) {
    latest_code = +(env && env.APP_CODE || 0) || 0;
    if (!latest_name) latest_name = String(env && env.APP_VERSION || "");
  }
  const val = { latest_code, latest_name, min_code, notes, android_url, windows_url };
  if (latest_code) _appMetaCache = { at: now, val };
  return val;
}
__name(appMeta, "appMeta");
function appHeaders(meta) {
  return { "x-app-latest-code": String(meta && meta.latest_code || ""), "x-app-latest-name": String(meta && meta.latest_name || ""), "x-app-min-code": String(meta && meta.min_code || "") };
}
__name(appHeaders, "appHeaders");
var index_default = {
  async fetch(req, env) {
    const u0 = new URL(req.url);
    const isApi = u0.pathname.startsWith("/api/");
    const dbg = /[?&]debug=1(&|$)/.test(String(req.url));
    let meta = null;
    if (isApi) {
      try {
        meta = await appMeta(env);
      } catch (e) {
      }
    }
    // (v1.3.7) هيدر غايب أو مش رقم = عميل قديم. قبل كده كان بيفوت على طول،
    // فأي عميل من غير الهيدر (1.3.4 وأقدم) كان بيشتغل عادي على سيرفر محدّث.
    const appCodeRaw = String(req.headers.get("x-app-code") || "").trim();
    // (بند ٦ v1.3.8) أكواد السحابة بتيجي 1029/2029/4029 — أكبر من الحد الأدنى
    // فتعدّي وهي أقدم فعليًا. أي كود >= 1000 بيتعامل كعميل قديم.
    const appCodeNum = /^\d+$/.test(appCodeRaw) ? +appCodeRaw : 0;
    // (بند ١ v1.3.9) 1031/2031/4031 = كود 31 لمعماريات مختلفة (Flutter
    // بيضرب versionCode في رقم الـABI). بناخد الباقي على 1000.
    // (بند ١٠ v1.4.1) البوابة كانت بتاخد أي رقم >= 1000 باقيه على 1000، فـ9999
    // (999) و10033 (33) كانوا بيعدّوا. أكواد الـABI الحقيقية بس هي 1x/2x/4x/8x
    // (1033/2033/4033/8033). أي رقم كبير تاني = كود غير صالح → مرفوض.
    const ABI_MULT = [1, 2, 4, 8];
    const isAbiCode = appCodeNum >= 1000 && ABI_MULT.includes(Math.floor(appCodeNum / 1000)) && appCodeNum % 1000 > 0;
    const appCode = appCodeNum >= 1000 ? (isAbiCode ? appCodeNum % 1000 : 0) : appCodeNum;
    // (v1.3.6) البوابة بقت على كل مسارات الـAPI (قراءة وكتابة) — العميل الأقدم
    // من الحد الأدنى مابيشتغلش خالص. المستثنى: مسارات التحديث نفسها عشان
    // العميل يعرف النسخة المطلوبة ويحمّل الملف.
    // مستثنى: التحديث نفسه + الترخيص + الصيانة/الإعداد (شاشات بتفتح من
    // المتصفح من غير هيدر تطبيق، ومحتاجة تشتغل عشان تصلّح جهاز).
    const appGateExempt = /^\/api\/local\/(update|version|license|maintenance|setup)/.test(u0.pathname);
    const appBlocked = meta && +(meta.min_code || 0) > 0 && !appGateExempt && appCode < +meta.min_code;
    if (isApi && appBlocked) {
      try {
        console.log("update_required", u0.pathname, appCode, meta.min_code);
      } catch (e) {
      }
      return json2({ ok: false, code: "update_required", error: "\u0644\u0627\u0632\u0645 \u062A\u062D\u062F\u064A\u062B \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u2014 \u0627\u0644\u0646\u0633\u062E\u0629 \u0627\u0644\u062D\u0627\u0644\u064A\u0629 " + appCode + " \u0648\u0627\u0644\u0645\u0637\u0644\u0648\u0628 " + meta.min_code, latest_code: meta.latest_code, latest_name: meta.latest_name, min_code: meta.min_code }, 426, appHeaders(meta));
    }
    const reqCopy = isApi && req.method === "POST" && /^\/api\/(checkout|return)$/.test(u0.pathname) ? req.clone() : null;
    let res;
    if (!dbg) {
      res = await _handlerFetch(req, env);
    } else {
      env._d1 = { q: 0, rows: 0 };
      res = await _handlerFetch(req, env);
      try {
        const h = new Headers(res.headers);
        h.set("x-d1-rows", String(env._d1.rows));
        h.set("x-d1-queries", String(env._d1.q));
        h.set("x-cache-hits", String(env._d1.ch || 0));
        h.set("x-cache-miss", String(env._d1.cm || 0));
        if (env._d1.cerr) h.set("x-cache-err", env._d1.cerr.replace(/[^\x20-\x7e]/g, " "));
        if (env._d1.ct) h.set("x-cache-types", env._d1.ct.slice(0, 200));
        res = new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
      } catch (e) {
      }
    }
    if (isApi && meta) {
      try {
        const h = new Headers(res.headers);
        const ah = appHeaders(meta);
        for (const k of Object.keys(ah)) h.set(k, ah[k]);
        res = new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
      } catch (e) {
      }
    }
    if (reqCopy && res.status >= 400) {
      try {
        const body = await res.clone().text();
        const payload = await reqCopy.text();
        console.log("api_reject", u0.pathname, res.status, String(body).slice(0, 300), String(payload).slice(0, 1500));
      } catch (e) {
      }
    }
    return res;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        await purgeDueTenants(env);
      } catch {
      }
      try {
        await run(env, `DELETE FROM push_queue WHERE created_at < datetime('now','-7 days')`);
      } catch {
      }
      if (new Date(event.scheduledTime || Date.now()).getUTCHours() !== 22) return;
      try {
        await freeToTrial(env);
      } catch {
      }
      try {
        const expRows = await all(env, `SELECT * FROM tenants WHERE id>1 AND status='active' AND expires_at<>'' AND expires_at IN(?,?)`, addDays(todayStr(), 3), addDays(todayStr(), -1)).catch(() => []);
        for (const tr of expRows) {
          const ended = tr.expires_at < todayStr();
          await alertTenantEvent(env, tr, ended ? "\u23F0 " + (tr.plan === "trial" ? "\u0627\u0646\u062A\u0647\u062A \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629" : "\u0627\u0646\u062A\u0647\u0649 \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643") + " \u0644\u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u0641\u064A " + tr.expires_at + " \u2014 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0645\u062A\u0648\u0642\u0641 \u0648\u0628\u064A\u0627\u0646\u0627\u062A\u0647\u0627 \u0645\u062D\u0641\u0648\u0638\u0629 \u0644\u062D\u062F \u0645\u0627 \u064A\u062F\u062E\u0644 \u0645\u0641\u062A\u0627\u062D \u062A\u062C\u062F\u064A\u062F \u062C\u062F\u064A\u062F." : "\u23F3 " + (tr.plan === "trial" ? "\u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u062A\u062C\u0631\u064A\u0628\u064A\u0629" : "\u0627\u0634\u062A\u0631\u0627\u0643") + " \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u0647\u064A\u0646\u062A\u0647\u064A \u0628\u0639\u062F 3 \u0623\u064A\u0627\u0645 \u0641\u064A " + tr.expires_at + " \u2014 \u062C\u062F\u0651\u062F \u0642\u0628\u0644 \u0645\u0627 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u064A\u0642\u0641.").catch(() => {
          });
        }
      } catch {
      }
      try {
        const tenants = await all(env, `SELECT id FROM tenants WHERE status<>'pending_delete'`).catch(() => [{ id: 1 }]);
        for (const t of tenants.length ? tenants : [{ id: 1 }]) {
          try {
            const te2 = tenantEnv(env, t.id);
            try {
              await ensureBarcodes(te2);
            } catch {
            }
            ;
            await dailyBackup(te2, null);
            const st = await getSettings(te2);
            await sendTelegramAlerts(te2).catch(() => {
            });
            if (st.notify_daily_report === "1") await sendExternalReport(te2);
          } catch {
          }
        }
      } catch {
        try {
          await dailyBackup(tenantEnv(env, 1), null);
        } catch {
        }
      }
    })());
  }
};
async function _handlerFetch(req, env) {
  const url = new URL(req.url), path = url.pathname;
  try {
    env._base = url.origin;
  } catch {
  }
  if (path === "/api/telegram/webhook" && req.method === "POST") return handleTelegramWebhook(req, env);
  if (path === "/app/android.apk") {
    const slug = (url.searchParams.get("t") || "main").trim().toLowerCase();
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) return new Response("\u0631\u0627\u0628\u0637 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D", { status: 400 });
    const relA = await goodRelease(env, "android");
    const apkName = releaseFile(relA, "android").replace(/^\/dl\//, "dl/") || "dl/pharmacy_native-0.apk";
    const apkRaw = await apkAsset(env, apkName);
    if (!apkRaw.length) return new Response("\u0645\u0644\u0641 \u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0623\u0646\u062F\u0631\u0648\u064A\u062F \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0639\u0644\u0649 \u0627\u0644\u0633\u064A\u0631\u0641\u0631 \u2014 \u0627\u0631\u0641\u0639\u0647 \u0641\u064A public/pharmacy-system.apk", { status: 404 });
    const bytes = configuredApk(apkRaw, slug);
    return new Response(bytes, { headers: { "content-type": "application/vnd.android.package-archive", "content-disposition": 'attachment; filename="pharmacy-' + slug + '.apk"', "content-length": String(bytes.length), "cache-control": "no-cache" } });
  }
  if (path === "/app/android" || path === "/app/windows") {
    const slug = (url.searchParams.get("t") || "main").trim().toLowerCase();
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) return new Response("\u0631\u0627\u0628\u0637 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D", { status: 400 });
    return path === "/app/android" ? appPage(slug) : windowsPackage(slug);
  }
  if (path === "/download/android" || path === "/download/windows" || path.startsWith("/download/file") || path.startsWith("/dl/") || path === "/pharmacy-system.apk" || path === "/pharmacy-windows.zip") {
    try {
      const platform = /windows|\.zip$/i.test(path) ? "windows" : "android";
      let rel = await goodRelease(env, platform);
      if (platform === "android") {
        const a64 = await goodRelease(env, "android-arm64");
        if (a64 && a64.version) rel = a64;
      }
      if (!rel || !rel.version) rel = DEFAULT_REL[platform];
      const want = releaseFile(rel, platform);
      if (path === "/download/android" || path === "/download/windows") {
        if (rel && rel.file_id && env.FILES) {
          const meta = await env.FILES.prepare("SELECT id,platform,version,filename,size,sha256 FROM app_files WHERE id=?").bind(String(rel.file_id)).first();
          if (meta) return await serveDbFile(env, meta, req, platform);
        }
        const an = want.replace(/^\/dl\//, "dl/");
        const bs = env && env._base || req.url;
        const rr = await env.ASSETS.fetch(new URL("/" + an, bs).toString());
        if (!rr.ok) return new Response("\u0627\u0644\u0645\u0644\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0639\u0644\u0649 \u0627\u0644\u0633\u064A\u0631\u0641\u0631", { status: 404, headers: { "cache-control": "no-store" } });
        const buf = new Uint8Array(await rr.arrayBuffer());
        const total = buf.length;
        const hh = new Headers();
        hh.set("content-type", platform === "windows" ? "application/zip" : "application/vnd.android.package-archive");
        hh.set("content-disposition", 'attachment; filename="' + an.split("/").pop() + '"');
        hh.set("cache-control", "no-store, max-age=0, must-revalidate");
        hh.set("x-release-version", String(rel.version || ""));
        hh.set("accept-ranges", "bytes");
        const rg = req.headers.get("range");
        const mm = rg && /^bytes=(\d*)-(\d*)$/.exec(String(rg).trim());
        if (mm) {
          let s0 = mm[1] === "" ? null : Number(mm[1]), e0 = mm[2] === "" ? null : Number(mm[2]);
          if (s0 === null && e0 !== null) {
            s0 = Math.max(0, total - e0);
            e0 = total - 1;
          } else {
            if (s0 === null) s0 = 0;
            if (e0 === null || e0 >= total) e0 = total - 1;
          }
          if (s0 > e0 || s0 >= total) {
            hh.set("content-range", "bytes */" + total);
            return new Response(null, { status: 416, headers: hh });
          }
          const slice = buf.subarray(s0, e0 + 1);
          hh.set("content-range", "bytes " + s0 + "-" + e0 + "/" + total);
          hh.set("content-length", String(slice.length));
          return new Response(slice, { status: 206, headers: hh });
        }
        hh.set("content-length", String(total));
        return new Response(buf, { status: 200, headers: hh });
      }
      if (path.startsWith("/download/file") || path === "/pharmacy-system.apk" || path === "/pharmacy-windows.zip") {
        return new Response(null, { status: 302, headers: { location: want + "?v=" + encodeURIComponent(rel.version || "latest"), "cache-control": "no-store", "x-release-version": String(rel.version || "") } });
      }
      if (path !== want) {
        return new Response(null, { status: 302, headers: { location: want + "?v=" + encodeURIComponent(rel.version || "latest"), "cache-control": "no-store", "x-release-version": String(rel.version || "") } });
      }
      const assetName = want.replace(/^\/dl\//, "dl/");
      const base = env && env._base || req.url;
      const r = await env.ASSETS.fetch(new URL("/" + assetName, base).toString());
      let body = r.body, partsSize = 0, split = false;
      if (!r.ok) {
        const parts = await releasePartNames(env, assetName, base);
        if (!parts.length) return new Response("\u0627\u0644\u0645\u0644\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0639\u0644\u0649 \u0627\u0644\u0633\u064A\u0631\u0641\u0631", { status: 404, headers: { "cache-control": "no-store" } });
        split = true;
        partsSize = Number(rel.size || 0);
        body = new ReadableStream({ async start(c) {
          try {
            for (const p of parts) {
              const rr = await env.ASSETS.fetch(new URL("/" + p, base).toString());
              if (!rr.ok) {
                c.error(new Error("part_missing"));
                return;
              }
              const rd = rr.body.getReader();
              for (; ; ) {
                const s = await rd.read();
                if (s.done) break;
                c.enqueue(s.value);
              }
            }
            c.close();
          } catch (e) {
            try {
              c.error(e);
            } catch {
            }
          }
        } });
      }
      const etag = '"' + String(rel.version || "0") + '"';
      const inm = req.headers.get("if-none-match");
      if (inm && inm === etag) return new Response(null, { status: 304, headers: { etag, "cache-control": "no-store" } });
      const h = new Headers();
      h.set("content-type", platform === "windows" ? "application/zip" : "application/vnd.android.package-archive");
      h.set("content-disposition", 'attachment; filename="' + assetName.split("/").pop() + '"');
      h.set("cache-control", "no-store, max-age=0, must-revalidate");
      h.set("etag", etag);
      h.set("x-release-version", String(rel.version || ""));
      if (split && partsSize > 0) h.set("content-length", String(partsSize));
      return new Response(body, { status: 200, headers: h });
    } catch (e) {
      const platform = /windows|\.zip$/i.test(path) ? "windows" : "android";
      const rel = DEFAULT_REL[platform];
      return new Response(null, { status: 302, headers: { location: releaseFile(rel, platform) + "?v=" + encodeURIComponent(rel.version), "cache-control": "no-store", "x-dl-err": String(e && e.message || e).slice(0, 120) } });
    }
  }
  let _ghJwks = { at: 0, keys: [] };
  async function githubJwks() {
    const now = Date.now();
    if (_ghJwks.keys.length && now - _ghJwks.at < 36e5) return _ghJwks.keys;
    const r = await fetch("https://token.actions.githubusercontent.com/.well-known/jwks");
    if (!r.ok) return _ghJwks.keys || [];
    const j = await r.json().catch(() => ({}));
    _ghJwks = { at: now, keys: j && j.keys || [] };
    return _ghJwks.keys;
  }
  __name(githubJwks, "githubJwks");
  function b64urlDecode(str) {
    let t = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
    while (t.length % 4) t += "=";
    const bin = atob(t);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  __name(b64urlDecode, "b64urlDecode");
  async function verifyGithubOidc(jwt, opts) {
    const parts = String(jwt || "").split(".");
    if (parts.length !== 3) return { ok: false, error: "malformed_token" };
    let head = null, claims = null;
    try {
      head = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
      claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    } catch (e) {
      return { ok: false, error: "malformed_token" };
    }
    if (!head || head.alg !== "RS256") return { ok: false, error: "unsupported_alg" };
    const keys = await githubJwks();
    let jwk = keys.find((k) => k.kid === head.kid);
    if (!jwk) jwk = keys.find((k) => k.kty === "RSA");
    if (!jwk) return { ok: false, error: "no_signing_key" };
    let key = null;
    try {
      key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    } catch (e) {
      return { ok: false, error: "bad_key" };
    }
    let ok = false;
    try {
      ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
    } catch (e) {
      ok = false;
    }
    if (!ok) return { ok: false, error: "bad_signature" };
    const now = Math.floor(Date.now() / 1e3);
    if (claims.exp && Number(claims.exp) < now - 30) return { ok: false, error: "expired" };
    if (claims.iss !== "https://token.actions.githubusercontent.com") return { ok: false, error: "bad_issuer" };
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (opts && opts.audiences && opts.audiences.length && !aud.some((a) => opts.audiences.includes(a))) return { ok: false, error: "bad_audience" };
    if (opts && opts.repo && String(claims.repository || "") !== opts.repo) return { ok: false, error: "bad_repository" };
    if (opts && opts.refs && opts.refs.length) {
      const ref = String(claims.ref || "");
      const okRef = opts.refs.some((r) => r.endsWith("*") ? ref.startsWith(r.slice(0, -1)) : ref === r);
      if (!okRef) return { ok: false, error: "bad_ref" };
    }
    return { ok: true, claims };
  }
  __name(verifyGithubOidc, "verifyGithubOidc");
  async function pruneOldReleases(env2, variant, keepFid, keepId) {
    const raw = env2.rawDB || env2.DB;
    const out = { files: 0, releases: 0 };
    try {
      const ids = /* @__PURE__ */ new Set();
      try {
        const rel = await raw.prepare("SELECT file_id FROM app_releases WHERE platform=? AND id<>?").bind(variant, keepId || 0).all();
        for (const r of rel && rel.results || []) if (r.file_id && r.file_id !== keepFid) ids.add(String(r.file_id));
      } catch (_) {
      }
      try {
        const fls = await env2.FILES.prepare("SELECT id FROM app_files WHERE platform=? AND id<>?").bind(variant, keepFid).all();
        for (const r of fls && fls.results || []) ids.add(String(r.id));
      } catch (_) {
      }
      for (const id of ids) {
        try {
          await env2.FILES.prepare("DELETE FROM app_file_chunks WHERE file_id=?").bind(id).run();
          out.files++;
        } catch (_) {
        }
        try {
          await env2.FILES.prepare("DELETE FROM app_files WHERE id=?").bind(id).run();
        } catch (_) {
        }
      }
      const d = await raw.prepare("DELETE FROM app_releases WHERE platform=? AND id<>?").bind(variant, keepId || 0).run();
      out.releases = d && d.meta && d.meta.changes || 0;
    } catch (e) {
      try {
        console.log("prune_fail", variant, String(e && e.message || e));
      } catch (_) {
      }
    }
    return out;
  }
  __name(pruneOldReleases, "pruneOldReleases");
  function uploadVariant(platform, abi) {
    const p = String(platform || "").toLowerCase().trim();
    const a = String(abi || "").toLowerCase().trim();
    if (p === "windows") return { kind: "windows", variant: "windows", ext: "zip" };
    if (p === "android-arm64") return { kind: "android", variant: "android-arm64", ext: "apk" };
    if (p === "android-armv7" || p === "android-armeabi-v7a" || p === "android-arm") return { kind: "android", variant: "android-armv7", ext: "apk" };
    if (p === "android") {
      const ab = a === "armv7" || a === "armeabi-v7a" || a === "arm" ? "armv7" : "arm64";
      return { kind: "android", variant: "android-" + ab, ext: "apk" };
    }
    return null;
  }
  __name(uploadVariant, "uploadVariant");
  async function latestVariant(env2, key, fallbackKey) {
    let rel = null;
    try {
      rel = await goodRelease(env2, key);
    } catch (e) {
      rel = null;
    }
    if (fallbackKey) {
      let fb = null;
      try {
        fb = await goodRelease(env2, fallbackKey);
      } catch (e) {
      }
      if (fb && fb.version && (!rel || !rel.version || +(fb.version_code || 0) > +(rel.version_code || 0))) rel = fb;
    }
    if (!rel || !rel.version) rel = DEFAULT_REL[String(key).startsWith("windows") ? "windows" : "android"];
    return rel;
  }
  __name(latestVariant, "latestVariant");
  async function serveVariant(req2, env2, key, fallbackKey, kind) {
    const rel = await latestVariant(env2, key, fallbackKey);
    if (rel && rel.file_id && env2.FILES) {
      const meta = await env2.FILES.prepare("SELECT id,platform,version,filename,size,sha256 FROM app_files WHERE id=?").bind(String(rel.file_id)).first();
      if (meta) return await serveDbFile(env2, meta, req2, kind);
    }
    const want = releaseFile(rel, kind);
    return new Response(null, { status: 302, headers: { location: want + "?v=" + encodeURIComponent(rel.version || "latest"), "cache-control": "no-store", "x-release-version": String(rel.version || "") } });
  }
  __name(serveVariant, "serveVariant");
  if (path === "/api/app/upload" && req.method === "POST") {
    let _fid = "", _stage = "oidc";
    try {
      const authH = String(req.headers.get("authorization") || "");
      const bearer = (/^Bearer\s+(.+)$/i.exec(authH.trim()) || [])[1] || "";
      if (!bearer) return json2({ ok: false, error: "\u0645\u062D\u062A\u0627\u062C \u062A\u0648\u0643\u0646 GitHub Actions OIDC \u0641\u064A Authorization: Bearer" }, 401);
      const oidc = await verifyGithubOidc(bearer, {
        repo: String(env.UPLOAD_GITHUB_REPO || "h171hassan/pharmacy-native"),
        audiences: [String(env.UPLOAD_OIDC_AUDIENCE || "pharmacy-upload")],
        refs: ["refs/heads/main", "refs/tags/*"]
      });
      if (!oidc.ok) return json2({ ok: false, error: "\u062A\u0648\u0643\u0646 OIDC \u0645\u0631\u0641\u0648\u0636", reason: oidc.error }, 401);
      _stage = "form";
      let form = null;
      try {
        form = await req.formData();
      } catch (e) {
        return json2({ ok: false, error: "\u0644\u0627\u0632\u0645 multipart/form-data" }, 400);
      }
      const file = form.get("file");
      if (!file || typeof file === "string") return json2({ ok: false, error: "\u062D\u0642\u0644 file \u0645\u0637\u0644\u0648\u0628" }, 400);
      const v = uploadVariant(form.get("platform"), form.get("abi"));
      if (!v) return json2({ ok: false, error: "platform \u0644\u0627\u0632\u0645 android-arm64 \u0623\u0648 android-armv7 \u0623\u0648 windows (\u0623\u0648 android + abi)" }, 400);
      const version = String(form.get("version") || "").trim().slice(0, 40);
      if (!version) return json2({ ok: false, error: "version \u0645\u0637\u0644\u0648\u0628" }, 400);
      const notes = String(form.get("notes") || "").slice(0, 500);
      const fname = String(file.name || "");
      const ext = (fname.split(".").pop() || "").toLowerCase();
      if (ext !== v.ext) return json2({ ok: false, error: "\u0627\u0645\u062A\u062F\u0627\u062F \u0627\u0644\u0645\u0644\u0641 \u0644\u0627\u0632\u0645 ." + v.ext }, 400);
      if (!env.FILES) return json2({ ok: false, error: "\u062A\u062E\u0632\u064A\u0646 \u0627\u0644\u0645\u0644\u0641\u0627\u062A \u0645\u0634 \u0645\u0631\u0628\u0648\u0637" }, 503);
      const buf = new Uint8Array(await file.arrayBuffer());
      if (!buf.byteLength) return json2({ ok: false, error: "\u0627\u0644\u0645\u0644\u0641 \u0641\u0627\u0636\u064A" }, 400);
      if (buf.byteLength > UPLOAD_MAX) return json2({ ok: false, error: "\u0627\u0644\u062D\u062C\u0645 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0666\u0660 \u0645\u064A\u062C\u0627" }, 413);
      _stage = "parse";
      const sha = await sha256Hex(buf);
      const codeRaw = String(form.get("version_code") || "").trim();
      const codeIn = /^\d{1,9}$/.test(codeRaw) ? Number(codeRaw) : 0;
      let vcode = 0, apkName = "";
      if (v.kind === "android") {
        try {
          const av = await apkVersion(buf);
          if (av && av.code > 0) {
            vcode = av.code;
            apkName = String(av.name || "");
          }
        } catch (e) {
        }
      }
      if (codeIn > 0) vcode = codeIn;
      if (!vcode) {
        const vm0 = /\+(\d+)/.exec(version);
        vcode = vm0 ? Number(vm0[1]) : 0;
      }
      const vbase = (apkName || version.split("+")[0] || version).trim() || version;
      const vlabel = vcode > 0 ? vbase + "+" + vcode : version;
      _stage = "files_row";
      const fid = "af" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      _fid = fid;
      const chunks = Math.ceil(buf.length / UPLOAD_CHUNK);
      await env.FILES.prepare("INSERT INTO app_files (id,platform,version,filename,size,sha256,chunks,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(fid, v.variant, vlabel, fname.slice(0, 120), buf.length, sha, chunks, notes, (/* @__PURE__ */ new Date()).toISOString()).run();
      _stage = "chunks";
      for (let i = 0; i < chunks; i += 20) {
        const stmts = [];
        for (let j = i; j < Math.min(chunks, i + 20); j++) {
          stmts.push(env.FILES.prepare("INSERT OR REPLACE INTO app_file_chunks (file_id,idx,data) VALUES (?,?,?)").bind(fid, j, bytesToB64(buf.subarray(j * UPLOAD_CHUNK, Math.min((j + 1) * UPLOAD_CHUNK, buf.length)))));
        }
        await env.FILES.batch(stmts);
      }
      _stage = "release";
      const _relIns = await (env.rawDB || env.DB).prepare("INSERT INTO app_releases (platform,version,version_code,url,notes,size,sha256,verified,file_id,created_at) VALUES (?,?,?,?,?,?,?,1,?,?)").bind(v.variant, vlabel, vcode, "/dl-file/" + fid + "/" + encodeURIComponent(fname.slice(0, 120) || "app." + v.ext), notes, buf.length, sha, fid, (/* @__PURE__ */ new Date()).toISOString()).run();
      const _relId = _relIns && _relIns.meta && _relIns.meta.last_row_id || 0;
      _stage = "prune";
      let pruned = { files: 0, releases: 0 };
      try {
        pruned = await pruneOldReleases(env, v.variant, fid, _relId);
      } catch (_) {
      }
      try {
        await cacheDel(new URL(req.url).origin, ["relok:" + v.variant, "relok:" + v.kind]);
      } catch (e) {
      }
      const base = new URL(req.url).origin;
      const latest = v.kind === "windows" ? "/download/windows" : "/download/android/" + (v.variant === "android-armv7" ? "armv7" : "arm64");
      return json2({
        ok: true,
        platform: v.variant,
        kind: v.kind,
        version: vlabel,
        version_code: vcode,
        apk_version_name: apkName || null,
        size: buf.length,
        sha256: sha,
        chunks,
        pruned,
        file_id: fid,
        url: base + "/dl-file/" + fid + "/" + encodeURIComponent(fname.slice(0, 120) || "app." + v.ext),
        latest_url: base + latest,
        run: { repository: oidc.claims && oidc.claims.repository || null, ref: oidc.claims && oidc.claims.ref || null, sha: oidc.claims && oidc.claims.sha || null }
      });
    } catch (_e) {
      const msg = String(_e && _e.message || _e || "unknown");
      try {
        console.log("upload_fail", _stage, msg);
      } catch (_) {
      }
      if (_fid) {
        try {
          await env.FILES.prepare("DELETE FROM app_file_chunks WHERE file_id=?").bind(_fid).run();
        } catch (_) {
        }
        try {
          await env.FILES.prepare("DELETE FROM app_files WHERE id=?").bind(_fid).run();
        } catch (_) {
        }
      }
      return json2({ ok: false, error: "\u0641\u0634\u0644 \u0631\u0641\u0639 \u0627\u0644\u0645\u0644\u0641 \u0641\u064A \u0645\u0631\u062D\u0644\u0629 " + _stage + ": " + msg, stage: _stage }, 500);
    }
  }
  if (path.startsWith("/dl-file/") || path === "/download/android/arm64" || path === "/download/android/armv7" || path === "/download/android/armeabi-v7a") {
    try {
      if (path.startsWith("/dl-file/")) {
        const fid = String(path.split("/").filter(Boolean)[1] || "");
        if (!/^af[a-z0-9]{4,40}$/i.test(fid)) return new Response("\u0645\u0644\u0641 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D", { status: 400, headers: { "cache-control": "no-store" } });
        if (!env.FILES) return new Response("\u0627\u0644\u062A\u062E\u0632\u064A\u0646 \u0645\u0634 \u0645\u062A\u0627\u062D", { status: 503 });
        const meta = await env.FILES.prepare("SELECT id,platform,version,filename,size,sha256 FROM app_files WHERE id=?").bind(fid).first();
        if (!meta) return new Response("\u0627\u0644\u0645\u0644\u0641 \u0645\u0634 \u0645\u0648\u062C\u0648\u062F", { status: 404, headers: { "cache-control": "no-store" } });
        return await serveDbFile(env, meta, req, String(meta.platform || "").startsWith("windows") ? "windows" : "android");
      }
      if (path === "/download/android/arm64") return await serveVariant(req, env, "android-arm64", "android", "android");
      return await serveVariant(req, env, "android-armv7", "android-arm64", "android");
    } catch (e) {
      return new Response("\u062E\u0637\u0623 \u0641\u064A \u062A\u062D\u0636\u064A\u0631 \u0627\u0644\u0645\u0644\u0641", { status: 500, headers: { "cache-control": "no-store" } });
    }
  }
  if (path === "/p" || path === "/go" || path === "/p/" || path === "/go/") {
    return new Response(null, { status: 302, headers: { location: "/welcome", "cache-control": "no-store" } });
  }
  if (!path.startsWith("/api/")) {
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response("Pharmacy", { headers: { "content-type": "text/html" } });
  }
  let b = {};
  if (req.method !== "GET") {
    // JSON مكسور أو مش كائن: 400 برسالة واضحة، مش طلب فاضي بيتنفذ بصمت.
    const rawBody = await req.text().catch(() => "");
    if (String(rawBody || "").trim() !== "") {
      try {
        b = JSON.parse(rawBody);
      } catch (e) {
        return err("\u0627\u0644\u0637\u0644\u0628 \u0645\u0634 JSON \u0635\u0627\u0644\u062D", 400);
      }
      if (b === null || typeof b !== "object" || Array.isArray(b)) {
        return err("\u0627\u0644\u0637\u0644\u0628 \u0644\u0627\u0632\u0645 \u064a\u0643\u0648\u0646 \u0643\u0627\u0626\u0646 JSON", 400);
      }
    }
  }
  const rawEnv = env;
  try {
    let tenantRow = null;
    const sessUser = await auth(req, rawEnv).catch(() => null);
    const slug = (url.searchParams.get("t") || b.tenant_slug || "").trim().toLowerCase();
    try {
      if (sessUser) tenantRow = await tenantById(rawEnv, sessUser.tenant_id || 1);
      else if (slug) {
        const tid = await tenantIdBySlug(rawEnv, slug);
        tenantRow = tid ? await tenantById(rawEnv, tid) : null;
      } else tenantRow = await tenantById(rawEnv, 1);
    } catch {
      tenantRow = null;
    }
    if (slug && !tenantRow && !sessUser) return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629 \u2014 \u062A\u0623\u0643\u062F \u0645\u0646 \u0631\u0627\u0628\u0637 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0623\u0648 \u0643\u0648\u062F\u0647\u0627", 404);
    if (slug && sessUser && !sessUser.is_super) {
      const reqTid = await tenantIdBySlug(rawEnv, slug).catch(() => null);
      if (reqTid && reqTid !== (sessUser.tenant_id || 1)) return err("\u0627\u0644\u0631\u0627\u0628\u0637 \u062F\u0647 \u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u062A\u0627\u0646\u064A\u0629 \u2014 \u0633\u062C\u0651\u0644 \u062F\u062E\u0648\u0644 \u0628\u062D\u0633\u0627\u0628 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0635\u062D", 403);
    }
    const tenantId2 = tenantRow?.id || 1;
    const LOCK_ALLOW = /* @__PURE__ */ new Set(["/api/license/status", "/api/license/activate", "/api/license/validate", "/api/logout", "/api/login", "/api/login/pin", "/api/tenant/delete-download"]);
    if (tenantRow && !tenantState(tenantRow).valid && !sessUser?.is_super && !LOCK_ALLOW.has(path)) return tenantLockErr(tenantRow);
    if (tenantRow && tenantRow.id > 1 && !sessUser?.is_super && !LOCK_ALLOW.has(path)) {
      const da = await deviceActivation(rawEnv, tenantRow, deviceIdOf(req, b, url));
      if (da.required && sessUser && (sessUser.tenant_id || 1) === tenantRow.id && !da.activated) return deviceGateErr(tenantRow, da);
    }
    env = tenantEnv(rawEnv, tenantId2);
    if (path.startsWith("/api/public") && path !== "/api/public/pharmacies") return err("\u0627\u0644\u0645\u062A\u062C\u0631 \u0627\u0644\u0639\u0627\u0645 \u0645\u0644\u063A\u064A \u2014 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0644\u0641\u0631\u064A\u0642 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0641\u0642\u0637\u060C \u0633\u062C\u0651\u0644 \u062F\u062E\u0648\u0644\u0643", 404);
    const settingsObj = /* @__PURE__ */ __name(async () => Object.fromEntries((await all(env, `SELECT key,value FROM settings`)).map((r) => [r.key, r.value])), "settingsObj");
    const findCustomer = /* @__PURE__ */ __name(async (phone, name) => {
      let c = phone ? await one(env, `SELECT * FROM customers WHERE phone=? AND active=1`, phone) : null;
      if (!c && phone) {
        const r = await run(env, `INSERT INTO customers(name,phone) VALUES(?,?)`, name || "\u0639\u0645\u064A\u0644 \u0623\u0648\u0646\u0644\u0627\u064A\u0646", phone);
        c = await one(env, `SELECT * FROM customers WHERE id=?`, r.meta.last_row_id);
      }
      return c;
    }, "findCustomer");
    // (بند ٦ v1.2.6) تاريخ انتهاء الكوبون كان بيتقارن كنص مع تاريخ النهاردة،
    // فلو التاريخ متخزّن `31/12/2026` أو `2026-12-31T00:00:00Z` المقارنة
    // النصية تطلع غلط والكوبون المنتهي يفضل شغال. بنوحّد التاريخ لـYYYY-MM-DD
    // الأول وبعدين نقارن.
    const couponDate = /* @__PURE__ */ __name((v) => couponDateOf(v), "couponDate");
    const couponCalc = /* @__PURE__ */ __name((codeStr, subtotal) => couponCheck(env, codeStr, subtotal), "couponCalc");
    async function createOnlineOrder(b2, source = "store", rxId = null) {
      if (!b2.items?.length) return err("\u0627\u0644\u0633\u0644\u0629 \u0641\u0627\u0631\u063A\u0629");
      if (!b2.customer_name || !b2.phone) return err("\u0627\u0644\u0627\u0633\u0645 \u0648\u0631\u0642\u0645 \u0627\u0644\u0647\u0627\u062A\u0641 \u0645\u0637\u0644\u0648\u0628\u0627\u0646");
      let branchId = b2.branch_id || null;
      {
        const bv = branchId ? await one(env, `SELECT id FROM branches WHERE id=? AND active=1`, branchId) : null;
        if (!bv) {
          const fb = await one(env, `SELECT id FROM branches WHERE active=1 ORDER BY id`);
          branchId = fb?.id || null;
        }
      }
      let subtotal = 0;
      const lines = [];
      for (const it of b2.items) {
        const p = await one(env, `SELECT * FROM products WHERE id=? AND active=1`, it.product_id);
        if (!p) return err("\u0635\u0646\u0641 \u063A\u064A\u0631 \u0645\u062A\u0627\u062D");
        const qty = numIn(it.qty_strips, "\u0627\u0644\u0643\u0645\u064A\u0629", { min: 1e-4 });
        subtotal += qty * p.price_strip;
        lines.push({ p, qty, price: p.price_strip });
      }
      const cc = await couponCalc(b2.coupon_code, subtotal);
      if (cc.error) return err(cc.error);
      const cust = await findCustomer(b2.phone, b2.customer_name);
      let loyaltyUsed = 0, loyaltyDisc = 0;
      if (b2.loyalty_points && cust) {
        loyaltyUsed = Math.min(Math.floor(numIn(b2.loyalty_points, "\u0646\u0642\u0627\u0637 \u0627\u0644\u0648\u0644\u0627\u0621", { min: 0 })), cust.loyalty_points || 0);
        loyaltyDisc = loyaltyUsed * 0.5;
      }
      const st = await settingsObj();
      const fee = b2.delivery_fee !== void 0 && b2.delivery_fee !== "" ? Math.max(0, numIn(b2.delivery_fee, "\u0631\u0633\u0648\u0645 \u0627\u0644\u062A\u0648\u0635\u064A\u0644", { min: 0 })) : num(st.delivery_fee ?? 30);
      const offerDisc = await offersDiscount(env, lines);
      const discount = Math.min(cc.disc + loyaltyDisc + offerDisc, subtotal), total = subtotal - discount + fee;
      const alloc = [];
      for (const l of lines) {
        let need = l.qty;
        const bs = await all(env, `SELECT * FROM batches WHERE product_id=? AND qty_strips>0 AND expiry_date>=date('now') AND (branch_id=? OR branch_id IS NULL) ORDER BY expiry_date ASC`, l.p.id, branchId);
        for (const bt of bs) {
          if (need <= 0) break;
          const take = Math.min(need, bt.qty_strips);
          alloc.push({ l, batch: bt, qty: take });
          need -= take;
        }
        if (need > 1e-4) return err("\u063A\u064A\u0631 \u0645\u062A\u0648\u0641\u0631 \u0628\u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u0645\u0637\u0644\u0648\u0628\u0629: " + l.p.name);
      }
      const c = code("ORD", env.tenant_id);
      const r = await run(env, `INSERT INTO online_orders(code,customer_name,phone,address,branch_id,subtotal,discount,coupon_code,loyalty_discount,loyalty_points_used,delivery_fee,total,insurance_company_id,insurance_note,note,source,rx_id,agent_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, c, b2.customer_name, b2.phone, b2.address || "", branchId, subtotal, discount, b2.coupon_code || "", loyaltyDisc, loyaltyUsed, fee, total, b2.insurance_company_id || null, b2.insurance_note || "", b2.note || "", source, rxId, b2.agent_id || null);
      for (const a of alloc) {
        await run(env, `INSERT INTO online_order_items(order_id,product_id,batch_id,qty_strips,unit_price) VALUES(?,?,?,?,?)`, r.meta.last_row_id, a.l.p.id, a.batch.id, a.qty, a.l.price);
        await run(env, `UPDATE batches SET qty_strips=qty_strips-? WHERE id=?`, a.qty, a.batch.id);
        await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,branch_id) VALUES(?,?,'online_order',?,?,?)`, a.l.p.id, a.batch.id, -a.qty, c, branchId);
      }
      if (cc.coupon) await run(env, `UPDATE coupons SET used_count=used_count+1 WHERE id=?`, cc.coupon.id);
      if (loyaltyUsed > 0) {
        await run(env, `UPDATE customers SET loyalty_points=loyalty_points-? WHERE id=?`, loyaltyUsed, cust.id);
        await run(env, `INSERT INTO loyalty_tx(customer_id,points,type,note) VALUES(?,?,'redeem',?)`, cust.id, -loyaltyUsed, c);
      }
      return json2({ ok: true, id: r.meta.last_row_id, code: c, total, subtotal, discount, offer_discount: offerDisc, delivery_fee: fee });
    }
    __name(createOnlineOrder, "createOnlineOrder");
    if (path === "/api/license/status") {
      if (tenantRow && tenantRow.id !== 1) {
        if (tenantRow.status === "pending_delete" && tenantRow.delete_scheduled_at && tenantRow.delete_scheduled_at <= (/* @__PURE__ */ new Date()).toISOString()) {
          await purgeTenant(rawEnv, tenantRow).catch(() => {
          });
          return json2({ ok: true, license: { activated: false, valid: false, deleted: true, effective_status: "deleted", client_name: tenantRow.name, slug: tenantRow.slug } });
        }
        const st2 = tenantState(tenantRow);
        const da = await deviceActivation(rawEnv, tenantRow, deviceIdOf(req, b, url));
        const needDev = da.required && st2.valid && (!sessUser || (sessUser.tenant_id || 1) === tenantRow.id) && !da.activated;
        const full = { activated: da.activated, device_activated: da.activated, device_activation_required: needDev, activations: da.count, max_devices: da.max_devices, valid: st2.valid && !needDev, expired: st2.expired, trial_ended: st2.trial_ended, suspended: st2.suspended, disabled: st2.disabled, disable_reason: st2.disable_reason, effective_status: st2.effective_status, pending_delete: st2.pending_delete, delete_scheduled_at: st2.delete_scheduled_at, delete_reason: st2.delete_reason, grandfather: false, client_name: tenantRow.name, plan: tenantRow.plan, expires_at: tenantRow.expires_at || "", days_left: st2.days_left, max_branches: tenantRow.max_branches || 0, max_users: tenantRow.max_users || 0, tenant_id: tenantRow.id, slug: tenantRow.slug, code: tenantRow.code || "", pharmacy_code: tenantRow.code || "" };
        if (!da.activated && !sessUser) return json2({ ok: true, license: { activated: false, device_activated: false, device_activation_required: needDev, valid: false, effective_status: st2.effective_status, client_name: tenantRow.name, slug: tenantRow.slug, tenant_id: tenantRow.id, code: tenantRow.code || "", pharmacy_code: tenantRow.code || "" } }, 200, NO_STORE);
        return json2({ ok: true, license: full }, 200, NO_STORE);
      }
      const inst = await installationRow(env);
      const st = licenseState(inst);
      if (st.valid && inst) await run(env, `UPDATE installation SET last_validated_at=CURRENT_TIMESTAMP WHERE id=1`).catch(() => {
      });
      return json2({ ok: true, license: { ...st, code: tenantRow && tenantRow.code || "", pharmacy_code: tenantRow && tenantRow.code || "", slug: tenantRow && tenantRow.slug || "main", tenant_id: tenantRow && tenantRow.id || 1 } });
    }
    if (path === "/api/app/version" && req.method === "GET") {
      let rels = [];
      try {
        const rs = await (env.rawDB || env.DB).prepare(`SELECT platform,version,version_code,url,notes,size,sha256,created_at,COALESCE(verified,0) AS verified FROM app_releases ORDER BY id DESC`).all();
        rels = rs.results || [];
      } catch {
        rels = [];
      }
      const pick = /* @__PURE__ */ __name((p) => rels.find((r) => r.platform === p && (r.verified === 1 || r.verified === true)) || null, "pick");
      const sizeOf = /* @__PURE__ */ __name(async (file) => {
        try {
          const u = new URL(file, req.url);
          const r = await env.ASSETS.fetch(new Request(u.toString()));
          const n = +(r.headers.get("content-length") || 0);
          if (n > 0) return n;
          const b2 = await r.arrayBuffer();
          return b2.byteLength;
        } catch {
          return 0;
        }
      }, "sizeOf");
      const mk = /* @__PURE__ */ __name(async (platform, defFile, forced) => {
        const r = forced || pick(platform);
        const file = r && r.url ? r.url : defFile;
        const url2 = new URL(platform === "windows" ? "/download/windows" : "/download/android", req.url).toString();
        const size = r && r.size || await sizeOf(file);
        if (!r) return { platform, version: null, version_code: null, url: url2, notes: "", size, sha256: "", updated_at: null, configured: false };
        return { platform, version: r.version, version_code: r.version_code, url: url2, notes: r.notes || "", size, sha256: r.sha256 || "", updated_at: r.created_at || null, configured: true };
      }, "mk");
      const android = await mk("android", "/pharmacy-system.apk", pick("android-arm64") || pick("android"));
      const windows = pick("windows") ? await mk("windows", "/pharmacy-setup.exe") : null;
      return json2({ ok: true, android, windows }, 200, NO_STORE);
    }
    if (path === "/api/app/releases" && req.method === "GET") {
      let rels = [];
      try {
        const rs = await (env.rawDB || env.DB).prepare(`SELECT platform,version,version_code,size,created_at FROM app_releases WHERE COALESCE(verified,0)=1 ORDER BY id DESC`).all();
        rels = rs.results || [];
      } catch {
        rels = [];
      }
      const DL = { "android-arm64": "/download/android/arm64", "android-armv7": "/download/android/armv7", "windows": "/download/windows" };
      const items = [];
      for (const p of ["android-arm64", "android-armv7", "windows"]) {
        const r = rels.find((x) => x.platform === p);
        if (!r) continue;
        items.push({ platform: p, version: r.version, version_code: r.version_code, size: r.size || 0, updated_at: r.created_at || null, url: DL[p] });
      }
      return json2({ ok: true, items }, 200, NO_STORE);
    }
    if (path === "/api/app/plans" && req.method === "GET") {
      let rows = [];
      try {
        const rs = await (env.rawDB || env.DB).prepare(`SELECT id,name_ar,days,price,currency,max_branches,max_users,max_devices,addon_branch_price,addon_device_price,addon_mode,sort FROM plans WHERE active=1 ORDER BY sort`).all();
        rows = rs.results || [];
      } catch {
        rows = [];
      }
      const plans = rows.map((r) => ({ id: r.id, name_ar: r.name_ar, days: r.days || 0, price: r.price || 0, currency: r.currency || "EGP", max_branches: r.max_branches || 0, max_users: r.max_users || 0, max_devices: r.max_devices || 0, addon_branch_price: r.addon_branch_price || 0, addon_device_price: r.addon_device_price || 0, addon_mode: r.addon_mode || "monthly", sort: r.sort || 0 }));
      return json2({ ok: true, plans }, 200, NO_STORE);
    }
    if (path === "/api/public/pharmacies" && req.method === "GET") {
      const ip = clientIp(req);
      const perMin = await rateLimit(env, "pubpharm_m_" + ip, 120, 60);
      if (!perMin.ok) return json2({ ok: false, error: "\u0637\u0644\u0628\u0627\u062A \u0643\u062A\u064A\u0631 \u2014 \u0627\u0633\u062A\u0646\u0649 \u062F\u0642\u064A\u0642\u0629 \u0648\u062C\u0631\u0651\u0628 \u062A\u0627\u0646\u064A", code: "rate_limited", retry_after: perMin.resetIn }, 429, NO_STORE);
      const perDay = await rateLimit(env, "pubpharm_d_" + ip, 3e3, 86400);
      if (!perDay.ok) return json2({ ok: false, error: "\u0648\u0635\u0644\u062A \u0644\u062D\u062F \u0627\u0644\u0628\u062D\u062B \u0627\u0644\u064A\u0648\u0645\u064A \u2014 \u0627\u0643\u062A\u0628 \u0643\u0648\u062F \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0628\u062F\u0644 \u0627\u0644\u0628\u062D\u062B", code: "rate_limited", retry_after: perDay.resetIn }, 429, NO_STORE);
      const stripPrefix = /* @__PURE__ */ __name((v) => {
        let cur = String(v || "").trim();
        for (let i = 0; i < 4; i++) {
          const t = cur.replace(/^(صيدليه|صيدلية|فارماسي|pharmacy|test|dr|دكتور|د)\s*[:.\-]?\s*/, "").trim();
          if (t === cur) break;
          cur = t;
        }
        return cur;
      }, "stripPrefix");
      const norm = /* @__PURE__ */ __name((v) => stripPrefix(normAr(v)), "norm");
      const q = normAr(url.searchParams.get("q") || "");
      if (!q) return json2({ ok: true, results: [], count: 0 }, 200, NO_STORE);
      const qs = norm(q) || q;
      let rows = [];
      try {
        const db = env.rawDB || env.DB;
        const rs = await db.prepare(`SELECT slug,name FROM tenants WHERE status='active' AND id>1 LIMIT 2000`).all();
        rows = rs.results || [];
      } catch {
        rows = [];
      }
      const hits = [];
      for (const r of rows) {
        if (!r.slug) continue;
        const slug2 = normAr(r.slug);
        const nameKeys = [normAr(r.name), norm(r.name)].filter(Boolean);
        const all2 = [slug2, ...nameKeys];
        const inName = nameKeys.some((k) => k.includes(q) || k.includes(qs));
        const inSlug = slug2.includes(q) || slug2.includes(qs);
        if (!inName && !inSlug) continue;
        const pref = nameKeys.some((k) => k.startsWith(q) || k.startsWith(qs)) || slug2.startsWith(q);
        hits.push({ slug: r.slug, name: r.name, pref: pref ? 0 : 1 });
      }
      hits.sort((a, b2) => a.pref - b2.pref || String(a.name).localeCompare(String(b2.name), "ar"));
      const out = hits.slice(0, 20).map((h) => ({ slug: h.slug, name: h.name }));
      try {
        await (env.rawDB || env.DB).prepare(`INSERT INTO audit_log(tenant_id,user_id,user_name,branch_id,action,entity,entity_id,details) VALUES(0,NULL,'public',NULL,'public_pharmacy_search','tenants','',?)`).bind(("q=" + q).slice(0, 80) + " \u2192 " + out.length).run();
      } catch {
      }
      return json2({ ok: true, results: out, count: out.length }, 200, NO_STORE);
    }
    if (path === "/api/tenant/delete-download" && req.method === "POST") {
      const tr = tenantRow && tenantRow.id > 1 ? tenantRow : slug ? await one(rawEnv, `SELECT * FROM tenants WHERE slug=?`, slug).catch(() => null) : null;
      if (!tr) return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629 \u2014 \u0645\u0645\u0643\u0646 \u062A\u0643\u0648\u0646 \u0627\u062A\u062D\u0630\u0641\u062A \u0646\u0647\u0627\u0626\u064A\u064B\u0627", 404);
      if (tr.status !== "pending_delete") return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u062F\u064A \u0645\u0634 \u0645\u062C\u062F\u0648\u0644\u0629 \u0644\u0644\u062D\u0630\u0641", 400);
      if (tr.delete_scheduled_at && tr.delete_scheduled_at <= (/* @__PURE__ */ new Date()).toISOString()) {
        await purgeTenant(rawEnv, tr).catch(() => {
        });
        return err("\u0627\u0646\u062A\u0647\u062A \u0645\u0647\u0644\u0629 \u0627\u0644\u064024 \u0633\u0627\u0639\u0629 \u0648\u0627\u062A\u062D\u0630\u0641\u062A \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0646\u0647\u0627\u0626\u064A\u064B\u0627", 410);
      }
      const u = await one(rawEnv, `SELECT * FROM users WHERE email=? AND tenant_id=? AND role='owner' AND active=1`, String(b.email || "").trim().toLowerCase(), tr.id).catch(() => null);
      if (!u || !await verifyPw(b.password || "", u.password_hash)) return err("\u0628\u0631\u064A\u062F \u0645\u0627\u0644\u0643 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629", 401);
      const tenv = tenantEnv(rawEnv, tr.id), fmt = String(b.format || "zip");
      const tables = {};
      for (const t of BACKUP_TABLES) {
        try {
          tables[t] = await all(tenv, `SELECT * FROM ${t}`);
        } catch {
          tables[t] = [];
        }
      }
      if (tables.users) tables.users = tables.users.map(({ password_hash, pin_hash, ...x }) => x);
      if (tables.settings) tables.settings = tables.settings.filter((r) => !SETTINGS_SECRET.has(r.key));
      await audit(tenv, u, "tenant_delete_download", "tenants", tr.id, fmt).catch(() => {
      });
      const stamp = todayStr();
      if (fmt === "json") return new Response(JSON.stringify({ exported_at: (/* @__PURE__ */ new Date()).toISOString(), pharmacy: tr.name, slug: tr.slug, delete_scheduled_at: tr.delete_scheduled_at, tables }, null, 1), { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${tr.slug}-backup-${stamp}.json"` } });
      const csvMap = { "csv-products": ["products", "\u0627\u0644\u0623\u0635\u0646\u0627\u0641"], "csv-sales": ["sales", "\u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A"], "csv-customers": ["customers", "\u0627\u0644\u0639\u0645\u0644\u0627\u0621"], "csv-suppliers": ["suppliers", "\u0627\u0644\u0645\u0648\u0631\u062F\u0648\u0646"] };
      if (csvMap[fmt]) {
        const [t] = csvMap[fmt];
        return new Response(csvOf(tables[t] || []), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${tr.slug}-${t}-${stamp}.csv"` } });
      }
      const files = [
        { name: "backup.json", data: JSON.stringify({ exported_at: (/* @__PURE__ */ new Date()).toISOString(), pharmacy: tr.name, slug: tr.slug, tables }, null, 1) },
        { name: "products.csv", data: csvOf(tables.products || []) },
        { name: "sales.csv", data: csvOf(tables.sales || []) },
        { name: "customers.csv", data: csvOf(tables.customers || []) },
        { name: "suppliers.csv", data: csvOf(tables.suppliers || []) },
        { name: "README.txt", data: "\u0646\u0633\u062E\u0629 \u0635\u064A\u062F\u0644\u064A\u0629 " + tr.name + " \u0642\u0628\u0644 \u0627\u0644\u062D\u0630\u0641 \u0627\u0644\u0646\u0647\u0627\u0626\u064A \u0627\u0644\u0645\u062C\u062F\u0648\u0644 \u0641\u064A " + (tr.delete_scheduled_at || "") + " UTC\r\nbackup.json: \u0627\u0644\u0646\u0633\u062E\u0629 \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629 \u0627\u0644\u0643\u0627\u0645\u0644\u0629. \u0645\u0644\u0641\u0627\u062A CSV \u062A\u0641\u062A\u062D \u0641\u064A Excel." }
      ];
      return new Response(makeZip(files), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${tr.slug}-files-${stamp}.zip"` } });
    }
    if (path === "/api/license/activate" && req.method === "POST") {
      const key = String(b.license_key || "").trim();
      const payload = await verifyLicenseKey(rawEnv, key);
      if (!payload) return err("\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D \u0623\u0648 \u0645\u0639\u062F\u0651\u0644");
      {
        const revA = await revokedUid(rawEnv, payload.uid);
        if (revA) return err("\u062A\u0645 \u0625\u0644\u063A\u0627\u0621 \u0647\u0630\u0627 \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      }
      const today = todayStr();
      if (payload.exp && payload.exp < today) return err("\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0645\u0646\u062A\u0647\u064A \u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629 \u0641\u064A " + payload.exp + " \u2014 \u0627\u0637\u0644\u0628 \u0645\u0641\u062A\u0627\u062D\u064B\u0627 \u062C\u062F\u064A\u062F\u064B\u0627 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 402);
      const row = await one(rawEnv, `SELECT * FROM licenses WHERE license_uid=?`, payload.uid).catch(() => null);
      const licTyp = licenseTypeOf(payload, row);
      const isCloudEnv = !!rawEnv.LICENSE_PRIVATE_KEY;
      if (licTyp === "local" && isCloudEnv) return err("\u062F\u0647 \u0645\u0641\u062A\u0627\u062D \u062A\u0631\u062E\u064A\u0635 \u0645\u062D\u0644\u064A (\u0644\u0644\u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0645\u0633\u062A\u0642\u0644) \u2014 \u0645\u0627 \u064A\u0634\u062A\u063A\u0644\u0634 \u0639\u0644\u0649 \u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0627\u0644\u0633\u062D\u0627\u0628\u064A. \u0627\u0637\u0644\u0628 \u0645\u0641\u062A\u0627\u062D \u062A\u0631\u062E\u064A\u0635 \u0633\u062D\u0627\u0628\u064A \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      if (licTyp === "cloud" && !isCloudEnv) return err("\u062F\u0647 \u0645\u0641\u062A\u0627\u062D \u062A\u0631\u062E\u064A\u0635 \u0633\u062D\u0627\u0628\u064A \u2014 \u0645\u0627 \u064A\u0634\u062A\u063A\u0644\u0634 \u0639\u0644\u0649 \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0645\u062D\u0644\u064A \u0627\u0644\u0645\u0633\u062A\u0642\u0644. \u0627\u0637\u0644\u0628 \u0645\u0641\u062A\u0627\u062D \u062A\u0631\u062E\u064A\u0635 \u0645\u062D\u0644\u064A \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      if (row && row.status === "revoked") return err("\u062A\u0645 \u0625\u0644\u063A\u0627\u0621 \u0647\u0630\u0627 \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      if (row && row.status === "disabled") return err("\u0647\u0630\u0627 \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0645\u0639\u0637\u0651\u0644 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      if (row && row.license_key && row.license_key !== key) return err("\u062F\u0647 \u0645\u0641\u062A\u0627\u062D \u0642\u062F\u064A\u0645 \u2014 \u0627\u0633\u062A\u062E\u062F\u0645 \u0623\u062D\u062F\u062B \u0645\u0641\u062A\u0627\u062D \u062A\u062C\u062F\u064A\u062F \u0648\u0635\u0644\u0643 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      if (row && row.expires_at && row.expires_at < today) return err("\u0627\u0646\u062A\u0647\u062A \u0635\u0644\u0627\u062D\u064A\u0629 \u0647\u0630\u0627 \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0641\u064A " + row.expires_at + " \u2014 \u0627\u0637\u0644\u0628 \u0645\u0641\u062A\u0627\u062D \u062A\u062C\u062F\u064A\u062F \u062C\u062F\u064A\u062F \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 402);
      let target = null;
      if (row && row.tenant_id && row.tenant_id > 1) target = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, row.tenant_id);
      if (!target && tenantRow && tenantRow.id > 1 && tenantRow.license_uid === payload.uid) target = tenantRow;
      if (target) {
        if (target.status === "pending_delete") return errX("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u062F\u064A \u0645\u062C\u062F\u0648\u0644\u0629 \u0644\u0644\u062D\u0630\u0641 \u0627\u0644\u0646\u0647\u0627\u0626\u064A \u0648\u0645\u0645\u0646\u0648\u0639 \u062F\u062E\u0648\u0644\u0647\u0627 \u2014 \u0646\u0632\u0651\u0644 \u0646\u0633\u062E\u062A\u0643 \u0645\u0646 \u0634\u0627\u0634\u0629 \u0627\u0644\u062A\u062D\u0630\u064A\u0631 \u0642\u0628\u0644 \u0645\u0648\u0639\u062F \u0627\u0644\u062D\u0630\u0641", 403, { code: "pending_delete", license: { valid: false, pending_delete: true, delete_scheduled_at: target.delete_scheduled_at || null, effective_status: "pending_delete", client_name: target.name, slug: target.slug } });
        if (target.status !== "active" && target.disabled_key && key === target.disabled_key)
          return errX("\u0627\u0644\u0633\u064A\u0633\u062A\u0645 \u0645\u0639\u0637\u0651\u0644 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643" + (target.disable_reason ? " \u2014 \u0627\u0644\u0633\u0628\u0628: " + target.disable_reason : "") + ". \u062A\u0648\u0627\u0635\u0644 \u0645\u0639 \u0627\u0644\u0645\u0627\u0644\u0643 \u0644\u0644\u062D\u0635\u0648\u0644 \u0639\u0644\u0649 \u0645\u0641\u062A\u0627\u062D \u062C\u062F\u064A\u062F \u0644\u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u062A\u0641\u0639\u064A\u0644.", 403, { code: "disabled", license: { valid: false, disabled: true, disable_reason: target.disable_reason || "", effective_status: "disabled", client_name: target.name, plan: target.plan, expires_at: target.expires_at || "", tenant_id: target.id, slug: target.slug } });
        if (!tenantState(target).valid && target.expires_at && payload.exp && payload.exp <= target.expires_at) return err("\u062F\u0647 \u0645\u0641\u062A\u0627\u062D \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u0646\u062A\u0647\u064A\u0629 \u2014 \u0623\u062F\u062E\u0644 \u0645\u0641\u062A\u0627\u062D \u062A\u0633\u062C\u064A\u0644/\u062A\u062C\u062F\u064A\u062F \u062C\u062F\u064A\u062F \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u0644\u0641\u062A\u0631\u0629 \u062C\u062F\u064A\u062F\u0629", 402);
        if (tenantRow && tenantRow.id > 1 && tenantRow.id !== target.id) return err("\u0627\u0644\u0645\u0641\u062A\u0627\u062D \u062F\u0647 \u062E\u0627\u0635 \u0628\u0635\u064A\u062F\u0644\u064A\u0629 \u062A\u0627\u0646\u064A\u0629 \u2014 \u0627\u0641\u062A\u062D \u0631\u0627\u0628\u0637 \u0635\u064A\u062F\u0644\u064A\u062A\u0643 \u0623\u0648 \u0633\u062C\u0651\u0644 \u062F\u062E\u0648\u0644\u0643 \u0645\u0646\u0647\u0627", 403);
        if (sessUser && !sessUser.is_super && (sessUser.tenant_id || 1) !== target.id) return err("\u0627\u0644\u0645\u0641\u062A\u0627\u062D \u062F\u0647 \u062E\u0627\u0635 \u0628\u0635\u064A\u062F\u0644\u064A\u0629 \u062A\u0627\u0646\u064A\u0629", 403);
        const devId = deviceIdOf(req, b, url);
        if (!devId) return err("\u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u062C\u0647\u0627\u0632 \u0645\u0637\u0644\u0648\u0628 \u0644\u062A\u0641\u0639\u064A\u0644 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632 \u2014 \u062D\u062F\u0651\u062B \u0627\u0644\u0635\u0641\u062D\u0629 \u0648\u062D\u0627\u0648\u0644 \u062A\u0627\u0646\u064A", 400);
        if (tenantState(target).valid && !sessUser && !(tenantRow && tenantRow.id === target.id)) return errX("\u0627\u0641\u062A\u062D \u0631\u0627\u0628\u0637 \u0635\u064A\u062F\u0644\u064A\u062A\u0643 \u0623\u0648 \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0645\u0636\u0628\u0648\u0637 \u0639\u0644\u064A\u0647\u0627\u060C \u0648\u0647\u062A\u0638\u0647\u0631 \u0634\u0627\u0634\u0629 \u0625\u062F\u062E\u0627\u0644 \u0645\u0641\u062A\u0627\u062D \u062A\u0641\u0639\u064A\u0644 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632", 401, { code: "login_required" });
        const maxDev = target.max_devices === void 0 || target.max_devices === null ? row?.max_activations ?? 5 : +target.max_devices;
        const daBefore = await deviceActivation(rawEnv, { ...target, max_devices: maxDev }, devId);
        if (maxDev > 0 && !daBefore.activated && daBefore.count >= maxDev)
          return err(target.plan === "free" ? "\u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u062C\u0627\u0646\u064A\u0629 \u062A\u0634\u0645\u0644 3 \u0623\u062C\u0647\u0632\u0629 \u2014 \u0631\u0642\u0651\u064A \u0627\u0644\u062E\u0637\u0629 \u0644\u0625\u0636\u0627\u0641\u0629 \u0623\u062C\u0647\u0632\u0629" : "\u0648\u0635\u0644\u062A \u0644\u062D\u062F \u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u0645\u0633\u0645\u0648\u062D (" + maxDev + " \u0623\u062C\u0647\u0632\u0629) \u2014 \u0627\u0644\u0645\u0641\u062A\u0627\u062D \u0627\u062A\u0633\u062A\u062E\u062F\u0645 " + daBefore.count + " \u0645\u0631\u0627\u062A \u0648\u0644\u0627 \u064A\u0645\u0643\u0646 \u062A\u0641\u0639\u064A\u0644 \u062C\u0647\u0627\u0632 \u0625\u0636\u0627\u0641\u064A. \u062A\u0648\u0627\u0635\u0644 \u0645\u0639 \u0627\u0644\u0645\u0627\u0644\u0643 \u0644\u0632\u064A\u0627\u062F\u0629 \u0627\u0644\u062D\u062F \u0623\u0648 \u0625\u0644\u063A\u0627\u0621 \u062C\u0647\u0627\u0632 \u0642\u062F\u064A\u0645", 403);
        const keepExp = payload.exp && (!target.expires_at || payload.exp > target.expires_at) ? payload.exp : target.expires_at || "";
        await run(
          rawEnv,
          `UPDATE tenants SET status='active',disable_reason='',disabled_at=NULL,disabled_key='',license_uid=?,expires_at=?,activation_required=1 WHERE id=?`,
          payload.uid,
          keepExp,
          target.id
        );
        if (row) await run(
          rawEnv,
          `UPDATE licenses SET status='active',plan=?,expires_at=?,max_branches=?,max_users=?,max_activations=?,license_key=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
          target.plan || row.plan,
          keepExp,
          target.max_branches || 0,
          target.max_users || 0,
          maxDev,
          key,
          row.id
        );
        await run(
          rawEnv,
          `INSERT INTO license_activations(license_uid,install_id,device_name,client_name,tenant_id,user_id,user_email) VALUES(?,?,?,?,?,?,?) ON CONFLICT(license_uid,install_id) DO UPDATE SET device_name=excluded.device_name,last_seen_at=CURRENT_TIMESTAMP,status='active',tenant_id=excluded.tenant_id,user_id=excluded.user_id,user_email=excluded.user_email`,
          payload.uid,
          devId,
          String(b.device_name || "").slice(0, 120),
          payload.client || target.name,
          target.id,
          sessUser?.id || null,
          sessUser?.email || ""
        );
        const fresh = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, target.id);
        const st = tenantState(fresh);
        const daAfter = await deviceActivation(rawEnv, fresh, devId);
        await alertTenantEvent(rawEnv, fresh, "\u2705 \u0627\u062A\u0641\u0639\u0651\u0644 \u062C\u0647\u0627\u0632 \u062C\u062F\u064A\u062F \u0644\u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + fresh.name + "\xBB (/?t=" + fresh.slug + ")" + (b.device_name ? " \u2014 " + String(b.device_name).slice(0, 60) : "") + " \u2014 \u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u0645\u0641\u0639\u0651\u0644\u0629 " + daAfter.count + (daAfter.max_devices ? " \u0645\u0646 " + daAfter.max_devices : "") + "\u060C \u0627\u0644\u062E\u0637\u0629 " + (fresh.plan || "") + (fresh.expires_at ? " \u0644\u062D\u062F " + fresh.expires_at : "") + ".").catch(() => {
        });
        return json2({
          ok: true,
          reactivated: true,
          device_activated: true,
          activations: daAfter.count,
          max_devices: daAfter.max_devices,
          tenant: { id: fresh.id, slug: fresh.slug, name: fresh.name, plan: fresh.plan, expires_at: fresh.expires_at || "" },
          license: { activated: true, device_activated: true, device_activation_required: false, activations: daAfter.count, max_devices: daAfter.max_devices, valid: st.valid, expired: st.expired, trial_ended: false, effective_status: st.effective_status, client_name: fresh.name, plan: fresh.plan, expires_at: fresh.expires_at || "", days_left: st.days_left, max_branches: fresh.max_branches || 0, max_users: fresh.max_users || 0, tenant_id: fresh.id, slug: fresh.slug }
        });
      }
      if (tenantRow && tenantRow.id > 1) return err("\u0627\u0644\u0645\u0641\u062A\u0627\u062D \u062F\u0647 \u0645\u0634 \u0645\u0631\u0628\u0648\u0637 \u0628\u0635\u064A\u062F\u0644\u064A\u062A\u0643 \u2014 \u0627\u0637\u0644\u0628 \u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u062C\u062F\u064A\u062F \u0627\u0644\u062E\u0627\u0635 \u0628\u0647\u0627 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      const installId = String(b.install_id || "").slice(0, 80) || crypto.randomUUID();
      if (row && row.max_activations > 0) {
        const c = await one(env, `SELECT COUNT(*) n FROM license_activations WHERE license_uid=? AND status='active' AND install_id<>?`, payload.uid, installId);
        if (c.n >= row.max_activations) return err("\u0648\u0635\u0644 \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0644\u062D\u062F \u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062A\u0641\u0639\u064A\u0644 (" + row.max_activations + ") \u2014 \u062A\u0648\u0627\u0635\u0644 \u0645\u0639 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      }
      await run(env, `INSERT INTO license_activations(license_uid,install_id,device_name,client_name) VALUES(?,?,?,?) ON CONFLICT(license_uid,install_id) DO UPDATE SET device_name=excluded.device_name,last_seen_at=CURRENT_TIMESTAMP,status='active'`, payload.uid, installId, String(b.device_name || "").slice(0, 120), payload.client || "");
      const curInst = await installationRow(env);
      if (curInst && curInst.grandfather) return json2({ ok: true, license: licenseState(curInst) });
      if (licTyp === "local" && (!validEmail(payload.owner_email) || !String(payload.owner_pw_hash || "").startsWith("pbkdf2$")))
        return err("\u0627\u0644\u0645\u0641\u062A\u0627\u062D \u062F\u0647 \u0642\u062F\u064A\u0645 \u0648\u0645\u0634 \u0645\u0633\u062C\u0644 \u0639\u0644\u064A\u0647 \u0628\u0631\u064A\u062F \u0648\u0643\u0644\u0645\u0629 \u0633\u0631 \u0645\u0627\u0644\u0643 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u2014 \u0627\u0637\u0644\u0628 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u0625\u0639\u0627\u062F\u0629 \u0625\u0635\u062F\u0627\u0631/\u062A\u062C\u062F\u064A\u062F \u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0627\u0644\u0645\u062D\u0644\u064A \u0628\u0628\u064A\u0627\u0646\u0627\u062A \u062F\u062E\u0648\u0644 \u0627\u0644\u0645\u0627\u0644\u0643 \u0623\u0648\u0644\u064B\u0627", 403);
      await run(
        env,
        `INSERT INTO installation(id,install_id,license_uid,license_key,client_name,plan,expires_at,max_branches,max_users,features,grandfather,activated_at,last_validated_at) VALUES(1,?,?,?,?,?,?,?,?,?,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET install_id=excluded.install_id,license_uid=excluded.license_uid,license_key=excluded.license_key,client_name=excluded.client_name,plan=excluded.plan,expires_at=excluded.expires_at,max_branches=excluded.max_branches,max_users=excluded.max_users,features=excluded.features,grandfather=0,activated_at=CURRENT_TIMESTAMP,last_validated_at=CURRENT_TIMESTAMP`,
        installId,
        payload.uid,
        key,
        payload.client || "",
        payload.plan || "standard",
        payload.exp || "",
        +payload.max_branches || 0,
        +payload.max_users || 0,
        Array.isArray(payload.features) ? payload.features.join(",") : String(payload.features || "")
      );
      const ownerId = licTyp === "local" ? await ensureLocalOwner(env, payload) : null;
      return json2({ ok: true, owner_email: payload.owner_email || "", owner_created: !!ownerId, license: licenseState(await installationRow(env)) });
    }
    if (path === "/api/license/validate" && req.method === "POST") {
      const payload = await verifyLicenseKey(env, b.license_key);
      if (!payload) return err("\u0645\u0641\u062A\u0627\u062D \u063A\u064A\u0631 \u0635\u062D\u064A\u062D");
      const rev = await revokedUid(env, payload.uid);
      if (rev) return json2({ ok: true, valid: false, status: "revoked", revoked_at: rev.revoked_at, license_type: licenseTypeOf(payload, null), expires_at: payload.exp || "", client_name: payload.client || "" });
      const row = await one(env, `SELECT * FROM licenses WHERE license_uid=?`, payload.uid).catch(() => null);
      const today = todayStr();
      if (row && b.install_id) await run(env, `INSERT INTO license_activations(license_uid,install_id,device_name,client_name) VALUES(?,?,?,?) ON CONFLICT(license_uid,install_id) DO UPDATE SET last_seen_at=CURRENT_TIMESTAMP`, payload.uid, String(b.install_id).slice(0, 80), String(b.device_name || "").slice(0, 120), payload.client || "").catch(() => {
      });
      return json2({ ok: true, valid: (!payload.exp || payload.exp >= today) && (!row || row.status === "active"), status: row ? row.status : "signed_only", license_type: licenseTypeOf(payload, row), expires_at: payload.exp || "", client_name: payload.client || "" });
    }
    const gate = await licenseGate(env);
    if (gate) return gate;
    if (path === "/api/login/pin" && req.method === "POST") {
      const u = await one(rawEnv, `SELECT * FROM users WHERE email=? AND active=1`, (b.email || "").trim().toLowerCase());
      if (!u || !u.pin_hash || !await verifyPw(String(b.pin || ""), u.pin_hash)) return err("\u0627\u0644\u0628\u0631\u064A\u062F \u0623\u0648 \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u063A\u064A\u0631 \u0635\u062D\u064A\u062D", 401);
      const tenv = tenantEnv(rawEnv, u.tenant_id || 1);
      const st = await getSettings(tenv);
      if (st.cashier_pin_enabled !== "1") return err("\u0627\u0644\u062F\u062E\u0648\u0644 \u0628\u0640\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u062A\u0648\u0642\u0641 \u0641\u064A \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A", 403);
      if (!u.is_super && (u.tenant_id || 1) !== 1) {
        const ut = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, u.tenant_id).catch(() => null);
        if (ut && !tenantState(ut).valid) return tenantLockErr(ut);
      }
      const t = crypto.randomUUID() + crypto.randomUUID();
      await run(env, `INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,datetime('now','+30 days'))`, t, u.id);
      await audit(tenv, u, "login_pin", "users", u.id, u.role);
      return json2({ ok: true, user: { id: u.id, name: u.name, email: u.email, role: u.role, tenant_id: u.tenant_id || 1, is_super: u.is_super || 0 }, session_token: t, token_type: "cookie", cookie_name: "pharm_session", expires_in: 2592e3 }, 200, { "set-cookie": `pharm_session=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` });
    }
    if (path === "/api/login" && req.method === "POST") {
      const u = await one(rawEnv, `SELECT * FROM users WHERE email=? AND active=1`, (b.email || "").trim().toLowerCase());
      if (!u || !await verifyPw(b.password || "", u.password_hash)) {
        await audit(env, { name: "(\u062F\u062E\u0648\u0644 \u0641\u0627\u0634\u0644)", branch_id: null, ip: clientIp(req) }, "login_failed", "users", "", String((b.email || "").slice(0, 120)));
        return err("\u0627\u0644\u0628\u0631\u064A\u062F \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629", 401);
      }
      const explicitSlug = String(url.searchParams.get("t") || b.tenant_slug || "").trim().toLowerCase();
      if (explicitSlug && !u.is_super && tenantRow && tenantRow.id > 1 && (u.tenant_id || 1) !== tenantRow.id) return err("\u0627\u0644\u0628\u0631\u064A\u062F \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629", 401);
      if (!u.is_super && (u.tenant_id || 1) !== 1) {
        const ut = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, u.tenant_id).catch(() => null);
        if (ut && !tenantState(ut).valid) return tenantLockErr(ut);
      }
      const t = crypto.randomUUID() + crypto.randomUUID();
      await run(env, `INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,datetime('now','+30 days'))`, t, u.id);
      await audit(tenantEnv(rawEnv, u.tenant_id || 1), u, "login", "users", u.id, u.role);
      return json2({ ok: true, user: { id: u.id, name: u.name, email: u.email, role: u.role, tenant_id: u.tenant_id || 1, is_super: u.is_super || 0 }, session_token: t, token_type: "cookie", cookie_name: "pharm_session", expires_in: 2592e3 }, 200, { "set-cookie": `pharm_session=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` });
    }
    if (path === "/api/signup" && req.method === "POST") {
      const ip0 = clientIp(req);
      const rl = await rateLimit(env, "signup_" + ip0, 5, 3600);
      if (!rl.ok) return json2({ ok: false, error: "\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u062A\u0633\u062C\u064A\u0644 \u0643\u062A\u064A\u0631 \u0645\u0646 \u0646\u0641\u0633 \u0627\u0644\u0634\u0628\u0643\u0629 \u2014 \u0627\u0633\u062A\u0646\u0649 \u0634\u0648\u064A\u0629 \u0648\u062C\u0631\u0651\u0628 \u062A\u0627\u0646\u064A", code: "rate_limited" }, 429, NO_STORE);
      const nm = String(b.name || "").trim().slice(0, 120);
      const onm = String(b.owner_name || "").trim().slice(0, 80);
      const ph = String(b.phone || "").replace(/[^0-9+]/g, "").trim();
      const em = String(b.email || "").trim().toLowerCase();
      const pw = String(b.password || "");
      if (nm.length < 3) return err("\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 (\u0663 \u062D\u0631\u0648\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644)");
      if (onm.length < 3) return err("\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0645\u0627\u0644\u0643 (\u0663 \u062D\u0631\u0648\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644)");
      if (!/^(\+?20)?0?1[0125][0-9]{8}$/.test(ph)) return err("\u0631\u0642\u0645 \u0645\u0648\u0628\u0627\u064A\u0644 \u0645\u0635\u0631\u064A \u0635\u062D\u064A\u062D \u0645\u0637\u0644\u0648\u0628 \u2014 \u0645\u062B\u0627\u0644 01012345678");
      if (!validEmail(em)) return err("\u0628\u0631\u064A\u062F \u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0635\u062D\u064A\u062D \u0645\u0637\u0644\u0648\u0628");
      if (pw.length < 10) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644");
      if (await one(rawEnv, `SELECT id FROM users WHERE email=?`, em)) return err("\u0627\u0644\u0628\u0631\u064A\u062F \u062F\u0647 \u0645\u0633\u062C\u0644 \u0628\u0627\u0644\u0641\u0639\u0644 \u2014 \u0627\u0639\u0645\u0644 \u062A\u0633\u062C\u064A\u0644 \u062F\u062E\u0648\u0644 \u0623\u0648 \u0643\u0644\u0651\u0645\u0646\u0627", 409);
      let slug2 = "";
      for (let i = 0; i < 5; i++) {
        const cand = "ph-" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
        if (!await one(rawEnv, `SELECT id FROM tenants WHERE slug=?`, cand)) {
          slug2 = cand;
          break;
        }
      }
      if (!slug2) return err("\u062A\u0639\u0630\u0631 \u062A\u062C\u0647\u064A\u0632 \u0631\u0627\u0628\u0637 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u2014 \u062C\u0631\u0651\u0628 \u062A\u0627\u0646\u064A", 500);
      const tcode = await allocTenantCode(rawEnv, nm, slug2);
      const bpref = await allocBarcodePrefixFor(rawEnv, tcode);
      const tr = await run(rawEnv, `INSERT INTO tenants(slug,name,status,plan,license_uid,expires_at,max_branches,max_users,activation_required,max_devices,code,barcode_prefix) VALUES(?,?,'pending_activation','pending','','',1,5,1,5,?,?)`, slug2, nm, tcode, bpref);
      const tid = tr.meta.last_row_id;
      const br = await run(rawEnv, `INSERT INTO branches(tenant_id,name,address,code,active) VALUES(?,?,'','MAIN',1)`, tid, "\u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A");
      const ownerHash = await hashPw(pw);
      await run(rawEnv, `INSERT INTO users(tenant_id,name,email,password_hash,role,phone,branch_id,active,is_super) VALUES(?,?,?,?,'owner',?,?,1,0)`, tid, onm, em, ownerHash, ph, br.meta.last_row_id);
      for (const a of DEFAULT_ACCOUNTS) await run(rawEnv, `INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(?,?,?,?)`, tid, ...a).catch(() => {
      });
      await audit(tenantEnv(rawEnv, tid), null, "tenant_signup", "tenants", tid, (nm + " \xB7 " + onm + " \xB7 " + ph + " \xB7 " + em).slice(0, 300)).catch(() => {
      });
      await sendTelegramToLinkedUsers(rawEnv, "\u{1F195} \u0635\u064A\u062F\u0644\u064A\u0629 \u062C\u062F\u064A\u062F\u0629 \u0633\u062C\u0644\u062A \u0645\u0646 \u0627\u0644\u0645\u0648\u0642\u0639\n\u0627\u0644\u0627\u0633\u0645: " + nm + "\n\u0627\u0644\u0645\u0627\u0644\u0643: " + onm + "\n\u0645\u0648\u0628\u0627\u064A\u0644: " + ph + "\n\u0625\u064A\u0645\u064A\u0644: " + em + "\n\u0627\u0644\u0631\u0627\u0628\u0637: /?t=" + slug2 + "\n\u0627\u0644\u062D\u0627\u0644\u0629: \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0625\u0635\u062F\u0627\u0631 \u0645\u0641\u062A\u0627\u062D \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0645\u0646 \u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0627\u0644\u0643", { role: "owner", tenantIds: [1] }).catch(() => {
      });
      return json2({ ok: true, slug: slug2, name: nm, status: "pending_activation", whatsapp: "01206705729" }, 200, NO_STORE);
    }
    let user = await auth(req, env);
    if (user) user.ip = clientIp(req);
    if (!user) return err("\u0633\u062C\u0651\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0623\u0648\u0644\u064B\u0627", 401);
    if (path === "/api/me" && req.method === "PATCH") {
      const nm = b.name === void 0 ? null : String(b.name || "").trim().slice(0, 80);
      const ph = b.phone === void 0 ? null : String(b.phone || "").replace(/[^0-9+]/g, "").trim();
      const em = b.email === void 0 ? null : String(b.email || "").trim().toLowerCase();
      const av = b.avatar === void 0 ? null : String(b.avatar || "");
      if (nm !== null && nm.length < 2) return err("\u0627\u0644\u0627\u0633\u0645 \u0642\u0635\u064A\u0631 \u062C\u062F\u064B\u0627");
      if (ph !== null && ph && !/^(\+?20)?0?1[0125][0-9]{8}$/.test(ph)) return err("\u0631\u0642\u0645 \u0645\u0648\u0628\u0627\u064A\u0644 \u0645\u0635\u0631\u064A \u0635\u062D\u064A\u062D \u0645\u0637\u0644\u0648\u0628 \u2014 \u0645\u062B\u0627\u0644 01012345678");
      if (em !== null && !validEmail(em)) return err("\u0628\u0631\u064A\u062F \u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0635\u062D\u064A\u062D \u0645\u0637\u0644\u0648\u0628");
      if (av !== null && av) {
        if (av.length > 204800) return err("\u0627\u0644\u0635\u0648\u0631\u0629 \u0643\u0628\u064A\u0631\u0629 \u2014 \u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 \u0662\u0660\u0660 \u0643\u064A\u0644\u0648\u0628\u0627\u064A\u062A");
        if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(av)) return err("\u0627\u0644\u0635\u0648\u0631\u0629 \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 JPG \u0623\u0648 PNG \u0623\u0648 WebP");
      }
      const cur = await one(rawEnv, `SELECT * FROM users WHERE id=?`, user.id);
      if (!cur) return err("\u0627\u0644\u062D\u0633\u0627\u0628 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const emailChanged = em !== null && em !== String(cur.email || "").toLowerCase();
      if (emailChanged) {
        if (!String(b.current_password || "")) return err("\u0639\u0634\u0627\u0646 \u062A\u063A\u064A\u0651\u0631 \u0627\u0644\u0625\u064A\u0645\u064A\u0644 \u0644\u0627\u0632\u0645 \u062A\u0643\u062A\u0628 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0627\u0644\u062D\u0627\u0644\u064A\u0629");
        if (!await verifyPw(String(b.current_password || ""), cur.password_hash)) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0627\u0644\u062D\u0627\u0644\u064A\u0629 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629", 403);
        const dup = await one(rawEnv, `SELECT id FROM users WHERE email=? AND id<>?`, em, user.id);
        if (dup) return err("\u0627\u0644\u0628\u0631\u064A\u062F \u062F\u0647 \u0645\u0633\u062C\u0644 \u0628\u0627\u0644\u0641\u0639\u0644 \u0644\u062D\u0633\u0627\u0628 \u062A\u0627\u0646\u064A", 409);
      }
      const sets = [], vals = [];
      if (nm !== null) {
        sets.push("name=?");
        vals.push(nm);
      }
      if (ph !== null) {
        sets.push("phone=?");
        vals.push(ph);
      }
      if (em !== null) {
        sets.push("email=?");
        vals.push(em);
      }
      if (av !== null) {
        sets.push("avatar=?");
        vals.push(av);
      }
      if (!sets.length) return json2({ ok: true, user });
      await run(rawEnv, `UPDATE users SET ${sets.join(",")} WHERE id=?`, ...vals, user.id);
      await audit(env, user, "profile_update", "users", user.id, [nm !== null ? "name" : "", ph !== null ? "phone" : "", em !== null ? "email" : "", av !== null ? "avatar" : ""].filter(Boolean).join(","));
      const fresh = await one(rawEnv, `SELECT id,name,email,role,phone,branch_id,tenant_id,is_super,COALESCE(avatar,'') avatar FROM users WHERE id=?`, user.id);
      return json2({ ok: true, user: fresh });
    }
    if (path === "/api/me") return json2({ ok: true, user });
    if (path === "/api/settings/telegram/link" && req.method === "GET") return json2(await telegramLinkStatus(env, user));
    if (path === "/api/settings/telegram/link-code" && req.method === "POST") {
      const tid = +env.tenant_id || 1;
      const rl = await rateLimit(env, "tg_link_code_" + tid + "_" + user.id, 5, 600);
      if (!rl.ok) return errX("\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0643\u062A\u064A\u0631 \u0644\u062A\u0648\u0644\u064A\u062F \u0643\u0648\u062F \u0627\u0644\u0631\u0628\u0637 \u2014 \u0627\u0633\u062A\u0646\u0649 " + Math.ceil(rl.resetIn / 60) + " \u062F\u0642\u064A\u0642\u0629", 429, { code: "rate_limited", retry_after: rl.resetIn });
      const result = await createTelegramLinkCode(env, user);
      if (!result.ok) return errX(result.error, result.status, { code: result.code || "telegram_unavailable" });
      await audit(env, user, "telegram_link_code_create", "telegram", "", "expires=" + result.expires_at);
      return json2(result);
    }
    if (path === "/api/settings/telegram/unlink" && req.method === "POST") {
      const result = await unlinkTelegramAccount(env, user);
      await audit(env, user, "telegram_unlink", "telegram", "", result.unlinked ? "unlinked" : "not_linked");
      return json2(result);
    }
    if (path === "/api/coupon/preview" && req.method === "POST") {
      const cc = await couponCalc(b.code, num(b.subtotal));
      if (cc.error) return err(cc.error);
      return json2({ ok: true, discount: cc.disc });
    }
    if (path === "/api/logout") {
      await run(env, `DELETE FROM sessions WHERE token=?`, cookie(req, "pharm_session"));
      return json2({ ok: true }, 200, { "set-cookie": "pharm_session=; Path=/; Max-Age=0" });
    }
    if (path === "/api/change-password" && req.method === "POST") {
      const u = await one(env, `SELECT * FROM users WHERE id=?`, user.id);
      if (!await verifyPw(b.current || "", u.password_hash)) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0627\u0644\u062D\u0627\u0644\u064A\u0629 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629");
      if ((b.next || "").length < 10) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0627\u0644\u062C\u062F\u064A\u062F\u0629 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644");
      await run(env, `UPDATE users SET password_hash=? WHERE id=?`, await hashPw(b.next), user.id);
      await audit(env, user, "change_password", "users", user.id, "");
      return json2({ ok: true });
    }
    if (path === "/api/context") {
      const settings = Object.fromEntries((await all(env, `SELECT key,value FROM settings`)).map((r) => [r.key, r.value]));
      return json2({ ok: true, user, tenant: tenantRow ? { id: tenantRow.id, slug: tenantRow.slug, name: tenantRow.name, plan: tenantRow.plan, code: tenantRow.code || "", pharmacy_code: tenantRow.code || "", barcode_prefix: tenantRow.barcode_prefix || "" } : null, settings: publicSettings({ ...SETTINGS_DEFAULTS, ...settings }, user), license: tenantRow && tenantRow.id !== 1 ? { activated: true, valid: tenantState(tenantRow).valid, expired: tenantState(tenantRow).expired, trial_ended: tenantState(tenantRow).trial_ended, effective_status: tenantState(tenantRow).effective_status, client_name: tenantRow.name, plan: tenantRow.plan, expires_at: tenantRow.expires_at || "", days_left: tenantState(tenantRow).days_left } : licenseState(await installationRow(env)) }, 200, NO_STORE);
    }
    if (path === "/api/bootstrap") {
      const _raw = env.rawDB || env.DB;
      const _p = /* @__PURE__ */ __name((sql, ...a) => env.DB.prepare(sql).bind(...a), "_p");
      const _stmts = [
        _p(`SELECT key,value FROM settings`),
        _p(`SELECT p.*,COALESCE((SELECT SUM(qty_strips) FROM batches WHERE product_id=p.id AND expiry_date>=date('now')),0) stock,(SELECT MIN(expiry_date) FROM batches WHERE product_id=p.id AND qty_strips>0) nearest_expiry FROM products p WHERE p.active=1 ORDER BY p.name`),
        _p(`SELECT * FROM customers WHERE active=1 ORDER BY name`),
        _p(`SELECT * FROM suppliers WHERE active=1 ORDER BY name`),
        _p(`SELECT * FROM insurance_companies WHERE active=1 ORDER BY name`),
        _p(`SELECT * FROM offers WHERE active=1 AND (starts_at='' OR starts_at<=date('now')) AND (ends_at='' OR ends_at>=date('now'))`),
        _p(`SELECT br.*,u.name manager_name FROM branches br LEFT JOIN users u ON u.id=br.manager_id WHERE br.active=1`),
        _p(`SELECT b.product_id,COALESCE(b.branch_id,1) branch_id,SUM(b.qty_strips) stock,MIN(b.expiry_date) nearest_expiry FROM batches b WHERE b.qty_strips>0 AND b.expiry_date>=date('now') GROUP BY b.product_id,COALESCE(b.branch_id,1)`),
        _p(`SELECT * FROM branch_prices`),
        _p(`SELECT * FROM delivery_agents WHERE active=1`),
        _p(`SELECT * FROM shifts WHERE user_id=? AND status='open' ORDER BY id DESC`, user.id),
        _p(`SELECT id FROM backups WHERE kind='daily' AND period=? ORDER BY id DESC`, todayStr()),
        _p(`SELECT * FROM installation WHERE id=1`),
        user.role === "owner" ? _p(`SELECT id FROM branches WHERE active=1`) : _p(`SELECT branch_id id FROM user_branches WHERE user_id=?`, user.id)
      ];
      const [meta, dash, bres] = await Promise.all([appMeta(env).catch(() => null), dashboard(env).catch(() => null), _raw.batch(_stmts).catch(() => null)]);
      const RR = /* @__PURE__ */ __name((k) => bres && bres[k] && bres[k].results || [], "RR");
      const settings = Object.fromEntries(RR(0).map((r) => [r.key, r.value]));
      // (ميزة ٦) الربح للمالك (أو الدور المحدد في الإعدادات) — القرار هنا في
      // السيرفر، والواجهة بتعرض «—» لما الرقم ييجي null.
      if (dash) {
        const stP = Object.fromEntries(RR(0).map((r) => [r.key, r.value]));
        const minP = ["cashier", "pharmacist", "manager", "owner"].includes(stP.see_profit_min_role) ? stP.see_profit_min_role : "owner";
        if (!(await profitAllowed(env, user))) {
          dash.profit = null;
          dash.profit_hidden = true;
          // (بند ٣ v1.2.6) المصروفات كمان: المبيعات − المصروفات = صافي تقريبي،
          // فإخفاء الربح مع عرض المصروفات مش إخفاء حقيقي.
          if (dash.expenses !== undefined) dash.expenses = null;
        }
      }
      if (dash && user.role === "cashier") {
        dash.stock = { batches: dash.stock.batches, value: null };
      }
      const _inst = RR(12)[0] || null;
      const _bk = RR(11)[0] || null;
      let _ub = RR(13).map((x) => ({ id: x.id }));
      if (user.role !== "owner" && !_ub.length) _ub = [{ id: user.branch_id || 1 }];
      return json2({
        ok: true,
        app: meta,
        user,
        tenant: tenantRow ? { id: tenantRow.id, slug: tenantRow.slug, name: tenantRow.name, plan: tenantRow.plan } : null,
        settings: publicSettings({ ...SETTINGS_DEFAULTS, ...settings }, user),
        backup_info: _bk ? { exists: true, id: _bk.id, period: todayStr(), kind: "daily" } : null,
        license: tenantRow && tenantRow.id !== 1 ? { activated: true, valid: tenantState(tenantRow).valid, expired: tenantState(tenantRow).expired, trial_ended: tenantState(tenantRow).trial_ended, effective_status: tenantState(tenantRow).effective_status, client_name: tenantRow.name, plan: tenantRow.plan, expires_at: tenantRow.expires_at || "", days_left: tenantState(tenantRow).days_left } : licenseState(_inst),
        dashboard: dash,
        products: RR(1),
        customers: RR(2),
        suppliers: can(user, "pharmacist") ? RR(3) : [],
        insurance: RR(4),
        offers: RR(5),
        branches: RR(6),
        branch_stock: RR(7),
        user_branch_ids: _ub.map((x) => x.id),
        branch_prices: RR(8),
        agents: RR(9),
        shift: RR(10)[0] || null
      });
    }
    // (ميزة ١) تنبيهات ذكية للمالك عند فتح البرنامج: صلاحية قريبة، نقص مخزون،
    // وديون عملاء متأخرة — كل صف فيه معرّف عشان الواجهة توديك على الصنف/العميل.
    if (path === "/api/alerts" && req.method === "GET") {
      const st = await getSettings(env);
      const minRole = ["cashier", "pharmacist", "manager", "owner"].includes(st.alerts_min_role) ? st.alerts_min_role : "owner";
      // (بند ٣ v1.3.3) المدير بيشوف التنبيهات زي المالك — الحد الأدنى "owner"
      // كان بيخلي الرد hidden:true فشاشة التنبيهات تطلع فاضية للمدير.
      const alertsAllowed = can(user, minRole) || user.role === "manager" || user.role === "owner";
      if (!alertsAllowed) return json2({ ok: true, hidden: true, expiry: [], low: [], debts: [] });
      const days = [30, 60, 90].includes(+st.expiry_alert_days) ? +st.expiry_alert_days : 90;
      const expiry = await all(env, `SELECT b.id batch_id,b.product_id,p.name,b.batch_no,b.expiry_date,
          CAST(julianday(b.expiry_date)-julianday(date('now')) AS INTEGER) days_left,b.qty_strips
        FROM batches b JOIN products p ON p.id=b.product_id
        WHERE b.qty_strips>0 AND b.expiry_date<=date('now','+'||?||' days')
        ORDER BY b.expiry_date ASC LIMIT 50`, days).catch(() => []);
      const low = await all(env, `SELECT p.id product_id,p.name,p.min_stock,
          COALESCE(SUM(b.qty_strips),0) stock_strips,
          MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)) strips_per_box
        FROM products p LEFT JOIN batches b ON b.product_id=p.id AND b.qty_strips>0
        WHERE p.active=1 AND COALESCE(NULLIF(p.min_stock,''),0)>0
        GROUP BY p.id HAVING (COALESCE(SUM(b.qty_strips),0)/MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)))<=COALESCE(NULLIF(p.min_stock,''),0)
        ORDER BY stock_strips ASC LIMIT 50`).catch(() => []);
      const debts = await all(env, `SELECT c.id customer_id,c.name,c.phone,ROUND(COALESCE(c.balance,0),2) balance,
          (SELECT MAX(s.created_at) FROM sales s WHERE s.customer_id=c.id AND COALESCE(s.paid_credit,0)>COALESCE(s.credit_paid,0)) last_credit_sale
        FROM customers c WHERE COALESCE(c.balance,0)>0
        ORDER BY balance DESC LIMIT 50`).catch(() => []);
      return json2({ ok: true, hidden: false, expiry_days: days, expiry, low, debts });
    }
    if (path === "/api/dashboard") {
      const dash = await dashboard(env);
      const stD = await getSettings(env);
      const minD = ["cashier", "pharmacist", "manager", "owner"].includes(stD.see_profit_min_role) ? stD.see_profit_min_role : "owner";
      // (قرار حسن ٣٠ ديسمبر ٢٠٢٦) المدير زي المالك: بيشوف الربح وقيمة المخزون.
      const __moneyOK = await profitAllowed(env, user);
      if (!__moneyOK) {
        dash.profit = null;
        dash.profit_hidden = true;
      }
      // (بند ٧ v1.3.0) قيمة المخزون كانت مخفية عن الكاشير بس؛ أي دور تحت
      // see_profit_min_role كان بيشوفها فيقدر يستنتج حجم الشغل. نفس القاعدة.
      if (!__moneyOK) {
        dash.stock = { batches: dash.stock.batches, value: null };
      }
      return json2({ ok: true, dashboard: dash });
    }
    const altM = path.match(/^\/api\/products\/(\d+)\/alternatives$/);
    if (path === "/api/alternatives" || altM) {
      const pid = altM ? altM[1] : url.searchParams.get("id");
      const p = await one(env, `SELECT * FROM products WHERE id=?`, pid);
      if (!p) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const ing = String(p.active_ingredient || "").trim();
      if (!ing) return json2({ ok: true, product: p, active_ingredient: "", alternatives: [], note: "\u0627\u0644\u0635\u0646\u0641 \u0645\u0644\u0648\u0634 \u0645\u0627\u062F\u0629 \u0641\u0639\u0627\u0644\u0629 \u0645\u0633\u062C\u0644\u0629" });
      return json2({ ok: true, product: p, active_ingredient: ing, alternatives: await all(env, `SELECT p.*,COALESCE((SELECT SUM(qty_strips) FROM batches WHERE product_id=p.id AND expiry_date>=date('now')),0) stock FROM products p WHERE p.id<>? AND p.active=1 AND TRIM(lower(p.active_ingredient))=TRIM(lower(?)) ORDER BY p.name`, p.id, ing) });
    }
    const m = path.match(/^\/api\/(products|suppliers|customers|insurance_companies|batches|chronic_meds|expenses)(?:\/(\d+))?$/);
    if (m) {
      const [, table, id] = m, cfg = TABLES[table];
      if (req.method === "GET") {
        if (["suppliers", "insurance_companies"].includes(table) && !can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
        // (بند ٢ v1.2.7 + بند ٧ v1.3.0) المصروفات بتتحكم بيها
        // `see_profit_min_role`: المدير كان بيضيف مصروف وما يقدرش يشوفه،
        // والمالك اللي الإعداد بيسمح له كان بياخد 403 من هنا بالرغم إن
        // `/api/reports` بيرجّعله المصروفات. الاتنين بقوا نفس القاعدة.
        if (table === "expenses") {
          // (قرار حسن ٣٠ ديسمبر ٢٠٢٦) المدير بيشوف المصروفات زي المالك.
          if (!(await profitAllowed(env, user))) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
        }
        if (["batches", "chronic_meds"].includes(table) && !can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
        let sql = `SELECT * FROM ${table}`;
        if (table === "batches") sql = `SELECT b.*,p.name product_name,s.name supplier_name,br.name branch_name FROM batches b JOIN products p ON p.id=b.product_id LEFT JOIN suppliers s ON s.id=b.supplier_id LEFT JOIN branches br ON br.id=b.branch_id ORDER BY b.expiry_date`;
        if (table === "chronic_meds") sql = `SELECT c.*,cu.name customer_name,cu.phone customer_phone,p.name product_name FROM chronic_meds c JOIN customers cu ON cu.id=c.customer_id JOIN products p ON p.id=c.product_id ORDER BY c.next_refill`;
        if (table === "expenses") sql = `SELECT e.*,u.name user_name FROM expenses e LEFT JOIN users u ON u.id=e.created_by ORDER BY e.id DESC LIMIT 200`;
        if (table === "products") {
          const sinceIso = normSince(url.searchParams.get("since"));
          const syncEpochIso = sinceIso ? await syncEpoch(env) : "";
          const delta = !!sinceIso && (!syncEpochIso || sinceIso >= syncEpochIso);
          const ing = String(url.searchParams.get("ingredient") || url.searchParams.get("active_ingredient") || "").trim();
          const q = String(url.searchParams.get("q") || "").trim();
          const cond = [], pr = [];
          if (ing) {
            cond.push("TRIM(lower(p.active_ingredient))=TRIM(lower(?))");
            pr.push(ing);
          }
          if (q) {
            cond.push("(p.name LIKE ? OR p.barcode LIKE ? OR p.active_ingredient LIKE ?)");
            pr.push("%" + q + "%", "%" + q + "%", "%" + q + "%");
          }
          const incInactive = String(url.searchParams.get("include_inactive") || "") === "1";
          // (بند ٤ v1.3.3) `/api/products/<id>` كان بيتجاهل الـid ويرجّع صفحة
          // ٢٠٠ صنف — فلو الصنف مش في الصفحة، التفاصيل تفضل «الباركود لسه ما
          // اتولّدش» رغم إن القايمة بتعرضه. بقى يفلتر بالمعرّف.
          if (id) { cond.push("p.id = ?"); pr.push(+id); }
          if (!incInactive) cond.push("p.active=1");
          if (delta) {
            cond.push(`(p.id IN (SELECT row_id FROM sync_changes WHERE tbl='products' AND deleted=0 AND at>=?) OR p.id IN (SELECT product_id FROM stock_movements WHERE created_at>=?) OR p.id IN (SELECT b2.product_id FROM batches b2 JOIN sync_changes sc ON sc.tbl='batches' AND sc.row_id=b2.id AND sc.deleted=0 AND sc.at>=?))`);
            pr.push(sinceIso);
            pr.push(sinceSqlOf(sinceIso));
            pr.push(sinceIso);
          }
          const allRows = delta || String(url.searchParams.get("all") || "") === "1";
          const lim = allRows ? 0 : Math.min(1e3, Math.max(1, parseInt(url.searchParams.get("limit") || "200", 10) || 200));
          const off = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
          const brRawP = String(url.searchParams.get("branch_id") || "").trim();
          const brIdP = /^\d+$/.test(brRawP) ? +brRawP : +user.branch_id || null;
          const brCondP = brIdP ? " AND (branch_id=? OR branch_id IS NULL)" : "";
          const prB = brIdP ? [brIdP, ...pr] : pr;
          const base = `SELECT p.*,COALESCE(bs.st,0) stock,COALESCE(ba.st,0) stock_all FROM products p LEFT JOIN (SELECT product_id,SUM(qty_strips) st FROM batches WHERE expiry_date>=date('now')${brCondP} GROUP BY product_id) bs ON bs.product_id=p.id LEFT JOIN (SELECT product_id,SUM(qty_strips) st FROM batches WHERE expiry_date>=date('now') GROUP BY product_id) ba ON ba.product_id=p.id ${cond.length ? "WHERE " + cond.join(" AND ") : ""} ORDER BY p.name,p.id`;
          const total = allRows ? null : (await one(env, `SELECT COUNT(*) n FROM products p ${cond.length ? "WHERE " + cond.join(" AND ") : ""}`, ...pr))?.n || 0;
          const rows = allRows ? await all(env, base, ...prB) : await all(env, base + " LIMIT ? OFFSET ?", ...prB, lim, off);
          if (rows.length) {
            try {
              const ids = rows.map((r) => +r.id).filter(Boolean);
              const dist = await all(env, `SELECT b.product_id pid,COALESCE(b.branch_id,0) branch_id,COALESCE(br.name,'\u0628\u062F\u0648\u0646 \u0641\u0631\u0639') branch_name,ROUND(SUM(b.qty_strips),3) qty FROM batches b LEFT JOIN branches br ON br.id=b.branch_id WHERE b.expiry_date>=date('now') AND b.qty_strips>0 AND b.product_id IN (${ids.map(() => "?").join(",")}) GROUP BY b.product_id,b.branch_id`, ...ids);
              const byP = {};
              for (const d of dist) {
                (byP[d.pid] = byP[d.pid] || []).push({ branch_id: +d.branch_id, branch_name: d.branch_name, qty: +d.qty });
              }
              for (const r of rows) {
                const list = byP[r.id] || [];
                const spb = +r.strips_per_box || 1;
                r.branches_stock = list.map((x) => ({ branch_id: x.branch_id, branch_name: x.branch_name, qty_strips: x.qty, qty_boxes: Math.round(x.qty / spb * 1e3) / 1e3 }));
                r.stock_other_branches = r.branches_stock.filter((x) => +x.branch_id !== (brIdP || 0) && x.qty_strips > 0);
                if (brIdP) {
                  const mine = list.find((x) => +x.branch_id === brIdP);
                  r.stock = mine ? mine.qty : 0;
                }
                r.unit = "box";
                r.strips_per_box = spb;
                r.stock_strips = +r.stock || 0;
                r.stock_boxes = Math.round((+r.stock || 0) / spb * 1e3) / 1e3;
                r.stock_all_strips = +(r.stock_all || 0);
                r.stock_all_boxes = Math.round(+(r.stock_all || 0) / spb * 1e3) / 1e3;
              }
            } catch (e) {
            }
          }
          if (delta) {
            let del = [];
            try {
              del = (await all(env, `SELECT sc.row_id FROM sync_changes sc LEFT JOIN products p3 ON p3.id=sc.row_id WHERE sc.tbl='products' AND sc.at>=? AND (sc.deleted=1 OR p3.active=0)`, sinceIso)).map((x) => +x.row_id);
            } catch (e) {
              del = [];
            }
            return json2({ ok: true, rows, total: null, limit: null, offset: 0, deleted_ids: del, delta: true, server_time: syncNow() });
          }
          return json2({ ok: true, rows, total, limit: allRows ? null : lim, offset: off, server_time: syncNow() });
        }
        const sinceIso2 = normSince(url.searchParams.get("since"));
        if (sinceIso2 && DELTA_TABLES.has(table)) {
          const ep2 = await syncEpoch(env);
          if (!ep2 || sinceIso2 >= ep2) {
            const deleted_ids = await syncDeletedIds(env, table, sinceIso2);
            let dsql = `SELECT * FROM ${table} WHERE id IN (SELECT row_id FROM sync_changes WHERE tbl='${table}' AND deleted=0 AND at>=?)`;
            let dpr = [sinceIso2];
            if (table === "batches") {
              dsql = `SELECT b.*,p.name product_name,s.name supplier_name,br.name branch_name FROM batches b JOIN products p ON p.id=b.product_id LEFT JOIN suppliers s ON s.id=b.supplier_id LEFT JOIN branches br ON br.id=b.branch_id WHERE (b.id IN (SELECT row_id FROM sync_changes WHERE tbl='batches' AND deleted=0 AND at>=?) OR b.id IN (SELECT batch_id FROM stock_movements WHERE batch_id IS NOT NULL AND created_at>=?)) ORDER BY b.expiry_date`;
              dpr = [sinceIso2, sinceSqlOf(sinceIso2)];
            }
            return json2({ ok: true, rows: await all(env, dsql, ...dpr), deleted_ids, delta: true, server_time: syncNow() });
          }
        }
        return json2({ ok: true, rows: await all(env, sql), server_time: syncNow() });
      }
      if (!can(user, cfg.min)) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (table === "products" && req.method === "POST" && (b.min_stock === "" || b.min_stock == null)) b.min_stock = (await getSettings(env)).default_reorder_point;
      if (table === "products" && String(b.barcode || "").trim()) {
        const dup = await barcodeTaken(env, b.barcode, req.method === "PUT" ? id : 0);
        if (dup) return err("\u0627\u0644\u0628\u0627\u0631\u0643\u0648\u062F \u0645\u0633\u062A\u062E\u062F\u0645 \u0628\u0627\u0644\u0641\u0639\u0644 \u0644\u0644\u0635\u0646\u0641: " + (dup.name || "#" + dup.id), 400);
      }
      const NUM_FIELDS = { products: ["price_box", "price_strip", "price_tablet", "price_unit", "units_per_box", "strips_per_box", "tablets_per_strip", "min_stock"], batches: ["product_id", "supplier_id", "branch_id", "qty_strips", "cost_strip", "bonus_qty"], expenses: ["amount"], customers: ["credit_limit", "balance", "loyalty_points"], suppliers: ["balance"], chronic_meds: ["customer_id", "product_id", "refill_days"], insurance_companies: ["discount_percent"] };
      for (const f of NUM_FIELDS[table] || []) {
        if (b[f] !== void 0 && b[f] !== null && String(b[f]).trim() !== "") b[f] = numIn(b[f], NUM_LABELS[f] || f, { min: f.endsWith("_id") ? 1 : 0 });
      }
      if (table === "products") {
        if (b.price_unit !== void 0 && b.price_unit !== null && String(b.price_unit).trim() !== "") b.price_tablet = b.price_unit;
        else if (b.price_tablet !== void 0 && b.price_tablet !== null && String(b.price_tablet).trim() !== "") b.price_unit = b.price_tablet;
      }
      if (table === "offers" && req.method === "POST") {
        if (!String(b.title || "").trim()) return err("\u0627\u0633\u0645 \u0627\u0644\u0639\u0631\u0636 \u0645\u0637\u0644\u0648\u0628", 400);
        const dpv = b.discount_percent;
        if (dpv !== void 0 && dpv !== null && String(dpv).trim() !== "") {
          const dp = num(dpv);
          if (!Number.isFinite(dp) || dp < 0 || dp > 100) return err("\u0646\u0633\u0628\u0629 \u0627\u0644\u062e\u0635\u0645 \u0644\u0627\u0632\u0645 \u062a\u0643\u0648\u0646 \u0631\u0642\u0645 \u0645\u0646 0 \u0625\u0644\u0649 100", 400);
        }
        if (b.product_id !== void 0 && b.product_id !== null && String(b.product_id).trim() !== "") {
          const pr = await one(env, `SELECT id FROM products WHERE id=?`, num(b.product_id));
          if (!pr) return err("\u0627\u0644\u0635\u0646\u0641 \u0627\u0644\u0645\u062e\u062a\u0627\u0631 \u0645\u0634 \u0645\u0648\u062c\u0648\u062f", 400);
        }
      }
      // تحقق أرقام: مفيش أسعار سالبة، ولا أرقام فلكية، ولا «عدد شرائط» صفر.
      const hasNum = (f) => b[f] !== void 0 && b[f] !== null && String(b[f]).trim() !== "";
      if (table === "products") {
        for (const f of ["price_box", "price_strip", "price_unit", "price_tablet"]) {
          if (!hasNum(f)) continue;
          const v = num(b[f]);
          if (v < 0) return err("\u0627\u0644\u0633\u0639\u0631 \u0645\u0627 \u064a\u0646\u0641\u0639\u0634 \u064a\u0643\u0648\u0646 \u0633\u0627\u0644\u0628", 400);
          if (v > 1e7) return err("\u0627\u0644\u0633\u0639\u0631 \u0643\u0628\u064a\u0631 \u062c\u062f\u064b\u0627 \u2014 \u0631\u0627\u062c\u0639 \u0627\u0644\u0631\u0642\u0645", 400);
        }
        if (hasNum("strips_per_box") && num(b.strips_per_box) < 1) return err("\u0639\u062f\u062f \u0627\u0644\u0634\u0631\u0627\u0626\u0637 \u0641\u064a \u0627\u0644\u0639\u0644\u0628\u0629 \u0644\u0627\u0632\u0645 \u064a\u0643\u0648\u0646 1 \u0623\u0648 \u0623\u0643\u062b\u0631", 400);
        if (hasNum("active") && ![0, 1].includes(num(b.active))) return err("\u0642\u064a\u0645\u0629 \xab\u0646\u0634\u0637\xbb \u0644\u0627\u0632\u0645 \u062a\u0643\u0648\u0646 0 \u0623\u0648 1", 400);
      }
      if (table === "customers") {
        // رقم تليفون مكرر بيلخبط الحسابات والآجل — مرفوض.
        const phoneTxt = String(b.phone || "").trim();
        if (phoneTxt) {
          const dupC = await one(env, `SELECT id FROM customers WHERE phone=? AND active=1`, phoneTxt);
          if (dupC && !(req.method === "PUT" && String(dupC.id) === String(id || ""))) {
            return err("\u0641\u064a\u0647 \u0639\u0645\u064a\u0644 \u062a\u0627\u0646\u064a \u0628\u0646\u0641\u0633 \u0631\u0642\u0645 \u0627\u0644\u062a\u0644\u064a\u0641\u0648\u0646", 400);
          }
        }
        for (const f of ["balance", "credit_limit", "loyalty_points"]) {
          if (hasNum(f) && num(b[f]) < 0) return err("\u0642\u064a\u0645\u0629 \xab" + (NUM_LABELS[f] || f) + "\xbb \u0645\u0627 \u062a\u0646\u0641\u0639\u0634 \u062a\u0643\u0648\u0646 \u0633\u0627\u0644\u0628\u0629", 400);
        }
      }
      if (table === "batches") {
        // تاريخ الصلاحية لازم يكون تاريخ حقيقي بصيغة YYYY-MM-DD.
        const expTxt = String(b.expiry_date || "").trim();
        if (expTxt) {
          const okIso = /^\d{4}-\d{2}-\d{2}$/.test(expTxt) && !Number.isNaN(Date.parse(expTxt + "T00:00:00Z"));
          if (!okIso) return err("\u062a\u0627\u0631\u064a\u062e \u0627\u0644\u0635\u0644\u0627\u062d\u064a\u0629 \u0644\u0627\u0632\u0645 \u064a\u0643\u0648\u0646 \u0628\u0635\u064a\u063a\u0629 2027-05-31", 400);
        }
        if (hasNum("qty_strips") && num(b.qty_strips) < 0) return err("\u0627\u0644\u0643\u0645\u064a\u0629 \u0645\u0627 \u062a\u0646\u0641\u0639\u0634 \u062a\u0643\u0648\u0646 \u0633\u0627\u0644\u0628\u0629", 400);
        if (hasNum("cost_strip") && (num(b.cost_strip) < 0 || num(b.cost_strip) > 1e7)) return err("\u0627\u0644\u062a\u0643\u0644\u0641\u0629 \u0631\u0642\u0645 \u063a\u064a\u0631 \u0645\u0646\u0637\u0642\u064a \u2014 \u0631\u0627\u062c\u0639\u0647\u0627", 400);
      }
      // (بند ١٠ v1.3.7) أي كتابة على expenses (إنشاء أو تعديل) بتتقرب لقرشين.
      if (table === "expenses" && b.amount !== void 0 && b.amount !== null && b.amount !== "") {
        b.amount = Math.round((num(b.amount) + Number.EPSILON) * 100) / 100;
      }
      const vals = cfg.fields.map((f) => (b[f] === "" || b[f] == null) && ["supplier_id", "branch_id"].includes(f) ? f === "branch_id" ? user.branch_id || 1 : null : b[f] ?? "");
      if (req.method === "POST") {
        // حقول إجبارية: صف فاضي مش صنف/مورد/عميل.
        if (["products", "suppliers", "customers", "insurance_companies"].includes(table) && !String(b.name || "").trim()) {
          return err("\u0627\u0644\u0627\u0633\u0645 \u0645\u0637\u0644\u0648\u0628", 400);
        }
        if (table === "expenses") {
          // (بند ٦ v1.3.1) «يضيف وما يشوفش» مرفوض: نفس دور الرؤية المطلوب في
          // GET /api/expenses هو المطلوب للإضافة.
          if (!(await profitAllowed(env, user))) return err("\u0645\u0641\u064a\u0634 \u0635\u0644\u0627\u062d\u064a\u0629 \u0644\u062a\u0633\u062c\u064a\u0644 \u0645\u0635\u0631\u0648\u0641 \u2014 \u0627\u0644\u0635\u0644\u0627\u062d\u064a\u0629 \u0627\u0644\u0645\u0637\u0644\u0648\u0628\u0629 \u0623\u0639\u0644\u0649. \u0627\u0637\u0644\u0628 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u064a\u0639\u0645\u0644\u0647.", 403);
        }
        if (table === "expenses" && !(num(b.amount) > 0)) {
          return err("\u0645\u0628\u0644\u063a \u0627\u0644\u0645\u0635\u0631\u0648\u0641 \u0644\u0627\u0632\u0645 \u064a\u0643\u0648\u0646 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0635\u0641\u0631", 400);
        }
        if (table === "expenses") {
          // (بند ٨ v1.3.6) مبلغ زي 1.005 كان بيتخزن زي ما هو فيطلع فروق
          // كسور في التقارير — بيتقرب لقرشين وقت الكتابة.
          b.amount = Math.round((num(b.amount) + Number.EPSILON) * 100) / 100;
        }
        // (بند ٤ v1.2.7) نفس client_uuid = نفس المصروف: الإعادة بترجع الصف
        // المحفوظ بدل ما تنشئ مصروف وقيود مضاعفة.
        let expUuid = "";
        if (table === "expenses") {
          expUuid = String(b.client_uuid || "").trim();
          if (expUuid) {
            const dupExp = await one(env, `SELECT id,amount FROM expenses WHERE client_uuid=?`, expUuid).catch(() => null);
            if (dupExp) return json2({ ok: true, id: dupExp.id, amount: num(dupExp.amount), duplicate: true });
          }
        }
        if (cfg.fields.includes("active") && (b.active === void 0 || b.active === null || String(b.active).trim() === "")) b.active = 1;
        // (بند ١٠ v1.3.7) تعديل مصروف (PUT) كان بيحفظ 1.005 زي ما هو —
      // بنقرب زي الإنشاء بالظبط.
      if (table === "expenses" && b.amount !== void 0 && b.amount !== null && b.amount !== "") {
        b.amount = Math.round((num(b.amount) + Number.EPSILON) * 100) / 100;
      }
      const vals2 = cfg.fields.map((f) => (b[f] === "" || b[f] == null) && ["supplier_id", "branch_id"].includes(f) ? f === "branch_id" ? user.branch_id || 1 : null : b[f] ?? "");
        const r = await run(env, `INSERT INTO ${table}(${cfg.fields.join(",")}) VALUES(${cfg.fields.map(() => "?").join(",")})`, ...vals2);
        if (table === "products" && !String(b.barcode || "").trim()) await run(env, `UPDATE products SET barcode=? WHERE id=?`, await genBarcode(env, r.meta.last_row_id), r.meta.last_row_id);
        if (table === "expenses") {
          if (expUuid) await run(env, `UPDATE expenses SET client_uuid=? WHERE id=?`, expUuid, r.meta.last_row_id).catch(() => {});
          const sh = await one(env, `SELECT id FROM shifts WHERE user_id=? AND status='open'`, user.id);
          await run(env, `UPDATE expenses SET created_by=?,shift_id=? WHERE id=?`, user.id, sh?.id || null, r.meta.last_row_id);
          // (بند ٩ v1.3.2) المصروف كان بيتسجل من غير branch_id، فمصروفات الفرع في
          // `/api/branches/central` كانت بتطلع 0.00 رغم إن المصروف موجود.
          await run(env, `UPDATE expenses SET branch_id=? WHERE id=? AND branch_id IS NULL`, user.branch_id || 1, r.meta.last_row_id).catch(() => {});
          await journalExpense(env, user, { id: r.meta.last_row_id, category: b.category, amount: b.amount, method: b.method, branch_id: b.branch_id || user.branch_id });
          await bustDash(env, b.branch_id || user.branch_id);
        }
        if (table === "batches") {
          await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by,branch_id) VALUES(?,?,'receive',?,'\u0627\u0633\u062A\u0644\u0627\u0645 \u064A\u062F\u0648\u064A',?,?)`, b.product_id, r.meta.last_row_id, num(b.qty_strips), user.id, b.branch_id || user.branch_id || 1);
          await bustDash(env, b.branch_id || user.branch_id);
          try {
            const prd = await one(env, `SELECT name FROM products WHERE id=?`, b.product_id);
            await postStockLedger(env, user, { productId: +b.product_id, batchId: r.meta.last_row_id, qty: num(b.qty_strips), cost: num(b.cost_strip), name: prd && prd.name, branchId: b.branch_id || user.branch_id || 1, supplierId: +b.supplier_id || null, payFrom: b.pay_from });
          } catch (e) {
            await run(env, `DELETE FROM stock_movements WHERE batch_id=?`, r.meta.last_row_id).catch(() => {
            });
            await run(env, `DELETE FROM batches WHERE id=?`, r.meta.last_row_id).catch(() => {
            });
            return err("\u0645\u0642\u062F\u0631\u062A\u0634 \u0623\u0633\u062C\u0644 \u0642\u064A\u062F \u0627\u0644\u0645\u062E\u0632\u0648\u0646 \u2014 \u0627\u0644\u0643\u0645\u064A\u0629 \u0645\u0627 \u0627\u062A\u0636\u0627\u0641\u062A\u0634: " + String(e && e.message || e).slice(0, 180), 500);
          }
        }
        await audit(env, user, "create_" + table, table, r.meta.last_row_id, b.name || b.category || "");
        return json2({ ok: true, id: r.meta.last_row_id });
      }
      if (req.method === "PUT" && id) {
        if (table === "products") {
          const cur = await one(env, `SELECT * FROM products WHERE id=?`, id);
          // تعديل متزامن: العميل بيبعت رقم الإصدار اللي شافه، ولو اتغيّر يبقى حد
          // تاني عدّل الصنف — بنرفض بدل آخر واحد يكسب بصمت.
          const rvIn = b.row_version;
          if (!cur) return err("الصنف مش موجود", 404);
          // رقم الإصدار إجباري: من غيره التعديل كان بيكتب فوق تعديل جهاز تاني بصمت.
          if (rvIn === void 0 || rvIn === null || String(rvIn).trim() === "") {
            return errX("التعديل لازم يبعت رقم إصدار الصنف (row_version) — حدّث التطبيق لأحدث نسخة", 400, { code: "row_version_required", row_version: num(cur.row_version || 1) });
          }
          const seen = num(rvIn), now = num(cur.row_version || 1);
          if (seen !== now) return errX("الصنف ده اتعدّل من جهاز تاني بعد ما فتحته — راجع الأسعار وحدّث الصفحة قبل الحفظ", 409, { code: "conflict", row_version: now, current: { name: cur.name, price_box: cur.price_box, price_strip: cur.price_strip, price_unit: cur.price_unit } });
          const st = await getSettings(env);
          const changed = ["price_box", "price_strip", "price_tablet"].some((f) => Math.abs(num(b[f]) - num(cur?.[f])) > 1e-3);
          if (changed && st.price_change_approval_required === "1" && !can(user, "manager")) {
            const ap = await verifyApprover(env, b.approval_pin, b.approval_password);
            if (!ap) return err("\u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0633\u0639\u0631 \u064A\u062D\u062A\u0627\u062C \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u062F\u064A\u0631 \u062D\u0633\u0628 \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A", 403);
          }
        }
        if (!(await one(env, `SELECT id FROM ${table} WHERE id=?`, id).catch(() => null))) {
          return err("\u0627\u0644\u0639\u0646\u0635\u0631 \u0645\u0634 \u0645\u0648\u062C\u0648\u062F", 404);
        }
        // (بند ٨ v1.4.0) تعديل جزئي (مبلغ بس) كان بيبعت حقول ناقصة فتتكتب
        // NULL وتمسح التصنيف وطريقة الدفع. بنحدّث الحقول اللي اتبعتت بس.
        if (table === "expenses" && b && typeof b === "object") {
          const sets = [], svals = [];
          for (const f of cfg.fields) {
            if (!(f in b)) continue;
            sets.push(f + "=?");
            svals.push(vals[cfg.fields.indexOf(f)]);
          }
          if (sets.length) await run(env, `UPDATE expenses SET ${sets.join(",")} WHERE id=?`, ...svals, id);
        } else {
          await run(env, `UPDATE ${table} SET ${cfg.fields.map((f) => f + "=?").join(",")} WHERE id=?`, ...vals, id);
        }
        // (بند ٤ v1.3.8) تعديل المصروف كان بيحدّث الجدول بس ويسيب قيد
        // 5020 بالمبلغ القديم. بنشيل القيد القديم ونرحّل الجديد بنفس المرجع.
        if (table === "expenses") {
          try {
            const oldE = await one(env, `SELECT id FROM journal_entries WHERE source='expense' AND ref=?`, String(id));
            if (oldE) {
              await run(env, `DELETE FROM journal_lines WHERE entry_id=?`, oldE.id);
              await run(env, `DELETE FROM journal_entries WHERE id=?`, oldE.id);
            }
            const exRow = await one(env, `SELECT * FROM expenses WHERE id=?`, id);
            if (exRow) await journalExpense(env, user, exRow);
          } catch (e) {
            await audit(env, user, "journal_failed", "journal_entries", 0, ("expense update " + String(id) + " — " + String(e?.message || e)).slice(0, 300)).catch(() => {});
          }
        }
        let newRv = null;
        if (table === "products") {
          await run(env, `UPDATE products SET row_version=COALESCE(row_version,1)+1 WHERE id=?`, id).catch(() => {
          });
          newRv = num((await one(env, `SELECT row_version FROM products WHERE id=?`, id))?.row_version) || 1;
        }
        if (table === "batches") {
          try {
            await run(env, `INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) VALUES('batches',?,0,strftime('%Y-%m-%dT%H:%M:%fZ','now'))`, +id);
          } catch (e) {
          }
        }
        if (table === "products" && !String(b.barcode || "").trim()) await run(env, `UPDATE products SET barcode=? WHERE id=?`, await genBarcode(env, +id), id);
        await audit(env, user, "update_" + table, table, id, (b.name || b.category || "") + (table === "products" ? " | \u0639\u0644\u0628\u0629 " + num(b.price_box) + " \u0634\u0631\u064A\u0637 " + num(b.price_strip) : ""));
        return json2(newRv !== null ? { ok: true, row_version: newRv } : { ok: true });
      }
      if (req.method === "DELETE" && id) {
        if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
        const delRow = await one(env, `SELECT * FROM ${table} WHERE id=?`, id).catch(() => null);
        // حذف معرّف مش موجود = 404، مش 200 كأنه حصل.
        if (!delRow) return err("\u0627\u0644\u0639\u0646\u0635\u0631 \u0645\u0634 \u0645\u0648\u062C\u0648\u062F", 404);
        await run(env, `DELETE FROM ${table} WHERE id=?`, id);
        // حذف تشغيلة لازم يرجّع قيد المخزون بتاعها (كان بيسيب فرق في الدفتر).
        if (table === "batches") {
          // ولو كانت التشغيلة على حساب المورد، لازم رصيده يرجع زي ما كان:
          // القيد بيتشال، فرصيد 2010 بيرجع، ورصيد المورد لازم يرججع معاه.
          try {
            const ent = await one(env, `SELECT id FROM journal_entries WHERE ref=? AND source IN('purchase','opening')`, "batch:" + id);
            if (ent && delRow.supplier_id) {
              const ln = await one(env, `SELECT ROUND(SUM(credit)-SUM(debit),2) AS v FROM journal_lines WHERE entry_id=? AND account_code='2010'`, ent.id);
              const back = num(ln && ln.v);
              if (Math.abs(back) > 4e-3) await run(env, `UPDATE suppliers SET balance=balance-? WHERE id=?`, back, delRow.supplier_id);
            }
          } catch (e) {
          }
          // القيد بيتشال مع بنوده: تشغيلة محذوفة من غير قيد بتسيب فرق في الدفتر.
          try {
            await run(env, `DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE ref=? AND source IN('purchase','opening'))`, "batch:" + id);
            await run(env, `DELETE FROM journal_entries WHERE ref=? AND source IN('purchase','opening')`, "batch:" + id);
          } catch (e) {
          }
        }
        await audit(env, user, "delete_" + table, table, id, delRow ? delRow.name || delRow.category || "" : "");
        return json2({ ok: true });
      }
    }
    if (path === "/api/checkout" && req.method === "POST") return await checkout(env, user, b, false);
    if (path === "/api/hold" && req.method === "POST") return await checkout(env, user, b, true);
    if (path === "/api/sales") {
      const st = url.searchParams.get("status");
      const cond = [], pr = [];
      if (st) {
        cond.push("s.status=?");
        pr.push(st);
      }
      if (user.role === "cashier") {
        cond.push("s.cashier_id=?");
        pr.push(user.id);
      }
      return json2({ ok: true, rows: await all(env, `SELECT s.*,ROUND(COALESCE(s.paid_credit,0)-COALESCE(s.credit_paid,0)-COALESCE(s.credit_returned,0),2) credit_remaining,c.name customer_name,u.name cashier_name FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.cashier_id ${cond.length ? "WHERE " + cond.join(" AND ") : ""} ORDER BY s.id DESC LIMIT 200`, ...pr) });
    }
    if (path === "/api/returns" && req.method === "GET") return json2(await returnsList(env, user, url));
    if (path === "/api/sales-log" && url.searchParams.get("type") === "return") return json2(await returnsList(env, user, url));
    if (path === "/api/sales-log") {
      const f = salesFilter(user, url);
      const limit = Math.min(Math.max(+url.searchParams.get("limit") || 100, 1), 500);
      const offset = Math.max(+url.searchParams.get("offset") || 0, 0);
      const summary = await one(env, `SELECT COUNT(*) n,
     SUM(CASE WHEN s.status IN('completed','partial_return') THEN 1 ELSE 0 END) completed_n,
     SUM(CASE WHEN s.status='held' THEN 1 ELSE 0 END) held_n,
     SUM(CASE WHEN s.status='returned' THEN 1 ELSE 0 END) returned_n,
     SUM(CASE WHEN s.status='partial_return' THEN 1 ELSE 0 END) partial_n,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.subtotal ELSE 0 END),0) subtotal,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.discount ELSE 0 END),0) discount,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.total ELSE 0 END),0) total,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.paid_cash ELSE 0 END),0) cash,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.paid_card ELSE 0 END),0) card,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.paid_wallet ELSE 0 END),0) wallet,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.paid_credit ELSE 0 END),0) credit,
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return') THEN s.paid_insurance ELSE 0 END),0) insurance,
     COALESCE((SELECT SUM(r.total) FROM returns r JOIN sales s2 ON s2.id=r.sale_id LEFT JOIN customers c ON c.id=s2.customer_id LEFT JOIN users u ON u.id=s2.cashier_id WHERE ${f.where.replaceAll("s.", "s2.")}),0) returns_total,
     -- (بند حسن الإضافي v1.4.1) «جدول مجاميع ثابت»: قائمة الفواتير كانت بتحسب
     -- صافيها بنفسها وبطريقة مختلفة عن اللوحة والتقارير (المرتجع الكامل كان
     -- بيتخصم مرتين: الفاتورة خرجت من الإجمالي ومرتجعها اتخصم تاني).
     -- العمود ده بيحسب الصافي بنفس قاعدة التطبيق: صافي كل فاتورة = إجماليها −
     -- مرتجعاتها، والفاتورة المرتجعة بالكامل بتبقى صفر. كل الشاشات تقرا منه.
     COALESCE(SUM(CASE WHEN s.status IN('completed','partial_return','returned')
       THEN s.total - COALESCE((SELECT SUM(r.total) FROM returns r WHERE r.sale_id=s.id),0) ELSE 0 END),0) net_total
     ${SALES_FROM} WHERE ${f.where}`, ...f.params, ...f.params);
      const rows = await all(env, `SELECT s.*,COALESCE(s.branch_id,1) branch_id,c.name customer_name,c.phone customer_phone,u.name cashier_name,br.name branch_name,ic.name insurance_name,
     COALESCE((SELECT SUM(r.total) FROM returns r WHERE r.sale_id=s.id),0) returns_total
     ${SALES_FROM} WHERE ${f.where} ORDER BY s.created_at DESC,s.id DESC LIMIT ? OFFSET ?`, ...f.params, limit, offset);
      if (rows.length) {
        const ids = rows.map((r) => r.id);
        const items = await all(env, `SELECT si.*,p.name product_name,p.barcode,p.strips_per_box,b.batch_no,b.expiry_date FROM sale_items si JOIN products p ON p.id=si.product_id LEFT JOIN batches b ON b.id=si.batch_id WHERE si.sale_id IN (${ids.map(() => "?").join(",")}) ORDER BY si.id`, ...ids);
        const bySale = {};
        for (const it of items) (bySale[it.sale_id] ??= []).push(it);
        for (const r of rows) r.items = bySale[r.id] || [];
      }
      const cashiers = user.role === "cashier" ? [{ id: user.id, name: user.name }] : await all(env, `SELECT DISTINCT u.id,u.name,u.role FROM users u JOIN sales s ON s.cashier_id=u.id ORDER BY u.name`);
      // (بند ٨ v1.4.2) `summary.total` و`summary.cash` كانوا إجمالي **قبل**
      // مرتجعات الفواتير الجزئية (118 مقابل صافي 88)، والناس بتقرا `total`
      // كأنه الصافي. بقى فيه صافي صريح لكل وسيلة + `gross_*` للإجمالي القديم،
      // و`summary.total` نفسه بقى الصافي زي اللوحة والتقارير.
      if (summary) {
        const refBy = await all(env, `SELECT COALESCE(NULLIF(r.refund_method,''),'cash') m,ROUND(COALESCE(SUM(r.total),0),2) t FROM returns r JOIN sales s2 ON s2.id=r.sale_id LEFT JOIN customers c ON c.id=s2.customer_id LEFT JOIN users u ON u.id=s2.cashier_id WHERE ${f.where.replaceAll("s.", "s2.")} AND s2.status='partial_return' GROUP BY m`, ...f.params).catch(() => []);
        const refMap = Object.fromEntries((refBy || []).map((x) => [String(x.m), num(x.t)]));
        summary.gross_total = r2c(summary.total);
        summary.gross_cash = r2c(summary.cash);
        summary.gross_card = r2c(summary.card);
        summary.gross_wallet = r2c(summary.wallet);
        summary.gross_credit = r2c(summary.credit);
        summary.net_total = r2c(num(summary.net_total));
        for (const m of ['cash', 'card', 'wallet', 'credit']) {
          summary['net_' + m] = r2c(num(summary[m]) - (refMap[m] || 0));
        }
        summary.total = summary.net_total;
        summary.cash = summary.net_cash;
        summary.card = summary.net_card;
        summary.wallet = summary.net_wallet;
        summary.credit = summary.net_credit;
        summary.note = "total/cash/card/wallet/credit صافي بعد مرتجعات الفواتير الجزئية؛ gross_* إجمالي قبلها";
      }
      return json2({ ok: true, rows, summary, filters: { ...f, limit, offset }, branches: await all(env, `SELECT id,name FROM branches WHERE active=1 ORDER BY id`), cashiers });
    }
    if (path === "/api/export/sales.csv") {
      const f = salesFilter(user, url);
      const rows = await all(env, `SELECT s.*,c.name customer_name,c.phone customer_phone,u.name cashier_name,br.name branch_name,ic.name insurance_name,
     p.name product_name,p.barcode,si.qty_strips,si.unit_price,si.returned_qty,b.batch_no,b.expiry_date
     ${SALES_FROM} LEFT JOIN sale_items si ON si.sale_id=s.id LEFT JOIN products p ON p.id=si.product_id LEFT JOIN batches b ON b.id=si.batch_id
     WHERE ${f.where} ORDER BY s.created_at DESC,s.id DESC,si.id LIMIT 20000`, ...f.params);
      const stAr = { completed: "\u0645\u0643\u062A\u0645\u0644\u0629", held: "\u0645\u0639\u0644\u0642\u0629", returned: "\u0645\u0631\u062A\u062C\u0639\u0629", partial_return: "\u0645\u0631\u062A\u062C\u0639 \u062C\u0632\u0626\u064A" };
      const pay = /* @__PURE__ */ __name((s) => [["\u0643\u0627\u0634", s.paid_cash], ["\u0643\u0627\u0631\u062A", s.paid_card], ["\u0645\u062D\u0641\u0638\u0629", s.paid_wallet], ["\u0622\u062C\u0644", s.paid_credit], ["\u062A\u0623\u0645\u064A\u0646", s.paid_insurance]].filter((x) => +x[1] > 0).map((x) => x[0] + " " + x[1]).join(" + "), "pay");
      const cols = [
        ["\u0627\u0644\u062A\u0627\u0631\u064A\u062E \u0648\u0627\u0644\u0648\u0642\u062A (\u0645\u0635\u0631)", (r) => (/* @__PURE__ */ new Date(String(r.created_at).replace(" ", "T") + "Z")).toLocaleString("sv-SE", { timeZone: "Africa/Cairo" })],
        ["\u0631\u0642\u0645 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629", (r) => r.code],
        ["\u0627\u0644\u062D\u0627\u0644\u0629", (r) => stAr[r.status] || r.status],
        ["\u0627\u0644\u0643\u0627\u0634\u064A\u0631", (r) => r.cashier_name || ""],
        ["\u0627\u0644\u0641\u0631\u0639", (r) => r.branch_name || ""],
        ["\u0627\u0644\u0639\u0645\u064A\u0644", (r) => r.customer_name || "\u0646\u0642\u062F\u064A"],
        ["\u0647\u0627\u062A\u0641 \u0627\u0644\u0639\u0645\u064A\u0644", (r) => r.customer_phone || ""],
        ["\u0627\u0644\u0635\u0646\u0641", (r) => r.product_name || ""],
        ["\u0627\u0644\u0628\u0627\u0631\u0643\u0648\u062F", (r) => r.barcode || ""],
        ["\u0627\u0644\u062A\u0634\u063A\u064A\u0644\u0629", (r) => r.batch_no || ""],
        ["\u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629", (r) => r.expiry_date || ""],
        ["\u0627\u0644\u0643\u0645\u064A\u0629 (\u0634\u0631\u064A\u0637)", (r) => r.qty_strips ?? ""],
        ["\u0627\u0644\u0645\u0631\u062A\u062C\u0639 (\u0634\u0631\u064A\u0637)", (r) => r.returned_qty ?? ""],
        ["\u0633\u0639\u0631 \u0627\u0644\u0634\u0631\u064A\u0637", (r) => r.unit_price ?? ""],
        ["\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0635\u0646\u0641", (r) => r.qty_strips != null ? Math.round(r.qty_strips * r.unit_price * 100) / 100 : ""],
        ["\u0645\u062C\u0645\u0648\u0639 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0642\u0628\u0644 \u0627\u0644\u062E\u0635\u0645", (r) => r.subtotal],
        ["\u062E\u0635\u0645 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629", (r) => r.discount],
        ["\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629", (r) => r.total],
        ["\u0643\u0627\u0634", (r) => r.paid_cash],
        ["\u0643\u0627\u0631\u062A", (r) => r.paid_card],
        ["\u0645\u062D\u0641\u0638\u0629", (r) => r.paid_wallet],
        ["\u0622\u062C\u0644", (r) => r.paid_credit],
        ["\u062A\u0623\u0645\u064A\u0646", (r) => r.paid_insurance],
        ["\u0637\u0631\u0642 \u0627\u0644\u062F\u0641\u0639", pay],
        ["\u0634\u0631\u0643\u0629 \u0627\u0644\u062A\u0623\u0645\u064A\u0646", (r) => r.insurance_name || ""],
        ["\u0643\u0648\u062F \u0627\u0644\u062E\u0635\u0645", (r) => r.coupon_code || ""],
        ["\u062E\u0635\u0645 \u0646\u0642\u0627\u0637 \u0627\u0644\u0648\u0644\u0627\u0621", (r) => r.loyalty_discount || 0]
      ];
      const csv = "\uFEFF" + cols.map((c) => '"' + c[0] + '"').join(",") + "\n" + rows.map((r) => cols.map((c) => '"' + String(c[1](r) ?? "").replaceAll('"', '""') + '"').join(",")).join("\n");
      await audit(env, user, "export_sales_csv", "sales", "", rows.length + " \u0633\u0637\u0631");
      return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=sales.csv" } });
    }
    const colm = path.match(/^\/api\/sales\/(\d+)\/collect$/);
    if (colm && req.method === "POST") {
      if (!can(user, "cashier")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const s = await one(env, `SELECT * FROM sales WHERE id=?`, colm[1]);
      if (!s) return err("\u0641\u0627\u062A\u0648\u0631\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629", 404);
      if (["cancelled", "held"].includes(String(s.status))) return err("\u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0644\u063A\u0627\u0629 \u0623\u0648 \u0645\u0639\u0644\u0651\u0642\u0629 \u2014 \u0645\u0641\u064A\u0634 \u0645\u062F\u064A\u0648\u0646\u064A\u0629 \u0639\u0644\u064A\u0647\u0627", 400);
      if (!(num(s.paid_credit) > 0)) return err("\u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u062F\u064A \u0645\u0634 \u0622\u062C\u0644 \u2014 \u0645\u0641\u064A\u0634 \u0645\u062F\u064A\u0648\u0646\u064A\u0629 \u0639\u0644\u064A\u0647\u0627", 400);
      if (!s.customer_id) return err("\u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634 \u0645\u0631\u0628\u0648\u0637\u0629 \u0628\u0639\u0645\u064A\u0644", 400);
      const remain = r2c(num(s.paid_credit) - num(s.credit_paid) - num(s.credit_returned));
      if (remain <= 4e-3) {
        const cb = await one(env, `SELECT balance FROM customers WHERE id=?`, s.customer_id).catch(() => null);
        return json2({ ok: true, already_paid: true, sale_id: s.id, sale_code: s.code, remaining: 0, customer_id: s.customer_id, customer_balance: r2c(cb?.balance) });
      }
      const amt = b.amount === void 0 || b.amount === null || String(b.amount).trim() === "" ? remain : numIn(b.amount, "\u0627\u0644\u0645\u0628\u0644\u063A", { min: 0.01 });
      if (amt > remain + 4e-3) return err("\u0627\u0644\u0645\u0628\u0644\u063A \u0623\u0643\u0628\u0631 \u0645\u0646 \u0627\u0644\u0645\u062A\u0628\u0642\u064A \u0639\u0644\u0649 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 (" + remain + ")", 400);
      const method = ["cash", "card", "wallet"].includes(String(b.method || "").toLowerCase()) ? String(b.method).toLowerCase() : "cash";
      const cp = await run(env, `INSERT INTO customer_payments(customer_id,amount,method,note) VALUES(?,?,?,?)`, s.customer_id, amt, method, String(b.note || "\u062A\u062D\u0635\u064A\u0644 \u0641\u0627\u062A\u0648\u0631\u0629 " + s.code).slice(0, 200));
      await run(env, `UPDATE sales SET credit_paid=COALESCE(credit_paid,0)+? WHERE id=?`, amt, s.id);
      await run(env, `UPDATE customers SET balance=MAX(0,balance-?) WHERE id=?`, amt, s.customer_id);
      await journalCustomerPayment(env, user, { id: cp.meta.last_row_id, amount: amt, method, branch_id: s.branch_id });
      await audit(env, user, "sale_collect", "sales", s.id, s.code + " " + amt + " " + method);
      await bustDash(env, s.branch_id);
      const sAfter = await one(env, `SELECT credit_paid,credit_returned,paid_credit FROM sales WHERE id=?`, s.id);
      const cAfter = await one(env, `SELECT balance FROM customers WHERE id=?`, s.customer_id).catch(() => null);
      return json2({
        ok: true,
        sale_id: s.id,
        sale_code: s.code,
        amount: r2c(amt),
        method,
        payment_id: cp.meta.last_row_id,
        paid_total: r2c(num(sAfter?.credit_paid)),
        remaining: r2c(num(sAfter?.paid_credit) - num(sAfter?.credit_paid) - num(sAfter?.credit_returned)),
        customer_id: s.customer_id,
        customer_balance: r2c(cAfter?.balance)
      });
    }
    if (path === "/api/credit-overrides" && req.method === "GET") {
      const w = [];
      const pr = [];
      if (b.customer_id) {
        w.push("co.customer_id=?");
        pr.push(b.customer_id);
      }
      if (b.sale_id) {
        w.push("co.sale_id=?");
        pr.push(b.sale_id);
      }
      const rows = await all(env, `SELECT co.*,s.code sale_code,c.name customer_name FROM credit_overrides co LEFT JOIN sales s ON s.id=co.sale_id LEFT JOIN customers c ON c.id=co.customer_id ${w.length ? "WHERE " + w.join(" AND ") : ""} ORDER BY co.id DESC LIMIT 200`, ...pr);
      return json2({ ok: true, rows });
    }
    const cinv = path.match(/^\/api\/customers\/(\d+)\/invoices$/);
    if (cinv && req.method === "GET") {
      const c = await one(env, `SELECT id,name,phone,credit_limit,balance FROM customers WHERE id=?`, cinv[1]);
      if (!c) return err("\u0627\u0644\u0639\u0645\u064A\u0644 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const rows = await all(env, `SELECT s.id sale_id,s.code,s.created_at,s.total,s.paid_credit,s.status,COALESCE(s.credit_paid,0) credit_paid,COALESCE(s.credit_returned,0) credit_returned,ROUND(COALESCE(s.paid_credit,0)-COALESCE(s.credit_paid,0)-COALESCE(s.credit_returned,0),2) remaining FROM sales s WHERE s.customer_id=? AND COALESCE(s.paid_credit,0)>0 AND s.status NOT IN('cancelled','held') AND ROUND(COALESCE(s.paid_credit,0)-COALESCE(s.credit_paid,0)-COALESCE(s.credit_returned,0),2)>0.004 ORDER BY s.id DESC`, cinv[1]);
      return json2({ ok: true, customer: c, rows, total_remaining: r2c(rows.reduce((a, r) => a + num(r.remaining), 0)) });
    }
    const sm = path.match(/^\/api\/sales\/(\d+)$/);
    if (sm) {
      const s = await one(env, `SELECT s.*,COALESCE(s.branch_id,1) branch_id,c.name customer_name,c.phone customer_phone,u.name cashier_name,br.name branch_name,ic.name insurance_name,COALESCE((SELECT SUM(r.total) FROM returns r WHERE r.sale_id=s.id),0) returns_total FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.cashier_id LEFT JOIN branches br ON br.id=COALESCE(s.branch_id,1) LEFT JOIN insurance_companies ic ON ic.id=s.insurance_company_id WHERE s.id=?`, sm[1]);
      if (!s || user.role === "cashier" && s.cashier_id !== user.id) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      s.items = await all(env, `SELECT si.*,p.name product_name,p.barcode,b.batch_no,b.expiry_date FROM sale_items si JOIN products p ON p.id=si.product_id LEFT JOIN batches b ON b.id=si.batch_id WHERE si.sale_id=?`, s.id);
      return json2({ ok: true, sale: s });
    }
    if (path === "/api/return" && req.method === "POST") {
      const st = await getSettings(env);
      const minRole = ["cashier", "pharmacist", "manager", "owner"].includes(st.return_min_role) ? st.return_min_role : "pharmacist";
      if (!can(user, minRole)) return err("\u0627\u0644\u0645\u0631\u062A\u062C\u0639 \u0645\u062D\u062A\u0627\u062C \u0635\u0644\u0627\u062D\u064A\u0629 \u0623\u0639\u0644\u0649 \u2014 \u062F\u0648\u0631\u0643 \u0627\u0644\u062D\u0627\u0644\u064A \u0645\u0627\u064A\u0633\u0645\u062D\u0634 \u0628\u0627\u0644\u0645\u0631\u062A\u062C\u0639. \u0627\u0637\u0644\u0628 \u0645\u0646 \u0627\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u064A\u0639\u0645\u0644\u0647.", 403);
      // (بند ٣ v1.2.5) نفس client_uuid = نفس المرتجع: بترجع النتيجة المحفوظة
      // من غير أي حركة مخزون أو قيد جديد.
      const retUuid = String(b.client_uuid || "").trim();
      if (retUuid) {
        const dup = await one(env, `SELECT r.id,r.sale_id,r.total,r.refund_method,s.code FROM returns r LEFT JOIN sales s ON s.id=r.sale_id WHERE r.client_uuid=?`, retUuid).catch(() => null);
        // (بند ٧ v1.3.0) الرد المكرر كان بيرجع من غير `code`، فالتطبيق يطبع
        // مرتجع بلا رقم. بنجيب كود الفاتورة ونبني رقم المرتجع بنفس الصيغة.
        if (dup) {
          // نفس صيغة الرقم اللي بتترجع في المرتجع الجديد بالظبط.
          const code = "RT-" + String(dup.id).padStart(6, "0");
          return json2({ ok: true, id: dup.id, sale_id: dup.sale_id, total: num(dup.total), refund_method: dup.refund_method, code, return_no: code, sale_code: dup.code || "", duplicate: true });
        }
      }
      // (بند ٨ v1.4.0) التطبيق بيبعت أحيانًا مرجع الفاتورة اللي عنده
      // (sale_client_uuid) مش رقمها، لأن الفاتورة اتولدت أوفلاين. بنحلّه.
      const saleRef = String(b.sale_client_uuid || "").trim();
      if (!b.sale_id && saleRef) {
        const byUuid = await one(env, `SELECT id FROM sales WHERE client_uuid=?`, saleRef).catch(() => null);
        if (byUuid) b.sale_id = byUuid.id;
      }
      const s = await one(env, `SELECT * FROM sales WHERE id=?`, b.sale_id);
      // (بند ٨أ v1.3.4) كود ثابت للفاتورة اللي السيرفر لسه مش شايفها: التطبيق
      // بيستنى ويرجع يحاول بدل ما يعلّم المرتجع «فشل» ويرجّع المخزون بالعكس.
      if (!s) return json2({ ok: false, error: "\u0641\u0627\u062A\u0648\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629", code: "sale_not_synced" }, 400);
      if (s.status === "held") return err("\u0641\u0627\u062A\u0648\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629");
      let total = 0;
      const items = [];
      for (const it of b.items || []) {
        // (بند ٢ v1.2.4) لو العميل مابعتش sale_item_id (أو بعته null/0) بنطابق
        // السطر بالصنف جوه نفس الفاتورة: لو الصنف ليه سطر واحد بس ناخده، ولو
        // أكتر من سطر نرفض برسالة واضحة بدل 400 مبهم.
        let si = null;
        const sid = num(it.sale_item_id);
        if (sid > 0) {
          si = await one(env, `SELECT * FROM sale_items WHERE id=? AND sale_id=?`, sid, s.id);
        }
        if (!si && num(it.product_id) > 0) {
          const cands = await all(env, `SELECT * FROM sale_items WHERE sale_id=? AND product_id=?`, s.id, num(it.product_id));
          const open = (cands || []).filter((x) => num(x.qty_strips) - num(x.returned_qty) > 0);
          if (open.length === 1) si = open[0];
        }
        // (بند ٧ v1.2.5) رسائل رفض محددة بدل «بند غير موجود» لكل الحالات.
        if (!si) {
          if (sid > 0) return err("\u0633\u0637\u0631 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634 \u0645\u0648\u062C\u0648\u062F \u0641\u064A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u062F\u064A \u2014 \u062D\u062F\u0651\u062B \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0648\u062C\u0631\u0651\u0628 \u062A\u0627\u0646\u064A");
          if (num(it.product_id) > 0) {
            const cands2 = await all(env, `SELECT id FROM sale_items WHERE sale_id=? AND product_id=?`, s.id, num(it.product_id));
            if ((cands2 || []).length > 1) return err("\u0627\u0644\u0635\u0646\u0641 \u0645\u062A\u0633\u062C\u0644 \u0641\u064A \u0623\u0643\u062A\u0631 \u0645\u0646 \u0633\u0637\u0631 \u0641\u064A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u2014 \u0627\u062E\u062A\u0627\u0631 \u0627\u0644\u0633\u0637\u0631 \u0628\u0639\u064A\u0646\u0647");
            return err("\u0627\u0644\u0635\u0646\u0641 \u0645\u0634 \u0641\u064A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u062F\u064A");
          }
          return err("\u0627\u0644\u0633\u0637\u0631 \u0645\u0634 \u0645\u062D\u062F\u062F \u2014 \u0627\u062E\u062A\u0627\u0631 \u0627\u0644\u0635\u0646\u0641 \u0645\u0646 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629");
        }
        const wanted = numIn(it.qty_strips, "\u0643\u0645\u064A\u0629 \u0627\u0644\u0645\u0631\u062A\u062C\u0639", { min: 1e-4 });
        const left = num(si.qty_strips) - num(si.returned_qty);
        // (بند ٧ v1.2.5) الكمية الزايدة كانت بتتقلص صامتًا وتتنفذ — بقى
        // تترفض برسالة فيها المطلوب والمتاح.
        if (wanted > left + 1e-4) {
          return err("\u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u0645\u0637\u0644\u0648\u0628\u0629 (" + wanted + ") \u0623\u0643\u0628\u0631 \u0645\u0646 \u0627\u0644\u0645\u062A\u0628\u0642\u064A (" + left + ") \u0641\u064A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629");
        }
        if (left <= 0) return err("\u0627\u0644\u0635\u0646\u0641 \u0627\u062A\u0631\u062C\u0639 \u0628\u0627\u0644\u0643\u0627\u0645\u0644 \u0642\u0628\u0644 \u0643\u062F\u0647");
        const q = wanted;
        const paid = num(si.price_after) > 0 ? num(si.price_after) : num(si.unit_price);
        total += q * paid;
        items.push({ si, q, paid });
      }
      if (!items.length) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0643\u0645\u064A\u0629 \u0645\u0631\u062A\u062C\u0639\u0629");
      const retLim = roleLimit(st, "return_max_amount", user.role);
      if (retLim !== null && retLim > 0 && total > retLim && !can(user, "manager")) {
        const ap = await verifyApprover(env, b.approval_pin, b.approval_password);
        if (!ap) return err("\u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0631\u062A\u062C\u0639 \u062A\u062A\u062C\u0627\u0648\u0632 \u062D\u062F \u062F\u0648\u0631\u0643 (" + retLim + " \u062C) \u2014 \u064A\u062D\u062A\u0627\u062C \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u062F\u064A\u0631", 403);
      }
      const rmRaw = String(b.refund_method || "").toLowerCase();
      const refundMethod = ["cash", "card", "wallet", "credit"].includes(rmRaw) ? rmRaw : "cash";
      const r = await run(env, `INSERT INTO returns(sale_id,total,reason,created_by,refund_method,client_uuid) VALUES(?,?,?,?,?,?)`, s.id, total, b.reason || "", user.id, refundMethod, retUuid);
      for (const { si, q, paid } of items) {
        await run(env, `INSERT INTO return_items(return_id,sale_item_id,qty_strips,amount) VALUES(?,?,?,?)`, r.meta.last_row_id, si.id, q, q * paid);
        await run(env, `UPDATE sale_items SET returned_qty=returned_qty+? WHERE id=?`, q, si.id);
        if (si.batch_id) await run(env, `UPDATE batches SET qty_strips=qty_strips+? WHERE id=?`, q, si.batch_id);
        await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by,branch_id) VALUES(?,?,'return',?,?,?,?)`, si.product_id, si.batch_id, q, s.code, user.id, s.branch_id);
      }
      const left = await one(env, `SELECT SUM(qty_strips-returned_qty) q FROM sale_items WHERE sale_id=?`, s.id);
      const fullyReturned = left.q <= 0;
      await run(env, `UPDATE sales SET status=? WHERE id=?`, fullyReturned ? "returned" : "partial_return", s.id);
      // (بند ٨ v1.3.6) الفاتورة اللي بترجع بالكامل كوبونها مايفضلش «استخدام 1»:
      // بنرجّع عدّاد الاستخدام مرة واحدة بس (وقت ما الحالة تتحول لمرتجع كامل).
      if (fullyReturned && s.status !== "returned" && String(s.coupon_code || "").trim()) {
        await run(env, `UPDATE coupons SET used_count=MAX(0,COALESCE(used_count,0)-1) WHERE upper(code)=upper(?)`, s.coupon_code).catch(() => null);
      }
      let creditOffset = 0, cashRefund = r2c(total);
      if (s.customer_id && num(s.paid_credit) > 0) {
        const invRemain = r2c(num(s.paid_credit) - num(s.credit_paid) - num(s.credit_returned));
        creditOffset = r2c(Math.max(0, Math.min(total, invRemain)));
        if (creditOffset > 4e-3) {
          await run(env, `UPDATE sales SET credit_returned=COALESCE(credit_returned,0)+? WHERE id=?`, creditOffset, s.id);
          await run(env, `UPDATE customers SET balance=MAX(0,balance-?) WHERE id=?`, creditOffset, s.customer_id);
        }
        cashRefund = r2c(total - creditOffset);
      }
      if (refundMethod === "credit" && s.customer_id && cashRefund > 4e-3) await run(env, `UPDATE customers SET balance=MAX(0,balance-?) WHERE id=?`, cashRefund, s.customer_id);
      const cogsRet = r2c(items.reduce((a, x) => a + num(x.si.cost_strip) * x.q, 0));
      await journalReturn(env, user, r.meta.last_row_id, s, total, cogsRet, s.branch_id, refundMethod);
      const retId = r.meta.last_row_id, retNo = "RT-" + String(retId).padStart(6, "0");
      await run(env, `UPDATE returns SET code=? WHERE id=?`, retNo, retId);
      await audit(env, user, "return", "sales", s.id, s.code + " " + total);
      await bustDash(env, s.branch_id || user.branch_id);
      const cust = s.customer_id ? await one(env, `SELECT id,name,phone FROM customers WHERE id=?`, s.customer_id).catch(() => null) : null;
      const rr = await all(env, `SELECT ri.qty_strips,ri.amount,p.id product_id,p.name product_name,p.barcode,b.batch_no FROM return_items ri JOIN sale_items si ON si.id=ri.sale_item_id JOIN products p ON p.id=si.product_id LEFT JOIN batches b ON b.id=si.batch_id WHERE ri.return_id=?`, retId).catch(() => []);
      const retItems = rr.map((x) => ({ product_id: x.product_id, product_name: x.product_name, barcode: x.barcode || "", batch_no: x.batch_no || "", qty_strips: +x.qty_strips, unit: "strip", unit_price: r2c(+x.amount / (+x.qty_strips || 1)), total: r2c(+x.amount) }));
      const rowNow = await one(env, `SELECT created_at FROM returns WHERE id=?`, retId).catch(() => null);
      const sNow = await one(env, `SELECT paid_credit,credit_paid,credit_returned FROM sales WHERE id=?`, s.id).catch(() => null);
      const creditRemain = r2c(num(sNow?.paid_credit) - num(sNow?.credit_paid) - num(sNow?.credit_returned));
      return json2({
        ok: true,
        id: retId,
        return_no: retNo,
        code: retNo,
        sale_id: s.id,
        sale_code: s.code,
        sale_date: s.created_at,
        customer: cust ? { id: cust.id, name: cust.name, phone: cust.phone || "" } : null,
        customer_name: cust ? cust.name : "\u0639\u0645\u064A\u0644 \u0646\u0642\u062F\u064A",
        customer_phone: cust ? cust.phone || "" : "",
        is_cash_customer: !cust,
        items: retItems,
        reason: b.reason || "",
        refund_method: refundMethod,
        total: r2c(total),
        credit_offset: r2c(creditOffset),
        cash_refund: r2c(cashRefund),
        credit_remaining: creditRemain,
        cashier: { id: user.id, name: user.name },
        cashier_name: user.name,
        branch_id: s.branch_id,
        created_at: rowNow?.created_at || ""
      });
    }
    const cxm = path.match(/^\/api\/sales\/(\d+)\/cancel$/);
    if (cxm && req.method === "POST") {
      const st = await getSettings(env);
      const minRole = ["cashier", "pharmacist", "manager", "owner"].includes(st.cancel_invoice_min_role) ? st.cancel_invoice_min_role : "manager";
      if (!can(user, minRole)) return err("\u0625\u0644\u063A\u0627\u0621 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u064A\u062D\u062A\u0627\u062C \u062F\u0648\u0631 " + minRole + " \u0623\u0648 \u0623\u0639\u0644\u0649 \u062D\u0633\u0628 \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A", 403);
      const sale = await one(env, `SELECT * FROM sales WHERE id=?`, cxm[1]);
      if (!sale) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (sale.status === "cancelled") return err("\u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0644\u063A\u0627\u0629 \u0628\u0627\u0644\u0641\u0639\u0644");
      if (sale.status === "returned") return err("\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0631\u062A\u062C\u0639\u0629 \u0628\u0627\u0644\u0643\u0627\u0645\u0644 \u0644\u0627 \u062A\u064F\u0644\u063A\u0649");
      const lim = roleLimit(st, "cancel_invoice_max_amount", user.role);
      if (lim !== null && lim > 0 && sale.total > lim && !can(user, "manager")) {
        const ap = await verifyApprover(env, b.approval_pin, b.approval_password);
        if (!ap) return err("\u0642\u064A\u0645\u0629 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u062A\u062A\u062C\u0627\u0648\u0632 \u062D\u062F \u0627\u0644\u0625\u0644\u063A\u0627\u0621 \u0644\u062F\u0648\u0631\u0643 (" + lim + " \u062C) \u2014 \u064A\u062D\u062A\u0627\u062C \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u062F\u064A\u0631", 403);
      }
      const items = await all(env, `SELECT * FROM sale_items WHERE sale_id=?`, sale.id);
      for (const it of items) {
        const back = it.qty_strips - it.returned_qty;
        if (back > 0 && it.batch_id && sale.status !== "held") {
          await run(env, `UPDATE batches SET qty_strips=qty_strips+? WHERE id=?`, back, it.batch_id);
          await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by) VALUES(?,?,'invoice_cancel',?,?,?)`, it.product_id, it.batch_id, back, sale.code, user.id);
        }
      }
      if (sale.paid_credit > 0 && sale.customer_id) await run(env, `UPDATE customers SET balance=MAX(0,balance-?) WHERE id=?`, sale.paid_credit, sale.customer_id);
      await run(env, `UPDATE sales SET status='cancelled',credit_returned=CASE WHEN COALESCE(paid_credit,0)>COALESCE(credit_returned,0) THEN paid_credit ELSE credit_returned END WHERE id=?`, sale.id);
      await audit(env, user, "sale_cancel", "sales", sale.id, sale.code + " " + sale.total + " " + (b.reason || ""));
      return json2({ ok: true, status: "cancelled" });
    }
    if (path === "/api/shortages") {
      const brQ = String(url.searchParams.get("branch_id") || "").trim();
      const brS = /^\d+$/.test(brQ) ? +brQ : +user.branch_id || null;
      const sb = `COALESCE((SELECT SUM(b.qty_strips) FROM batches b WHERE b.product_id=p.id AND b.expiry_date>=date('now')${brS ? " AND b.branch_id=?" : ""}),0)`;
      const sa = `COALESCE((SELECT SUM(b2.qty_strips) FROM batches b2 WHERE b2.product_id=p.id AND b2.expiry_date>=date('now')),0)`;
      const pr = brS ? [brS] : [];
      const rows = await all(env, `SELECT p.*,${sb} stock_branch,${sa} stock_all,ROUND(${sb}/MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)),2) stock_boxes,ROUND(${sa}/MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)),2) stock_all_boxes,COALESCE((SELECT SUM(si.qty_strips) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.product_id=p.id AND s.created_at>=date('now','-30 days')),0) sold30 FROM products p WHERE p.active=1 AND COALESCE(NULLIF(p.min_stock,''),0)>0 AND stock_boxes<=COALESCE(NULLIF(p.min_stock,''),0) ORDER BY stock_branch`, ...pr, ...pr);
      for (const r of rows) {
        r.stock = r.stock_branch;
      }
      return json2({ ok: true, branch_id: brS, rows });
    }
    if (path === "/api/purchase-orders" && req.method === "GET") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      return json2({ ok: true, rows: await all(env, `SELECT po.*,s.name supplier_name FROM purchase_orders po LEFT JOIN suppliers s ON s.id=po.supplier_id ORDER BY po.id DESC LIMIT 100`) });
    }
    if (path === "/api/purchase-orders" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٤ v1.2.7) نفس client_uuid = نفس أمر الشراء: إعادة الإرسال بترجع
      // الأمر المحفوظ بدل ما تنشئ نسخة تانية (كان أمر x80 يتكرر مرتين).
      const poUuid = String(b.client_uuid || "").trim();
      if (poUuid) {
        const dup = await one(env, `SELECT id,code,total FROM purchase_orders WHERE client_uuid=?`, poUuid).catch(() => null);
        if (dup) return json2({ ok: true, id: dup.id, code: dup.code, total: num(dup.total), duplicate: true });
      }
      let total = 0, bonus = 0;
      // حد أقصى للكمية والتكلفة: ٩٩٩,٩٩٩,٩٩٩ علبة كانت بتتقبل وتطلع إجمالي فلكي.
      for (const it of b.items || []) {
        // (بند ١١ v1.3.8) كان البند اللي جاي بـqty_strips بس بيترفض ٤٠٠
        // «عدد العلب مطلوبة». بنحوّل الشرائط لعلب بنسبة الصنف.
        const prdRow = await one(env, `SELECT id,COALESCE(NULLIF(strips_per_box,0),1) spb FROM products WHERE id=?`, Number(it.product_id)).catch(() => null);
        const spb = prdRow && +prdRow.spb > 0 ? +prdRow.spb : 1;
        if ((it.qty_boxes === undefined || it.qty_boxes === null || it.qty_boxes === "") && it.qty_strips !== undefined && it.qty_strips !== null && it.qty_strips !== "") it.qty_boxes = Number(it.qty_strips) / spb;
        if ((it.cost_box === undefined || it.cost_box === null || it.cost_box === "") && it.cost_strip !== undefined && it.cost_strip !== null && it.cost_strip !== "") it.cost_box = Number(it.cost_strip) * spb;
        const qb = numIn(it.qty_boxes, "\u0639\u062F\u062F \u0627\u0644\u0639\u0644\u0628", { min: 1e-4, max: 1e6 }), cb = numIn(it.cost_box, "\u0633\u0639\u0631 \u0627\u0644\u0639\u0644\u0628\u0629", { min: 0, max: 1e7 }), bb = numIn(it.bonus_boxes, "\u0639\u0644\u0628 \u0627\u0644\u0628\u0648\u0646\u0635", { min: 0, max: 1e6, def: 0 });
        const prdPo = await one(env, `SELECT id FROM products WHERE id=?`, Number(it.product_id));
        if (!prdPo) return err("\u0627\u0644\u0635\u0646\u0641 \u0641\u064a \u0637\u0644\u0628 \u0627\u0644\u0634\u0631\u0627 \u0645\u0634 \u0645\u0648\u062c\u0648\u062f", 400);
        it.qty_boxes = qb;
        it.cost_box = cb;
        it.bonus_boxes = bb;
        total += qb * cb;
        bonus += bb;
      }
      const poCode = code("PO", env.tenant_id);
      let r;
      try {
        r = await run(env, `INSERT INTO purchase_orders(code,supplier_id,status,total,bonus_total,created_by,client_uuid) VALUES(?,?, 'ordered',?,?,?,?)`, poCode, b.supplier_id || null, total, bonus, user.id, poUuid);
      } catch (e) {
        if (poUuid) {
          const dup2 = await one(env, `SELECT id,code,total FROM purchase_orders WHERE client_uuid=?`, poUuid).catch(() => null);
          if (dup2) return json2({ ok: true, id: dup2.id, code: dup2.code, total: num(dup2.total), duplicate: true });
        }
        throw e;
      }
      for (const it of b.items || []) await run(env, `INSERT INTO po_items(po_id,product_id,qty_boxes,bonus_boxes,cost_box,batch_no,expiry_date) VALUES(?,?,?,?,?,?,?)`, r.meta.last_row_id, it.product_id, num(it.qty_boxes), num(it.bonus_boxes), num(it.cost_box), it.batch_no || "", it.expiry_date || "");
      await audit(env, user, "purchase_order_create", "purchase_orders", r.meta.last_row_id, total);
      return json2({ ok: true, id: r.meta.last_row_id, code: poCode, total });
    }
    // (بند ٨ v1.3.6) تفاصيل أمر الشراء كانت بتعرض الإجمالي بس لأن الأصناف
    // مش بتنزل للجهاز. المسار ده بيرجّع بنود أمر واحد من السيرفر.
    const pog = path.match(/^\/api\/purchase-orders\/(\d+)$/);
    if (pog && req.method === "GET") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const po = await one(env, `SELECT po.*,s.name supplier_name FROM purchase_orders po LEFT JOIN suppliers s ON s.id=po.supplier_id WHERE po.id=?`, pog[1]);
      if (!po) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const items = await all(env, `SELECT pi.*,p.name product_name,p.barcode FROM po_items pi LEFT JOIN products p ON p.id=pi.product_id WHERE pi.po_id=? ORDER BY pi.id`, po.id).catch(() => []);
      return json2({ ok: true, order: po, items });
    }
    const pom = path.match(/^\/api\/purchase-orders\/(\d+)\/receive$/);
    if (pom && req.method === "POST") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const po = await one(env, `SELECT * FROM purchase_orders WHERE id=?`, pom[1]);
      if (!po || po.status === "received") return err("\u0637\u0644\u0628 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D");
      const items = await all(env, `SELECT * FROM po_items WHERE po_id=?`, po.id);
      const firstProducts = [];
      for (const it of items) {
        const pb = await one(env, `SELECT COUNT(*) n FROM batches WHERE product_id=?`, it.product_id).catch(() => null);
        const pm = await one(env, `SELECT COUNT(*) n FROM stock_movements WHERE product_id=?`, it.product_id).catch(() => null);
        if (num(pb && pb.n) === 0 && num(pm && pm.n) === 0) firstProducts.push(+it.product_id);
      }
      for (const it of items) {
        const p = await one(env, `SELECT * FROM products WHERE id=?`, it.product_id);
        const strips = (num(it.qty_boxes) + num(it.bonus_boxes)) * num(p.strips_per_box || 1);
        const costStrip = num(p.strips_per_box) ? num(it.cost_box) / num(p.strips_per_box) : 0;
        const r = await run(env, `INSERT INTO batches(product_id,supplier_id,batch_no,expiry_date,qty_strips,cost_strip,bonus_qty,branch_id) VALUES(?,?,?,?,?,?,?,?)`, it.product_id, po.supplier_id, it.batch_no, it.expiry_date || "2099-12-31", strips, costStrip, num(it.bonus_boxes) * num(p.strips_per_box || 1), po.branch_id || user.branch_id || 1);
        await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by) VALUES(?,?,'purchase',?,?,?)`, it.product_id, r.meta.last_row_id, strips, po.code, user.id);
      }
      await run(env, `UPDATE purchase_orders SET status='received',received_at=CURRENT_TIMESTAMP WHERE id=?`, po.id);
      po._firstProducts = firstProducts;
      await journalPurchase(env, user, po);
      const payable = r2c(num(po._payTotal !== void 0 ? po._payTotal : po.total));
      if (po.supplier_id && payable > 4e-3) await run(env, `UPDATE suppliers SET balance=balance+? WHERE id=?`, payable, po.supplier_id);
      // (بند ٤ v1.3.1) الاستلام بيضيف تشغيلات ومخزون، واللوحة كانت بتفضل
      // قديمة لأن المسار ده ما كانش بينضّف كاش اللوحة زي باقي المسارات.
      await bustDash(env, po.branch_id || user.branch_id || null);
      await audit(env, user, "purchase_receive", "purchase_orders", po.id, po.code);
      return json2({ ok: true });
    }
    if (path === "/api/supplier-payment" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const supAmt = numIn(b.amount, "\u0627\u0644\u0645\u0628\u0644\u063A", { min: 0.01 });
      const spRow = await run(env, `INSERT INTO supplier_payments(supplier_id,amount,method,note) VALUES(?,?,?,?)`, b.supplier_id, supAmt, b.method || "cash", b.note || "");
      await run(env, `UPDATE suppliers SET balance=balance-? WHERE id=?`, supAmt, b.supplier_id);
      await journalSupplierPayment(env, user, { id: spRow.meta.last_row_id, amount: supAmt, method: b.method, branch_id: user.branch_id });
      await audit(env, user, "supplier_payment", "suppliers", b.supplier_id, b.amount);
      return json2({ ok: true });
    }
    if (path === "/api/customer-payment" && req.method === "POST") {
      const cusAmt = numIn(b.amount, "\u0627\u0644\u0645\u0628\u0644\u063A", { min: 0.01 });
      const cpCust = await one(env, `SELECT id,name,balance FROM customers WHERE id=?`, b.customer_id);
      if (!cpCust) return err("\u0627\u0644\u0639\u0645\u064A\u0644 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const cpOut = r2c(Math.max(0, num(cpCust.balance)));
      if (cusAmt > cpOut + 4e-3 && !b.allow_advance) return errX("\u0627\u0644\u0645\u0628\u0644\u063A \u0623\u0643\u0628\u0631 \u0645\u0646 \u0645\u062F\u064A\u0648\u0646\u064A\u0629 \u0627\u0644\u0639\u0645\u064A\u0644 (" + cpOut + " \u062C) \u2014 \u0644\u0648 \u0627\u0644\u0639\u0645\u064A\u0644 \u062F\u0641\u0639 \u0632\u064A\u0627\u062F\u0629 \u0633\u062C\u0651\u0644\u0647\u0627 \u0643\u062F\u0641\u0639\u0629 \u0645\u0642\u062F\u0645\u0629", 400, { code: "overpayment", outstanding: cpOut, amount: cusAmt, customer: { id: cpCust.id, name: cpCust.name }, allow_advance: true });
      const cpCredit = r2c(Math.min(cusAmt, cpOut)), cpAdvance = r2c(cusAmt - cpCredit);
      const cpRow = await run(env, `INSERT INTO customer_payments(customer_id,amount,method,note) VALUES(?,?,?,?)`, b.customer_id, cusAmt, b.method || "cash", (b.note || "") + (cpAdvance > 4e-3 ? " [\u062F\u0641\u0639\u0629 \u0645\u0642\u062F\u0645\u0629 " + cpAdvance + "]" : ""));
      await run(env, `UPDATE customers SET balance=MAX(0,balance-?) WHERE id=?`, cpCredit, b.customer_id);
      await journalCustomerPayment(env, user, { id: cpRow.meta.last_row_id, amount: cusAmt, method: b.method, branch_id: user.branch_id, receivable: cpCredit, advance: cpAdvance });
      await audit(env, user, "customer_payment", "customers", b.customer_id, b.amount);
      return json2({ ok: true, amount: cusAmt, applied_to_debt: cpCredit, advance: cpAdvance, customer_balance: r2c(Math.max(0, cpOut - cpCredit)) });
    }
    if (path === "/api/claims" && req.method === "GET") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      return json2({ ok: true, rows: await all(env, `SELECT cl.*,ic.name company_name,s.code sale_code FROM claims cl JOIN insurance_companies ic ON ic.id=cl.company_id LEFT JOIN sales s ON s.id=cl.sale_id ORDER BY cl.id DESC LIMIT 200`) });
    }
    if (path === "/api/claims/settle" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // مطالبة بمعرّف فاضي كانت بتتحول لعملية تسوية على صف مش موجود.
      if (b.id === void 0 || b.id === null || String(b.id).trim() === "" || !(num(b.id) > 0)) {
        return err("\u0631\u0642\u0645 \u0627\u0644\u0645\u0637\u0627\u0644\u0628\u0629 \u0645\u0637\u0644\u0648\u0628", 400);
      }
      const clRow = await one(env, `SELECT * FROM claims WHERE id=?`, b.id);
      if (!clRow) return err("\u0627\u0644\u0645\u0637\u0627\u0644\u0628\u0629 \u0645\u0634 \u0645\u0648\u062C\u0648\u062F\u0629", 404);
      await run(env, `UPDATE claims SET status=?,settled_at=CURRENT_TIMESTAMP WHERE id=?`, b.status || "settled", b.id);
      if (clRow && (b.status || "settled") === "settled") await journalClaim(env, user, clRow);
      await audit(env, user, "claim_" + (b.status || "settled"), "claims", b.id, "");
      return json2({ ok: true });
    }
    if (path === "/api/chronic/dispense" && req.method === "POST") {
      const c = await one(env, `SELECT * FROM chronic_meds WHERE id=?`, b.id);
      if (!c) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      await run(env, `UPDATE chronic_meds SET last_dispensed=date('now'),next_refill=date('now','+'||?||' days') WHERE id=?`, c.refill_days, c.id);
      await audit(env, user, "chronic_dispense", "chronic_meds", c.id, "");
      return json2({ ok: true });
    }
    if (path === "/api/shift/open" && req.method === "POST") {
      user = await offlineCashier(env, user, b);
      const ex = await one(env, `SELECT id FROM shifts WHERE user_id=? AND status='open'`, user.id);
      if (ex) return b.client_uuid ? json2({ ok: true, id: ex.id, duplicate: true }) : err("\u064A\u0648\u062C\u062F \u0648\u0631\u062F\u064A\u0629 \u0645\u0641\u062A\u0648\u062D\u0629");
      const bid = await allowedBranch(env, user, b.branch_id);
      if (!bid) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629 \u0644\u0647\u0630\u0627 \u0627\u0644\u0641\u0631\u0639", 403);
      const r = await run(env, `INSERT INTO shifts(user_id,opening_cash,branch_id) VALUES(?,?,?)`, user.id, numIn(b.opening_cash, "\u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629", { min: 0, def: 0 }), bid);
      await audit(env, user, "shift_open", "shifts", r.meta.last_row_id, "\u0641\u0631\u0639 " + bid);
      return json2({ ok: true, id: r.meta.last_row_id, branch_id: bid });
    }
    if (path === "/api/shift/close" && req.method === "POST") {
      user = await offlineCashier(env, user, b);
      const sh = await one(env, `SELECT * FROM shifts WHERE user_id=? AND status='open' ORDER BY id DESC`, user.id);
      if (!sh) return b.client_uuid ? json2({ ok: true, duplicate: true, expected_cash: 0, counted_cash: numIn(b.counted_cash, "\u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0627\u0644\u0645\u0639\u062F\u0648\u062F\u0629", { min: 0, def: 0 }), difference: 0 }) : err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0648\u0631\u062F\u064A\u0629 \u0645\u0641\u062A\u0648\u062D\u0629");
      const s = await one(env, `SELECT ROUND(COALESCE(SUM(paid_cash),0),2) cash FROM sales WHERE shift_id=? AND status IN('completed','partial_return')`, sh.id);
      const ret = await one(env, `SELECT COALESCE(SUM(r.total),0) t FROM returns r JOIN sales sa ON sa.id=r.sale_id WHERE sa.shift_id=?`, sh.id);
      const ex = await one(env, `SELECT ROUND(COALESCE(ROUND(SUM(amount),2),0),2) t FROM expenses WHERE shift_id=? AND method='cash'`, sh.id);
      const cp = await one(env, `SELECT ROUND(COALESCE(ROUND(SUM(amount),2),0),2) t FROM customer_payments WHERE method='cash' AND created_at>=?`, sh.opened_at);
      const expected = sh.opening_cash + s.cash - ret.t - ex.t + cp.t, counted = r2c(numIn(b.counted_cash, "\u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0627\u0644\u0645\u0639\u062F\u0648\u062F\u0629", { min: 0, def: 0 }));
      // (بند ٩ v1.4.1) الفرق بيتخزن مقرّب لقرشين — كان بيتخزن 22.69999999999999.
      await run(env, `UPDATE shifts SET closed_at=CURRENT_TIMESTAMP,expected_cash=?,counted_cash=?,difference=?,status='closed' WHERE id=?`, r2c(expected), r2c(counted), r2c(counted - expected), sh.id);
      await journalShift(env, user, { id: sh.id, difference: r2c(counted - expected), branch_id: sh.branch_id });
      await audit(env, user, "shift_close", "shifts", sh.id, "expected " + r2c(expected) + " counted " + r2c(counted) + " diff " + r2c(counted - expected));
      return json2({ ok: true, expected_cash: r2c(expected), counted_cash: r2c(counted), difference: r2c(counted - expected), cash_sales: r2c(s.cash), returns: r2c(ret.t), expenses: r2c(ex.t) });
    }
    if (path === "/api/shifts") return json2({ ok: true, rows: await all(env, `SELECT sh.*,u.name user_name FROM shifts sh JOIN users u ON u.id=sh.user_id ${user.role === "cashier" ? "WHERE sh.user_id=?" : ""} ORDER BY sh.id DESC LIMIT 100`, ...user.role === "cashier" ? [user.id] : []) });
    if (path === "/api/reports") {
      if (!can(user, "manager")) return err("\u0627\u0644\u062A\u0642\u0627\u0631\u064A\u0631 \u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      // (بند ٥ v1.2.4) الربح مايوصلش لغير المالك في أي مسار: نفس قاعدة اللوحة
      // (see_profit_min_role، الافتراضي owner) بتتطبّق على التقارير كمان.
      const __stP = await getSettings(env).catch(() => ({}));
      const __minP = ["cashier","pharmacist","manager","owner"].includes(__stP.see_profit_min_role) ? __stP.see_profit_min_role : "owner";
      const __hideProfit = !(await profitAllowed(env, user));
      const from = url.searchParams.get("from") || "2000-01-01", to = url.searchParams.get("to") || "2999-12-31";
      const brRaw = String(url.searchParams.get("branch_id") || "").trim();
      const brId = /^\d+$/.test(brRaw) ? +brRaw : null;
      const sb = brId ? " AND COALESCE(s.branch_id,1)=?" : "", sbp = brId ? [brId] : [];
      const eb = brId ? " AND COALESCE(branch_id,1)=?" : "", bb = brId ? " AND COALESCE(b.branch_id,1)=?" : "", mb = brId ? " AND COALESCE(m.branch_id,1)=?" : "";
      return json2({
        ok: true,
        branch_id: brId,
        // (بند ٥ v1.3.8) إجمالي التقرير صافي المرتجعات الجزئية: بنرجّع المرتجعات
        // في حقل لوحده وبنخصمها من الإجمالي، عشان الرقم يطابق اللوحة والكشف.
        summary: await (async () => {
          const sm = await one(env, `SELECT COUNT(*) n,ROUND(COALESCE(ROUND(SUM(total),2),0),2) total,ROUND(COALESCE(SUM(subtotal),0),2) subtotal,ROUND(COALESCE(SUM(discount),0),2) discount,ROUND(COALESCE(SUM(tax_amount),0),2) tax,ROUND(COALESCE(SUM(rounding_amount),0),2) rounding,ROUND(COALESCE(SUM(offer_discount),0),2) offers,ROUND(COALESCE(SUM(paid_cash),0),2) cash,ROUND(COALESCE(SUM(paid_card),0),2) card,ROUND(COALESCE(SUM(paid_wallet),0),2) wallet,ROUND(COALESCE(SUM(paid_credit),0),2) credit,ROUND(COALESCE(SUM(paid_insurance),0),2) insurance FROM sales s WHERE s.status IN('completed','partial_return') AND date(s.created_at) BETWEEN ? AND ?${sb}`, from, to, ...sbp);
          // (بند ٣ v1.4.1) التحصيل بكل وسيلة صافي مرتجعات نفس الوسيلة، عشان
          // مجموع الوسائل يساوي إجمالي المبيعات الصافي.
          const refundsByMethod = await all(env, `SELECT COALESCE(NULLIF(r.refund_method,''),'cash') m,ROUND(COALESCE(SUM(r.total),0),2) t FROM returns r JOIN sales s ON s.id=r.sale_id WHERE date(r.created_at) BETWEEN ? AND ? AND s.status='partial_return'${sb} GROUP BY m`, from, to, ...sbp).catch(() => []);
          const _ref = Object.fromEntries((refundsByMethod || []).map((x) => [String(x.m), num(x.t)]));
          if (sm) {
            for (const m of ['cash', 'card', 'wallet', 'credit']) {
              if (sm[m] !== undefined) sm[m] = r2c(num(sm[m]) - (_ref[m] || 0));
            }
          }
          // (بند ١ v1.4.1) نفس قاعدة اللوحة: المرتجع الكامل خرج من مجموع
          // المبيعات أصلاً (status='returned')، فبنخصم مرتجعات partial_return بس.
          const rt = await one(env, `SELECT ROUND(COALESCE(SUM(r.total),0),2) t FROM returns r JOIN sales s ON s.id=r.sale_id WHERE date(r.created_at) BETWEEN ? AND ? AND s.status='partial_return'${sb}`, from, to, ...sbp).catch(() => ({ t: 0 }));
          if (sm) {
            sm.returns = r2c(num(rt && rt.t));
            sm.total = r2c(num(sm.total) - num(rt && rt.t));
          }
          return sm;
        })(),
        profit: __hideProfit ? null : await one(env, `SELECT ROUND(COALESCE(SUM((COALESCE(NULLIF(si.price_after,0),si.unit_price)-si.cost_strip)*(si.qty_strips-si.returned_qty)),0),2) p,COALESCE(SUM(si.cost_strip*(si.qty_strips-si.returned_qty)),0) cogs FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE date(s.created_at) BETWEEN ? AND ? AND s.status IN('completed','partial_return')${sb}`, from, to, ...sbp),
        profit_note: PROFIT_NOTE,
        profit_basis: "sales_after_line_discounts",
        profit_hidden: __hideProfit,
        profit_ledger: __hideProfit ? null : await (async () => {
          const jb = brId ? " AND COALESCE(e.branch_id,1)=?" : "";
          const jp = brId ? [brId] : [];
          const r = await one(env, `SELECT ROUND(COALESCE(SUM(CASE WHEN a.type='revenue' THEN l.credit-l.debit ELSE 0 END),0),2) revenue,ROUND(COALESCE(SUM(CASE WHEN a.type='expense' THEN l.debit-l.credit ELSE 0 END),0),2) expense,ROUND(COALESCE(SUM(CASE WHEN a.code='5010' THEN l.debit-l.credit ELSE 0 END),0),2) cogs FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code WHERE e.entry_date BETWEEN ? AND ?${jb}`, from, to, ...jp).catch(() => null);
          const rev = num(r?.revenue), exp = num(r?.expense), cogs = num(r?.cogs);
          return { revenue: r2c(rev), expenses: r2c(exp), cogs: r2c(cogs), gross_profit: r2c(rev - cogs), profit: r2c(rev - exp) };
        })(),
        // (بند ٣ v1.2.6) المصروفات ماوصلتش للمدير: إجمالي المصروفات + سجلها
        // كانوا بيرجعوا للمدير، فالصافي يتستنتج من المبيعات − المصروفات رغم
        // إخفاء الربح. نفس قاعدة see_profit_min_role بتتطبّق عليهم.
        expenses_ledger: __hideProfit ? null : await (async () => {
          const jb = brId ? " AND COALESCE(e.branch_id,1)=?" : "";
          const jp = brId ? [brId] : [];
          const rows = await all(env, `SELECT a.code,a.name,ROUND(COALESCE(SUM(l.debit-l.credit),0),2) amount FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code WHERE a.type='expense' AND e.entry_date BETWEEN ? AND ?${jb} GROUP BY a.code ORDER BY a.code`, from, to, ...jp).catch(() => []);
          return { rows, total: r2c(rows.reduce((x, y) => x + num(y.amount), 0)) };
        })(),
        expenses: __hideProfit ? null : await one(env, `SELECT ROUND(COALESCE(ROUND(SUM(amount),2),0),2) t FROM expenses WHERE date(created_at) BETWEEN ? AND ?${eb}`, from, to, ...sbp),
        // (بند ٨ v1.4.0) كسور عشرية طويلة في تقرير الأصناف — بنقرّب كل رقم.
        top: (await all(env, `SELECT p.name,ROUND(SUM(si.qty_strips-si.returned_qty),2) qty,ROUND(SUM(COALESCE(NULLIF(si.price_after,0),si.unit_price)*(si.qty_strips-si.returned_qty)),2) revenue,ROUND(SUM((COALESCE(NULLIF(si.price_after,0),si.unit_price)-si.cost_strip)*(si.qty_strips-si.returned_qty)),2) profit FROM sale_items si JOIN products p ON p.id=si.product_id JOIN sales s ON s.id=si.sale_id WHERE date(s.created_at) BETWEEN ? AND ? AND s.status IN('completed','partial_return')${sb} GROUP BY p.id ORDER BY revenue DESC LIMIT 50`, from, to, ...sbp)).map((r) => __hideProfit ? Object.assign({}, r, { profit: null }) : r),
        byBatch: (await all(env, `SELECT p.name,b.batch_no,b.expiry_date,ROUND(SUM(si.qty_strips-si.returned_qty),2) qty,ROUND(SUM((COALESCE(NULLIF(si.price_after,0),si.unit_price)-si.cost_strip)*(si.qty_strips-si.returned_qty)),2) profit FROM sale_items si JOIN products p ON p.id=si.product_id LEFT JOIN batches b ON b.id=si.batch_id JOIN sales s ON s.id=si.sale_id WHERE date(s.created_at) BETWEEN ? AND ? AND s.status IN('completed','partial_return')${sb} GROUP BY si.batch_id ORDER BY profit DESC LIMIT 50`, from, to, ...sbp)).map((r) => __hideProfit ? Object.assign({}, r, { profit: null }) : r),
        dead: await all(env, `SELECT p.name,COALESCE((SELECT SUM(qty_strips) FROM batches WHERE product_id=p.id${brId ? " AND COALESCE(branch_id,1)=?" : ""}),0) stock,(SELECT MAX(s.created_at) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.product_id=p.id${sb}) last_sale FROM products p WHERE p.active=1 AND stock>0 AND (last_sale IS NULL OR last_sale<date('now','-90 days')) ORDER BY stock DESC`, ...sbp, ...sbp),
        expiry: await all(env, `SELECT b.*,p.name product_name FROM batches b JOIN products p ON p.id=b.product_id WHERE b.qty_strips>0${bb} ORDER BY b.expiry_date LIMIT 100`, ...sbp),
        movements: await all(env, `SELECT m.*,p.name product_name FROM stock_movements m JOIN products p ON p.id=m.product_id WHERE 1=1${mb} ORDER BY m.id DESC LIMIT 100`, ...sbp)
      });
    }
    if (path === "/api/stocktake/start" && req.method === "POST") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const r = await run(env, `INSERT INTO stocktakes(created_by) VALUES(?)`, user.id);
      const bs = await all(env, `SELECT * FROM batches WHERE qty_strips>0`);
      for (const bt of bs) await run(env, `INSERT INTO stocktake_items(stocktake_id,batch_id,system_qty) VALUES(?,?,?)`, r.meta.last_row_id, bt.id, bt.qty_strips);
      await audit(env, user, "stocktake_start", "stocktakes", r.meta.last_row_id, "");
      return json2({ ok: true, id: r.meta.last_row_id });
    }
    if (path === "/api/stocktake/items") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      return json2({ ok: true, rows: await all(env, `SELECT si.*,p.name product_name,b.batch_no,b.expiry_date FROM stocktake_items si JOIN batches b ON b.id=si.batch_id JOIN products p ON p.id=b.product_id WHERE si.stocktake_id=? ORDER BY p.name`, url.searchParams.get("id")) });
    }
    if (path === "/api/stocktake/apply" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const stRow = await one(env, `SELECT id,status,created_at FROM stocktakes WHERE id=?`, b.id);
      if (!stRow) return err("\u062C\u0631\u062F \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (String(stRow.status || "") === "closed") return err("\u0627\u0644\u062C\u0631\u062F \u062F\u0647 \u0627\u062A\u0637\u0628\u0642 \u0648\u0627\u062A\u0642\u0641\u0644 \u0628\u0627\u0644\u0641\u0639\u0644 \u2014 \u0645\u064A\u0646\u0641\u0639\u0634 \u064A\u062A\u0637\u0628\u0642 \u062A\u0627\u0646\u064A", 400);
      const plan = [];
      for (const it of b.items || []) {
        const si = await one(env, `SELECT * FROM stocktake_items WHERE id=?`, it.id);
        if (!si) continue;
        const counted = numIn(it.counted_qty, "\u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u0645\u0648\u062C\u0648\u062F\u0629", { min: 0 });
        plan.push({ si, counted, diff: counted - si.system_qty });
      }
      const claim = await run(env, `UPDATE stocktakes SET status='closed',closed_at=CURRENT_TIMESTAMP WHERE id=? AND COALESCE(status,'')<>'closed'`, b.id);
      if (!claim || !claim.meta || claim.meta.changes !== 1) return err("\u0627\u0644\u062C\u0631\u062F \u062F\u0647 \u0627\u062A\u0637\u0628\u0642 \u0648\u0627\u062A\u0642\u0641\u0644 \u0628\u0627\u0644\u0641\u0639\u0644 \u2014 \u0645\u064A\u0646\u0641\u0639\u0634 \u064A\u062A\u0637\u0628\u0642 \u062A\u0627\u0646\u064A", 400);
      for (const { si, counted, diff } of plan) {
        await run(env, `UPDATE stocktake_items SET counted_qty=?,difference=? WHERE id=?`, counted, diff, si.id);
        await run(env, `UPDATE batches SET qty_strips=? WHERE id=?`, counted, si.batch_id);
        const bt = await one(env, `SELECT * FROM batches WHERE id=?`, si.batch_id);
        if (!bt) continue;
        const dup = await one(env, `SELECT id FROM stock_movements WHERE batch_id=? AND type='stocktake' AND created_at>=?`, si.batch_id, stRow.created_at).catch(() => null);
        if (dup) continue;
        await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by,branch_id) VALUES(?,?,'stocktake',?,'\u062C\u0631\u062F',?,?)`, bt.product_id, si.batch_id, diff, user.id, bt.branch_id);
      }
      let stValue = 0;
      for (const it of b.items || []) {
        const si = await one(env, `SELECT * FROM stocktake_items WHERE id=?`, it.id);
        if (!si) continue;
        const bt = await one(env, `SELECT cost_strip FROM batches WHERE id=?`, si.batch_id).catch(() => null);
        stValue += num(it.counted_qty - si.system_qty) * num(bt?.cost_strip);
      }
      await journalStocktake(env, user, b.id, stValue, user.branch_id);
      // (بند ٦ v1.2.8) الجرد بيغيّر قيمة المخزون واللوحة محفوظة في كاش، فمن
      // غير ما نفضّي الكاش اللوحة تفضل بأرقام ما قبل الجرد (872/109 مقابل
      // 856/107 على السيرفر). بنفضّي كاش اللوحة لكل الفروع المتأثرة.
      await bustDash(env, null);
      await bustDash(env, user.branch_id);
      const stBranches = new Set();
      for (const it of b.items || []) {
        const si2 = await one(env, `SELECT batch_id FROM stocktake_items WHERE id=?`, it.id).catch(() => null);
        if (!si2) continue;
        const bt2 = await one(env, `SELECT branch_id FROM batches WHERE id=?`, si2.batch_id).catch(() => null);
        if (bt2 && bt2.branch_id) stBranches.add(+bt2.branch_id);
      }
      for (const br of stBranches) await bustDash(env, br);
      await audit(env, user, "stocktake_apply", "stocktakes", b.id, "");
      return json2({ ok: true });
    }
    if (path === "/api/users" && req.method === "GET") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const rows = await all(env, `SELECT u.id,u.name,u.email,u.role,u.phone,u.active,u.created_at,u.branch_id,u.job_title,u.salary,u.commission_percent,u.hire_date,(u.pin_hash<>'') has_pin,br.name branch_name FROM users u LEFT JOIN branches br ON br.id=u.branch_id ORDER BY u.id`);
      for (const r of rows) r.branch_ids = (await all(env, `SELECT branch_id FROM user_branches WHERE user_id=?`, r.id)).map((x) => x.branch_id);
      return json2({ ok: true, rows });
    }
    if (path === "/api/users" && req.method === "POST") {
      const limU = await checkLicenseLimits(env, "user");
      if (limU) return limU;
      if (user.role !== "owner" && !(user.role === "manager" && ["pharmacist", "cashier"].includes(b.role))) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // أدوار النسخة المحلية بس: مفيش superadmin ولا أدوار من المنصة.
      if (!["owner", "manager", "pharmacist", "cashier"].includes(String(b.role || ""))) {
        return err("\u0627\u0644\u062f\u0648\u0631 \u063a\u064a\u0631 \u0645\u0633\u0645\u0648\u062d \u2014 \u0627\u0644\u0623\u062f\u0648\u0627\u0631 \u0627\u0644\u0645\u062a\u0627\u062d\u0629: \u0645\u0627\u0644\u0643\u060c \u0645\u062f\u064a\u0631\u060c \u0635\u064a\u062f\u0644\u064a\u060c \u0643\u0627\u0634\u064a\u0631", 400);
      }
      if (!String(b.name || "").trim()) return err("\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0645\u0637\u0644\u0648\u0628", 400);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email || "").trim())) return err("\u0627\u0644\u0628\u0631\u064a\u062f \u0627\u0644\u0625\u0644\u0643\u062a\u0631\u0648\u0646\u064a \u063a\u064a\u0631 \u0635\u0627\u0644\u062d", 400);
      if ((b.password || "").length < 10) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644", 400);
      const r = await run(env, `INSERT INTO users(name,email,password_hash,role,phone,branch_id,job_title,salary,commission_percent,hire_date) VALUES(?,?,?,?,?,?,?,?,?,?)`, b.name, (b.email || "").trim().toLowerCase(), await hashPw(b.password), b.role, b.phone || "", b.branch_id || user.branch_id || 1, b.job_title || "", num(b.salary), num(b.commission_percent), b.hire_date || "");
      for (const bid of b.branch_ids?.length ? b.branch_ids : [b.branch_id || 1]) await run(env, `INSERT OR IGNORE INTO user_branches(user_id,branch_id) VALUES(?,?)`, r.meta.last_row_id, bid);
      if (b.pin) {
        if (!/^\d{4,8}$/.test(String(b.pin))) return err("\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u0646 4 \u0625\u0644\u0649 8 \u0623\u0631\u0642\u0627\u0645");
        await run(env, `UPDATE users SET pin_hash=? WHERE id=?`, await hashPw(String(b.pin)), r.meta.last_row_id);
      }
      await audit(env, user, "create_user", "users", r.meta.last_row_id, b.name);
      return json2({ ok: true, id: r.meta.last_row_id });
    }
    const um = path.match(/^\/api\/users\/(\d+)$/);
    if (um && req.method === "PUT") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const target = await one(env, `SELECT * FROM users WHERE id=?`, um[1]);
      if (!target) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (target.role === "owner" && user.role !== "owner") return err("\u0644\u0627 \u064A\u0645\u0643\u0646 \u062A\u0639\u062F\u064A\u0644 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      const effRole = b.role || target.role;
      if (user.role === "manager" && (target.role === "manager" || !["pharmacist", "cashier"].includes(effRole))) return err("\u0627\u0644\u0645\u062F\u064A\u0631 \u064A\u0639\u062F\u0651\u0644 \u0627\u0644\u0635\u064A\u062F\u0644\u064A \u0648\u0627\u0644\u0643\u0627\u0634\u064A\u0631 \u0641\u0642\u0637", 403);
      if (!target.active && (b.active ?? 1)) {
        const limU = await checkLicenseLimits(env, "user");
        if (limU) return limU;
      }
      const sets = [], vals = [];
      const put = /* @__PURE__ */ __name((k, v) => {
        sets.push(k + "=?");
        vals.push(v);
      }, "put");
      if (b.name !== void 0 && String(b.name).trim() !== "") put("name", String(b.name).trim().slice(0, 120));
      if (b.role !== void 0 && ["cashier", "pharmacist", "manager", "owner"].includes(b.role)) put("role", b.role);
      if (b.phone !== void 0) put("phone", String(b.phone || "").slice(0, 40));
      if (b.active !== void 0) put("active", b.active ? 1 : 0);
      if (b.branch_id !== void 0 && +b.branch_id) put("branch_id", +b.branch_id);
      if (b.job_title !== void 0) put("job_title", String(b.job_title || "").slice(0, 80));
      if (b.salary !== void 0 && String(b.salary).trim() !== "") {
        const sv = numIn(b.salary, "\u0627\u0644\u0631\u0627\u062A\u0628", { min: 0 });
        put("salary", sv);
      }
      if (b.commission_percent !== void 0 && String(b.commission_percent).trim() !== "") {
        const cv = numIn(b.commission_percent, "\u0646\u0633\u0628\u0629 \u0627\u0644\u0639\u0645\u0648\u0644\u0629", { min: 0 });
        if (cv > 100) return err("\u0646\u0633\u0628\u0629 \u0627\u0644\u0639\u0645\u0648\u0644\u0629 \u0644\u0627 \u062A\u0632\u064A\u062F \u0639\u0646 100");
        put("commission_percent", cv);
      }
      if (b.hire_date !== void 0) put("hire_date", String(b.hire_date || "").slice(0, 10));
      if (sets.length) await run(env, `UPDATE users SET ${sets.join(",")} WHERE id=?`, ...vals, um[1]);
      if (Array.isArray(b.branch_ids)) {
        await run(env, `DELETE FROM user_branches WHERE user_id=?`, um[1]);
        for (const bid of b.branch_ids) await run(env, `INSERT OR IGNORE INTO user_branches(user_id,branch_id) VALUES(?,?)`, um[1], bid);
      }
      await audit(env, user, "update_user", "users", um[1], (b.name || target.name || "") + " [" + sets.map((c, i) => c.replace("=?", "") + "=" + String(vals[i])).join(", ") + "]");
      if (b.password) await run(env, `UPDATE users SET password_hash=? WHERE id=?`, await hashPw(b.password), um[1]);
      if (b.pin) {
        if (!/^\d{4,8}$/.test(String(b.pin))) return err("\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0645\u0646 4 \u0625\u0644\u0649 8 \u0623\u0631\u0642\u0627\u0645");
        await run(env, `UPDATE users SET pin_hash=? WHERE id=?`, await hashPw(String(b.pin)), um[1]);
        await audit(env, user, "set_user_pin", "users", um[1], "");
      }
      if (b.clear_pin) await run(env, `UPDATE users SET pin_hash='' WHERE id=?`, um[1]);
      return json2({ ok: true });
    }
    if (path === "/api/settings" && req.method === "GET") {
      if (!can(user, "manager")) return err("\u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      const stNow = await getSettings(env);
      // (بند ٨ v1.2.5) «رقم الفاتورة التالي» كان بيفضل 1 بعد إصدار فواتير.
      // بنحسبه من آخر فاتورة على السيرفر ونعرض الأكبر من الاتنين.
      try {
        const last = await one(env, `SELECT code FROM sales WHERE code<>'' ORDER BY id DESC LIMIT 1`);
        const tail = String((last && last.code) || "").split("-").pop();
        const lastNo = parseInt(tail, 10);
        if (Number.isFinite(lastNo) && lastNo + 1 > (parseInt(stNow.next_invoice_number) || 1)) {
          stNow.next_invoice_number = String(lastNo + 1);
        }
      } catch (e) {
      }
      return json2({
        ok: true,
        settings: publicSettings(stNow, user),
        users: await all(env, `SELECT id,name,email,role,active,(pin_hash<>'') has_pin FROM users ORDER BY id`),
        branches: await all(env, `SELECT * FROM branches ORDER BY id`),
        warehouses: await all(env, `SELECT w.*,br.name branch_name FROM warehouses w LEFT JOIN branches br ON br.id=w.branch_id ORDER BY w.id`).catch(() => []),
        // (بند ٣ v1.3.6) المدير بيشوف قايمة النسخ زي المالك (كانت فاضية عنده).
        backups: ["owner", "manager"].includes(user.role) ? await all(env, `SELECT id,label,kind,period,size,created_at FROM backups ORDER BY id DESC LIMIT 30`) : [],
        audit: await all(env, `SELECT * FROM audit_log WHERE action='settings_update' ORDER BY id DESC LIMIT 50`)
      });
    }
    if (path === "/api/settings" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      // حد أقصى لطول أي قيمة إعداد — ٢٠٠ ألف حرف كانت بتتقبل وتقعد في القاعدة.
      for (const [k, v] of Object.entries(b || {})) {
        if (v !== null && v !== void 0 && String(v).length > 4000) {
          return err("\u0642\u064a\u0645\u0629 \u0627\u0644\u0625\u0639\u062f\u0627\u062f \xab" + String(k).slice(0, 40) + "\xbb \u0637\u0648\u064a\u0644\u0629 \u0623\u0648\u064a \u2014 \u0627\u0644\u062d\u062f \u0627\u0644\u0623\u0642\u0635\u0649 4000 \u062d\u0631\u0641", 400);
        }
      }
      for (const k of Object.keys(b)) if (LEGACY_TELEGRAM_SETTINGS.has(k)) return err("\u0631\u0628\u0637 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u0628\u0642\u0649 \u0644\u0643\u0644 \u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u062D\u0633\u0627\u0628\u0647.", 410);
      if (String(b.notify_telegram_bot_token || "") && b.notify_telegram_bot_token !== "\u2022\u2022\u2022\u2022") {
        const rl = await rateLimit(env, "tg_token_" + (env.tenant_id || 1) + "_" + user.id, 10, 900);
        if (!rl.ok) return errX("\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0643\u062A\u064A\u0631 \u0644\u062A\u063A\u064A\u064A\u0631 \u062A\u0648\u0643\u0646 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u2014 \u0627\u0633\u062A\u0646\u0649 " + Math.ceil(rl.resetIn / 60) + " \u062F\u0642\u064A\u0642\u0629", 429, { code: "rate_limited", retry_after: rl.resetIn });
      }
      const ENUM_SETTINGS = { integration_einvoice_status: ["not_connected", "configured", "connected"], integration_payment_status: ["not_connected", "configured", "connected"], integration_sms_status: ["not_connected", "configured", "connected"], integration_payment_gateway: ["none", "paymob", "fawry", "stripe", "other"] };
      for (const [k, v] of Object.entries(b)) {
        if (!(k in ENUM_SETTINGS)) continue;
        const ev = String(v ?? "");
        if (!ENUM_SETTINGS[k].includes(ev)) return err("\u0642\u064A\u0645\u0629 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D\u0629 \u0644\u0640 " + k + " \u2014 \u0627\u0644\u0645\u0633\u0645\u0648\u062D: " + ENUM_SETTINGS[k].join(" / "));
      }
      // أرقام الإعدادات: tax_rate ولحد أقصى للخصم لازم أرقام منطقية، مش نص.
      for (const [k, max] of [["tax_rate", 100], ["max_discount_percent", 100], ["loyalty_points_per_10", 1e4], ["loyalty_point_value", 1e4]]) {
        if (!(k in b) || b[k] === "" || b[k] === null || b[k] === void 0) continue;
        const n = Number(String(b[k]).trim());
        if (!Number.isFinite(n) || n < 0 || n > max) {
          return err("\u0642\u064a\u0645\u0629 \xab" + k + "\xbb \u0644\u0627\u0632\u0645 \u062a\u0643\u0648\u0646 \u0631\u0642\u0645 \u0645\u0646 0 \u0625\u0644\u0649 " + max, 400);
        }
      }
      const before = await getSettings(env);
      const changes = [];
      for (const [k, v] of Object.entries(b)) {
        if (!(k in SETTINGS_DEFAULTS)) continue;
        let val = String(v ?? "").slice(0, k === "pharmacy_logo" ? 2e5 : 2e3);
        if (SETTINGS_SECRET.has(k) && val === "\u2022\u2022\u2022\u2022") continue;
        if (k === "expiry_alert_days" && ![30, 60, 90].includes(+val)) return err("\u062A\u0646\u0628\u064A\u0647 \u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629 30 \u0623\u0648 60 \u0623\u0648 90 \u064A\u0648\u0645");
        if (k === "settings_version") {
          if (!Number.isInteger(+val) || +val < 1 || +val > 9999) {
            return err("\u0625\u0635\u062f\u0627\u0631 \u0634\u0643\u0644 \u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0644\u0627\u0632\u0645 \u0631\u0642\u0645 \u0635\u062d\u064a\u062d \u0645\u0646 1 \u0625\u0644\u0649 9999", 400);
          }
        }
        if (k === "next_invoice_number" && (+val < 1 || !Number.isInteger(+val))) return err("\u0631\u0642\u0645 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u062A\u0627\u0644\u064A \u063A\u064A\u0631 \u0635\u062D\u064A\u062D");
        if (k === "install_owner_email") {
          if (user.role !== "owner") return err("\u0628\u0631\u064A\u062F \u0627\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u064A\u062A\u063A\u064A\u0651\u0631 \u0645\u0646 \u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
          if (val && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val)) return err("\u0628\u0631\u064A\u062F \u0627\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D");
          val = val.trim().toLowerCase();
        }
        if (k === "notify_telegram_bot_token" && val && !/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(val)) return err("\u0635\u064A\u063A\u0629 \u062A\u0648\u0643\u0646 \u0628\u0648\u062A \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629 \u2014 \u0627\u0646\u0633\u062E\u0647 \u0645\u0646 BotFather \u0643\u0645\u0627 \u0647\u0648");
        if (k === "notify_telegram_phone" && val && normPhone(val).length < 10) return err("\u0631\u0642\u0645 \u0645\u0648\u0628\u0627\u064A\u0644 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D");
        if (before[k] !== val) {
          await saveSetting(env, k, val);
          if (k === "notify_telegram_bot_token") {
            await saveSetting(env, "notify_telegram_chat_id", "");
            await saveSetting(env, "notify_telegram_bot_username", "");
          }
          changes.push(k + ": " + (SETTINGS_SECRET.has(k) ? "(\u0633\u0631)" : before[k] || "\u2014") + " \u2190 " + (SETTINGS_SECRET.has(k) ? "(\u0633\u0631)" : val || "\u2014"));
        }
      }
      if (changes.length) await cacheDel(env, "set:" + (+env.tenant_id || 1));
      audit(env, user, "settings_update", "settings", "", changes.join(" | "));
      if (b.install_owner_email !== void 0) {
        const oe = String(b.install_owner_email || "").trim().toLowerCase();
        if ((+env.tenant_id || 1) === 1) {
          const db = env.rawDB || env.DB;
          if (oe) {
            await db.prepare(`UPDATE users SET is_super=0 WHERE tenant_id=1 AND lower(email)<>?`).bind(oe).run().catch(() => {
            });
            await db.prepare(`UPDATE users SET is_super=1 WHERE tenant_id=1 AND lower(email)=?`).bind(oe).run().catch(() => {
            });
          }
          await audit(env, user, "settings_install_owner", "settings", "", oe || "\u2014");
        }
      }
      return json2({ ok: true, changed: changes.length, settings: publicSettings(await getSettings(env), user) });
    }
    if (path === "/api/settings/report" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const rlRep = await rateLimit(env, "tg_report_" + (env.tenant_id || 1) + "_" + user.id, 5, 600);
      if (!rlRep.ok) return errX("\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0625\u0631\u0633\u0627\u0644 \u0643\u062A\u064A\u0631 \u2014 \u0627\u0633\u062A\u0646\u0649 " + Math.ceil(rlRep.resetIn / 60) + " \u062F\u0642\u064A\u0642\u0629", 429, { code: "rate_limited", retry_after: rlRep.resetIn });
      const r = await sendExternalReport(env);
      await audit(env, user, "daily_report_send", "settings", "", r.channel + " " + (r.sent ? "sent" : "not_sent"));
      return json2({ ok: true, ...r });
    }
    if (path === "/api/settings/report" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const rlRep = await rateLimit(env, "tg_report_" + (env.tenant_id || 1) + "_" + user.id, 5, 600);
      if (!rlRep.ok) return errX("\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0625\u0631\u0633\u0627\u0644 \u0643\u062A\u064A\u0631 \u2014 \u0627\u0633\u062A\u0646\u0649 " + Math.ceil(rlRep.resetIn / 60) + " \u062F\u0642\u064A\u0642\u0629", 429, { code: "rate_limited", retry_after: rlRep.resetIn });
      const r = await sendExternalReport(env);
      await audit(env, user, "daily_report_send", "settings", "", r.channel + " " + (r.sent ? "sent" : "not_sent"));
      return json2({ ok: true, ...r });
    }
    if (path === "/api/settings/alerts/test" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const rlA = await rateLimit(env, "tg_alert_" + (env.tenant_id || 1) + "_" + user.id, 5, 600);
      if (!rlA.ok) return errX("\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0643\u062A\u064A\u0631 \u2014 \u0627\u0633\u062A\u0646\u0649 " + Math.ceil(rlA.resetIn / 60) + " \u062F\u0642\u064A\u0642\u0629", 429, { code: "rate_limited", retry_after: rlA.resetIn });
      const st = await getSettings(env);
      const text = await telegramAlertsText(env, st);
      if (!text) return json2({ ok: true, sent: false, text: "", note: "\u0645\u0641\u064A\u0634 \u062A\u0646\u0628\u064A\u0647\u0627\u062A \u062C\u062F\u064A\u062F\u0629 \u0639\u0644\u0649 \u0627\u0644\u0641\u0631\u0648\u0639 \u0627\u0644\u0645\u062E\u062A\u0627\u0631\u0629" });
      const r = await sendTelegramToLinkedUsers(env, text, { userId: user.id });
      await audit(env, user, "alerts_test", "settings", "", r.sent ? "sent" : "not_sent");
      return json2({ ok: true, ...r, text });
    }
    if (path === "/api/settings/telegram/test" && req.method === "POST") return err("\u0627\u0633\u062A\u062E\u062F\u0645 \u0634\u0627\u0634\u0629 \u0631\u0628\u0637 \u062A\u0644\u064A\u062C\u0631\u0627\u0645 \u0627\u0644\u062E\u0627\u0635\u0629 \u0628\u062D\u0633\u0627\u0628\u0643.", 410);
    if (path === "/api/warehouses") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (req.method === "GET") return json2({ ok: true, rows: await all(env, `SELECT w.*,br.name branch_name FROM warehouses w LEFT JOIN branches br ON br.id=w.branch_id ORDER BY w.id`) });
      if (req.method === "POST") {
        if (!String(b.name || "").trim()) return err("\u0627\u0633\u0645 \u0627\u0644\u0645\u062E\u0632\u0646 \u0645\u0637\u0644\u0648\u0628");
        if (b.id) {
          await run(env, `UPDATE warehouses SET name=?,branch_id=?,active=? WHERE id=?`, b.name, b.branch_id || null, b.active ?? 1, b.id);
          await audit(env, user, "update_warehouse", "warehouses", b.id, b.name);
          return json2({ ok: true });
        }
        const r = await run(env, `INSERT INTO warehouses(branch_id,name,active) VALUES(?,?,1)`, b.branch_id || null, b.name);
        await audit(env, user, "create_warehouse", "warehouses", r.meta.last_row_id, b.name);
        return json2({ ok: true, id: r.meta.last_row_id });
      }
    }
    if (path === "/api/online-orders") {
      if (req.method === "POST") {
        const res = await createOnlineOrder(b, "internal");
        const d = await res.clone().json().catch(() => ({}));
        if (d.ok) {
          await notify(env, "\u0637\u0644\u0628 \u062A\u0648\u0635\u064A\u0644 \u062C\u062F\u064A\u062F", (d.code || "") + " " + (b.customer_name || ""), "cashier", b.branch_id || user.branch_id || null, null, "info", "online", d.id, "order:" + d.id);
          await audit(env, user, "delivery_order_create", "online_orders", d.id, d.code + " " + b.customer_name);
        }
        return res;
      }
      return json2({ ok: true, rows: await all(env, `SELECT o.*,br.name branch_name,a.name agent_name FROM online_orders o LEFT JOIN branches br ON br.id=o.branch_id LEFT JOIN delivery_agents a ON a.id=o.agent_id ORDER BY o.id DESC LIMIT 200`) });
    }
    const oom = path.match(/^\/api\/online-orders\/(\d+)$/);
    if (oom && req.method === "GET") {
      const o = await one(env, `SELECT o.*,br.name branch_name,a.name agent_name FROM online_orders o LEFT JOIN branches br ON br.id=o.branch_id LEFT JOIN delivery_agents a ON a.id=o.agent_id WHERE o.id=?`, oom[1]);
      if (!o) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      o.items = await all(env, `SELECT i.*,p.name product_name FROM online_order_items i JOIN products p ON p.id=i.product_id WHERE i.order_id=?`, o.id);
      return json2({ ok: true, order: o });
    }
    if (oom && req.method === "PUT") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const o = await one(env, `SELECT * FROM online_orders WHERE id=?`, oom[1]);
      if (!o) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (b.status === "cancelled" && o.status !== "cancelled") {
        const items = await all(env, `SELECT * FROM online_order_items WHERE order_id=?`, o.id);
        for (const i of items) {
          if (i.batch_id) await run(env, `UPDATE batches SET qty_strips=qty_strips+? WHERE id=?`, i.qty_strips, i.batch_id);
          await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by) VALUES(?,?,'order_cancel',?,?,?)`, i.product_id, i.batch_id, i.qty_strips, o.code, user.id);
        }
        if (o.loyalty_points_used > 0) {
          const cu = await findCustomer(o.phone, o.customer_name);
          await run(env, `UPDATE customers SET loyalty_points=loyalty_points+? WHERE id=?`, o.loyalty_points_used, cu.id);
        }
      }
      if (b.status === "delivered" && o.status !== "delivered") {
        const cu = await findCustomer(o.phone, o.customer_name);
        const earned = Math.floor(o.total / 10);
        if (earned > 0) {
          await run(env, `UPDATE customers SET loyalty_points=loyalty_points+? WHERE id=?`, earned, cu.id);
          await run(env, `INSERT INTO loyalty_tx(customer_id,points,type,note) VALUES(?,?,'earn',?)`, cu.id, earned, o.code);
        }
      }
      await run(env, `UPDATE online_orders SET status=?,agent_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, b.status || o.status, b.agent_id ?? o.agent_id, o.id);
      await audit(env, user, "online_order_update", "online_orders", o.id, b.status || o.status);
      return json2({ ok: true });
    }
    if (path === "/api/rx-requests") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (req.method === "POST") {
        if (!String(b.customer_name || "").trim() || !String(b.phone || "").trim()) return err("\u0627\u0633\u0645 \u0627\u0644\u0639\u0645\u064A\u0644 \u0648\u0631\u0642\u0645 \u0627\u0644\u0647\u0627\u062A\u0641 \u0645\u0637\u0644\u0648\u0628\u0627\u0646");
        const img = String(b.image_data || "");
        if (img.length > 15e5) return err("\u0635\u0648\u0631\u0629 \u0627\u0644\u0631\u0648\u0634\u062A\u0629 \u0643\u0628\u064A\u0631\u0629 \u2014 \u0635\u063A\u0651\u0631\u0647\u0627 \u0648\u062D\u0627\u0648\u0644 \u062A\u0627\u0646\u064A");
        if (img && !/^data:image\/(jpeg|png|webp);base64,/.test(img)) return err("\u0635\u0648\u0631\u0629 \u0627\u0644\u0631\u0648\u0634\u062A\u0629 \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 JPG \u0623\u0648 PNG");
        const c = code("RX", env.tenant_id);
        const r = await run(env, `INSERT INTO rx_requests(code,customer_name,phone,address,branch_id,image_data,note,insurance_company_id,insurance_card) VALUES(?,?,?,?,?,?,?,?,?)`, c, b.customer_name.trim(), b.phone.trim(), b.address || "", b.branch_id || user.branch_id || 1, img, b.note || "", b.insurance_company_id || null, b.insurance_card || "");
        await notify(env, "\u0631\u0648\u0634\u062A\u0629 \u062C\u062F\u064A\u062F\u0629 \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0629", c + " " + b.customer_name, "pharmacist", b.branch_id || user.branch_id || 1, null, "info", "rx", r.meta.last_row_id, "rx:" + r.meta.last_row_id);
        await audit(env, user, "rx_create", "rx_requests", r.meta.last_row_id, c + " " + b.customer_name);
        return json2({ ok: true, id: r.meta.last_row_id, code: c });
      }
      return json2({ ok: true, rows: await all(env, `SELECT r.id,r.code,r.customer_name,r.phone,r.address,r.branch_id,r.note,r.insurance_card,r.status,r.pharmacist_note,r.order_id,r.created_at,(r.image_data<>'') has_image,ic.name insurance_name,br.name branch_name FROM rx_requests r LEFT JOIN insurance_companies ic ON ic.id=r.insurance_company_id LEFT JOIN branches br ON br.id=r.branch_id ORDER BY r.id DESC LIMIT 100`) });
    }
    const rxm = path.match(/^\/api\/rx-requests\/(\d+)$/);
    if (rxm && req.method === "GET") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const r = await one(env, `SELECT * FROM rx_requests WHERE id=?`, rxm[1]);
      // (بند ٦) رقم روشتة وهمي كان بيرجع 200 بجسم فاضي — الصح 404.
      if (!r) return err("\u0627\u0644\u0631\u0648\u0634\u062a\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629", 404);
      return json2({ ok: true, rx: r });
    }
    if (rxm && req.method === "PUT") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const r = await one(env, `SELECT * FROM rx_requests WHERE id=?`, rxm[1]);
      if (!r) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (b.action === "convert") {
        const res = await createOnlineOrder({ customer_name: r.customer_name, phone: r.phone, address: r.address, branch_id: r.branch_id, items: b.items, insurance_company_id: r.insurance_company_id, insurance_note: r.insurance_card, note: "\u0635\u0631\u0641 \u0631\u0648\u0634\u062A\u0629 " + r.code }, "rx", r.id);
        const d = await res.clone().json();
        if (!d.ok) return res;
        await run(env, `UPDATE rx_requests SET status='converted',order_id=?,pharmacist_note=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?`, d.id, b.pharmacist_note || "", user.id, r.id);
        return json2({ ok: true, order: d });
      }
      await run(env, `UPDATE rx_requests SET status=?,pharmacist_note=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?`, b.status || r.status, b.pharmacist_note || "", user.id, r.id);
      await audit(env, user, "rx_update", "rx_requests", r.id, b.status || r.status);
      return json2({ ok: true });
    }
    const crud2 = path.match(/^\/api\/(offers|coupons|branches|delivery_agents)$/);
    if (crud2) {
      const t = crud2[1];
      const fields = { offers: ["title", "description", "discount_percent", "product_id", "category", "starts_at", "ends_at", "active"], coupons: ["code", "discount_percent", "discount_amount", "min_total", "max_uses", "starts_at", "expires_at", "active"], branches: ["name", "address", "phone", "active", "code", "manager_id", "opening_hours", "notes"], delivery_agents: ["name", "phone", "area", "active"] }[t];
      if (req.method === "GET") return json2({ ok: true, rows: await all(env, `SELECT * FROM ${t} ORDER BY id DESC`) });
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (t === "branches" && !(b.name || "").trim()) return err("\u0627\u0633\u0645 \u0627\u0644\u0641\u0631\u0639 \u0645\u0637\u0644\u0648\u0628");
      if (t === "branches" && (b.active === "" || b.active == null)) b.active = 1;
      // (بند ٧ v1.3.0) كوبون/عرض من غير `active` كان بيتسجل 0 ويبقى غير قابل
      // للاستخدام من غير أي رسالة. الافتراضي بقى مفعّل، والإيقاف صريح بـ0.
      if ((t === "coupons" || t === "offers") && (b.active === "" || b.active == null)) b.active = 1;
      if (t === "offers" || t === "coupons") {
        if (t === "offers" && !String(b.title || "").trim()) return err("\u0627\u0633\u0645 \u0627\u0644\u0639\u0631\u0636 \u0645\u0637\u0644\u0648\u0628", 400);
        if (t === "coupons" && !String(b.code || "").trim()) return err("\u0643\u0648\u062f \u0627\u0644\u0643\u0648\u0628\u0648\u0646 \u0645\u0637\u0644\u0648\u0628", 400);
        const dpv = b.discount_percent;
        if (dpv !== void 0 && dpv !== null && String(dpv).trim() !== "") {
          // رقم صريح: num() بترجّع ٠ لأي نص مش رقم، فكان "abc" بيعدّي كأنه ٠٪.
          const dv = typeof dpv === "number" ? dpv : Number(String(dpv).trim());
          if (!Number.isFinite(dv) || dv < 0 || dv > 100) return err("\u0646\u0633\u0628\u0629 \u0627\u0644\u062e\u0635\u0645 \u0644\u0627\u0632\u0645 \u062a\u0643\u0648\u0646 \u0631\u0642\u0645 \u0645\u0646 0 \u0625\u0644\u0649 100", 400);
        }
        if (b.product_id !== void 0 && b.product_id !== null && String(b.product_id).trim() !== "") {
          const pr = await one(env, `SELECT id FROM products WHERE id=?`, num(b.product_id));
          if (!pr) return err("\u0627\u0644\u0635\u0646\u0641 \u0627\u0644\u0645\u062e\u062a\u0627\u0631 \u0645\u0634 \u0645\u0648\u062c\u0648\u062f", 400);
        }
      }
      // (بند ٥ v1.2.7) تواريخ الكوبون كانت بتتجاهل صامتة: التطبيق بيبعت
      // `starts_at`/`ends_at`/`expiry_date` وأسماء تانية، والجدول بياخد
      // `expires_at` بس، فالتاريخ يضيع و`expires_at` يفضل null. بنقرا أي اسم
      // معروف، ولو التاريخ مش مفهوم بنرفضه برسالة بدل ما نتجاهله.
      if (t === "coupons") {
        const pickDate = (v) => {
          const raw = String(v == null ? "" : v).trim();
          if (!raw) return "";
          const norm = couponDate(raw);
          return norm;
        };
        const startRaw = b.starts_at ?? b.start_date ?? b.starts_on;
        const endRaw = b.expires_at ?? b.ends_at ?? b.end_date ?? b.expiry_date ?? b.expires_on;
        if (startRaw != null && String(startRaw).trim() !== "") {
          const n = pickDate(startRaw);
          if (!n) return err("\u062a\u0627\u0631\u064a\u062e \u0628\u062f\u0627\u064a\u0629 \u0627\u0644\u0643\u0648\u0628\u0648\u0646 \u063a\u064a\u0631 \u0645\u0641\u0647\u0648\u0645 \u2014 \u0627\u0633\u062a\u062e\u062f\u0645 YYYY-MM-DD", 400);
          b.starts_at = n;
        }
        if (endRaw != null && String(endRaw).trim() !== "") {
          const n = pickDate(endRaw);
          if (!n) return err("\u062a\u0627\u0631\u064a\u062e \u0627\u0646\u062a\u0647\u0627\u0621 \u0627\u0644\u0643\u0648\u0628\u0648\u0646 \u063a\u064a\u0631 \u0645\u0641\u0647\u0648\u0645 \u2014 \u0627\u0633\u062a\u062e\u062f\u0645 YYYY-MM-DD", 400);
          b.expires_at = n;
        }
        const sd = couponDate(b.starts_at), ed = couponDate(b.expires_at);
        if (sd && ed && ed < sd) return err("\u062a\u0627\u0631\u064a\u062e \u0627\u0644\u0627\u0646\u062a\u0647\u0627\u0621 \u0642\u0628\u0644 \u0627\u0644\u0628\u062f\u0627\u064a\u0629", 400);
      }
      const vals = fields.map((f) => b[f] === "" || b[f] == null ? null : b[f]);
      if (req.method === "POST") {
        if (t === "branches") {
          const limB = await checkLicenseLimits(env, "branch");
          if (limB) return limB;
        }
        const r = await run(env, `INSERT INTO ${t}(${fields.join(",")}) VALUES(${fields.map(() => "?").join(",")})`, ...vals);
        if (t === "branches") await run(env, `INSERT INTO warehouses(branch_id,name,active) VALUES(?,?,1)`, r.meta.last_row_id, "\u0645\u062E\u0632\u0646 " + b.name).catch(() => {
        });
        await audit(env, user, "create_" + t, t, r.meta.last_row_id, b.name || b.title || b.code || "");
        return json2({ ok: true, id: r.meta.last_row_id });
      }
      if (req.method === "PUT" && b.id) {
        if (t === "branches" && +b.active === 1) {
          const cur = await one(env, `SELECT active FROM branches WHERE id=?`, b.id);
          if (cur && !cur.active) {
            const limB = await checkLicenseLimits(env, "branch");
            if (limB) return limB;
          }
        }
        await run(env, `UPDATE ${t} SET ${fields.map((f) => f + "=?").join(",")} WHERE id=?`, ...vals, b.id);
        await audit(env, user, "update_" + t, t, b.id, b.name || b.title || b.code || "");
        return json2({ ok: true });
      }
    }
    if (path === "/api/loyalty/adjust" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const pts = Math.floor(numIn(b.points, "\u0627\u0644\u0646\u0642\u0627\u0637"));
      await run(env, `UPDATE customers SET loyalty_points=MAX(0,loyalty_points+?) WHERE id=?`, pts, b.customer_id);
      await run(env, `INSERT INTO loyalty_tx(customer_id,points,type,note) VALUES(?,?,'adjust',?)`, b.customer_id, pts, b.note || "");
      await audit(env, user, "loyalty_adjust", "customers", b.customer_id, b.points);
      return json2({ ok: true });
    }
    if (path === "/api/transfers" && req.method === "GET") return json2({ ok: true, rows: await all(env, `SELECT t.*,f.name from_name,d.name to_name FROM stock_transfers t JOIN branches f ON f.id=t.from_branch_id JOIN branches d ON d.id=t.to_branch_id ORDER BY t.id DESC LIMIT 100`) });
    if (path === "/api/transfers" && req.method === "POST") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (b.from_branch_id == b.to_branch_id) return err("\u0627\u062E\u062A\u0631 \u0641\u0631\u0639\u064A\u0646 \u0645\u062E\u062A\u0644\u0641\u064A\u0646");
      const r = await run(env, `INSERT INTO stock_transfers(code,from_branch_id,to_branch_id,note,created_by,requested_by,status) VALUES(?,?,?,?,?,?,'pending_approval')`, code("TRF", env.tenant_id), b.from_branch_id, b.to_branch_id, b.note || "", user.id, user.id);
      await audit(env, user, "transfer_request", "stock_transfers", r.meta.last_row_id, "");
      for (const it of b.items || []) await run(env, `INSERT INTO stock_transfer_items(transfer_id,product_id,qty_strips) VALUES(?,?,?)`, r.meta.last_row_id, it.product_id, numIn(it.qty_strips, "\u0627\u0644\u0643\u0645\u064A\u0629", { min: 1e-4 }));
      const stT = await getSettings(env);
      const fromB = await one(env, `SELECT name FROM branches WHERE id=?`, b.from_branch_id).catch(() => null), toB = await one(env, `SELECT name FROM branches WHERE id=?`, b.to_branch_id).catch(() => null);
      const ttext = "\u{1F501} \u0637\u0644\u0628 \u062A\u062D\u0648\u064A\u0644 \u0645\u062E\u0632\u0648\u0646 \u062C\u062F\u064A\u062F\n\u0645\u0646: " + (fromB?.name || "") + " \u2192 \u0625\u0644\u0649: " + (toB?.name || "") + "\n\u0643\u0648\u062F: " + String(r.meta.last_row_id) + "\n\n" + await transferItemsText(env, r.meta.last_row_id) + "\n\n\u0645\u062D\u062A\u0627\u062C \u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u062F\u064A\u0631 \u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0645\u0637\u0644\u0648\u0628 \u0645\u0646\u0647.";
      await telegramTransfer(env, stT, b.from_branch_id, ttext).catch(() => null);
      return json2({ ok: true, id: r.meta.last_row_id });
    }
    const trm = path.match(/^\/api\/transfers\/(\d+)\/(ship|receive)$/);
    if (trm && req.method === "POST") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const t = await one(env, `SELECT * FROM stock_transfers WHERE id=?`, trm[1]);
      if (!t) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const items = await all(env, `SELECT * FROM stock_transfer_items WHERE transfer_id=?`, t.id);
      if (trm[2] === "ship") {
        if (!["pending", "approved"].includes(t.status)) return err("\u0627\u0644\u062A\u062D\u0648\u064A\u0644 \u064A\u062D\u062A\u0627\u062C \u0645\u0648\u0627\u0641\u0642\u0629 \u0623\u0648\u0644\u064B\u0627 \u0623\u0648 \u062A\u0645 \u0634\u062D\u0646\u0647");
        for (const it of items) {
          let need = it.qty_strips;
          const bs = await all(env, `SELECT * FROM batches WHERE product_id=? AND qty_strips>0 AND expiry_date>=date('now') AND (branch_id=? OR branch_id IS NULL) ORDER BY expiry_date`, it.product_id, t.from_branch_id);
          for (const bt of bs) {
            if (need <= 0) break;
            const take = Math.min(need, bt.qty_strips);
            await run(env, `UPDATE batches SET qty_strips=qty_strips-? WHERE id=?`, take, bt.id);
            await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by,branch_id) VALUES(?,?,'transfer_out',?,?,?,?)`, it.product_id, bt.id, -take, t.code, user.id, t.from_branch_id);
            const nb = await run(env, `INSERT INTO batches(product_id,supplier_id,batch_no,expiry_date,qty_strips,cost_strip,branch_id) VALUES(?,?,?,?,?,?,?)`, it.product_id, bt.supplier_id, bt.batch_no, bt.expiry_date, 0, bt.cost_strip, t.to_branch_id);
            await run(env, `INSERT INTO stock_transfer_items(transfer_id,product_id,batch_id,qty_strips,dest_batch_id) VALUES(?,?,?,?,?)`, t.id, it.product_id, bt.id, take, nb.meta.last_row_id);
            need -= take;
          }
          if (need > 1e-4) return err("\u0645\u062E\u0632\u0648\u0646 \u063A\u064A\u0631 \u0643\u0627\u0641\u064D \u0641\u064A \u0641\u0631\u0639 \u0627\u0644\u0645\u0635\u062F\u0631");
        }
        await run(env, `DELETE FROM stock_transfer_items WHERE transfer_id=? AND batch_id IS NULL`, t.id);
        await run(env, `UPDATE stock_transfers SET status='in_transit',shipped_at=CURRENT_TIMESTAMP WHERE id=?`, t.id);
        await audit(env, user, "transfer_ship", "stock_transfers", t.id, t.code);
        return json2({ ok: true });
      }
      if (!["in_transit", "partially_received"].includes(t.status)) return err("\u0627\u0644\u062A\u062D\u0648\u064A\u0644 \u0644\u064A\u0633 \u0641\u064A \u0627\u0644\u0637\u0631\u064A\u0642");
      const recvMap = {};
      for (const x of b.items || []) recvMap[x.id] = x;
      for (const it of items) {
        const want = b.items?.length ? num(recvMap[it.id]?.received_qty) : it.qty_strips - it.received_qty;
        const damaged = b.items?.length ? num(recvMap[it.id]?.damaged_qty) : 0;
        const take = Math.max(0, Math.min(want, it.qty_strips - it.received_qty - it.damaged_qty));
        if (take <= 0 && damaged <= 0) continue;
        if (it.dest_batch_id && take > 0) await run(env, `UPDATE batches SET qty_strips=qty_strips+? WHERE id=?`, take, it.dest_batch_id);
        await run(env, `UPDATE stock_transfer_items SET received_qty=received_qty+?,damaged_qty=damaged_qty+? WHERE id=?`, take, damaged, it.id);
        await run(env, `INSERT INTO stock_movements(product_id,batch_id,type,qty_strips,note,created_by,branch_id) VALUES(?,?,'transfer_in',?,?,?,?)`, it.product_id, it.dest_batch_id, take, t.code + (damaged ? " \u062A\u0627\u0644\u0641 " + damaged : ""), user.id, t.to_branch_id);
      }
      const left = await one(env, `SELECT COALESCE(SUM(qty_strips-received_qty-damaged_qty),0) q FROM stock_transfer_items WHERE transfer_id=?`, t.id);
      const st = left.q <= 1e-4 ? "received" : "partially_received";
      await run(env, `UPDATE stock_transfers SET status=?,received_at=CURRENT_TIMESTAMP WHERE id=?`, st, t.id);
      await bustDash(env, t.to_branch_id);
      await audit(env, user, "transfer_receive", "stock_transfers", t.id, st);
      return json2({ ok: true, status: st, remaining: left.q });
    }
    if (path === "/api/complaints") {
      if (req.method === "POST") {
        if (!String(b.name || "").trim() || !String(b.phone || "").trim() || !String(b.message || "").trim()) return err("\u0627\u0644\u0627\u0633\u0645 \u0648\u0627\u0644\u0647\u0627\u062A\u0641 \u0648\u0646\u0635 \u0627\u0644\u0634\u0643\u0648\u0649/\u0627\u0644\u0631\u0633\u0627\u0644\u0629 \u0645\u0637\u0644\u0648\u0628\u0629");
        const c = code("CMP", env.tenant_id);
        const r = await run(env, `INSERT INTO complaints(code,name,phone,type,message) VALUES(?,?,?,?,?)`, c, b.name.trim(), b.phone.trim(), b.type || "\u0634\u0643\u0648\u0649", b.message.trim());
        await notify(env, "\u0634\u0643\u0648\u0649/\u0631\u0633\u0627\u0644\u0629 \u0639\u0645\u064A\u0644 \u062C\u062F\u064A\u062F\u0629", c + " " + b.name, "pharmacist", null, null, "info", "complaints", r.meta.last_row_id, "complaint:" + r.meta.last_row_id);
        await audit(env, user, "complaint_create", "complaints", r.meta.last_row_id, c + " " + b.name);
        return json2({ ok: true, id: r.meta.last_row_id, code: c });
      }
      return json2({ ok: true, rows: await all(env, `SELECT * FROM complaints ORDER BY id DESC LIMIT 100`) });
    }
    const cm = path.match(/^\/api\/complaints\/(\d+)$/);
    if (cm && req.method === "PUT") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      await run(env, `UPDATE complaints SET status=?,reply=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, b.status || "in_progress", b.reply || "", cm[1]);
      await audit(env, user, "complaint_reply", "complaints", cm[1], b.status || "");
      return json2({ ok: true });
    }
    if (path === "/api/branches-stock") {
      const pid = url.searchParams.get("product_id");
      const cond = ["b.qty_strips>0"], pr = [];
      if (pid) {
        cond.push("b.product_id=?");
        pr.push(+pid);
      }
      return json2({ ok: true, rows: await all(env, `SELECT COALESCE(b.branch_id,1) branch_id,br.name branch_name,b.product_id,p.name product_name,p.barcode,p.unit_kind,p.strips_per_box,p.price_strip,ROUND(SUM(b.qty_strips),2) stock,ROUND(SUM(CASE WHEN b.expiry_date>=date('now') THEN b.qty_strips ELSE 0 END),2) stock_valid,ROUND(SUM(CASE WHEN b.expiry_date>=date('now') THEN b.qty_strips ELSE 0 END)/MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)),2) stock_boxes,MIN(b.expiry_date) nearest_expiry FROM batches b JOIN products p ON p.id=b.product_id LEFT JOIN branches br ON br.id=COALESCE(b.branch_id,1) WHERE ${cond.join(" AND ")} GROUP BY COALESCE(b.branch_id,1),b.product_id ORDER BY br.name,p.name`, ...pr) });
    }
    if (path === "/api/branches/central") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const days = [7, 30, 90].includes(+url.searchParams.get("days")) ? +url.searchParams.get("days") : 30;
      const st = await getSettings(env);
      const expDays = [30, 60, 90].includes(+st.expiry_alert_days) ? +st.expiry_alert_days : 90;
      const rows = await all(env, `SELECT br.id,br.name,br.code,br.active,u.name manager_name,
    (SELECT COUNT(*) FROM users WHERE branch_id=br.id AND active=1) staff,
    (SELECT COALESCE(SUM(qty_strips*cost_strip),0) FROM batches WHERE branch_id=br.id AND qty_strips>0) stock_value,
    (SELECT COALESCE(SUM(qty_strips),0) FROM batches WHERE branch_id=br.id AND qty_strips>0) stock_qty,
    (SELECT COUNT(*) FROM batches WHERE branch_id=br.id AND qty_strips>0 AND expiry_date<=date('now','+${expDays} days')) expiry_alerts,
    (SELECT ROUND(COALESCE(ROUND(SUM(total),2),0),2) FROM sales WHERE branch_id=br.id AND date(created_at)=date('now') AND status IN('completed','partial_return')) sales_today,
    (SELECT ROUND(COALESCE(ROUND(SUM(total),2),0),2) FROM sales WHERE branch_id=br.id AND created_at>=date('now','-${days - 1} days') AND status IN('completed','partial_return')) sales_period,
    (SELECT COUNT(*) FROM sales WHERE branch_id=br.id AND created_at>=date('now','-${days - 1} days') AND status IN('completed','partial_return')) invoices_period,
    (SELECT ROUND(COALESCE(ROUND(SUM(amount),2),0),2) FROM expenses WHERE COALESCE(branch_id,1)=br.id AND created_at>=date('now','-${days - 1} days')) expenses_period,
    (SELECT COUNT(*) FROM shifts WHERE branch_id=br.id AND status='open') open_shifts,
    (SELECT COUNT(*) FROM online_orders WHERE branch_id=br.id AND status IN('new','confirmed','preparing','out_for_delivery')) open_orders
    FROM branches br LEFT JOIN users u ON u.id=br.manager_id ORDER BY br.id`);
      // (بند ٦ v1.3.1) قيمة المخزون ومبيعات الفترة والأرباح أرقام مالية:
      // نفس قاعدة see_profit_min_role بدل ما تكون متاحة لأي «مدير».
      const stC = await getSettings(env);
      const minC = ["cashier", "pharmacist", "manager", "owner"].includes(stC.see_profit_min_role) ? stC.see_profit_min_role : "owner";
      const maskedC = !(await profitAllowed(env, user));
      const safeRows = maskedC
        ? rows.map((r) => Object.assign({}, r, { stock_value: null, sales_period: null, expenses_period: null }))
        : rows;
      return json2({ ok: true, rows: safeRows, days, expiry_alert_days: expDays, money_hidden: maskedC });
    }
    if (path === "/api/branch-prices" && req.method === "GET") return json2({ ok: true, rows: await all(env, `SELECT bp.*,p.name product_name,p.price_box base_box,p.price_strip base_strip,br.name branch_name FROM branch_prices bp JOIN products p ON p.id=bp.product_id JOIN branches br ON br.id=bp.branch_id ORDER BY br.name,p.name`) });
    if (path === "/api/branch-prices" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      await run(env, `INSERT INTO branch_prices(branch_id,product_id,price_box,price_strip) VALUES(?,?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET price_box=excluded.price_box,price_strip=excluded.price_strip`, b.branch_id, b.product_id, b.price_box === "" ? null : num(b.price_box), b.price_strip === "" ? null : num(b.price_strip));
      await audit(env, user, "branch_price", "branch_prices", b.product_id, "\u0641\u0631\u0639 " + b.branch_id);
      return json2({ ok: true });
    }
    const bdm = path.match(/^\/api\/branches\/(\d+)\/deactivate$/);
    if (bdm && req.method === "POST") {
      if (user.role !== "owner") return err("\u062A\u0639\u0637\u064A\u0644 \u0627\u0644\u0641\u0631\u0639 \u0644\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      const open = await one(env, `SELECT COUNT(*) n FROM shifts WHERE branch_id=? AND status='open'`, bdm[1]);
      if (open.n) return err("\u064A\u0648\u062C\u062F \u0648\u0631\u062F\u064A\u0629 \u0645\u0641\u062A\u0648\u062D\u0629 \u0641\u064A \u0627\u0644\u0641\u0631\u0639");
      await run(env, `UPDATE branches SET active=0 WHERE id=?`, bdm[1]);
      await audit(env, user, "branch_deactivate", "branches", bdm[1], "");
      return json2({ ok: true });
    }
    const tam = path.match(/^\/api\/transfers\/(\d+)\/(approve|reject)$/);
    if (tam && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      const t = await one(env, `SELECT * FROM stock_transfers WHERE id=?`, tam[1]);
      if (!t) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (t.status !== "pending_approval" && t.status !== "pending") return err("\u0627\u0644\u062A\u062D\u0648\u064A\u0644 \u0644\u064A\u0633 \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629");
      const isOwner = user.role === "owner";
      if (!isOwner) {
        const mine = await one(env, `SELECT 1 ok FROM user_branches WHERE user_id=? AND branch_id=?`, user.id, t.from_branch_id).catch(() => null);
        const isSrcMgr = user.role === "manager" && (mine || +user.branch_id === +t.from_branch_id);
        if (!isSrcMgr) return err("\u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0645\u0646 \u0645\u062F\u064A\u0631 \u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0645\u0637\u0644\u0648\u0628 \u0645\u0646\u0647 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      }
      const reason = String(b.reason || b.reject_reason || b.note || "").trim();
      if (tam[2] === "reject" && !reason) return err("\u0627\u0643\u062A\u0628 \u0633\u0628\u0628 \u0627\u0644\u0631\u0641\u0636");
      const stT = await getSettings(env);
      const fromB = await one(env, `SELECT name FROM branches WHERE id=?`, t.from_branch_id).catch(() => null), toB = await one(env, `SELECT name FROM branches WHERE id=?`, t.to_branch_id).catch(() => null);
      const ownerMain = isOwner && (+user.branch_id === 1 || !await one(env, `SELECT 1 FROM user_branches WHERE user_id=? AND branch_id=?`, user.id, t.from_branch_id).catch(() => null));
      await run(env, `UPDATE stock_transfers SET status=?,approved_by=?,approved_at=CURRENT_TIMESTAMP,reject_reason=?,resolved_role=? WHERE id=?`, tam[2] === "approve" ? "approved" : "rejected", user.id, reason, isOwner ? "owner" : "manager", t.id);
      const itemsTxt = await transferItemsText(env, t.id);
      if (tam[2] === "approve") {
        await notify(env, "\u062A\u0645\u062A \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u062A\u062D\u0648\u064A\u0644", t.code + " \u2014 " + (fromB?.name || ""), "manager", t.to_branch_id, null, "success", "branches", t.id, "trfapp:" + t.id);
        if (ownerMain) {
          const msg = "\u2705 \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u062A\u0645\u062A \u0628\u0648\u0627\u0633\u0637\u0629 \u0627\u0644\u0645\u0627\u0644\u0643 \u0645\u0646 \u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A \u2014 \u0646\u0641\u0651\u0630 \u0627\u0644\u062A\u062D\u0648\u064A\u0644\n\u0645\u0646: " + (fromB?.name || "") + " \u2192 \u0625\u0644\u0649: " + (toB?.name || "") + "\n\n" + itemsTxt;
          await notify(env, "\u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u062A\u0645\u062A \u0628\u0648\u0627\u0633\u0637\u0629 \u0627\u0644\u0645\u0627\u0644\u0643", "\u0646\u0641\u0651\u0630 \u0627\u0644\u062A\u062D\u0648\u064A\u0644 " + t.code, "manager", t.from_branch_id, null, "warning", "branches", t.id, "trfown:" + t.id);
          await telegramTransfer(env, stT, t.from_branch_id, msg).catch(() => null);
          await pushTo(env, { type: "transfer", id: t.id, title: "\u062A\u0645\u062A \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0628\u0648\u0627\u0633\u0637\u0629 \u0627\u0644\u0645\u0627\u0644\u0643", body: t.code || "" }).catch(() => null);
        } else {
          await telegramTransfer(env, stT, t.to_branch_id, "\u2705 \u062A\u0645\u062A \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u0627\u0644\u062A\u062D\u0648\u064A\u0644 " + t.code + "\n" + itemsTxt).catch(() => null);
          await pushTo(env, { type: "transfer", id: t.id, title: "\u062A\u0645\u062A \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629", body: t.code || "" }).catch(() => null);
        }
      } else {
        await notify(env, "\u062A\u0645 \u0631\u0641\u0636 \u062A\u062D\u0648\u064A\u0644", t.code + " \u2014 \u0627\u0644\u0633\u0628\u0628: " + reason, "", t.to_branch_id, null, "danger", "branches", t.id, "trfrej:" + t.id);
        await telegramTransfer(env, stT, t.to_branch_id, "\u274C \u062A\u0645 \u0631\u0641\u0636 \u0627\u0644\u062A\u062D\u0648\u064A\u0644 " + t.code + "\n\u0627\u0644\u0633\u0628\u0628: " + reason).catch(() => null);
        await pushTo(env, { type: "transfer", id: t.id, title: "\u062A\u0645 \u0631\u0641\u0636 \u0627\u0644\u062A\u062D\u0648\u064A\u0644", body: (t.code || "") + " \u2014 " + (reason || "") }).catch(() => null);
      }
      await audit(env, user, "transfer_" + tam[2], "stock_transfers", t.id, t.code + (reason ? " \u2014 " + reason : ""));
      return json2({ ok: true, status: tam[2] === "approve" ? "approved" : "rejected", reject_reason: reason });
    }
    if (path === "/api/transfers/suggestions") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const stale = await all(env, `SELECT br.id branch_id,br.name branch_name,p.id product_id,p.name product_name,SUM(b.qty_strips) stock,MIN(b.expiry_date) nearest_expiry,(SELECT MAX(s.created_at) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.product_id=p.id AND s.branch_id=br.id) last_sale FROM batches b JOIN products p ON p.id=b.product_id JOIN branches br ON br.id=b.branch_id WHERE b.qty_strips>0 GROUP BY br.id,p.id HAVING stock>p.min_stock*2 OR nearest_expiry<=date('now','+90 days') ORDER BY nearest_expiry LIMIT 100`);
      const shortages = await all(env, `SELECT br.id branch_id,br.name branch_name,p.id product_id,p.name product_name,p.min_stock,MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)) spb,COALESCE(SUM(b.qty_strips),0) stock,ROUND(COALESCE(SUM(b.qty_strips),0)/MAX(1,COALESCE(NULLIF(p.strips_per_box,0),1)),2) stock_boxes FROM branches br CROSS JOIN products p LEFT JOIN batches b ON b.product_id=p.id AND b.branch_id=br.id AND b.qty_strips>0 WHERE br.active=1 AND p.active=1 GROUP BY br.id,p.id HAVING COALESCE(NULLIF(p.min_stock,''),0)>0 AND stock_boxes<=COALESCE(NULLIF(p.min_stock,''),0) ORDER BY stock LIMIT 100`);
      return json2({ ok: true, stale, shortages });
    }
    if (path === "/api/controlled") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (req.method === "GET") return json2({ ok: true, rows: await all(env, `SELECT r.*,p.name product_name,br.name branch_name,u.name user_name FROM controlled_register r JOIN products p ON p.id=r.product_id LEFT JOIN branches br ON br.id=r.branch_id LEFT JOIN users u ON u.id=r.created_by ORDER BY r.id DESC LIMIT 300`), products: await all(env, `SELECT p.*,COALESCE((SELECT SUM(qty_strips) FROM batches WHERE product_id=p.id AND qty_strips>0),0) stock FROM products p WHERE controlled=1`) });
      if (req.method === "POST") {
        // كمية المراقبة لازم تكون رقم موجب، والصنف لازم يكون موجود فعلًا.
        const ctlQty = Number(b.qty_strips);
        if (!Number.isFinite(ctlQty) || ctlQty <= 0) return err("\u0643\u0645\u064a\u0629 \u0627\u0644\u0645\u0631\u0627\u0642\u0628\u0629 \u0644\u0627\u0632\u0645 \u062a\u0643\u0648\u0646 \u0631\u0642\u0645 \u0645\u0648\u062c\u0628", 400);
        const ctlProd = await one(env, `SELECT id FROM products WHERE id=?`, Number(b.product_id));
        if (!ctlProd) return err("\u0627\u0644\u0635\u0646\u0641 \u0645\u0634 \u0645\u0648\u062c\u0648\u062f", 400);
        const bal = await one(env, `SELECT COALESCE(SUM(qty_strips),0) q FROM batches WHERE product_id=?`, b.product_id);
        const r = await run(env, `INSERT INTO controlled_register(product_id,batch_id,branch_id,type,qty_strips,balance_after,patient_name,doctor_name,rx_no,note,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, b.product_id, b.batch_id || null, b.branch_id || user.branch_id || 1, b.type || "adjust", numIn(b.qty_strips, "\u0627\u0644\u0643\u0645\u064A\u0629"), bal.q, b.patient_name || "", b.doctor_name || "", b.rx_no || "", b.note || "", user.id);
        await audit(env, user, "controlled_entry", "controlled_register", r.meta.last_row_id, "");
        return json2({ ok: true, id: r.meta.last_row_id });
      }
    }
    if (path === "/api/accounts" || path === "/api/accounting/accounts") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (req.method === "GET") {
        // (بند ٩ v1.4.1) تقريب قرشين: كان بيرجع 122.71000000000001.
        const rows = await all(env, `SELECT a.*,ROUND(COALESCE(SUM(l.debit),0),2) debit,ROUND(COALESCE(SUM(l.credit),0),2) credit,ROUND(COALESCE(SUM(l.debit-l.credit),0),2) balance_raw,ROUND(CASE WHEN a.type IN('asset','expense') THEN COALESCE(SUM(l.debit-l.credit),0) ELSE COALESCE(SUM(l.credit-l.debit),0) END,2) balance FROM accounts a LEFT JOIN journal_lines l ON l.account_code=a.code GROUP BY a.code ORDER BY a.code`);
        return json2({ ok: true, rows, accounts: rows });
      }
      if (req.method === "POST") {
        const code2 = String(b.code || "").trim().slice(0, 20);
        const name = String(b.name || "").trim().slice(0, 120);
        const type = String(b.type || "").trim().toLowerCase();
        const parent = String(b.parent_code || "").trim().slice(0, 20);
        const TYPES = ["asset", "liability", "equity", "revenue", "expense"];
        if (!code2 || !name) return err("\u0643\u0648\u062F \u0627\u0644\u062D\u0633\u0627\u0628 \u0648\u0627\u0644\u0627\u0633\u0645 \u0645\u0637\u0644\u0648\u0628\u064A\u0646", 400);
        if (!TYPES.includes(type)) return err("\u0646\u0648\u0639 \u0627\u0644\u062D\u0633\u0627\u0628 \u0644\u0627\u0632\u0645 \u064A\u0643\u0648\u0646: asset \u0623\u0648 liability \u0623\u0648 equity \u0623\u0648 revenue \u0623\u0648 expense", 400);
        const dup = await one(env, `SELECT id FROM accounts WHERE code=?`, code2).catch(() => null);
        if (dup) return err("\u0643\u0648\u062F \u0627\u0644\u062D\u0633\u0627\u0628 \u0645\u0633\u062A\u062E\u062F\u0645 \u0628\u0627\u0644\u0641\u0639\u0644: " + code2, 400);
        const r = await run(env, `INSERT INTO accounts(code,name,type,parent_code,active) VALUES(?,?,?,?,?)`, code2, name, type, parent, b.active === 0 || b.active === "0" ? 0 : 1);
        await audit(env, user, "account_create", "accounts", r.meta.last_row_id, code2 + " " + name);
        return json2({ ok: true, id: r.meta.last_row_id, account: await one(env, `SELECT * FROM accounts WHERE id=?`, r.meta.last_row_id) });
      }
      return err("\u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645", 405);
    }
    if (path === "/api/accounting/entries") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (req.method === "GET") {
      // (بند ٦ v1.3.2) نفس سياسة الخصوصية: أي مسار فيه أرقام مصروفات/أرباح/ميزان بيمر على see_profit_min_role — المدير كان بيشوف الميزان كامل من هنا.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062D \u0644\u0643 \u062A\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062D", 403);
        const from = url.searchParams.get("from") || "2000-01-01", to = url.searchParams.get("to") || "2999-12-31";
        const es = await all(env, `SELECT e.*,u.name user_name,br.name branch_name FROM journal_entries e LEFT JOIN users u ON u.id=e.created_by LEFT JOIN branches br ON br.id=e.branch_id WHERE e.entry_date BETWEEN ? AND ? ORDER BY e.id DESC LIMIT 500`, from, to);
        if (es.length) {
          const ids = es.map((x) => x.id);
          const ls = await all(env, `SELECT l.*,a.name account_name FROM journal_lines l LEFT JOIN accounts a ON a.code=l.account_code WHERE l.entry_id IN (${ids.map(() => "?").join(",")})`, ...ids);
          const by = {};
          for (const l of ls) (by[l.entry_id] = by[l.entry_id] || []).push(l);
          for (const x of es) x.lines = by[x.id] || [];
        }
        return json2({ ok: true, rows: es, entries: es, from, to });
      }
      if (req.method === "POST") {
        const linesIn = Array.isArray(b.lines) ? b.lines : [];
        if (linesIn.length < 2) return err("\u0627\u0644\u0642\u064A\u062F \u0644\u0627\u0632\u0645 \u064A\u0643\u0648\u0646 \u0641\u064A\u0647 \u0628\u0646\u062F\u064A\u0646 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644", 400);
        const known = new Set((await all(env, `SELECT code FROM accounts`)).map((x) => String(x.code)));
        const missing = [...new Set(linesIn.map((l) => String(l.account_code || "").trim()).filter((c2) => !known.has(c2)))];
        if (missing.length) return err("\u062D\u0633\u0627\u0628 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F: " + missing.join(", "), 400);
        const d = r2c(linesIn.reduce((a, l) => a + num(l.debit), 0)), c = r2c(linesIn.reduce((a, l) => a + num(l.credit), 0));
        if (Math.abs(d - c) > 0.02) return err("\u0642\u064A\u062F \u063A\u064A\u0631 \u0645\u062A\u0648\u0627\u0632\u0646: \u0645\u062F\u064A\u0646 " + d + " \u2260 \u062F\u0627\u0626\u0646 " + c, 400);
        let id = null;
        try {
          id = await journal(env, user, "manual", "", String(b.description || "\u0642\u064A\u062F \u064A\u062F\u0648\u064A").slice(0, 200), linesIn.map((l) => [String(l.account_code).trim(), num(l.debit), num(l.credit), String(l.note || "")]), b.branch_id || user.branch_id);
        } catch (e) {
          return err(String(e?.message || e), 400);
        }
        const ed = String(b.entry_date || "");
        if (/^\d{4}-\d{2}-\d{2}$/.test(ed)) await run(env, `UPDATE journal_entries SET entry_date=? WHERE id=?`, ed, id);
        await audit(env, user, "journal_manual", "journal_entries", id, String(b.description || ""));
        const e2 = await one(env, `SELECT * FROM journal_entries WHERE id=?`, id);
        return json2({ ok: true, id, entry_no: e2?.code || null, entry: e2 });
      }
      return err("\u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645", 405);
    }
    if (path === "/api/accounting") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٦ v1.3.2) نفس سياسة الخصوصية: أي مسار فيه أرقام مصروفات/أرباح/ميزان بيمر على see_profit_min_role — المدير كان بيشوف الميزان كامل من هنا.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062D \u0644\u0643 \u062A\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062D", 403);
      const from = url.searchParams.get("from") || "2000-01-01", to = url.searchParams.get("to") || "2999-12-31";
      return json2({
        ok: true,
        // (بند ٨ v1.4.2) الأرقام كانت بترجع بكسور عشرية طويلة
        // (122.71000000000001) لأن SUM على أرقام عشرية في SQLite. كل رقم بيتقرّب
        // لقرشين في السيرفر نفسه، مش في الشاشة.
        accounts: await all(env, `SELECT a.*,ROUND(COALESCE(SUM(l.debit),0),2) debit,ROUND(COALESCE(SUM(l.credit),0),2) credit,ROUND(COALESCE(SUM(l.debit-l.credit),0),2) balance_raw,ROUND(CASE WHEN a.type IN('asset','expense') THEN COALESCE(SUM(l.debit-l.credit),0) ELSE COALESCE(SUM(l.credit-l.debit),0) END,2) balance FROM accounts a LEFT JOIN journal_lines l ON l.account_code=a.code WHERE a.active=1 GROUP BY a.code ORDER BY a.code`),
        trial: await all(env, `SELECT a.code,a.name,a.type,ROUND(COALESCE(SUM(l.debit),0),2) debit,ROUND(COALESCE(SUM(l.credit),0),2) credit,ROUND(COALESCE(SUM(l.debit-l.credit),0),2) balance_raw,ROUND(CASE WHEN a.type IN('asset','expense') THEN COALESCE(SUM(l.debit-l.credit),0) ELSE COALESCE(SUM(l.credit-l.debit),0) END,2) balance FROM accounts a LEFT JOIN journal_lines l ON l.account_code=a.code AND l.entry_id IN (SELECT e2.id FROM journal_entries e2 WHERE e2.entry_date BETWEEN ? AND ?) GROUP BY a.code ORDER BY a.code`, from, to),
        entries: await (async () => {
          const es = await all(env, `SELECT e.*,u.name user_name,br.name branch_name,(SELECT SUM(debit) FROM journal_lines WHERE entry_id=e.id) total FROM journal_entries e LEFT JOIN users u ON u.id=e.created_by LEFT JOIN branches br ON br.id=e.branch_id WHERE e.entry_date BETWEEN ? AND ? ORDER BY e.id DESC LIMIT 200`, from, to);
          if (es.length) {
            const ids = es.map((x) => x.id);
            const ls = await all(env, `SELECT * FROM journal_lines WHERE entry_id IN (${ids.map(() => "?").join(",")})`, ...ids);
            const by = {};
            for (const l of ls) (by[l.entry_id] = by[l.entry_id] || []).push(l);
            for (const x of es) x.lines = by[x.id] || [];
          }
          return es;
        })()
      });
    }
    const jem = path.match(/^\/api\/accounting\/entries\/(\d+)$/);
    if (jem) {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٦ v1.3.2) نفس سياسة الخصوصية: أي مسار فيه أرقام مصروفات/أرباح/ميزان بيمر على see_profit_min_role — المدير كان بيشوف الميزان كامل من هنا.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062D \u0644\u0643 \u062A\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062D", 403);
      const e = await one(env, `SELECT * FROM journal_entries WHERE id=?`, jem[1]);
      if (!e) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      e.lines = await all(env, `SELECT l.*,a.name account_name FROM journal_lines l LEFT JOIN accounts a ON a.code=l.account_code WHERE l.entry_id=?`, e.id);
      return json2({ ok: true, entry: e });
    }
    if (path === "/api/accounting/entry" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      let id = null;
      try {
        id = await journal(env, user, "manual", b.ref || "", b.description || "\u0642\u064A\u062F \u064A\u062F\u0648\u064A", (b.lines || []).map((l) => [l.account_code, num(l.debit), num(l.credit), l.note || ""]), b.branch_id || user.branch_id);
      } catch (e) {
        return err(String(e?.message || e), 400);
      }
      await audit(env, user, "journal_manual", "journal_entries", id, b.description || "");
      return json2({ ok: true, id });
    }
    if (path === "/api/accounting/check") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٥ v1.2.8) فحص المحاسبة بيكشف عدد المصروفات غير المرحّلة — نفس القاعدة.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062d \u0644\u0643 \u062a\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062a \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062d", 403);
      const unbalanced = await all(env, `SELECT e.id,e.code,e.source,e.ref,ROUND(SUM(l.debit)-SUM(l.credit),2) diff FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id GROUP BY e.id HAVING ABS(diff)>0.02 LIMIT 50`).catch(() => []);
      const unknown = await all(env, `SELECT DISTINCT l.account_code code FROM journal_lines l LEFT JOIN accounts a ON a.code=l.account_code WHERE a.code IS NULL LIMIT 50`).catch(() => []);
      const gap = /* @__PURE__ */ __name2(async (q) => (await one(env, q).catch(() => ({ n: 0 })))?.n || 0, "gap");
      const gaps = {
        sales: await gap(`SELECT COUNT(*) n FROM sales s WHERE s.status IN('completed','partial_return','returned') AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='sale' AND e.ref=s.code)`),
        returns: await gap(`SELECT COUNT(*) n FROM returns r WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='return' AND e.ref=CAST(r.id AS TEXT))`),
        expenses: await gap(`SELECT COUNT(*) n FROM expenses x WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='expense' AND e.ref=CAST(x.id AS TEXT))`),
        customer_payments: await gap(`SELECT COUNT(*) n FROM customer_payments c WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='customer_payment' AND e.ref=CAST(c.id AS TEXT))`),
        supplier_payments: await gap(`SELECT COUNT(*) n FROM supplier_payments c WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='supplier_payment' AND e.ref=CAST(c.id AS TEXT))`),
        purchases: await gap(`SELECT COUNT(*) n FROM purchase_orders po WHERE po.status='received' AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='purchase' AND e.ref=po.code)`),
        shifts: await gap(`SELECT COUNT(*) n FROM shifts sh WHERE sh.status='closed' AND ABS(COALESCE(sh.difference,0))>0.004 AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='shift' AND e.ref=CAST(sh.id AS TEXT))`),
        stocktakes: await gap(`SELECT COUNT(*) n FROM stocktakes st WHERE st.status='closed' AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='stocktake' AND e.ref=CAST(st.id AS TEXT)) AND ABS((SELECT COALESCE(SUM(m.qty_strips*COALESCE(b.cost_strip,0)),0) FROM stock_movements m LEFT JOIN batches b ON b.id=m.batch_id WHERE m.type='stocktake' AND m.note='\u062C\u0631\u062F' AND m.created_at>=st.created_at AND m.created_at<=COALESCE(st.closed_at,'2999-12-31')))>0.005`),
        claims: await gap(`SELECT COUNT(*) n FROM claims cl WHERE cl.status='settled' AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='claim' AND e.ref=CAST(cl.id AS TEXT))`),
        payrolls: await gap(`SELECT COUNT(*) n FROM payrolls p WHERE p.status='paid' AND COALESCE(p.net,0)>0.004 AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='payroll_pay' AND e.ref=CAST(p.id AS TEXT))`)
      };
      const failed = await gap(`SELECT COUNT(*) n FROM audit_log WHERE action='journal_failed'`);
      const totals = await one(env, `SELECT ROUND(COALESCE(SUM(l.debit),0),2) debit,ROUND(COALESCE(SUM(l.credit),0),2) credit,COUNT(DISTINCT e.id) entries FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id`).catch(() => ({}));
      const acctBal = /* @__PURE__ */ __name(async (code2) => r2c(num((await one(env, `SELECT ROUND(COALESCE(SUM(debit-credit),0),2) v FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_code=?`, code2).catch(() => ({})))?.v)), "acctBal");
      const invLed = await acctBal("1030"), arLed = await acctBal("1040"), apLed = await acctBal("2010");
      const invStock = r2c(num((await one(env, `SELECT ROUND(COALESCE(SUM(b.qty_strips*COALESCE(b.cost_strip,0)),0),2) v FROM batches b`).catch(() => ({})))?.v));
      const arCust = r2c(num((await one(env, `SELECT ROUND(COALESCE(SUM(balance),0),2) v FROM customers`).catch(() => ({})))?.v));
      const apSup = r2c(num((await one(env, `SELECT ROUND(COALESCE(SUM(balance),0),2) v FROM suppliers`).catch(() => ({})))?.v));
      const reconcile = {
        inventory: { ledger: invLed, stock_cost: invStock, diff: r2c(invLed - invStock), ok: Math.abs(invLed - invStock) <= 0.05 },
        receivables: { ledger: arLed, customers: arCust, diff: r2c(arLed - arCust), ok: Math.abs(arLed - arCust) <= 0.05 },
        payables: { ledger: -apLed, suppliers: apSup, diff: r2c(-apLed - apSup), ok: Math.abs(-apLed - apSup) <= 0.05 }
      };
      return json2({ ok: true, totals, unbalanced, unknown_accounts: unknown, gaps, failed_postings: failed, reconcile });
    }
    if (path === "/api/accounting/repair" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const posted = { sales: 0, returns: 0, expenses: 0, customer_payments: 0, supplier_payments: 0, purchases: 0, shifts: 0, stocktakes: 0, claims: 0, payrolls: 0 };
      if (b.rebuild_sales) {
        const oldE = await all(env, `SELECT id FROM journal_entries WHERE source='sale'`).catch(() => []);
        for (const e of oldE) await run(env, `DELETE FROM journal_lines WHERE entry_id=?`, e.id);
        for (const e of oldE) await run(env, `DELETE FROM journal_entries WHERE id=?`, e.id);
        posted.rebuilt = oldE.length;
      }
      const sales = await all(env, `SELECT s.* FROM sales s WHERE s.status IN('completed','partial_return','returned') AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='sale' AND e.ref=s.code) LIMIT 500`).catch(() => []);
      for (const x of sales) {
        if (await journalSale(env, user, x, x.branch_id)) posted.sales++;
      }
      const rets = await all(env, `SELECT r.*,s.code sale_code,s.tax_rate,s.paid_credit,s.branch_id sbranch FROM returns r JOIN sales s ON s.id=r.sale_id WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='return' AND e.ref=CAST(r.id AS TEXT)) LIMIT 500`).catch(() => []);
      for (const x of rets) {
        const cg = await one(env, `SELECT COALESCE(SUM(ri.qty_strips*si.cost_strip),0) c FROM return_items ri JOIN sale_items si ON si.id=ri.sale_item_id WHERE ri.return_id=?`, x.id).catch(() => ({ c: 0 }));
        if (await journalReturn(env, user, x.id, { code: x.sale_code, tax_rate: x.tax_rate, paid_credit: x.paid_credit, branch_id: x.sbranch }, num(x.total), num(cg?.c), x.sbranch, x.refund_method)) posted.returns++;
      }
      const exps = await all(env, `SELECT * FROM expenses x WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='expense' AND e.ref=CAST(x.id AS TEXT)) LIMIT 500`).catch(() => []);
      for (const x of exps) {
        if (await journalExpense(env, user, x)) posted.expenses++;
      }
      const cps = await all(env, `SELECT * FROM customer_payments c WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='customer_payment' AND e.ref=CAST(c.id AS TEXT)) LIMIT 500`).catch(() => []);
      for (const x of cps) {
        if (await journalCustomerPayment(env, user, x)) posted.customer_payments++;
      }
      const sps = await all(env, `SELECT * FROM supplier_payments c WHERE NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='supplier_payment' AND e.ref=CAST(c.id AS TEXT)) LIMIT 500`).catch(() => []);
      for (const x of sps) {
        if (await journalSupplierPayment(env, user, x)) posted.supplier_payments++;
      }
      const pos = await all(env, `SELECT po.* FROM purchase_orders po WHERE po.status='received' AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='purchase' AND e.ref=po.code) LIMIT 500`).catch(() => []);
      for (const x of pos) {
        if (await journalPurchase(env, user, x)) posted.purchases++;
      }
      const shs = await all(env, `SELECT sh.* FROM shifts sh WHERE sh.status='closed' AND ABS(COALESCE(sh.difference,0))>0.004 AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='shift' AND e.ref=CAST(sh.id AS TEXT)) LIMIT 500`).catch(() => []);
      for (const x of shs) {
        if (await journalShift(env, user, x)) posted.shifts++;
      }
      const sts = await all(env, `SELECT st.* FROM stocktakes st WHERE st.status='closed' AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='stocktake' AND e.ref=CAST(st.id AS TEXT)) LIMIT 200`).catch(() => []);
      for (const x of sts) {
        const v = await one(env, `SELECT COALESCE(SUM(m.qty_strips*COALESCE(b.cost_strip,0)),0) v FROM stock_movements m LEFT JOIN batches b ON b.id=m.batch_id WHERE m.type='stocktake' AND m.note='\u062C\u0631\u062F' AND m.created_at>=? AND m.created_at<=?`, x.created_at, x.closed_at || "2999-12-31").catch(() => ({ v: 0 }));
        if (await journalStocktake(env, user, x.id, num(v?.v), user.branch_id)) posted.stocktakes++;
      }
      const cls = await all(env, `SELECT cl.* FROM claims cl WHERE cl.status='settled' AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='claim' AND e.ref=CAST(cl.id AS TEXT)) LIMIT 500`).catch(() => []);
      for (const x of cls) {
        if (await journalClaim(env, user, x)) posted.claims++;
      }
      const pays = await all(env, `SELECT p.* FROM payrolls p WHERE p.status='paid' AND COALESCE(p.net,0)>0.004 AND NOT EXISTS(SELECT 1 FROM journal_entries e WHERE e.source='payroll_pay' AND e.ref=CAST(p.id AS TEXT)) LIMIT 500`).catch(() => []);
      for (const x of pays) {
        const net = r2c(num(x.net));
        const pAcc = String(x.payment_method || "cash").toLowerCase() === "cash" ? "1010" : "1020";
        if (await safeJournal(env, user, "payroll_pay", String(x.id), "\u0635\u0631\u0641 \u0645\u0631\u062A\u0628 " + String(x.period || ""), [["5030", net, 0], [pAcc, 0, net]], x.branch_id || user.branch_id)) posted.payrolls++;
      }
      await audit(env, user, "accounting_repair", "journal_entries", 0, JSON.stringify(posted).slice(0, 300));
      return json2({ ok: true, posted });
    }
    if (path === "/api/accounting/ledger") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٥ v1.2.8) دفتر الحسابات فيه حساب المصروفات (5020) — نفس القاعدة.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062d \u0644\u0643 \u062a\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062a \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062d", 403);
      const code2 = url.searchParams.get("account_code") || url.searchParams.get("account") || url.searchParams.get("accountCode") || url.searchParams.get("code");
      const from = url.searchParams.get("from") || "2000-01-01", to = url.searchParams.get("to") || "2999-12-31";
      if (!code2) return err("\u062D\u062F\u062F \u0631\u0642\u0645 \u0627\u0644\u062D\u0633\u0627\u0628");
      const acc = await one(env, `SELECT code,name,type FROM accounts WHERE code=?`, code2).catch(() => null);
      const creditNature = acc && !["asset", "expense"].includes(String(acc.type));
      const signed = /* @__PURE__ */ __name((d, c) => creditNature ? c - d : d - c, "signed");
      const pre = await one(env, `SELECT ROUND(COALESCE(SUM(l.debit),0),2) debit,ROUND(COALESCE(SUM(l.credit),0),2) credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_code=? AND e.entry_date<?`, code2, from).catch(() => null);
      const openDebit = r2c(num(pre?.debit)), openCredit = r2c(num(pre?.credit));
      const opening = { debit: openDebit, credit: openCredit, balance: r2c(signed(openDebit, openCredit)), balance_raw: r2c(openDebit - openCredit) };
      const rows = await all(env, `SELECT e.id entry_id,e.code entry_code,e.entry_date,e.source,e.ref,e.description,l.debit,l.credit,l.note FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_code=? AND e.entry_date BETWEEN ? AND ? ORDER BY e.entry_date,e.id`, code2, from, to);
      let bal = opening.balance, balRaw = opening.balance_raw;
      for (const r of rows) {
        balRaw = r2c(balRaw + num(r.debit) - num(r.credit));
        bal = r2c(bal + signed(num(r.debit), num(r.credit)));
        r.balance = bal;
        r.balance_raw = balRaw;
      }
      return json2({ ok: true, account_code: code2, account: acc, account_name: acc?.name || "", type: acc?.type || "", from, to, opening, rows, balance: bal, balance_raw: balRaw, closing_balance: bal });
    }
    if (path === "/api/accounting/opening") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٦ v1.3.2) نفس سياسة الخصوصية: أي مسار فيه أرقام مصروفات/أرباح/ميزان بيمر على see_profit_min_role — المدير كان بيشوف الميزان كامل من هنا.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062D \u0644\u0643 \u062A\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062D", 403);
      const postedRow = await one(env, `SELECT id,code,entry_date,created_at FROM journal_entries WHERE source='opening' AND COALESCE(ref,'') NOT LIKE 'batch:%' ORDER BY id DESC LIMIT 1`).catch(() => null);
      if (req.method === "GET") {
        const asOf = String(url.searchParams.get("as_of") || todayStr()).slice(0, 10);
        const bal = /* @__PURE__ */ __name(async (code2, creditNature) => {
          const r = await one(env, `SELECT ROUND(COALESCE(SUM(l.debit),0),2) d,ROUND(COALESCE(SUM(l.credit),0),2) c FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_code=?`, code2).catch(() => null);
          const d = num(r?.d), c = num(r?.c);
          return r2c(creditNature ? c - d : d - c);
        }, "bal");
        const inv = await one(env, `SELECT ROUND(COALESCE(SUM(b.qty_strips*COALESCE(b.cost_strip,0)),0),2) v FROM batches b`).catch(() => ({ v: 0 }));
        const ar = await one(env, `SELECT ROUND(COALESCE(SUM(balance),0),2) v FROM customers`).catch(() => ({ v: 0 }));
        const ap = await one(env, `SELECT ROUND(COALESCE(SUM(balance),0),2) v FROM suppliers`).catch(() => ({ v: 0 }));
        const stockCost = r2c(num(inv?.v)), custBal = r2c(num(ar?.v)), supBal = r2c(num(ap?.v));
        const ledInv = await bal("1030", false), ledAr = await bal("1040", false), ledAp = await bal("2010", true);
        const ledCash = await bal("1010", false), ledBank = await bal("1020", false);
        const cash = url.searchParams.get("cash") === null ? ledCash : r2c(num(url.searchParams.get("cash")));
        const bank = url.searchParams.get("bank") === null ? ledBank : r2c(num(url.searchParams.get("bank")));
        const amountInv = r2c(stockCost - ledInv), amountAr = r2c(custBal - ledAr), amountAp = r2c(supBal - ledAp);
        const amountCash = r2c(cash - ledCash), amountBank = r2c(bank - ledBank);
        const lines = [];
        const push = /* @__PURE__ */ __name((account_code, name, amt) => {
          if (Math.abs(amt) > 4e-3) lines.push({ account_code, name, debit: amt > 0 ? amt : 0, credit: amt < 0 ? r2c(-amt) : 0 });
        }, "push");
        push("1010", "\u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0648\u0627\u0644\u062E\u0632\u0646\u0629", amountCash);
        push("1020", "\u0627\u0644\u0628\u0646\u0643 \u0648\u0627\u0644\u0645\u062D\u0627\u0641\u0638", amountBank);
        push("1030", "\u0627\u0644\u0645\u062E\u0632\u0648\u0646", amountInv);
        push("1040", "\u0630\u0645\u0645 \u0627\u0644\u0639\u0645\u0644\u0627\u0621 (\u0622\u062C\u0644)", amountAr);
        push("2010", "\u0630\u0645\u0645 \u0627\u0644\u0645\u0648\u0631\u062F\u064A\u0646", -amountAp);
        const dSum = r2c(lines.reduce((a, l) => a + num(l.debit), 0)), cSum = r2c(lines.reduce((a, l) => a + num(l.credit), 0));
        const equity = r2c(dSum - cSum);
        if (Math.abs(equity) > 4e-3) lines.push({ account_code: "3010", name: "\u0623\u0631\u0635\u062F\u0629 \u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629 / \u0631\u0623\u0633 \u0627\u0644\u0645\u0627\u0644", debit: equity < 0 ? r2c(-equity) : 0, credit: equity > 0 ? equity : 0 });
        return json2({
          ok: true,
          as_of: asOf,
          posted: postedRow ? { id: postedRow.id, code: postedRow.code, entry_date: postedRow.entry_date } : null,
          proposed: lines,
          no_cost_items: await all(env, `SELECT p.id,p.name,ROUND(COALESCE((SELECT SUM(b.qty_strips) FROM batches b WHERE b.product_id=p.id),0),3) qty,ROUND(COALESCE((SELECT SUM(b.cost_strip*b.qty_strips) FROM batches b WHERE b.product_id=p.id),0),2) value FROM products p WHERE COALESCE(p.active,1)<>0 AND COALESCE((SELECT SUM(b.qty_strips) FROM batches b WHERE b.product_id=p.id),0)>0 AND COALESCE((SELECT SUM(b.cost_strip*b.qty_strips) FROM batches b WHERE b.product_id=p.id),0)<=0.004 ORDER BY p.name`).catch(() => []),
          detail: {
            inventory: { stock_cost: stockCost, ledger: ledInv, opening: amountInv },
            receivables: { customers: custBal, ledger: ledAr, opening: amountAr },
            payables: { suppliers: supBal, ledger: ledAp, opening: amountAp },
            cash: { counted: cash, ledger: ledCash, opening: amountCash },
            bank: { counted: bank, ledger: ledBank, opening: amountBank }
          },
          equity: r2c(Math.abs(equity)),
          totals: { debit: r2c(dSum + (equity < 0 ? -equity : 0)), credit: r2c(cSum + (equity > 0 ? equity : 0)) }
        });
      }
      if (req.method === "POST") {
        if (postedRow && !b.replace) return errX("\u0627\u0644\u0623\u0631\u0635\u062F\u0629 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629 \u0627\u062A\u0633\u062C\u0644\u062A \u0628\u0627\u0644\u0641\u0639\u0644 (" + String(postedRow.code) + ")", 409, { code: "opening_exists", entry_id: postedRow.id, entry_code: postedRow.code });
        const asOf = String(b.as_of || todayStr()).slice(0, 10);
        let linesIn = Array.isArray(b.lines) ? b.lines : [];
        if (!linesIn.length && (b.cash !== void 0 || b.bank !== void 0)) {
          const exclOpen = !!b.replace;
          const led = /* @__PURE__ */ __name(async (code2) => num((await one(env, exclOpen ? `SELECT ROUND(COALESCE(SUM(l.debit-l.credit),0),2) v FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_code=? AND NOT (e.source='opening' AND COALESCE(e.ref,'') NOT LIKE 'batch:%')` : `SELECT ROUND(COALESCE(SUM(l.debit-l.credit),0),2) v FROM journal_lines l WHERE l.account_code=?`, code2).catch(() => null))?.v), "led");
          const stockCost = num((await one(env, `SELECT ROUND(COALESCE(SUM(qty_strips*COALESCE(cost_strip,0)),0),2) v FROM batches`).catch(() => null))?.v);
          const dInv = r2c(stockCost - await led("1030")), dCash = r2c(num(b.cash) - await led("1010")), dBank = r2c(num(b.bank) - await led("1020"));
          linesIn = [];
          const pushLine = /* @__PURE__ */ __name((code2, note, amt) => {
            if (Math.abs(amt) > 4e-3) linesIn.push({ account_code: code2, debit: amt > 0 ? amt : 0, credit: amt < 0 ? r2c(-amt) : 0, note });
          }, "pushLine");
          pushLine("1010", "\u0646\u0642\u062F\u064A\u0629 \u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629", dCash);
          pushLine("1020", "\u0628\u0646\u0643 \u0627\u0641\u062A\u062A\u0627\u062D\u064A", dBank);
          pushLine("1030", "\u0645\u062E\u0632\u0648\u0646 \u0627\u0641\u062A\u062A\u0627\u062D\u064A", dInv);
          const dd = r2c(linesIn.reduce((a, l) => a + num(l.debit), 0)), cc = r2c(linesIn.reduce((a, l) => a + num(l.credit), 0));
          const eq = r2c(dd - cc);
          if (Math.abs(eq) > 4e-3) linesIn.push({ account_code: "3010", debit: eq < 0 ? r2c(-eq) : 0, credit: eq > 0 ? eq : 0, note: "\u0631\u0623\u0633 \u0627\u0644\u0645\u0627\u0644 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D\u064A" });
        }
        if (linesIn.length < 2) return err("\u0644\u0627\u0632\u0645 \u0628\u0646\u062F\u064A\u0646 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644", 400);
        const d = r2c(linesIn.reduce((a, l) => a + num(l.debit), 0)), c = r2c(linesIn.reduce((a, l) => a + num(l.credit), 0));
        if (Math.abs(d - c) > 0.02) return err("\u0642\u064A\u062F \u063A\u064A\u0631 \u0645\u062A\u0648\u0627\u0632\u0646: \u0645\u062F\u064A\u0646 " + d + " \u2260 \u062F\u0627\u0626\u0646 " + c, 400);
        await run(env, `INSERT OR IGNORE INTO accounts(code,name,type) VALUES('3010','\u0623\u0631\u0635\u062F\u0629 \u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629 / \u0631\u0623\u0633 \u0627\u0644\u0645\u0627\u0644','equity')`).catch(() => {
        });
        if (postedRow && b.replace) {
          const oldE = await all(env, `SELECT id FROM journal_entries WHERE source='opening' AND COALESCE(ref,'') NOT LIKE 'batch:%'`).catch(() => []);
          for (const e of oldE) {
            await run(env, `DELETE FROM journal_lines WHERE entry_id=?`, e.id);
            await run(env, `DELETE FROM journal_entries WHERE id=?`, e.id);
          }
        }
        let id = null;
        try {
          id = await journal(env, user, "opening", asOf, "\u0623\u0631\u0635\u062F\u0629 \u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629 " + asOf, linesIn.map((l) => [String(l.account_code).trim(), num(l.debit), num(l.credit), String(l.note || "")]), b.branch_id || user.branch_id);
        } catch (e) {
          return err(String(e?.message || e), 400);
        }
        await run(env, `UPDATE journal_entries SET entry_date=? WHERE id=?`, asOf, id).catch(() => {
        });
        await audit(env, user, "accounting_opening", "journal_entries", id, asOf + " D" + d + " C" + c);
        return json2({ ok: true, id, entry_date: asOf, debit: d, credit: c });
      }
      return err("\u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645", 405);
    }
    if (path === "/api/accounting/pnl") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const from = url.searchParams.get("from") || "2000-01-01", to = url.searchParams.get("to") || "2999-12-31", bid = url.searchParams.get("branch_id");
      const bf = bid ? ` AND COALESCE(e.branch_id,1)=${+bid}` : "";
      const rows = await all(env, `SELECT a.code,a.name,a.type,ROUND(SUM(l.debit),2) debit,ROUND(SUM(l.credit),2) credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code WHERE e.entry_date BETWEEN ? AND ?${bf} AND a.type IN('revenue','expense') GROUP BY a.code ORDER BY a.code`, from, to);
      const revRows = rows.filter((r) => r.type === "revenue").map((r) => ({ code: r.code, name: r.name, amount: r2c(num(r.credit) - num(r.debit)) }));
      const expRows = rows.filter((r) => r.type === "expense").map((r) => ({ code: r.code, name: r.name, amount: r2c(num(r.debit) - num(r.credit)) }));
      const totalRevenue = r2c(revRows.reduce((s, r) => s + r.amount, 0));
      const totalExpense = r2c(expRows.reduce((s, r) => s + r.amount, 0));
      const netProfit = r2c(totalRevenue - totalExpense);
      // (بند ٢ v1.2.7) المدير بياخد الإيراد بس: المصروفات وصافي الربح للمالك،
      // وإلا كان بيستنتج الربح من total_expense و net_profit.
      if (!(await profitAllowed(env, user))) {
        return json2({ ok: true, from, to, branch_id: bid ? +bid : null, revenues: revRows, total_revenue: totalRevenue, expenses: null, total_expense: null, net_profit: null, net: null, profit: null, accounts: rows.filter((r) => r.type === "revenue") });
      }
      return json2({ ok: true, from, to, branch_id: bid ? +bid : null, revenues: revRows, total_revenue: totalRevenue, expenses: expRows, total_expense: totalExpense, net_profit: netProfit, net: netProfit, profit: netProfit, accounts: rows });
    }
    if (path === "/api/accounting/balance-sheet") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٦ v1.3.2) نفس سياسة الخصوصية: أي مسار فيه أرقام مصروفات/أرباح/ميزان بيمر على see_profit_min_role — المدير كان بيشوف الميزان كامل من هنا.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062D \u0644\u0643 \u062A\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062D", 403);
      const asOf = url.searchParams.get("as_of") || todayStr();
      const rows = await all(env, `SELECT a.code,a.name,a.type,ROUND(SUM(l.debit),2) debit,ROUND(SUM(l.credit),2) credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code WHERE e.entry_date<=? GROUP BY a.code ORDER BY a.code`, asOf);
      const bal = /* @__PURE__ */ __name2((r) => r.type === "asset" ? num(r.debit) - num(r.credit) : num(r.credit) - num(r.debit), "bal");
      const assets = rows.filter((r) => r.type === "asset"), liabs = rows.filter((r) => r.type === "liability"), eq = rows.filter((r) => r.type === "equity");
      const rev = rows.filter((r) => r.type === "revenue").reduce((s, r) => s + num(r.credit) - num(r.debit), 0);
      const exp = rows.filter((r) => r.type === "expense").reduce((s, r) => s + num(r.debit) - num(r.credit), 0);
      const net = rev - exp;
      const totalAssets = r2c(assets.reduce((s, r) => s + bal(r), 0));
      const totalLiabilities = r2c(liabs.reduce((s, r) => s + bal(r), 0));
      const totalEquity = r2c(eq.reduce((s, r) => s + bal(r), 0) + net);
      return json2({ ok: true, as_of: asOf, assets: totalAssets, liabilities: totalLiabilities, equity: totalEquity, net_profit: r2c(net), total_assets: totalAssets, total_liabilities: totalLiabilities, total_equity: totalEquity, total_liabilities_equity: r2c(totalLiabilities + totalEquity), accounts: rows });
    }
    if (path === "/api/accounting/cashbook") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      // (بند ٥ v1.2.8) دفتر النقدية فيه حركة المصروفات — نفس قاعدة الربح.
      if (!(await profitAllowed(env, user))) return err("\u0645\u0634 \u0645\u0633\u0645\u0648\u062d \u0644\u0643 \u062a\u0634\u0648\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062a \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062d", 403);
      const from = url.searchParams.get("from") || "2000-01-01", to = url.searchParams.get("to") || "2999-12-31";
      const rows = await all(env, `SELECT e.id entry_id,e.entry_date,e.source,e.ref,e.description,l.account_code,l.debit,l.credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_code IN('1010','1020') AND e.entry_date BETWEEN ? AND ? ORDER BY e.entry_date,e.id`, from, to);
      let bal = 0;
      for (const r of rows) {
        bal = Math.round((bal + num(r.debit) - num(r.credit)) * 100) / 100;
        r.balance = bal;
      }
      return json2({ ok: true, from, to, rows, balance: bal });
    }
    if (path === "/api/accounting/aging") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "";
      const asOf = url.searchParams.get("as_of") || todayStr();
      const dt = to ? " AND substr(COALESCE((SELECT MAX(s.created_at) FROM sales s WHERE s.customer_id=c.id),'2000-01-01'),1,10) <= ?" : "";
      const dparams = to ? [to] : [];
      const rows = await all(env, `SELECT c.id,c.name,c.phone,c.balance,CAST(julianday(?) - julianday(COALESCE((SELECT MAX(s.created_at) FROM sales s WHERE s.customer_id=c.id),'2000-01-01')) AS INT) days FROM customers c WHERE c.balance>0.004${dt} ORDER BY days DESC LIMIT 200`, asOf, ...dparams);
      const bucket = /* @__PURE__ */ __name2((d) => d <= 30 ? "0-30" : d <= 60 ? "31-60" : d <= 90 ? "61-90" : "90+", "bucket");
      for (const r of rows) r.bucket = bucket(num(r.days));
      const total = r2c(rows.reduce((s, r) => s + num(r.balance), 0));
      const buckets = {};
      for (const r of rows) buckets[r.bucket] = r2c(num(buckets[r.bucket]) + num(r.balance));
      return json2({ ok: true, rows, total, count: rows.length, buckets, from: from || null, to: to || null, as_of: asOf });
    }
    if (path === "/api/hr") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const period = url.searchParams.get("period") || (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
      return json2({
        ok: true,
        period,
        employees: await all(env, `SELECT u.id,u.name,u.role,u.job_title,u.salary,u.commission_percent,u.branch_id,br.name branch_name,(SELECT ROUND(COALESCE(ROUND(SUM(total),2),0),2) FROM sales WHERE cashier_id=u.id AND strftime('%Y-%m',created_at)=? AND status IN('completed','partial_return')) sales_month FROM users u LEFT JOIN branches br ON br.id=u.branch_id WHERE u.active=1 ORDER BY u.id`, period),
        attendance: await all(env, `SELECT a.*,u.name user_name,br.name branch_name FROM attendance a JOIN users u ON u.id=a.user_id LEFT JOIN branches br ON br.id=a.branch_id ORDER BY a.work_date DESC,a.id DESC LIMIT 200`),
        payrolls: await all(env, `SELECT p.*,u.name user_name FROM payrolls p JOIN users u ON u.id=p.user_id WHERE p.period=? ORDER BY p.id`, period),
        absences: await all(env, `SELECT a.*,u.name user_name FROM absences a JOIN users u ON u.id=a.user_id WHERE substr(a.from_date,1,7)=? OR substr(a.to_date,1,7)=? ORDER BY a.from_date DESC`, period, period).catch(() => [])
      });
    }
    if (path === "/api/absences") {
      if (req.method === "GET") {
        const from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "", uid = url.searchParams.get("user_id");
        const cond = ["1=1"], pr = [];
        if (!can(user, "manager")) {
          cond.push("a.user_id=?");
          pr.push(user.id);
        } else if (uid) {
          cond.push("a.user_id=?");
          pr.push(+uid);
        }
        if (from) {
          cond.push("a.to_date>=?");
          pr.push(from);
        }
        if (to) {
          cond.push("a.from_date<=?");
          pr.push(to);
        }
        return json2({ ok: true, rows: await all(env, `SELECT a.*,u.name user_name,br.name branch_name FROM absences a JOIN users u ON u.id=a.user_id LEFT JOIN branches br ON br.id=a.branch_id WHERE ${cond.join(" AND ")} ORDER BY a.from_date DESC,a.id DESC LIMIT 300`, ...pr) });
      }
      if (req.method === "POST") {
        if (!can(user, "manager")) return err("\u0625\u0636\u0627\u0641\u0629 \u0627\u0644\u063A\u064A\u0627\u0628 \u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
        const uid = +(b.user_id || b.employee_id || 0);
        if (!uid) return err("\u0627\u062E\u062A\u0631 \u0627\u0644\u0645\u0648\u0638\u0641");
        const kind = ["absent", "leave", "permission"].includes(b.kind) ? b.kind : "absent";
        const from = String(b.from_date || b.date || "").slice(0, 10), to = String(b.to_date || b.from_date || b.date || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return err("\u0627\u0644\u062A\u0627\u0631\u064A\u062E \u063A\u064A\u0631 \u0635\u062D\u064A\u062D");
        if (to < from) return err("\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0646\u0647\u0627\u064A\u0629 \u0642\u0628\u0644 \u0627\u0644\u0628\u062F\u0627\u064A\u0629");
        const days = Math.round((/* @__PURE__ */ new Date(to + "T00:00:00Z") - /* @__PURE__ */ new Date(from + "T00:00:00Z")) / 864e5) + 1;
        if (days > 366) return err("\u0627\u0644\u0645\u062F\u0629 \u0623\u0637\u0648\u0644 \u0645\u0646 \u0633\u0646\u0629");
        const emp = await one(env, `SELECT id,branch_id FROM users WHERE id=? AND active=1`, uid);
        if (!emp) return err("\u0627\u0644\u0645\u0648\u0638\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
        const r = await run(env, `INSERT INTO absences(user_id,branch_id,from_date,to_date,kind,paid,days,note,created_by) VALUES(?,?,?,?,?,?,?,?,?)`, uid, emp.branch_id, from, to, kind, b.paid ? 1 : 0, days, String(b.note || "").slice(0, 300), user.id);
        for (const per of /* @__PURE__ */ new Set([from.slice(0, 7), to.slice(0, 7)])) await recalcPayrollAbsence(env, uid, per);
        await audit(env, user, "absence_add", "absences", r.meta.last_row_id, kind + " " + from + ".." + to);
        return json2({ ok: true, id: r.meta.last_row_id, days });
      }
    }
    const absM = path.match(/^\/api\/absences\/(\d+)$/);
    if (absM && (req.method === "PUT" || req.method === "DELETE")) {
      if (!can(user, "manager")) return err("\u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      const a = await one(env, `SELECT * FROM absences WHERE id=?`, absM[1]);
      if (!a) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (req.method === "DELETE") {
        await run(env, `DELETE FROM absences WHERE id=?`, a.id);
        for (const per of /* @__PURE__ */ new Set([String(a.from_date).slice(0, 7), String(a.to_date).slice(0, 7)])) await recalcPayrollAbsence(env, a.user_id, per);
        await audit(env, user, "absence_cancel", "absences", a.id, a.from_date + ".." + a.to_date);
        return json2({ ok: true, deleted: true });
      }
      const kind = ["absent", "leave", "permission"].includes(b.kind) ? b.kind : a.kind;
      const from = String(b.from_date || a.from_date).slice(0, 10), to = String(b.to_date || a.to_date || b.from_date || a.from_date).slice(0, 10);
      if (to < from) return err("\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0646\u0647\u0627\u064A\u0629 \u0642\u0628\u0644 \u0627\u0644\u0628\u062F\u0627\u064A\u0629");
      const days = Math.round((/* @__PURE__ */ new Date(to + "T00:00:00Z") - /* @__PURE__ */ new Date(from + "T00:00:00Z")) / 864e5) + 1;
      if (days > 366) return err("\u0627\u0644\u0645\u062F\u0629 \u0623\u0637\u0648\u0644 \u0645\u0646 \u0633\u0646\u0629");
      await run(env, `UPDATE absences SET from_date=?,to_date=?,kind=?,paid=?,days=?,note=? WHERE id=?`, from, to, kind, b.paid !== void 0 ? b.paid ? 1 : 0 : a.paid, days, b.note !== void 0 ? String(b.note).slice(0, 300) : a.note, a.id);
      for (const per of /* @__PURE__ */ new Set([String(a.from_date).slice(0, 7), String(a.to_date).slice(0, 7), from.slice(0, 7), to.slice(0, 7)])) await recalcPayrollAbsence(env, a.user_id, per);
      await audit(env, user, "absence_update", "absences", a.id, from + ".." + to);
      return json2({ ok: true, days });
    }
    if (path === "/api/attendance" && req.method === "GET") {
      // (بند ١١) GET /api/attendance كان 404 — قراءة سجل الحضور للشهر/اليوم/الموظف.
      const month = url.searchParams.get("month") || "";
      const date = url.searchParams.get("date") || "";
      // (بند ٦) الكاشير كان بيشوف حضور كل الموظفين — غير المالك/المدير بيشوف صفوفه بس.
      const canSeeAll = can(user, "manager");
      const uid = canSeeAll ? Number(url.searchParams.get("user_id") || 0) : user.id;
      const where = [];
      const args = [];
      if (/^\d{4}-\d{2}$/.test(month)) { where.push("substr(a.work_date,1,7)=?"); args.push(month); }
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) { where.push("a.work_date=?"); args.push(date); }
      if (uid > 0) { where.push("a.user_id=?"); args.push(uid); }
      const w = where.length ? " WHERE " + where.join(" AND ") : "";
      const rows = await all(env, `SELECT a.id,a.user_id,u.name user_name,a.branch_id,br.name branch_name,a.work_date,a.clock_in,a.clock_out FROM attendance a JOIN users u ON u.id=a.user_id LEFT JOIN branches br ON br.id=a.branch_id${w} ORDER BY a.work_date DESC,a.id DESC LIMIT 500`, ...args);
      return json2({ ok: true, rows });
    }
    if (path === "/api/attendance/clock" && req.method === "POST") {
      const bid = await allowedBranch(env, user, b.branch_id);
      if (!bid) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629 \u0644\u0647\u0630\u0627 \u0627\u0644\u0641\u0631\u0639", 403);
      const stC = await getSettings(env);
      const pinIn = String(b.pin || "").trim();
      if (String(stC.attendance_require_pin) === "1" || pinIn !== "") {
        if (!pinIn) return err("\u0623\u062F\u062E\u0644 \u0631\u0642\u0645 \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0644\u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062D\u0636\u0648\u0631", 400);
        const urow = await one(env, `SELECT pin_hash FROM users WHERE id=?`, user.id);
        if (!urow?.pin_hash || !await verifyPw(pinIn, urow.pin_hash)) return err("\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u063A\u064A\u0631 \u0635\u062D\u064A\u062D", 403);
      }
      const ex = await one(env, `SELECT * FROM attendance WHERE user_id=? AND work_date=date('now')`, user.id);
      if (!ex) {
        await run(env, `INSERT INTO attendance(user_id,branch_id,clock_in) VALUES(?,?,CURRENT_TIMESTAMP)`, user.id, bid);
        await audit(env, user, "clock_in", "attendance", user.id, "");
        return json2({ ok: true, action: "in" });
      }
      if (!ex.clock_out) {
        await run(env, `UPDATE attendance SET clock_out=CURRENT_TIMESTAMP WHERE id=?`, ex.id);
        await audit(env, user, "clock_out", "attendance", user.id, "");
        return json2({ ok: true, action: "out" });
      }
      return err("\u0633\u062C\u0644\u062A \u062D\u0636\u0648\u0631 \u0648\u0627\u0646\u0635\u0631\u0627\u0641 \u0627\u0644\u064A\u0648\u0645 \u0628\u0627\u0644\u0641\u0639\u0644");
    }
    if (path === "/api/payroll" && req.method === "GET") {
      const period = url.searchParams.get("period") || (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
      const mine = !can(user, "manager");
      const rows = await all(env, `SELECT p.id payroll_id,u.id user_id,u.name user_name,u.job_title,u.role,COALESCE(p.branch_id,u.branch_id) branch_id,br.name branch_name,? period,p.base_salary,p.commission,p.bonus,p.deductions,p.absence_deduction,p.net,p.status,p.paid_at,p.payment_method FROM users u LEFT JOIN payrolls p ON p.user_id=u.id AND p.period=? LEFT JOIN branches br ON br.id=COALESCE(p.branch_id,u.branch_id) WHERE u.active=1 ${mine ? "AND u.id=?" : ""} ORDER BY u.id`, ...mine ? [period, period, user.id] : [period, period]);
      return json2({ ok: true, period, rows });
    }
    if (path === "/api/salary-items") {
      if (req.method === "GET") {
        const period = url.searchParams.get("period") || "", uid = url.searchParams.get("user_id");
        const cond = ["1=1"], pr = [];
        if (!can(user, "manager")) {
          cond.push("user_id=?");
          pr.push(user.id);
        } else if (uid) {
          cond.push("user_id=?");
          pr.push(+uid);
        }
        if (period) {
          cond.push("period=?");
          pr.push(period);
        }
        return json2({ ok: true, rows: await all(env, `SELECT si.*,u.name user_name FROM salary_items si JOIN users u ON u.id=si.user_id WHERE ${cond.join(" AND ")} ORDER BY si.period DESC,si.id DESC LIMIT 300`, ...pr) });
      }
      if (req.method === "POST") {
        if (!can(user, "manager")) return err("\u0628\u0646\u0648\u062F \u0627\u0644\u0645\u0631\u062A\u0628\u0627\u062A \u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
        const uid = +(b.user_id || b.employee_id || 0);
        if (!uid) return err("\u0627\u062E\u062A\u0631 \u0627\u0644\u0645\u0648\u0638\u0641");
        const period = String(b.period || "").trim() || String(b.date || "").slice(0, 7) || (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(period)) return err("\u0627\u0644\u0634\u0647\u0631 \u0644\u0627\u0632\u0645 \u064A\u0643\u0648\u0646 \u0628\u0627\u0644\u0634\u0643\u0644 YYYY-MM");
        const kind = ["penalty", "bonus", "commission", "deduction", "advance"].includes(b.kind) ? b.kind : "bonus";
        let amount = numIn(b.amount, "\u0627\u0644\u0645\u0628\u0644\u063A", { min: -1e6 });
        if (["penalty", "deduction", "advance"].includes(kind) && amount > 0) amount = -amount;
        if (Math.abs(amount) < 1e-3) return err("\u0627\u0644\u0645\u0628\u0644\u063A \u0644\u0627\u0632\u0645 \u064A\u0643\u0648\u0646 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0635\u0641\u0631");
        const emp = await one(env, `SELECT id,name FROM users WHERE id=? AND active=1`, uid);
        if (!emp) return err("\u0627\u0644\u0645\u0648\u0638\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
        const label = String(b.label || "").slice(0, 120) || { penalty: "\u062C\u0632\u0627\u0621", bonus: "\u0645\u0643\u0627\u0641\u0623\u0629", commission: "\u0639\u0645\u0648\u0644\u0629 \u0625\u0636\u0627\u0641\u064A\u0629", deduction: "\u062E\u0635\u0645", advance: "\u0633\u0644\u0641\u0629" }[kind];
        const r = await run(env, `INSERT INTO salary_items(user_id,period,kind,label,amount,note,created_by) VALUES(?,?,?,?,?,?,?)`, uid, period, kind, label, amount, String(b.note || "").slice(0, 300), user.id);
        const rec = await recalcPayrollItems(env, uid, period);
        await audit(env, user, "salary_item_add", "salary_items", r.meta.last_row_id, kind + " " + amount + " " + period);
        return json2({ ok: true, id: r.meta.last_row_id, period, amount, payroll: rec });
      }
    }
    const sim = path.match(/^\/api\/salary-items\/(\d+)$/);
    if (sim && req.method === "DELETE") {
      if (!can(user, "manager")) return err("\u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      const it = await one(env, `SELECT * FROM salary_items WHERE id=?`, sim[1]);
      if (!it) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      await run(env, `DELETE FROM salary_items WHERE id=?`, it.id);
      const rec = await recalcPayrollItems(env, it.user_id, it.period);
      await audit(env, user, "salary_item_delete", "salary_items", it.id, it.kind + " " + it.amount + " " + it.period);
      return json2({ ok: true, deleted: true, payroll: rec });
    }
    const paym = path.match(/^\/api\/payroll\/(\d+)(\/pay)?$/);
    const payReq = paym && (req.method === "POST" || req.method === "PUT") || path === "/api/payroll/pay" && req.method === "POST";
    if (payReq) {
      const idArg = paym ? +paym[1] : null;
      let row = null;
      if (idArg) {
        row = await one(env, `SELECT * FROM payrolls WHERE id=?`, idArg).catch(() => null);
        if (!row) row = await one(env, `SELECT * FROM payrolls WHERE user_id=? ORDER BY period DESC LIMIT 1`, idArg).catch(() => null);
      }
      if (!row && (b.user_id || b.employee_id)) {
        const uid = +(b.user_id || b.employee_id);
        const per = String(b.period || (/* @__PURE__ */ new Date()).toISOString().slice(0, 7));
        row = await one(env, `SELECT * FROM payrolls WHERE user_id=? AND period=?`, uid, per).catch(() => null);
      }
      if (!row) return err("\u0644\u0627 \u064A\u0648\u062C\u062F \u0635\u0641 \u0645\u0631\u062A\u0628 \u0645\u062D\u0633\u0648\u0628 \u0644\u0644\u0634\u0647\u0631 \u062F\u0647 \u2014 \u0627\u0639\u0645\u0644 \xAB\u062A\u0648\u0644\u064A\u062F \u0627\u0644\u0645\u0631\u062A\u0628\u0627\u062A\xBB \u0627\u0644\u0623\u0648\u0644", 404);
      if (!can(user, "manager") && +row.user_id !== +user.id) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const method = ["cash", "bank", "wallet"].includes(String(b.payment_method || "").toLowerCase()) ? String(b.payment_method).toLowerCase() : "cash";
      if (String(row.status) === "paid") {
        const cur = await one(env, `SELECT * FROM payrolls WHERE id=?`, row.id);
        return json2({ ok: true, already_paid: true, payroll: cur, payment_method: cur?.payment_method || method, status: "paid" });
      }
      const net = r2c(num(row.net));
      await run(env, `UPDATE payrolls SET status='paid',paid_at=CURRENT_TIMESTAMP,payment_method=? WHERE id=?`, method, row.id);
      const acct = method === "cash" ? "1010" : "1020";
      if (net > 0) await safeJournal(env, user, "payroll_pay", String(row.id), "\u0635\u0631\u0641 \u0645\u0631\u062A\u0628 " + String(row.period || ""), [["5030", net, 0], [acct, 0, net]], row.branch_id || user.branch_id);
      await audit(env, user, "payroll_pay", "payrolls", row.id, String(row.period || "") + " " + net + " " + method);
      await bustDash(env, row.branch_id || user.branch_id);
      const upd = await one(env, `SELECT * FROM payrolls WHERE id=?`, row.id);
      return json2({ ok: true, payroll: upd, payment_method: method, status: "paid" });
    }
    if (path === "/api/payroll/generate" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const period = b.period || (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
      const emps = await all(env, `SELECT * FROM users WHERE active=1`);
      const stPay = await getSettings(env);
      for (const e of emps) {
        const sales = await one(env, `SELECT ROUND(COALESCE(ROUND(SUM(total),2),0),2) t FROM sales WHERE cashier_id=? AND strftime('%Y-%m',created_at)=? AND status IN('completed','partial_return')`, e.id, period);
        const commission = Math.round(sales.t * num(e.commission_percent)) / 100;
        const abs = await absenceDeductionFor(env, e.id, period, stPay);
        const it = await recalcPayrollItems(env, e.id, period);
        const net = Math.round((num(e.salary) + commission + it.bonus - it.deductions - abs.amount) * 100) / 100;
        await run(env, `INSERT INTO payrolls(user_id,branch_id,period,base_salary,commission,absence_deduction,bonus,deductions,net) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,period) DO UPDATE SET base_salary=excluded.base_salary,commission=excluded.commission,absence_deduction=excluded.absence_deduction,bonus=excluded.bonus,deductions=excluded.deductions,net=excluded.net WHERE payrolls.status='draft'`, e.id, e.branch_id, period, num(e.salary), commission, abs.amount, it.bonus, it.deductions, net);
      }
      await audit(env, user, "payroll_generate", "payrolls", period, "");
      return json2({ ok: true, period });
    }
    const slipM = path.match(/^\/api\/payroll\/(\d+)\/slip$/);
    if (slipM && req.method === "GET") {
      const p = await one(env, `SELECT p.*,u.name user_name,u.job_title,u.email,u.commission_percent,u.branch_id ubranch,br.name branch_name FROM payrolls p JOIN users u ON u.id=p.user_id LEFT JOIN branches br ON br.id=COALESCE(p.branch_id,u.branch_id) WHERE p.id=?`, slipM[1]);
      if (!p) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (!can(user, "manager") && p.user_id !== user.id) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const st = await getSettings(env);
      const sales = await one(env, `SELECT ROUND(COALESCE(ROUND(SUM(total),2),0),2) t,COUNT(*) n FROM sales WHERE cashier_id=? AND strftime('%Y-%m',created_at)=? AND status IN('completed','partial_return')`, p.user_id, p.period).catch(() => ({ t: 0, n: 0 }));
      const absInfo = await absenceDeductionFor(env, p.user_id, p.period, st).catch(() => ({ days: 0, amount: 0, per_day: 0 }));
      const items = await all(env, `SELECT id,kind,label,amount,note,created_at FROM salary_items WHERE user_id=? AND period=? ORDER BY id`, p.user_id, p.period).catch(() => []);
      return json2({ ok: true, slip: { id: p.id, period: p.period, employee: { id: p.user_id, name: p.user_name, job_title: p.job_title || "", email: p.email || "" }, branch: { id: p.branch_id || p.ubranch || null, name: p.branch_name || "" }, base_salary: p.base_salary, commission_percent: num(p.commission_percent), commission: p.commission, bonus: p.bonus, deductions: p.deductions, absence_deduction: num(p.absence_deduction), absence_days: absInfo.days, absence_deduction_per_day: absInfo.per_day, items, net: p.net, status: p.status, paid_at: p.paid_at, created_at: p.created_at, sales_total: sales.t, sales_count: sales.n, pharmacy: { name: st.pharmacy_name || "", phone: st.phone || "", address: st.address || "", logo: st.pharmacy_logo || "" } } });
    }
    const pym = path.match(/^\/api\/payroll\/(\d+)$/);
    if (pym && req.method === "PUT") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const p = await one(env, `SELECT * FROM payrolls WHERE id=?`, pym[1]);
      if (!p) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const bonus = b.bonus !== void 0 && b.bonus !== null && String(b.bonus).trim() !== "" ? numIn(b.bonus, "\u0627\u0644\u062D\u0627\u0641\u0632") : p.bonus, ded = b.deductions !== void 0 && b.deductions !== null && String(b.deductions).trim() !== "" ? numIn(b.deductions, "\u0627\u0644\u062E\u0635\u0648\u0645\u0627\u062A") : p.deductions, net = Math.round((num(p.base_salary) + num(p.commission) + bonus - ded - num(p.absence_deduction)) * 100) / 100;
      await run(env, `UPDATE payrolls SET bonus=?,deductions=?,net=?,status=?,paid_at=CASE WHEN ?='paid' THEN CURRENT_TIMESTAMP ELSE paid_at END WHERE id=?`, bonus, ded, net, b.status || p.status, b.status || p.status, p.id);
      if (b.status === "paid" && p.status !== "paid") await safeJournal(env, user, "payroll", p.period, "\u0631\u0627\u062A\u0628 " + p.period, [["5030", net, 0], ["1010", 0, net]], p.branch_id);
      await audit(env, user, "payroll_update", "payrolls", p.id, b.status || "");
      return json2({ ok: true, net });
    }
    if (path === "/api/audit") {
      if (!can(user, "manager")) return err("\u0633\u062C\u0644 \u0627\u0644\u062A\u062F\u0642\u064A\u0642 \u0644\u0644\u0645\u062F\u064A\u0631 \u0623\u0648 \u0627\u0644\u0645\u0627\u0644\u0643", 403);
      const g = /* @__PURE__ */ __name2((k) => url.searchParams.get(k), "g"), cond = [], pr = [];
      const uid = g("user_id"), act = g("action"), from = g("from"), to = g("to"), bid = g("branch_id"), q = (g("q") || "").trim();
      const lim = Math.min(500, Math.max(1, parseInt(g("limit") || "100", 10) || 100));
      const off = Math.max(0, parseInt(g("offset") || "0", 10) || 0);
      if (uid && +uid) {
        cond.push("a.user_id=?");
        pr.push(+uid);
      }
      if (act) {
        cond.push("a.action=?");
        pr.push(act);
      }
      if (bid && +bid) {
        cond.push("a.branch_id=?");
        pr.push(+bid);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(from || "")) {
        cond.push("date(a.created_at,'+2 hours')>=?");
        pr.push(from);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(to || "")) {
        cond.push("date(a.created_at,'+2 hours')<=?");
        pr.push(to);
      }
      if (q) {
        cond.push("(a.user_name LIKE ? OR a.action LIKE ? OR a.entity LIKE ? OR a.details LIKE ? OR a.entity_id LIKE ?)");
        const l = "%" + q + "%";
        pr.push(l, l, l, l, l);
      }
      // (بند ٥ v1.2.8) سجل التدقيق بيكشف مبالغ المصروفات (action/entity).
      // اللي تحت see_profit_min_role بيشوف السجل من غير سطور المصروفات.
      if (!(await profitAllowed(env, user))) {
        cond.push("COALESCE(a.entity,'') <> 'expenses' AND COALESCE(a.action,'') NOT LIKE '%expense%' AND COALESCE(a.action,'') NOT LIKE '%profit%'");
      }
      const where = cond.length ? "WHERE " + cond.join(" AND ") : "";
      const total = await one(env, `SELECT COUNT(*) n FROM audit_log a ${where}`, ...pr).catch(() => ({ n: 0 }));
      const rows = await all(env, `SELECT a.id,a.created_at,a.user_id,a.user_name,COALESCE(u.role,'') role,COALESCE(br.name,'') branch_name,a.branch_id,a.action,a.entity,a.entity_id,a.details,a.ip FROM audit_log a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN branches br ON br.id=a.branch_id ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...pr, lim, off);
      const users = await all(env, `SELECT id,name,role FROM users ORDER BY name`);
      const branches = await all(env, `SELECT id,name FROM branches ORDER BY name`);
      const acts = await all(env, `SELECT DISTINCT action FROM audit_log ORDER BY action`);
      return json2({ ok: true, rows, total: total?.n || 0, limit: lim, offset: off, users, branches, actions: acts.map((r) => r.action) });
    }
    if (path === "/api/device-token" && req.method === "POST") {
      const platform = ["android", "windows"].includes(String(b.platform || "")) ? String(b.platform) : "android";
      const deviceId = String(b.device_id || "").trim().slice(0, 80);
      if (!deviceId) return err("\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062C\u0647\u0627\u0632 \u0646\u0627\u0642\u0635\u0629");
      const token = String(b.token || "").trim().slice(0, 4e3);
      await run(env, `INSERT INTO device_tokens(tenant_id,user_id,device_id,platform,token,active) VALUES(?,?,?,?,?,1) ON CONFLICT(tenant_id,device_id) DO UPDATE SET user_id=excluded.user_id,platform=excluded.platform,token=excluded.token,active=1,updated_at=CURRENT_TIMESTAMP`, +env.tenant_id || 1, user.id, deviceId, platform, token);
      return json2({ ok: true });
    }
    if (path === "/api/push/pending" && req.method === "GET") {
      const deviceId = String(url.searchParams.get("device_id") || "").trim().slice(0, 80);
      if (!deviceId) return err("device_id \u0645\u0637\u0644\u0648\u0628");
      const tid = +env.tenant_id || 1;
      const rows = await all(env, `SELECT id,type,ref_id,title,body,created_at FROM push_queue WHERE tenant_id=? AND device_id=? ORDER BY id LIMIT 10`, tid, deviceId).catch(() => []);
      if (rows.length) await run(env, `DELETE FROM push_queue WHERE tenant_id=? AND device_id=? AND id<=?`, tid, deviceId, rows[rows.length - 1].id).catch(() => null);
      return json2({ ok: true, items: rows.map((r) => ({ type: r.type, id: r.ref_id, title: r.title, body: r.body, at: r.created_at })) });
    }
    if (path === "/api/search") {
      const q = "%" + (url.searchParams.get("q") || "") + "%";
      return json2({
        ok: true,
        products: await all(env, `SELECT id,name,barcode,category,price_strip FROM products WHERE active=1 AND (name LIKE ? OR barcode LIKE ? OR active_ingredient LIKE ?) LIMIT 20`, q, q, q),
        customers: await all(env, `SELECT id,name,phone,balance FROM customers WHERE name LIKE ? OR phone LIKE ? LIMIT 10`, q, q),
        sales: await all(env, `SELECT id,code,total,status,created_at FROM sales WHERE code LIKE ? LIMIT 10`, q),
        orders: await all(env, `SELECT id,code,customer_name,phone,status,total FROM online_orders WHERE code LIKE ? OR phone LIKE ? OR customer_name LIKE ? LIMIT 10`, q, q, q),
        suppliers: await all(env, `SELECT id,name,phone,balance FROM suppliers WHERE name LIKE ? OR phone LIKE ? LIMIT 10`, q, q)
      });
    }
    if (path === "/api/barcodes/generate" && req.method === "POST") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const n = await ensureBarcodes(env);
      await audit(env, user, "generate_barcodes", "products", "", n);
      return json2({ ok: true, generated: n });
    }
    if (path === "/api/plans" && req.method === "GET") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      return json2({ ok: true, rows: await getPlans(rawEnv) });
    }
    if (path === "/api/tenants" && req.method === "GET") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      if (String(url.searchParams.get("view") || "") === "summary") {
        await purgeDueTenants(rawEnv).catch(() => {
        });
        const expD = Math.max(1, Math.min(365, +(url.searchParams.get("expiring") || 7) || 7));
        const todayS = todayStr();
        const soonLimit = addDays(todayS, expD);
        const rows0 = await all(rawEnv, `SELECT t.id,t.name,t.slug,t.plan,t.expires_at,t.status,t.delete_scheduled_at,t.disable_reason,
            (SELECT COUNT(*) FROM users u WHERE u.tenant_id=t.id AND u.active=1) users_n,
            (SELECT COUNT(*) FROM license_activations a WHERE a.status='active' AND a.install_id NOT LIKE 'tenant-%' AND a.tenant_id=t.id) devices_n,
            (SELECT u.email FROM users u WHERE u.tenant_id=t.id AND u.role='owner' ORDER BY u.id LIMIT 1) owner_email
            FROM tenants t ORDER BY t.id`).catch(() => []);
        const stats = { total: 0, active: 0, expired: 0, expiring_soon: 0, pending_activation: 0, disabled: 0 };
        const rows2 = [];
        for (const r of rows0) {
          const st = tenantState(r);
          const row = { id: r.id, name: r.name, slug: r.slug, plan: r.plan || "", expires_at: r.expires_at || "", effective_status: st.effective_status, days_left: st.days_left, users_n: +r.users_n || 0, devices_n: +r.devices_n || 0, owner_email: r.owner_email || "", pending_delete: !!st.pending_delete, delete_scheduled_at: r.delete_scheduled_at || null, disable_reason: r.disable_reason || "" };
          stats.total++;
          if (st.effective_status === "active" || st.effective_status === "grandfather") stats.active++;
          else if (st.effective_status === "expired" || st.effective_status === "trial_ended") stats.expired++;
          else if (st.effective_status === "pending_activation") stats.pending_activation++;
          else stats.disabled++;
          const soon = !!(row.expires_at && row.expires_at >= todayS && row.expires_at <= soonLimit);
          if (soon && (st.effective_status === "active" || st.effective_status === "grandfather")) stats.expiring_soon++;
          if (String(url.searchParams.get("expiring") || "") && !soon) continue;
          rows2.push(row);
        }
        return json2({ ok: true, rows: rows2, stats, expiring_within_days: expD });
      }
      await purgeDueTenants(rawEnv).catch(() => {
      });
      const rows = await all(rawEnv, `SELECT t.*,(SELECT COUNT(*) FROM users u WHERE u.tenant_id=t.id AND u.active=1) users_n,(SELECT COUNT(*) FROM branches br WHERE br.tenant_id=t.id AND br.active=1) branches_n,(SELECT COUNT(*) FROM products p WHERE p.tenant_id=t.id AND p.active=1) products_n,(SELECT l.id FROM licenses l WHERE l.license_uid=t.license_uid) license_id,(SELECT l.status FROM licenses l WHERE l.license_uid=t.license_uid) license_status,(SELECT l.price FROM licenses l WHERE l.license_uid=t.license_uid) license_price,(SELECT l.addon_amount FROM licenses l WHERE l.license_uid=t.license_uid) license_addons,(SELECT l.license_key FROM licenses l WHERE l.license_uid=t.license_uid) license_key,(SELECT u.email FROM users u WHERE u.tenant_id=t.id AND u.role='owner' ORDER BY u.id LIMIT 1) owner_email,(SELECT COUNT(*) FROM license_activations a WHERE a.status='active' AND a.install_id NOT LIKE 'tenant-%' AND (a.tenant_id=t.id OR (a.tenant_id IS NULL AND a.license_uid=t.license_uid))) devices_n FROM tenants t ORDER BY t.id`);
      for (const r of rows) {
        const st = tenantState(r);
        r.devices = await all(rawEnv, `SELECT install_id,device_name,user_email,first_seen_at,last_seen_at FROM license_activations WHERE status='active' AND install_id NOT LIKE 'tenant-%' AND (tenant_id=? OR (tenant_id IS NULL AND license_uid=?)) ORDER BY first_seen_at`, r.id, r.license_uid || "").catch(() => []);
        r.effective_status = st.effective_status;
        r.pending_delete = st.pending_delete;
        r.expired = st.expired;
        r.trial_ended = st.trial_ended;
        r.disabled = st.disabled;
        r.days_left = st.days_left;
        delete r.disabled_key;
      }
      return json2({ ok: true, rows });
    }
    if (path === "/api/tenants" && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const name = String(b.name || "").trim(), slug2 = String(b.slug || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "");
      if (!name) return err("\u0627\u0633\u0645 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0645\u0637\u0644\u0648\u0628");
      if (!slug2) return err("\u0627\u0644\u0631\u0627\u0628\u0637 \u0627\u0644\u0645\u062E\u062A\u0635\u0631 (slug) \u0645\u0637\u0644\u0648\u0628");
      if (!validEmail(b.owner_email) || (b.owner_password || "").length < 10) return err("\u0628\u0631\u064A\u062F \u0635\u062D\u064A\u062D \u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0648\u0643\u0644\u0645\u0629 \u0633\u0631 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 \u0645\u0637\u0644\u0648\u0628\u0627\u0646 \u0644\u062A\u0633\u062C\u064A\u0644 \u062F\u062E\u0648\u0644\u0647");
      if (await one(rawEnv, `SELECT id FROM tenants WHERE slug=?`, slug2)) return err("\u0627\u0644\u0631\u0627\u0628\u0637 \u0627\u0644\u0645\u062E\u062A\u0635\u0631 \u0645\u0633\u062A\u062E\u062F\u0645 \u0628\u0627\u0644\u0641\u0639\u0644");
      if (await one(rawEnv, `SELECT id FROM users WHERE email=?`, String(b.owner_email).trim().toLowerCase())) return err("\u0628\u0631\u064A\u062F \u0627\u0644\u0645\u0627\u0644\u0643 \u0645\u0633\u062C\u0644 \u0628\u0627\u0644\u0641\u0639\u0644");
      const uid = "LIC-" + crypto.randomUUID().slice(0, 8).toUpperCase();
      const planReq = String(b.plan || "").trim() || "trial";
      const pkC = await getPlan(rawEnv, planReq);
      const qC = pkC ? planQuote(pkC, b.addon_branches, b.addon_devices) : null;
      const maxDevices = pkC ? qC.max_devices : planReq === "free" ? 3 : b.max_devices !== void 0 && b.max_devices !== "" ? +b.max_devices : b.max_activations !== void 0 && b.max_activations !== "" ? +b.max_activations : 5;
      const payload = { v: 1, typ: "cloud", uid, client: name, place: String(b.place_name || ""), plan: pkC ? pkC.id : planReq, exp: pkC ? pkC.days > 0 ? addDays(todayStr(), pkC.days - 1) : "" : b.expires_at || planDefaultExp(planReq), max_branches: pkC ? qC.max_branches : planReq === "free" ? 1 : +b.max_branches || 0, max_users: pkC ? qC.max_users : planReq === "free" ? 5 : +b.max_users || 0, max_devices: maxDevices, features: [], iat: todayStr() };
      const key = await signLicense(rawEnv, payload);
      const tcode = await allocTenantCode(rawEnv, name, slug2);
      const bpref = await allocBarcodePrefixFor(rawEnv, tcode);
      const tr = await run(rawEnv, `INSERT INTO tenants(slug,name,status,plan,license_uid,expires_at,max_branches,max_users,activation_required,max_devices,code,barcode_prefix) VALUES(?,?,'active',?,?,?,?,?,1,?,?,?)`, slug2, name, payload.plan, uid, payload.exp, payload.max_branches, payload.max_users, maxDevices, tcode, bpref);
      const tid = tr.meta.last_row_id;
      await run(rawEnv, `INSERT INTO licenses(license_uid,client_name,place_name,plan,license_key,expires_at,max_branches,max_users,max_activations,features,notes,issued_by,tenant_id,license_type) VALUES(?,?,?,?,?,?,?,?,?,'',?,?,?,'cloud')`, uid, name, payload.place, payload.plan, key, payload.exp, payload.max_branches, payload.max_users, maxDevices, "tenant:" + slug2, user.id, tid);
      const br = await run(rawEnv, `INSERT INTO branches(tenant_id,name,address,code,active) VALUES(?,?,'','MAIN',1)`, tid, "\u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A");
      const ownerHash = await hashPw(b.owner_password);
      const ou = await run(rawEnv, `INSERT INTO users(tenant_id,name,email,password_hash,role,phone,branch_id) VALUES(?,?,?,?, 'owner',?,?)`, tid, String(b.owner_name || name), String(b.owner_email).trim().toLowerCase(), ownerHash, b.owner_phone || "", br.meta.last_row_id);
      try {
        await run(rawEnv, `UPDATE licenses SET owner_name=?,owner_email=?,owner_password_hash=? WHERE license_uid=?`, String(b.owner_name || name), String(b.owner_email).trim().toLowerCase(), ownerHash, uid);
      } catch {
      }
      if (qC) {
        try {
          await run(rawEnv, `UPDATE licenses SET price=?,addon_branches=?,addon_devices=?,addon_amount=?,plan_id=? WHERE license_uid=?`, qC.total, qC.branches, qC.devices, qC.addons, pkC.id, uid);
        } catch {
        }
      }
      await run(rawEnv, `INSERT OR IGNORE INTO user_branches(tenant_id,user_id,branch_id) VALUES(?,?,?)`, tid, ou.meta.last_row_id, br.meta.last_row_id);
      const defs = { pharmacy_name: name, phone: b.owner_phone || "", address: "", currency: "EGP", delivery_fee: "30", loyalty_earn_per: "10", loyalty_point_value: "0.5", store_tagline: "\u062F\u0648\u0627\u0643 \u064A\u0648\u0635\u0644\u0643 \u0644\u062D\u062F \u0627\u0644\u0628\u064A\u062A \u2014 \u062F\u0641\u0639 \u0639\u0646\u062F \u0627\u0644\u0627\u0633\u062A\u0644\u0627\u0645", receipt_footer: "\u0634\u0643\u0631\u064B\u0627 \u0644\u0632\u064A\u0627\u0631\u062A\u0643\u0645 \u2014 \u0628\u0627\u0644\u0634\u0641\u0627\u0621 \u0627\u0644\u0639\u0627\u062C\u0644" };
      for (const [k, v] of Object.entries(defs)) await run(rawEnv, `INSERT OR IGNORE INTO settings(tenant_id,key,value) VALUES(?,?,?)`, tid, k, v);
      const accts = DEFAULT_ACCOUNTS;
      ;
      for (const a of accts) await run(rawEnv, `INSERT OR IGNORE INTO accounts(tenant_id,code,name,type) VALUES(?,?,?,?)`, tid, ...a);
      await audit(tenantEnv(rawEnv, tid), user, "tenant_create", "tenants", tid, name + " " + slug2);
      await alertTenantEvent(rawEnv, { id: tid, name, slug: slug2 }, "\u{1F3E5} \u0627\u062A\u0639\u0645\u0644\u062A \u0635\u064A\u062F\u0644\u064A\u0629 \u062C\u062F\u064A\u062F\u0629 \xAB" + name + "\xBB (/?t=" + slug2 + ") \u0628\u062E\u0637\u0629 " + (payload.plan || "") + (payload.exp ? " \u0644\u062D\u062F " + payload.exp : "") + " \u2014 \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u062A\u0641\u0639\u064A\u0644 \u0623\u0648\u0644 \u062C\u0647\u0627\u0632 \u0628\u0627\u0644\u0645\u0641\u062A\u0627\u062D.").catch(() => {
      });
      return json2({ ok: true, storage_type: "cloud", code: tcode, barcode_prefix: bpref, app_android: "/app/android?t=" + slug2, app_windows: "/pharmacy-windows.zip", id: tid, slug: slug2, license_uid: uid, license_key: key, max_devices: maxDevices, activation_required: true, login_url: "/?t=" + slug2, owner_email: String(b.owner_email).trim().toLowerCase() });
    }
    if (path === "/api/admin/free-to-trial" && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const conv = await freeToTrial(env);
      return json2({ ok: true, converted: conv });
    }
    const tplan = path.match(/^\/api\/tenants\/(\d+)\/plan$/);
    if (tplan && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, +tplan[1]);
      if (!tr) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (+tplan[1] === 1) return err("\u062E\u0637\u0629 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 \u062B\u0627\u0628\u062A\u0629", 400);
      const pl = String(b.plan || "").trim();
      const pk = await getPlan(rawEnv, pl);
      if (!pk && !["trial", "standard", "pro", "lifetime"].includes(pl)) return err("\u062E\u0637\u0629 \u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641\u0629");
      if (pk) {
        const q = planQuote(pk, b.addon_branches, b.addon_devices);
        const expP = pk.days > 0 ? addDays(todayStr(), pk.days - 1) : "";
        await run(rawEnv, `UPDATE tenants SET plan=?,expires_at=?,max_branches=?,max_users=?,max_devices=?,status='active',disable_reason='',updated_at=CURRENT_TIMESTAMP WHERE id=?`, pk.id, expP, q.max_branches, q.max_users, q.max_devices, tr.id);
        try {
          const uidK = tr.license_uid || "LIC-" + crypto.randomUUID().slice(0, 8).toUpperCase();
          const newKey = await signLicense(rawEnv, { v: 1, typ: "cloud", uid: uidK, client: tr.name, place: "", plan: pk.id, exp: expP, max_branches: q.max_branches, max_users: q.max_users, max_devices: q.max_devices, features: [], iat: todayStr(), n: crypto.randomUUID().slice(0, 8) });
          await run(rawEnv, `UPDATE licenses SET plan=?,expires_at=?,max_branches=?,max_users=?,max_activations=?,license_key=?,price=?,addon_branches=?,addon_devices=?,addon_amount=?,plan_id=?,updated_at=CURRENT_TIMESTAMP WHERE tenant_id=? AND status='active'`, pk.id, expP, q.max_branches, q.max_users, q.max_devices, newKey, q.total, q.branches, q.devices, q.addons, pk.id, tr.id);
          await run(rawEnv, `UPDATE tenants SET license_uid=? WHERE id=?`, uidK, tr.id);
        } catch {
        }
        await bustTenant(rawEnv, tr.id);
        await audit(env, user, "tenant_plan_change", "tenants", tr.id, pk.id + " " + q.total + " EGP until " + (expP || "lifetime")).catch(() => {
        });
        await alertTenantEvent(rawEnv, { ...tr, plan: pk.id, expires_at: expP }, "\u{1F4CB} \u062A\u0645 \u062A\u062D\u062F\u064A\u062B \u0628\u0627\u0642\u0629 \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0625\u0644\u0649 " + pk.name_ar + (expP ? " \u0644\u062D\u062F " + expP : " (\u062F\u0627\u0626\u0645)") + " \u2014 \u0627\u0644\u0633\u0639\u0631 " + q.total + " \u062C.\u0645.");
        return json2({ ok: true, id: tr.id, plan: pk.id, plan_name: pk.name_ar, expires_at: expP, max_branches: q.max_branches, max_users: q.max_users, max_devices: q.max_devices, price: q.total, addons: q.addons });
      }
      const days = Math.max(0, +b.days || 0);
      const exp = pl === "lifetime" ? "" : days > 0 ? addDays(todayStr(), days - 1) : String(b.expires_at || "").trim() || planDefaultExp(pl);
      const mb = pl === "free" ? 1 : b.max_branches !== void 0 ? +b.max_branches : tr.max_branches;
      const mu = pl === "free" ? 5 : b.max_users !== void 0 ? +b.max_users : tr.max_users;
      const md = pl === "free" ? 3 : b.max_devices !== void 0 ? +b.max_devices : tr.max_devices;
      await run(rawEnv, `UPDATE tenants SET plan=?,expires_at=?,max_branches=?,max_users=?,max_devices=?,status='active',disable_reason='',updated_at=CURRENT_TIMESTAMP WHERE id=?`, pl, exp, mb, mu, md, tr.id);
      await audit(env, user, "tenant_plan_change", "tenants", tr.id, pl + " until " + (exp || "lifetime")).catch(() => {
      });
      await alertTenantEvent(rawEnv, { ...tr, plan: pl, expires_at: exp }, "\u{1F4CB} \u062A\u0645 \u062A\u062D\u062F\u064A\u062B \u062E\u0637\u0629 \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0625\u0644\u0649 " + pl + (exp ? " \u0644\u062D\u062F " + exp : " (\u062F\u0627\u0626\u0645)") + ".");
      return json2({ ok: true, id: tr.id, plan: pl, expires_at: exp, max_branches: mb, max_users: mu, max_devices: md });
    }
    if (path === "/api/admin/audit" && req.method === "GET") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const g = /* @__PURE__ */ __name((k) => url.searchParams.get(k), "g");
      const cond = [], pr = [];
      if (g("tenant_id") && +g("tenant_id") > 0) {
        cond.push("a.tenant_id=?");
        pr.push(+g("tenant_id"));
      }
      if (g("action")) {
        cond.push("a.action=?");
        pr.push(String(g("action")).trim());
      }
      if (g("from")) {
        cond.push("date(a.created_at)>=date(?)");
        pr.push(String(g("from")));
      }
      if (g("to")) {
        cond.push("date(a.created_at)<=date(?)");
        pr.push(String(g("to")));
      }
      const q = String(g("q") || "").trim();
      if (q) {
        cond.push("(a.details LIKE ? OR a.user_name LIKE ? OR a.action LIKE ? OR a.entity LIKE ?)");
        const like = "%" + q + "%";
        pr.push(like, like, like, like);
      }
      const lim = Math.min(500, Math.max(1, parseInt(g("limit") || "100", 10) || 100));
      const off = Math.max(0, parseInt(g("offset") || "0", 10) || 0);
      const where = cond.length ? " WHERE " + cond.join(" AND ") : "";
      const rows = await all(rawEnv, `SELECT a.id,a.tenant_id,a.user_id,a.user_name,a.branch_id,a.action,a.entity,a.entity_id,a.details,a.created_at,a.ip,
          (SELECT t.name FROM tenants t WHERE t.id=a.tenant_id) tenant_name,
          (SELECT t.slug FROM tenants t WHERE t.id=a.tenant_id) tenant_slug
          FROM audit_log a${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...pr, lim, off).catch(() => []);
      const tot = await one(rawEnv, `SELECT COUNT(*) n FROM audit_log a${where}`, ...pr).catch(() => null);
      return json2({ ok: true, rows, total: tot ? +tot.n : rows.length, limit: lim, offset: off });
    }
    if (path === "/api/admin/support" && req.method === "GET") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const g = /* @__PURE__ */ __name((k) => url.searchParams.get(k), "g");
      const cond = [], pr = [];
      if (g("tenant_id") && +g("tenant_id") > 0) {
        cond.push("c.tenant_id=?");
        pr.push(+g("tenant_id"));
      }
      if (g("status")) {
        cond.push("c.status=?");
        pr.push(String(g("status")).trim());
      }
      const q = String(g("q") || "").trim();
      if (q) {
        cond.push("(c.name LIKE ? OR c.phone LIKE ? OR c.message LIKE ? OR c.code LIKE ?)");
        const like = "%" + q + "%";
        pr.push(like, like, like, like);
      }
      const lim = Math.min(300, Math.max(1, parseInt(g("limit") || "100", 10) || 100));
      const off = Math.max(0, parseInt(g("offset") || "0", 10) || 0);
      const where = cond.length ? " WHERE " + cond.join(" AND ") : "";
      const rows = await all(rawEnv, `SELECT c.id,c.code,c.tenant_id,c.name,c.phone,c.type,c.message,c.status,c.reply,c.created_at,c.updated_at,
          (SELECT t.name FROM tenants t WHERE t.id=c.tenant_id) tenant_name,
          (SELECT t.slug FROM tenants t WHERE t.id=c.tenant_id) tenant_slug
          FROM complaints c${where} ORDER BY c.id DESC LIMIT ? OFFSET ?`, ...pr, lim, off).catch(() => []);
      const tot = await one(rawEnv, `SELECT COUNT(*) n FROM complaints c${where}`, ...pr).catch(() => null);
      const byStatus = await all(rawEnv, `SELECT status, COUNT(*) n FROM complaints GROUP BY status`).catch(() => []);
      return json2({ ok: true, rows, total: tot ? +tot.n : rows.length, limit: lim, offset: off, stats: Object.fromEntries(byStatus.map((r) => [r.status || "new", +r.n])) });
    }
    const asup = path.match(/^\/api\/admin\/support\/(\d+)$/);
    if (asup && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const cid = +asup[1];
      const row = await one(rawEnv, `SELECT * FROM complaints WHERE id=?`, cid);
      if (!row) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const status = b.status !== void 0 ? String(b.status || "").trim().slice(0, 40) : row.status || "";
      const reply = b.reply !== void 0 ? String(b.reply || "").slice(0, 4e3) : row.reply || "";
      if (b.status === void 0 && b.reply === void 0) return err("\u0645\u0641\u064A\u0634 \u0623\u064A \u062D\u0642\u0644 \u0644\u0644\u062A\u0639\u062F\u064A\u0644");
      await run(rawEnv, `UPDATE complaints SET status=?,reply=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, status, reply, cid);
      await audit(tenantEnv(rawEnv, row.tenant_id || 1), user, "support_reply", "complaints", cid, (row.code || "") + " \u2192 " + status).catch(() => {
      });
      const fresh = await one(rawEnv, `SELECT id,code,tenant_id,name,phone,type,message,status,reply,created_at,updated_at FROM complaints WHERE id=?`, cid);
      return json2({ ok: true, row: fresh });
    }
    const tone = path.match(/^\/api\/tenants\/(\d+)$/);
    if (tone && req.method === "GET") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const trow = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, +tone[1]);
      if (!trow) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const st = tenantState(trow);
      const devices = await all(rawEnv, `SELECT install_id,device_name,user_email,status,first_seen_at,last_seen_at FROM license_activations WHERE status='active' AND install_id NOT LIKE 'tenant-%' AND tenant_id=? ORDER BY first_seen_at`, trow.id).catch(() => []);
      const counts = await one(rawEnv, `SELECT (SELECT COUNT(*) FROM users u WHERE u.tenant_id=? AND u.active=1) users_n,(SELECT COUNT(*) FROM branches br WHERE br.tenant_id=? AND br.active=1) branches_n,(SELECT COUNT(*) FROM products p WHERE p.tenant_id=? AND p.active=1) products_n`, trow.id, trow.id, trow.id).catch(() => null);
      const lic = trow.license_uid ? await one(rawEnv, `SELECT id,status,price,addon_amount,plan,expires_at,license_key,max_activations FROM licenses WHERE license_uid=?`, trow.license_uid).catch(() => null) : null;
      const owner = await one(rawEnv, `SELECT id,name,email,phone FROM users WHERE tenant_id=? AND role='owner' ORDER BY id LIMIT 1`, trow.id).catch(() => null);
      return json2({ ok: true, tenant: {
        id: trow.id,
        name: trow.name,
        slug: trow.slug,
        code: trow.code || "",
        status: trow.status,
        plan: trow.plan || "",
        expires_at: trow.expires_at || "",
        effective_status: st.effective_status,
        days_left: st.days_left,
        expired: st.expired,
        trial_ended: st.trial_ended,
        disabled: st.disabled,
        pending_delete: !!st.pending_delete,
        pending_activation: !!st.pending_activation,
        delete_scheduled_at: trow.delete_scheduled_at || null,
        delete_reason: trow.delete_reason || "",
        disable_reason: trow.disable_reason || "",
        max_branches: trow.max_branches || 0,
        max_users: trow.max_users || 0,
        max_devices: trow.max_devices || 0,
        users_n: counts ? +counts.users_n : 0,
        branches_n: counts ? +counts.branches_n : 0,
        products_n: counts ? +counts.products_n : 0,
        devices_n: devices.length,
        devices,
        owner,
        owner_email: owner ? owner.email : "",
        license: lic ? { id: lic.id, status: lic.status, plan: lic.plan, price: lic.price || 0, addon_amount: lic.addon_amount || 0, expires_at: lic.expires_at || "", license_key: lic.license_key || "", max_activations: lic.max_activations || 0 } : null,
        created_at: trow.created_at || null
      } });
    }
    const tusers = path.match(/^\/api\/tenants\/(\d+)\/users(?:\/(\d+))?$/);
    if (tusers && ["GET", "POST", "PUT"].includes(req.method)) {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const tid = +tusers[1];
      if (tid === 1) return err("\u062D\u0633\u0627\u0628\u0627\u062A \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 \u062A\u064F\u062F\u0627\u0631 \u0645\u0646 \u0634\u0627\u0634\u0629 \u0627\u0644\u0641\u0631\u064A\u0642", 400);
      const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, tid);
      if (!tr) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (req.method === "GET") {
        const rows = await all(rawEnv, `SELECT u.id,u.name,u.email,u.role,u.phone,u.active,u.created_at,u.branch_id,u.job_title,(u.pin_hash<>'') has_pin,COALESCE(u.avatar,'') avatar,br.name branch_name FROM users u LEFT JOIN branches br ON br.id=u.branch_id AND br.tenant_id=u.tenant_id WHERE u.tenant_id=? ORDER BY u.id`, tid);
        return json2({ ok: true, rows, tenant: { id: tr.id, name: tr.name, slug: tr.slug, plan: tr.plan, status: tr.status } });
      }
      if (req.method === "POST") {
        const name = String(b.name || "").trim().slice(0, 120);
        const em = String(b.email || "").trim().toLowerCase();
        const pw = String(b.password || "");
        const role = ["cashier", "pharmacist", "manager", "owner"].includes(b.role) ? b.role : "cashier";
        if (name.length < 2) return err("\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u0637\u0644\u0648\u0628");
        if (!validEmail(em)) return err("\u0628\u0631\u064A\u062F \u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0635\u062D\u064A\u062D \u0645\u0637\u0644\u0648\u0628");
        if (pw.length < 10) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644");
        if (await one(rawEnv, `SELECT id FROM users WHERE email=?`, em)) return err("\u0627\u0644\u0628\u0631\u064A\u062F \u062F\u0647 \u0645\u0633\u062C\u0644 \u0628\u0627\u0644\u0641\u0639\u0644", 409);
        let branchId = +b.branch_id || 0;
        if (!branchId) {
          const mb = await one(rawEnv, `SELECT id FROM branches WHERE tenant_id=? AND active=1 ORDER BY id LIMIT 1`, tid);
          branchId = mb ? mb.id : null;
        }
        const r = await run(rawEnv, `INSERT INTO users(tenant_id,name,email,password_hash,role,phone,branch_id,active,is_super) VALUES(?,?,?,?,?,?,?,1,0)`, tid, name, em, await hashPw(pw), role, String(b.phone || "").slice(0, 40), branchId);
        await audit(tenantEnv(rawEnv, tid), null, "tenant_user_create", "users", r.meta.last_row_id, tr.name + " \xB7 " + em + " \xB7 " + role).catch(() => {
        });
        return json2({ ok: true, id: r.meta.last_row_id, tenant_id: tid, role });
      }
      const uid2 = +tusers[2];
      if (!uid2) return err("\u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u0637\u0644\u0648\u0628");
      const target = await one(rawEnv, `SELECT * FROM users WHERE id=? AND tenant_id=?`, uid2, tid);
      if (!target) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const owners = await one(rawEnv, `SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role='owner' AND active=1`, tid);
      const newRole = b.role !== void 0 && ["cashier", "pharmacist", "manager", "owner"].includes(b.role) ? b.role : null;
      const newActive = b.active === void 0 ? null : b.active ? 1 : 0;
      if (target.role === "owner" && (newRole && newRole !== "owner" || newActive === 0) && +owners.n <= 1) return err("\u0644\u0627\u0632\u0645 \u064A\u0641\u0636\u0644 \u0645\u0627\u0644\u0643 \u0648\u0627\u062D\u062F \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 \u0644\u0644\u0635\u064A\u062F\u0644\u064A\u0629", 400);
      const sets = [], vals = [];
      if (b.name !== void 0 && String(b.name).trim()) {
        sets.push("name=?");
        vals.push(String(b.name).trim().slice(0, 120));
      }
      if (b.phone !== void 0) {
        sets.push("phone=?");
        vals.push(String(b.phone || "").slice(0, 40));
      }
      if (newRole) {
        sets.push("role=?");
        vals.push(newRole);
      }
      if (newActive !== null) {
        sets.push("active=?");
        vals.push(newActive);
      }
      if (b.branch_id !== void 0 && +b.branch_id) {
        sets.push("branch_id=?");
        vals.push(+b.branch_id);
      }
      if (b.password) {
        if (String(b.password).length < 10) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644");
        sets.push("password_hash=?");
        vals.push(await hashPw(String(b.password)));
      }
      if (!sets.length) return err("\u0645\u0641\u064A\u0634 \u0623\u064A \u062D\u0642\u0644 \u0644\u0644\u062A\u0639\u062F\u064A\u0644");
      await run(rawEnv, `UPDATE users SET ${sets.join(",")} WHERE id=? AND tenant_id=?`, ...vals, uid2, tid);
      await audit(tenantEnv(rawEnv, tid), null, "tenant_user_update", "users", uid2, tr.name + " \xB7 " + String(target.email || "") + " \xB7 " + sets.map((x) => x.split("=")[0]).join(",")).catch(() => {
      });
      const fresh = await one(rawEnv, `SELECT id,name,email,role,phone,active,branch_id FROM users WHERE id=?`, uid2);
      return json2({ ok: true, user: fresh });
    }
    const tdevs = path.match(/^\/api\/tenants\/(\d+)\/devices$/);
    if (tdevs && req.method === "GET") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      const tid = +tdevs[1];
      const tr = await one(rawEnv, `SELECT id,name,slug FROM tenants WHERE id=?`, tid);
      if (!tr) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const rows = await all(rawEnv, `SELECT install_id,device_name,user_email,status,first_seen_at,last_seen_at FROM license_activations WHERE tenant_id=? ORDER BY (status='active') DESC, id`, tid).catch(() => []);
      return json2({ ok: true, rows, tenant: { id: tr.id, name: tr.name, slug: tr.slug } });
    }
    const tpurge = path.match(/^\/api\/tenants\/(\d+)\/purge$/);
    if (tpurge && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      if (+tpurge[1] === 1) return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 \u0644\u0627 \u062A\u064F\u062D\u0630\u0641");
      const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, tpurge[1]);
      if (!tr) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      const ownerPw = String(b.owner_password || b.password || b.admin_password || "").trim();
      if (!ownerPw) return err("\u0644\u0644\u062A\u0623\u0643\u064A\u062F \u0627\u0643\u062A\u0628 \u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u062d\u0633\u0627\u0628\u0643 (owner_password)", 403);
      let ownerOk = false;
      try {
        const me = await one(rawEnv, `SELECT password_hash FROM users WHERE id=?`, user.id);
        if (me && me.password_hash && await verifyPw(ownerPw, me.password_hash)) ownerOk = true;
      } catch (e) {
      }
      if (!ownerOk) {
        const ownerRows = await all(rawEnv, `SELECT password_hash FROM users WHERE tenant_id=? AND role='owner' AND active=1`, tr.id).catch(() => []);
        for (const ou of ownerRows) {
          if (ou && ou.password_hash && await verifyPw(ownerPw, ou.password_hash)) {
            ownerOk = true;
            break;
          }
        }
      }
      if (!ownerOk) return err("\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629 \u2014 \u0644\u0645 \u064A\u062A\u0645 \u062D\u0630\u0641 \u0623\u064A \u0634\u064A\u0621", 401);
      const reason = String(b.reason || "").trim().slice(0, 300);
      const uids = /* @__PURE__ */ new Set();
      if (tr.license_uid) uids.add(tr.license_uid);
      try {
        for (const l of await all(rawEnv, `SELECT license_uid FROM licenses WHERE tenant_id=? OR lower(client_name)=lower(?)`, tr.id, tr.name)) uids.add(l.license_uid);
      } catch {
      }
      for (const uid of uids) {
        await run(rawEnv, `INSERT INTO revoked_licenses(license_uid,tenant_id,client_name,reason) VALUES(?,?,?,?) ON CONFLICT(license_uid) DO UPDATE SET tenant_id=excluded.tenant_id,client_name=excluded.client_name,reason=excluded.reason,revoked_at=CURRENT_TIMESTAMP`, uid, tr.id, tr.name, reason).catch(() => {
        });
      }
      {
        const uidList = [...uids];
        if (uidList.length) {
          const ph = uidList.map(() => "?").join(",");
          try {
            await run(rawEnv, `UPDATE licenses SET status='revoked',updated_at=CURRENT_TIMESTAMP WHERE tenant_id=? OR license_uid IN(${ph})`, tr.id, ...uidList);
          } catch {
          }
          try {
            await run(rawEnv, `UPDATE license_activations SET status='revoked' WHERE tenant_id=? OR license_uid IN(${ph})`, tr.id, ...uidList);
          } catch {
          }
        }
      }
      try {
        await run(rawEnv, `DELETE FROM sessions WHERE user_id IN(SELECT id FROM users WHERE tenant_id=?)`, tr.id);
      } catch {
      }
      await purgeTenant(rawEnv, tr);
      await audit(tenantEnv(rawEnv, 1), user, "tenant_delete_now", "tenants", tr.id, tr.name + " " + tr.slug + (reason ? " \u2014 " + reason : "") + " | revoked: " + [...uids].join(","));
      alertTenantEvent(rawEnv, tr, "\u{1F5D1}\uFE0F \u0627\u062A\u062D\u0630\u0641\u062A \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB \u0646\u0647\u0627\u0626\u064A\u064B\u0627 \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u0648\u0627\u062A\u0644\u063A\u0649 \u062A\u0631\u062E\u064A\u0635\u0647\u0627.").catch(() => {
      });
      return json2({ ok: true, deleted: true, tenant_id: tr.id, name: tr.name, slug: tr.slug, revoked: [...uids] });
    }
    const tnm = path.match(/^\/api\/tenants\/(\d+)\/(suspend|activate|disable|enable)$/);
    if (tnm && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      if (+tnm[1] === 1) return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 \u0644\u0627 \u062A\u064F\u0648\u0642\u0641 \u0648\u0644\u0627 \u062A\u064F\u0639\u0637\u0651\u0644");
      const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, tnm[1]);
      if (!tr) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (tnm[2] === "suspend" || tnm[2] === "disable") {
        const reason = String(b.reason || "").trim().slice(0, 300);
        const lic = tr.license_uid ? await one(rawEnv, `SELECT license_key FROM licenses WHERE license_uid=?`, tr.license_uid).catch(() => null) : null;
        await run(rawEnv, `UPDATE tenants SET status='suspended',disable_reason=?,disabled_at=CURRENT_TIMESTAMP,disabled_key=? WHERE id=?`, reason, lic?.license_key || "", tr.id);
        await audit(env, user, "tenant_disable", "tenants", tr.id, tr.name + (reason ? " \u2014 " + reason : ""));
        await alertTenantEvent(rawEnv, tr, "\u26D4 \u0627\u062A\u0639\u0637\u0651\u0644\u062A \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643" + (reason ? " \u2014 \u0627\u0644\u0633\u0628\u0628: " + reason : "") + ". \u0627\u0644\u062F\u062E\u0648\u0644 \u0645\u0645\u0646\u0648\u0639 \u0648\u0628\u064A\u0627\u0646\u0627\u062A\u0647\u0627 \u0645\u062D\u0641\u0648\u0638\u0629.").catch(() => {
        });
        return json2({ ok: true, status: "suspended", effective_status: "disabled", disable_reason: reason });
      }
      if (tr.status === "pending_delete") return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0645\u062C\u062F\u0648\u0644\u0629 \u0644\u0644\u062D\u0630\u0641 \u2014 \u0627\u0633\u062A\u062E\u062F\u0645 \u0625\u0644\u063A\u0627\u0621 \u0627\u0644\u062D\u0630\u0641 \u0627\u0644\u0623\u0648\u0644");
      await run(rawEnv, `UPDATE tenants SET status='active',disable_reason='',disabled_at=NULL,disabled_key='' WHERE id=?`, tr.id);
      await audit(env, user, "tenant_enable", "tenants", tr.id, tr.name);
      await alertTenantEvent(rawEnv, tr, "\u2705 \u0627\u062A\u0641\u0639\u0651\u0644\u062A \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u062A\u0627\u0646\u064A \u0645\u0646 \u0627\u0644\u0645\u0627\u0644\u0643 \u0648\u0628\u0642\u062A \u0634\u063A\u0627\u0644\u0629.").catch(() => {
      });
      const fresh = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, tr.id);
      return json2({ ok: true, status: "active", effective_status: tenantState(fresh).effective_status });
    }
    const tdel = path.match(/^\/api\/tenants\/(\d+)\/(delete|cancel-delete)$/);
    if (tdel && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      if (+tdel[1] === 1) return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 \u0644\u0627 \u062A\u064F\u062D\u0630\u0641");
      const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, tdel[1]);
      if (!tr) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (tdel[2] === "cancel-delete") {
        if (tr.status !== "pending_delete") return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0645\u0634 \u0645\u062C\u062F\u0648\u0644\u0629 \u0644\u0644\u062D\u0630\u0641");
        const prev = ["active", "suspended"].includes(tr.delete_prev_status) ? tr.delete_prev_status : "active";
        await run(rawEnv, `UPDATE tenants SET status=?,delete_requested_at=NULL,delete_scheduled_at=NULL,delete_reason='',delete_prev_status='' WHERE id=?`, prev, tr.id);
        await audit(env, user, "tenant_delete_cancel", "tenants", tr.id, tr.name);
        await alertTenantEvent(rawEnv, tr, "\u21A9\uFE0F \u0627\u062A\u0644\u063A\u0649 \u062D\u0630\u0641 \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u0648\u0631\u062C\u0639\u062A \u0632\u064A \u0645\u0627 \u0643\u0627\u0646\u062A.").catch(() => {
        });
        return json2({ ok: true, status: prev, effective_status: tenantState({ ...tr, status: prev }).effective_status });
      }
      if (tr.status === "pending_delete") return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0645\u062C\u062F\u0648\u0644\u0629 \u0644\u0644\u062D\u0630\u0641 \u0628\u0627\u0644\u0641\u0639\u0644 \u0641\u064A " + (tr.delete_scheduled_at || ""));
      if (String(b.confirm || "").trim() !== tr.slug) return err("\u0627\u0643\u062A\u0628 \u0631\u0627\u0628\u0637 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0645\u062E\u062A\u0635\u0631 (" + tr.slug + ") \u0644\u0644\u062A\u0623\u0643\u064A\u062F");
      const now = /* @__PURE__ */ new Date(), due = new Date(now.getTime() + 24 * 36e5);
      await run(rawEnv, `UPDATE tenants SET status='pending_delete',delete_prev_status=?,delete_requested_at=?,delete_scheduled_at=?,delete_reason=? WHERE id=?`, tr.status, now.toISOString(), due.toISOString(), String(b.reason || "").trim().slice(0, 300), tr.id);
      try {
        await run(rawEnv, `DELETE FROM sessions WHERE user_id IN(SELECT id FROM users WHERE tenant_id=?)`, tr.id);
      } catch {
      }
      await audit(env, user, "tenant_delete_schedule", "tenants", tr.id, tr.name + " due " + due.toISOString());
      await alertTenantEvent(rawEnv, tr, "\u26A0\uFE0F \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + tr.name + "\xBB (/?t=" + tr.slug + ") \u0627\u062A\u062C\u062F\u0648\u0644\u062A \u0644\u0644\u062D\u0630\u0641 \u0627\u0644\u0646\u0647\u0627\u0626\u064A \u0641\u064A " + due.toISOString() + " UTC \u2014 \u0627\u0644\u062F\u062E\u0648\u0644 \u0645\u0645\u0646\u0648\u0639 \u0641\u0648\u0631\u064B\u0627\u060C \u0648\u0627\u0644\u0639\u0645\u064A\u0644 \u064A\u0642\u062F\u0631 \u064A\u0646\u0632\u0651\u0644 \u0646\u0633\u062E\u062A\u0647 \u0648\u0645\u0644\u0641\u0627\u062A\u0647 \u0645\u0646 \u0634\u0627\u0634\u0629 \u0627\u0644\u062A\u062D\u0630\u064A\u0631 \u062E\u0644\u0627\u0644 24 \u0633\u0627\u0639\u0629 \u0642\u0628\u0644 \u062D\u0630\u0641 \u0627\u0644\u0631\u0627\u0628\u0637 \u0648\u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0646\u0647\u0627\u0626\u064A\u064B\u0627." + (b.reason ? " \u0627\u0644\u0633\u0628\u0628: " + String(b.reason).slice(0, 200) : "")).catch(() => {
      });
      return json2({ ok: true, status: "pending_delete", effective_status: "pending_delete", delete_scheduled_at: due.toISOString() });
    }
    const trn = path.match(/^\/api\/tenants\/(\d+)\/renew$/);
    if (trn && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      if (+trn[1] === 1) return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 \u0628\u062A\u0631\u062E\u064A\u0635 \u0645\u0627\u0644\u0643 \u062F\u0627\u0626\u0645 \u0648\u0644\u0627 \u062A\u062D\u062A\u0627\u062C \u062A\u062C\u062F\u064A\u062F");
      const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, trn[1]);
      if (!tr) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (tr.status === "pending_delete") return err("\u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0645\u062C\u062F\u0648\u0644\u0629 \u0644\u0644\u062D\u0630\u0641 \u2014 \u0623\u0644\u063A\u0650 \u0627\u0644\u062D\u0630\u0641 \u0627\u0644\u0623\u0648\u0644 \u0642\u0628\u0644 \u0627\u0644\u062A\u062C\u062F\u064A\u062F");
      const r = await issueTenantRenewal(rawEnv, env, user, tr, b);
      if (r.error) return err(r.error);
      const fresh = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, tr.id);
      const st = tenantState(fresh);
      return json2({ ok: true, ...r, tenant: { id: fresh.id, name: fresh.name, slug: fresh.slug, plan: fresh.plan, expires_at: fresh.expires_at || "", effective_status: st.effective_status } });
    }
    const tdv = path.match(/^\/api\/tenants\/(\d+)\/devices\/(.+)\/revoke$/);
    if (tdv && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637", 403);
      await run(rawEnv, `UPDATE license_activations SET status='revoked' WHERE tenant_id=? AND install_id=?`, tdv[1], decodeURIComponent(tdv[2]));
      await audit(env, user, "device_revoke", "tenants", tdv[1], decodeURIComponent(tdv[2]));
      return json2({ ok: true });
    }
    if (path === "/api/licenses" && req.method === "GET") {
      if (!user.is_super) return err("\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u062A\u0631\u0627\u062E\u064A\u0635 \u0644\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      await migrateLicenseTypes(rawEnv).catch(() => {
      });
      const rows = await all(rawEnv, `SELECT l.*,t.name tenant_name,t.slug tenant_slug,t.plan tenant_plan,t.expires_at tenant_expires_at,t.status tenant_status,(SELECT COUNT(*) FROM license_activations a WHERE a.license_uid=l.license_uid AND a.status='active') activations,(SELECT MAX(last_seen_at) FROM license_activations a WHERE a.license_uid=l.license_uid) last_seen FROM licenses l LEFT JOIN tenants t ON t.id=l.tenant_id ORDER BY l.id DESC`);
      for (const r of rows) {
        delete r.owner_password_hash;
        const exp = r.tenant_id > 1 ? r.tenant_expires_at || "" : r.expires_at;
        const plan = r.tenant_id > 1 ? r.tenant_plan || r.plan : r.plan;
        r.effective_status = r.license_uid === "OWNER-GRANDFATHER" ? "grandfather" : exp && exp < todayStr() ? plan === "trial" ? "trial_ended" : "expired" : r.status;
        r.days_left = exp ? Math.ceil((new Date(exp) - new Date(todayStr())) / 864e5) : null;
        r.pending_key = !!(r.tenant_id > 1 && r.status === "active" && r.expires_at && r.expires_at >= todayStr() && (r.tenant_expires_at || "") < r.expires_at);
      }
      const tenants = await all(rawEnv, `SELECT id,name,slug,plan,expires_at,status FROM tenants WHERE id>1 ORDER BY id`).catch(() => []);
      return json2({ ok: true, rows, tenants, installation: licenseState(await installationRow(env)) });
    }
    if (path === "/api/licenses" && req.method === "POST") {
      if (!user.is_super) return err("\u0625\u0635\u062F\u0627\u0631 \u0627\u0644\u062A\u0631\u0627\u062E\u064A\u0635 \u0644\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      if (!String(b.client_name || "").trim()) return err("\u0627\u0633\u0645 \u0627\u0644\u0639\u0645\u064A\u0644/\u0627\u0644\u0645\u0643\u0627\u0646 \u0645\u0637\u0644\u0648\u0628");
      const licTyp = String(b.license_type || "local").toLowerCase() === "cloud" ? "cloud" : "local";
      if (licTyp === "cloud") return err("\u062A\u0631\u062E\u064A\u0635 \u0627\u0644\u0633\u062D\u0627\u0628\u064A \u0628\u064A\u062A\u0635\u062F\u0631 \u0645\u0631\u0628\u0648\u0637\u064B\u0627 \u0628\u0635\u064A\u062F\u0644\u064A\u0629 \u0633\u062D\u0627\u0628\u064A\u0629 \u2014 \u0627\u062E\u062A\u0631 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0645\u0646 \u0642\u0633\u0645 \xAB\u062A\u0631\u0627\u062E\u064A\u0635 \u0627\u0644\u0633\u062D\u0627\u0628\u064A\xBB \u0623\u0648 \u0623\u0646\u0634\u0626\u0647\u0627 \u0645\u0646 \u062A\u0628\u0648\u064A\u0628 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0627\u062A");
      const ownerEmail = String(b.owner_email || "").trim().toLowerCase(), ownerName = String(b.owner_name || b.client_name).trim();
      if (!validEmail(ownerEmail) || (b.owner_password || "").length < 10) return err("\u062A\u0633\u062C\u064A\u0644 \u0645\u0627\u0644\u0643 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u0645\u062D\u0644\u064A\u0629 \u0645\u0637\u0644\u0648\u0628: \u0628\u0631\u064A\u062F \u0635\u062D\u064A\u062D \u0648\u0643\u0644\u0645\u0629 \u0633\u0631 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 \u2014 \u0647\u064A \u062F\u064A \u0628\u064A\u0627\u0646\u0627\u062A \u062F\u062E\u0648\u0644\u0647 \u0623\u0648\u0644 \u0645\u0631\u0629 \u0641\u064A \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0645\u0633\u062A\u0642\u0644");
      const ownerHash = await hashPw(b.owner_password);
      const uid = "LIC-" + crypto.randomUUID().slice(0, 8).toUpperCase();
      const payload = { v: 1, typ: "local", uid, client: String(b.client_name).trim(), place: String(b.place_name || "").trim(), plan: b.plan || "standard", exp: b.expires_at || planDefaultExp(b.plan || "standard"), max_branches: +b.max_branches || 0, max_users: +b.max_users || 0, max_devices: +b.max_activations || 1, features: String(b.features || "").split(",").map((x) => x.trim()).filter(Boolean), iat: todayStr(), owner_name: ownerName, owner_email: ownerEmail, owner_pw_hash: ownerHash };
      const key = await signLicense(env, payload);
      const r = await run(env, `INSERT INTO licenses(license_uid,client_name,place_name,plan,license_key,expires_at,max_branches,max_users,max_activations,features,notes,issued_by,license_type,owner_name,owner_email,owner_password_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'local',?,?,?)`, uid, payload.client, payload.place, payload.plan, key, payload.exp, payload.max_branches, payload.max_users, +b.max_activations || 1, payload.features.join(","), b.notes || "", user.id, ownerName, ownerEmail, ownerHash);
      await audit(env, user, "license_issue_local", "licenses", r.meta.last_row_id, payload.client + " " + uid + " owner=" + ownerEmail);
      return json2({ ok: true, id: r.meta.last_row_id, license_uid: uid, license_key: key, license_type: "local", owner_email: ownerEmail });
    }
    const lcm = path.match(/^\/api\/licenses\/(\d+)\/(activate|deactivate|revoke|renew)$/);
    if (lcm && req.method === "POST") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      const licRow = await one(rawEnv, `SELECT * FROM licenses WHERE id=?`, lcm[1]);
      if (!licRow) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      if (licRow.license_uid === "OWNER-GRANDFATHER") return err("\u062A\u0631\u062E\u064A\u0635 \u0627\u0644\u0645\u0627\u0644\u0643 \u0627\u0644\u062F\u0627\u0626\u0645 \u0644\u0627 \u064A\u064F\u0639\u0637\u0651\u0644 \u0648\u0644\u0627 \u064A\u064F\u0644\u063A\u0649");
      if (lcm[2] === "renew") {
        if (licRow.tenant_id && licRow.tenant_id > 1) {
          const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, licRow.tenant_id);
          if (tr) {
            const r = await issueTenantRenewal(rawEnv, env, user, tr, b);
            if (r.error) return err(r.error);
            return json2({ ok: true, ...r });
          }
        }
        let exp = b.expires_at !== void 0 ? String(b.expires_at || "") : licRow.expires_at || "";
        if (+b.extend_days > 0) {
          exp = licRow.expires_at && licRow.expires_at >= todayStr() ? addDays(licRow.expires_at, +b.extend_days) : addDays(todayStr(), +b.extend_days - 1);
        }
        if (exp && exp < todayStr()) return err("\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0627\u0646\u062A\u0647\u0627\u0621 \u0627\u0644\u062C\u062F\u064A\u062F \u0641\u064A \u0627\u0644\u0645\u0627\u0636\u064A");
        const plan = String(b.plan || licRow.plan), maxB = b.max_branches !== void 0 && b.max_branches !== "" ? +b.max_branches : licRow.max_branches, maxU = b.max_users !== void 0 && b.max_users !== "" ? +b.max_users : licRow.max_users;
        let ownerName = licRow.owner_name || licRow.client_name, ownerEmail = String(licRow.owner_email || "").trim().toLowerCase(), ownerHash = licRow.owner_password_hash || "";
        if (b.owner_email || b.owner_password) {
          ownerEmail = String(b.owner_email || "").trim().toLowerCase();
          if (!validEmail(ownerEmail) || (b.owner_password || "").length < 10) return err("\u0644\u062A\u062C\u062F\u064A\u062F/\u062A\u062D\u062F\u064A\u062B \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0627\u0644\u0643 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629: \u0628\u0631\u064A\u062F \u0635\u062D\u064A\u062D \u0648\u0643\u0644\u0645\u0629 \u0633\u0631 10 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 \u0645\u0637\u0644\u0648\u0628\u0627\u0646");
          ownerName = String(b.owner_name || ownerName);
          ownerHash = await hashPw(b.owner_password);
        }
        if (licenseTypeOf(null, licRow) === "local" && (!validEmail(ownerEmail) || !ownerHash)) return err("\u0627\u0644\u062A\u0631\u062E\u064A\u0635 \u0627\u0644\u0645\u062D\u0644\u064A \u062F\u0647 \u0645\u0634 \u0645\u0633\u062C\u0644 \u0639\u0644\u064A\u0647 \u0645\u0627\u0644\u0643 \u2014 \u0623\u062F\u062E\u0644 \u0628\u0631\u064A\u062F \u0648\u0643\u0644\u0645\u0629 \u0633\u0631 \u0645\u0627\u0644\u0643 \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0641\u064A \u0627\u0644\u062A\u062C\u062F\u064A\u062F \u0639\u0634\u0627\u0646 \u064A\u0642\u062F\u0631 \u064A\u0633\u062C\u0644 \u062F\u062E\u0648\u0644\u0647 \u0641\u064A \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0645\u0633\u062A\u0642\u0644");
        const payload = { v: 1, typ: licenseTypeOf(null, licRow), uid: licRow.license_uid, client: licRow.client_name, place: licRow.place_name, plan, exp, max_branches: maxB, max_users: maxU, max_devices: licRow.max_activations || 1, features: String(licRow.features || "").split(",").filter(Boolean), iat: todayStr(), n: crypto.randomUUID().slice(0, 8), owner_name: ownerName, owner_email: ownerEmail, owner_pw_hash: ownerHash };
        const key = await signLicense(rawEnv, payload);
        await run(rawEnv, `UPDATE licenses SET license_key=?,plan=?,expires_at=?,max_branches=?,max_users=?,license_type=?,owner_name=?,owner_email=?,owner_password_hash=?,status='active',updated_at=CURRENT_TIMESTAMP WHERE id=?`, key, plan, exp, maxB, maxU, payload.typ, ownerName, ownerEmail, ownerHash, lcm[1]);
        await audit(env, user, "license_renew", "licenses", lcm[1], plan + " " + exp);
        return json2({ ok: true, license_key: key, license_type: payload.typ, expires_at: exp, plan, max_branches: maxB, max_users: maxU });
      }
      const status = lcm[2] === "activate" ? "active" : lcm[2] === "revoke" ? "revoked" : "disabled";
      await run(rawEnv, `UPDATE licenses SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, status, lcm[1]);
      if (licRow.tenant_id && licRow.tenant_id > 1) {
        if (status === "active") {
          const tr = await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, licRow.tenant_id);
          if (tr && !(tr.expires_at && tr.expires_at < todayStr())) await run(rawEnv, `UPDATE tenants SET status='active',disable_reason='',disabled_at=NULL,disabled_key='' WHERE id=?`, tr.id);
        } else {
          const lic2 = await one(rawEnv, `SELECT license_key FROM licenses WHERE id=?`, lcm[1]).catch(() => null);
          await run(rawEnv, `UPDATE tenants SET status='suspended',disable_reason=?,disabled_at=CURRENT_TIMESTAMP,disabled_key=? WHERE id=?`, String(b.reason || (status === "revoked" ? "\u062A\u0645 \u0625\u0644\u063A\u0627\u0621 \u0627\u0644\u062A\u0631\u062E\u064A\u0635" : "\u062A\u0645 \u062A\u0639\u0637\u064A\u0644 \u0627\u0644\u062A\u0631\u062E\u064A\u0635")).slice(0, 300), lic2?.license_key || "", licRow.tenant_id);
        }
      }
      await audit(env, user, "license_" + lcm[2], "licenses", lcm[1], licRow.client_name);
      {
        const tr2 = licRow.tenant_id > 1 ? await one(rawEnv, `SELECT * FROM tenants WHERE id=?`, licRow.tenant_id).catch(() => null) : null;
        const lbl = status === "active" ? "\u2705 \u0627\u062A\u0641\u0639\u0651\u0644 \u062A\u0631\u062E\u064A\u0635" : status === "revoked" ? "\u{1F534} \u0627\u062A\u0644\u063A\u0649 \u062A\u0631\u062E\u064A\u0635" : "\u26D4 \u0627\u062A\u0639\u0637\u0651\u0644 \u062A\u0631\u062E\u064A\u0635";
        await alertTenantEvent(rawEnv, tr2 || { id: 1, name: licRow.client_name }, lbl + " \u0635\u064A\u062F\u0644\u064A\u0629 \xAB" + (tr2?.name || licRow.client_name) + "\xBB" + (tr2 ? " (/?t=" + tr2.slug + ")" : "") + (b.reason ? " \u2014 \u0627\u0644\u0633\u0628\u0628: " + String(b.reason).slice(0, 200) : "") + ".").catch(() => {
        });
      }
      return json2({ ok: true, status });
    }
    if (path === "/api/license/activations") {
      if (!user.is_super) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0641\u0642\u0637", 403);
      return json2({ ok: true, rows: await all(rawEnv, `SELECT a.*,l.client_name,l.status license_status,t.name tenant_name FROM license_activations a LEFT JOIN licenses l ON l.license_uid=a.license_uid LEFT JOIN tenants t ON t.id=a.tenant_id ORDER BY a.last_seen_at DESC LIMIT 200`) });
    }
    if (path === "/api/backups" && req.method === "GET") {
      // (بند ٣ v1.3.4) المدير بياخد نسخة احتياطية زي المالك.
      if (!["owner", "manager"].includes(user.role)) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0648\u0627\u0644\u0645\u062f\u064a\u0631 \u0641\u0642\u0637", 403);
      return json2({ ok: true, rows: await all(env, `SELECT id,label,kind,period,size,created_at FROM backups ORDER BY id DESC LIMIT 60`) });
    }
    if (path === "/api/backups" && req.method === "POST") {
      if (!["owner", "manager"].includes(user.role)) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0648\u0627\u0644\u0645\u062f\u064a\u0631 \u0641\u0642\u0637", 403);
      const bk = await makeBackup(env, user, b.kind === "daily" ? "daily" : "manual");
      await audit(env, user, "backup_create", "backup", bk.id, bk.period);
      return json2({ ok: true, ...bk });
    }
    const bkm = path.match(/^\/api\/backups\/(\d+)\/download$/);
    if (bkm) {
      // (بند ٣ v1.3.6) المدير بياخد نسخة معينة زي المالك — الكاشير لسه ممنوع.
      if (!["owner", "manager"].includes(user.role)) return err("\u0644\u0644\u0645\u0627\u0644\u0643 \u0648\u0627\u0644\u0645\u062f\u064a\u0631 \u0641\u0642\u0637", 403);
      const bk = await one(env, `SELECT * FROM backups WHERE id=?`, bkm[1]);
      if (!bk) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      await audit(env, user, "backup_download", "backup", bk.id, bk.period);
      return new Response(bk.data, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename=pharmacy-backup-${bk.period}-${bk.id}.json` } });
    }
    const brm = path.match(/^\/api\/backups\/(\d+)\/restore$/);
    if (brm && req.method === "POST") {
      // (بند ٣ v1.3.6) الاسترجاع للمدير زي المالك (قاعدة: المدير زي المالك في فرعه).
      if (!["owner", "manager"].includes(user.role)) return err("\u0627\u0644\u0627\u0633\u062A\u0631\u062C\u0627\u0639 \u0644\u0644\u0645\u0627\u0644\u0643 \u0648\u0627\u0644\u0645\u062f\u064a\u0631 \u0641\u0642\u0637", 403);
      if (b.confirm !== "RESTORE") return err("\u0627\u0643\u062A\u0628 RESTORE \u0644\u0644\u062A\u0623\u0643\u064A\u062F \u2014 \u0627\u0644\u0627\u0633\u062A\u0631\u062C\u0627\u0639 \u064A\u0633\u062A\u0628\u062F\u0644 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0635\u064A\u062F\u0644\u064A\u0629 \u0627\u0644\u062D\u0627\u0644\u064A\u0629");
      const bk = await one(env, `SELECT * FROM backups WHERE id=?`, brm[1]);
      if (!bk) return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
      let data;
      try {
        data = JSON.parse(bk.data);
      } catch {
        return err("\u0645\u0644\u0641 \u0627\u0644\u0646\u0633\u062E\u0629 \u062A\u0627\u0644\u0641");
      }
      if (data.tenant_id && +data.tenant_id !== +(env.tenant_id || 1)) return err("\u0627\u0644\u0646\u0633\u062E\u0629 \u062A\u062E\u0635 \u0635\u064A\u062F\u0644\u064A\u0629 \u0623\u062E\u0631\u0649", 403);
      await makeBackup(env, user, "manual");
      // (بند ٧ v1.3.7) الحذف بالترتيب كان بيفشل على جداول ليها مفاتيح أجنبية
      // (products قبل sale_items) و`catch` كان بيبلع الفشل — فالصفوف الجديدة
      // تفضل. بنوقف فحص المفاتيح الأجنبية طول الاسترجاع.
      try { await run(env, 'PRAGMA foreign_keys=OFF'); } catch {}
      const keepSecrets = (await all(env, `SELECT key,value FROM settings`).catch(() => [])).filter((r) => SETTINGS_SECRET.has(r.key) && r.value);
      // (بند ٧ v1.3.7) النسخة بتشيل password_hash وpin_hash، والجدول بيرفض
      // NULL — فإدخال المستخدمين كان بيفشل والاسترجاع بيسيب النظام بلا
      // مستخدمين (محدش يقدر يدخل). بنحفظ الهاشات الحالية ونرجّعها بالإيميل.
      const keepHashes = await all(env, `SELECT email,password_hash,pin_hash FROM users`).catch(() => []);
      // (بند ٣ v1.4.0) نفس مجموعة النسخة بالحرف، فمفيش جدول بيفضل ورا.
      const order = BACKUP_TABLES;
      let restored = 0;
      for (const t of order) {
        // (بند ٧ v1.3.7) الجدول اللي مش في النسخة كان بيتخطّى بالكامل، فالصفوف
        // اللي اتعملت بعد النسخة بتفضل — الاسترجاع ما كانش بيرجّع للحالة
        // المطلوبة. النسخة اللي مفيهاش الجدول معناها إنه كان فاضي وقتها.
        const rows = Array.isArray(data.tables?.[t]) ? data.tables[t] : [];
        try {
          await run(env, `DELETE FROM ${t}`);
        } catch {
          continue;
        }
        for (const row of rows) {
          const cols = Object.keys(row).filter((c) => c !== "tenant_id" && c !== "password_hash" && c !== "pin_hash");
          if (t === "users") { cols.push("password_hash", "pin_hash"); }
          if (!cols.length) continue;
          try {
            await run(env, `INSERT OR REPLACE INTO ${t}(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`,
              ...cols.map((c) => (c === "password_hash" || c === "pin_hash") ? "" : row[c]));
            restored++;
          } catch {
          }
        }
      }
      for (const r of keepSecrets) await saveSetting(env, r.key, r.value).catch(() => {
      });
      // الهاشات: نفس الإيميل = نفس الباسورد القديم؛ مستخدم جديد من النسخة
      // بياخد هاش فاضي ('' مش NULL) ويلزمه المالك يظبطله باسورد.
      for (const h of keepHashes) {
        const email = String(h.email || '').trim().toLowerCase();
        if (!email) continue;
        await run(env, `UPDATE users SET password_hash=COALESCE(NULLIF(password_hash,''),?), pin_hash=COALESCE(NULLIF(pin_hash,''),?) WHERE lower(email)=?`,
          String(h.password_hash || ''), String(h.pin_hash || ''), email).catch(() => {});
      }
      await run(env, `UPDATE users SET password_hash='' WHERE password_hash IS NULL`).catch(() => {});
      await run(env, `UPDATE users SET pin_hash='' WHERE pin_hash IS NULL`).catch(() => {});
      try { await run(env, 'PRAGMA foreign_keys=ON'); } catch {}
      // (بند ١٠ v1.4.1) بعد الاسترجاع: صفوف sync_changes اللي بعد النسخة كانت
      // بتفضل، فالأجهزة بتسحب تغييرات مش موجودة. بنمسحها ونرفع الـepoch عشان
      // كل الأجهزة تعمل سحب كامل مرة واحدة بدل تفاضلي مبني على تغييرات قديمة.
      try {
        await run(env, `DELETE FROM sync_changes`);
        await run(env, `INSERT OR REPLACE INTO sync_meta(key,value) VALUES('epoch',?)`, new Date().toISOString());
      } catch (e) {
        console.error('restore sync reset failed: ' + String(e && e.message || e));
      }
      await audit(env, user, "backup_restore", "backup", bk.id, bk.period + " rows=" + restored);
      return json2({ ok: true, restored, note: "\u062A\u0645 \u0627\u0644\u0627\u0633\u062A\u0631\u062C\u0627\u0639. \u0643\u0644\u0645\u0627\u062A \u0627\u0644\u0645\u0631\u0648\u0631 \u0648\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0633\u0631\u064A \u0644\u0627 \u062A\u064F\u0633\u062A\u0639\u0627\u062F \u0645\u0646 \u0627\u0644\u0646\u0633\u062E\u0629 (\u0645\u062D\u0630\u0648\u0641\u0629 \u0645\u0646\u0647\u0627 \u0623\u0635\u0644\u064B\u0627) \u2014 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u0627\u0644\u062D\u0627\u0644\u064A\u0629 \u0628\u0643\u0644\u0645\u0627\u062A\u0647\u0627 \u0643\u0645\u0627 \u0647\u064A \u0625\u0646 \u0648\u064F\u062C\u062F\u062A" });
    }
    if (path === "/api/export/products.csv") {
      if (!can(user, "pharmacist")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      const rows = await all(env, `SELECT p.*,COALESCE((SELECT SUM(qty_strips) FROM batches WHERE product_id=p.id),0) stock FROM products p ORDER BY p.id`);
      const cols = ["id", "name", "barcode", "active_ingredient", "category", "form", "manufacturer", "price_box", "price_strip", "strips_per_box", "tablets_per_strip", "price_tablet", "min_stock", "requires_rx", "controlled", "stock"];
      const csv = "\uFEFF" + cols.join(",") + "\n" + rows.map((r) => cols.map((c) => '"' + String(r[c] ?? "").replaceAll('"', '""') + '"').join(",")).join("\n");
      return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=products.csv" } });
    }
    if (path === "/api/export/backup.json") {
      // (بند ٣ v1.3.4) نسخة JSON الكاملة للمالك والمدير.
      if (!["owner", "manager"].includes(user.role)) return err("\u0627\u0644\u0646\u0633\u062e \u0627\u0644\u0627\u062d\u062a\u064a\u0627\u0637\u064a \u0644\u0644\u0645\u0627\u0644\u0643 \u0648\u0627\u0644\u0645\u062f\u064a\u0631 \u0641\u0642\u0637", 403);
      // (بند ١٠ v1.4.1) كان ٢٢ جدول مقابل ٤٨ في تنزيل النسخة — بقى نفس المجموعة
      // بالحرف عشان التصدير والنسخة ما يختلفوش.
      const tables = Array.from(new Set([...BACKUP_TABLES, "settings"]));
      const out = { exported_at: (/* @__PURE__ */ new Date()).toISOString(), tables: {} };
      for (const t of tables) {
        try {
          out.tables[t] = await all(env, `SELECT * FROM ${t}`);
        } catch {
          out.tables[t] = [];
        }
      }
      if (out.tables.users) out.tables.users = out.tables.users.map(({ password_hash, pin_hash, ...u }) => u);
      if (out.tables.settings) out.tables.settings = out.tables.settings.filter((r) => !SETTINGS_SECRET.has(r.key));
      await audit(env, user, "backup_export", "backup", "", "");
      return new Response(JSON.stringify(out, null, 1), { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": "attachment; filename=pharmacy-backup.json" } });
    }
    if (path === "/api/import/products" && req.method === "POST") {
      if (!can(user, "manager")) return err("\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0644\u0627\u062D\u064A\u0629", 403);
      if (Array.isArray(b.products)) {
        const rows = b.products;
        if (!rows.length) return err("\u0645\u0635\u0641\u0648\u0641\u0629 \u0627\u0644\u0645\u0646\u062A\u062C\u0627\u062A \u0641\u0627\u0636\u064A\u0629", 400);
        if (rows.length > 100) return err("\u0623\u0642\u0635\u0649 100 \u0635\u0646\u0641 \u0641\u064A \u0627\u0644\u0637\u0644\u0628 \u0627\u0644\u0648\u0627\u062D\u062F \u2014 \u0642\u0633\u0645\u0647\u0645 \u0639\u0644\u0649 \u062F\u0641\u0639\u0627\u062A", 400);
        let created2 = 0, updated2 = 0;
        const errors = [], seen = /* @__PURE__ */ new Set();
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i] || {};
          const name = String(r.name || "").trim().slice(0, 120);
          const barcode = String(r.barcode || "").trim().slice(0, 40);
          if (!name) {
            errors.push({ index: i, name: "", barcode, error: "\u0627\u0644\u0627\u0633\u0645 \u0645\u0637\u0644\u0648\u0628" });
            continue;
          }
          if (barcode && seen.has(barcode)) {
            errors.push({ index: i, name, barcode, error: "\u0628\u0627\u0631\u0643\u0648\u062F \u0645\u0643\u0631\u0631 \u062F\u0627\u062E\u0644 \u0646\u0641\u0633 \u0627\u0644\u0637\u0644\u0628" });
            continue;
          }
          if (barcode) seen.add(barcode);
          try {
            const ex = barcode ? await one(env, `SELECT id,name FROM products WHERE TRIM(barcode)=?`, barcode) : await one(env, `SELECT id,name FROM products WHERE name=?`, name);
            const vals = [name, barcode, String(r.active_ingredient || ""), String(r.category || "\u0623\u062F\u0648\u064A\u0629"), String(r.form || "\u0623\u0642\u0631\u0627\u0635"), String(r.manufacturer || ""), num(r.price_box), num(r.price_strip), num(r.strips_per_box) || 1, num(r.min_stock), r.requires_rx ? 1 : 0, r.controlled ? 1 : 0, r.active === 0 || r.active === "0" ? 0 : 1];
            if (ex) {
              await run(env, `UPDATE products SET name=?,barcode=?,active_ingredient=?,category=?,form=?,manufacturer=?,price_box=?,price_strip=?,strips_per_box=?,min_stock=?,requires_rx=?,controlled=?,active=? WHERE id=?`, ...vals, ex.id);
              updated2++;
            } else {
              await run(env, `INSERT INTO products(name,barcode,active_ingredient,category,form,manufacturer,price_box,price_strip,strips_per_box,min_stock,requires_rx,controlled,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals);
              created2++;
            }
          } catch (e) {
            errors.push({ index: i, name, barcode, error: String(e?.message || e).slice(0, 200) });
          }
        }
        await ensureBarcodes(env);
        await audit(env, user, "import_products", "products", "", created2 + " \u062C\u062F\u064A\u062F " + updated2 + " \u062A\u062D\u062F\u064A\u062B (\u062F\u0641\u0639\u0629)");
        return json2({ ok: true, mode: "array", received: rows.length, created: created2, updated: updated2, errors, ok_count: created2 + updated2 });
      }
      const text = b.csv || "";
      if (!text) return err("\u0623\u0631\u0633\u0644 \u0645\u062D\u062A\u0648\u0649 CSV");
      const lines = text.replace(/^\ufeff/, "").split(/\r?\n/).filter((x) => x.trim());
      if (lines.length < 2) return err("\u0627\u0644\u0645\u0644\u0641 \u0641\u0627\u0631\u063A");
      const parse = /* @__PURE__ */ __name2((l) => {
        const o = [];
        let cur = "", q = false;
        for (let i = 0; i < l.length; i++) {
          const ch = l[i];
          if (q) {
            if (ch === '"' && l[i + 1] === '"') {
              cur += '"';
              i++;
            } else if (ch === '"') q = false;
            else cur += ch;
          } else if (ch === '"') q = true;
          else if (ch === ",") {
            o.push(cur);
            cur = "";
          } else cur += ch;
        }
        o.push(cur);
        return o;
      }, "parse");
      const head = parse(lines[0]).map((x) => x.trim());
      let created = 0, updated = 0;
      for (const line of lines.slice(1)) {
        const v = parse(line), r = {};
        head.forEach((h, i) => r[h] = v[i] ?? "");
        if (!r.name) continue;
        const ex = r.barcode ? await one(env, `SELECT id FROM products WHERE barcode=?`, r.barcode) : await one(env, `SELECT id FROM products WHERE name=?`, r.name);
        const vals = [r.name, r.barcode || "", r.active_ingredient || "", r.category || "\u0623\u062F\u0648\u064A\u0629", r.form || "\u0623\u0642\u0631\u0627\u0635", r.manufacturer || "", num(r.price_box), num(r.price_strip), num(r.strips_per_box) || 1, num(r.min_stock) || 5, num(r.requires_rx), num(r.controlled)];
        if (ex) {
          await run(env, `UPDATE products SET name=?,barcode=?,active_ingredient=?,category=?,form=?,manufacturer=?,price_box=?,price_strip=?,strips_per_box=?,min_stock=?,requires_rx=?,controlled=? WHERE id=?`, ...vals, ex.id);
          updated++;
        } else {
          await run(env, `INSERT INTO products(name,barcode,active_ingredient,category,form,manufacturer,price_box,price_strip,strips_per_box,min_stock,requires_rx,controlled) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals);
          created++;
        }
      }
      await ensureBarcodes(env);
      await audit(env, user, "import_products", "products", "", created + " \u062C\u062F\u064A\u062F " + updated + " \u062A\u062D\u062F\u064A\u062B");
      return json2({ ok: true, mode: "csv", created, updated, errors: [] });
    }
    return err("\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F", 404);
  } catch (e) {
    if (e instanceof InputError) return err(e.message, 400);
    const msg = String(e && e.message || "");
    if (/UNIQUE constraint failed/i.test(msg)) return err("\u0627\u0644\u0639\u0646\u0635\u0631 \u0645\u0648\u062c\u0648\u062f \u0628\u0627\u0644\u0641\u0639\u0644 \u2014 \u0646\u0641\u0633 \u0627\u0644\u0627\u0633\u0645 \u0623\u0648 \u0627\u0644\u0643\u0648\u062f \u0645\u0633\u062a\u062e\u062f\u0645", 409);
    if (/FOREIGN KEY constraint failed/i.test(msg)) return err("\u0627\u0644\u0639\u0646\u0635\u0631 \u0627\u0644\u0645\u0631\u062a\u0628\u0637 \u0645\u0634 \u0645\u0648\u062c\u0648\u062F (\u0635\u0646\u0641/\u0645\u0648\u0631\u062F/\u0639\u0645\u064A\u0644/\u0641\u0631\u0639)", 400);
    if (/CHECK constraint failed/i.test(msg)) return err("\u0642\u064A\u0645\u0629 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D \u0628\u0647\u0627 \u0641\u064A \u0623\u062D\u062F \u0627\u0644\u062D\u0642\u0648\u0644", 400);
    if (/D1_TYPE_ERROR|Type 'undefined' not supported|SQLITE_CONSTRAINT_NOTNULL|SQLITE_CONSTRAINT_DATATYPE|cannot store|datatype mismatch/i.test(msg)) return err("\u0642\u064A\u0645\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629 \u0641\u064A \u0627\u0644\u0637\u0644\u0628 \u2014 \u0631\u0627\u062C\u0639 \u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0648\u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u062F\u062E\u0644\u0629", 400);
    try {
      console.error("unhandled_error", msg);
    } catch (_) {
    }
    const _dbgMsg = /[?&]debug=1(&|$)/.test(String(req.url)) ? String(msg || "").slice(0, 400) : null;
    return json2({ ok: false, error: "\u062D\u062F\u062B \u062E\u0637\u0623 \u063A\u064A\u0631 \u0645\u062A\u0648\u0642\u0639\u060C \u062C\u0631\u0651\u0628 \u062A\u0627\u0646\u064A", ..._dbgMsg ? { debug: _dbgMsg } : {} }, 500);
  }
}
__name(_handlerFetch, "_handlerFetch");
export {
  index_default as default
};

// ===== إصلاح نوع المحتوى للملفات الثابتة (2026-12-26) =====
const __MIME_EXT = {".html":"text/html",".js":"text/javascript",".css":"text/css",".webmanifest":"application/manifest+json",".json":"application/json",".txt":"text/plain; charset=utf-8",".png":"image/png",".apk":"application/vnd.android.package-archive",".zip":"application/zip"};
const __MIME_PATH = {"/":"text/html","/welcome":"text/html"};
const __origFetchHandler = index_default.fetch;
index_default.fetch = async function (req, env, ctx) {
  const res = await __origFetchHandler.call(index_default, req, env, ctx);
  try {
    if (res && res.headers && String(res.headers.get("content-type") || "").toLowerCase().startsWith("application/octet-stream")) {
      const u = new URL(req.url);
      let ct = __MIME_PATH[u.pathname];
      if (!ct) {
        let p = u.pathname;
        if (p.endsWith("/")) p += "index.html";
        const dot = p.lastIndexOf(".");
        ct = dot >= 0 ? __MIME_EXT[p.slice(dot).toLowerCase()] : undefined;
      }
      if (ct) {
        const h = new Headers(res.headers);
        h.set("content-type", ct);
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
      }
    }
  } catch (e) {
  }
  return res;
};
// ===== نهاية التعديل =====