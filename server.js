// server.js — Sovrani Google Link System (Strict Sync + Audit + OAuth)
const express = require("express");
const bodyParser = require("body-parser");
const nodeFetch = require("node-fetch");
const { google } = require("googleapis");
const { saveUser, getUser, deleteUser } = require("./db");
require("dotenv").config();

const app = express();
app.use(bodyParser.json());

// ---- ENV ----
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL;
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REDIRECT_URI = `${BASE_URL}/auth/google/callback`;
const SA_EMAIL = process.env.GOOGLE_SA_EMAIL;
const SA_PRIVATE_KEY = (process.env.GOOGLE_SA_PRIVATE_KEY || "").replace(/\\n/g, "\n");
const WORKSPACE_ADMIN = process.env.GOOGLE_WORKSPACE_ADMIN;
const GUILD_ID = process.env.GUILD_ID;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;
const SYNC_TOKEN = process.env.SYNC_TOKEN;

// ---- Role → Group mapping ----
const ROLE_TO_GROUP = {
  "1418711138631290880": "sovcommand@arcticclawofficial.com",
  "1409109530331316254": "sovcommand@arcticclawofficial.com",
  "1409117093193846854": "sovcommand@arcticclawofficial.com",
  "1409109293130715227": "sovoverseer@arcticclawofficial.com",
  "1409109445530878013": "sovoverseer@arcticclawofficial.com",
  "1409635261331279903": "sovmoderation@arcticclawofficial.com",
  "1409635192200626197": "sovmoderation@arcticclawofficial.com",
  "1409635107014443018": "sovmoderation@arcticclawofficial.com",
  "1416498794807427183": "sovsda@arcticclawofficial.com",
  "1434950382278148137": "sovsda@arcticclawofficial.com",
  "1411376908527996948": "sovsda@arcticclawofficial.com",
  "1409109638963789834": "sovoverseer@arcticclawofficial.com",
};
const MAPPED_GROUPS = new Set(Object.values(ROLE_TO_GROUP));

// ---- Admin SDK ----
function getAdminClient() {
  const jwt = new google.auth.JWT({
    email: SA_EMAIL,
    key: SA_PRIVATE_KEY,
    scopes: [
      "https://www.googleapis.com/auth/admin.directory.group.member",
      "https://www.googleapis.com/auth/admin.directory.group.readonly",
    ],
    subject: WORKSPACE_ADMIN,
  });
  return google.admin({ version: "directory_v1", auth: jwt });
}

// ---- Audit helper ----
let client = null;
async function auditLog(text) {
  console.log("[AUDIT]", text);
  try {
    if (!client || !AUDIT_CHANNEL_ID) return;
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    await channel.send(`📜 ${text}`);
  } catch (e) {
    console.error("[AUDIT] failed:", e.message);
  }
}

// ---- Sync Groups ----
async function syncGroups(discordId) {
  const admin = getAdminClient();
  const googleEmail = await getUser(discordId);
  if (!googleEmail) return { added: [], removed: [], skipped: true };

  const guild = await client.guilds.fetch(GUILD_ID);
  const member = await guild.members.fetch(discordId);
  const roleIds = new Set(member.roles.cache.map(r => r.id));
  const desiredGroups = new Set(
    Object.entries(ROLE_TO_GROUP)
      .filter(([role]) => roleIds.has(role))
      .map(([, group]) => group)
  );

  const added = [], removed = [];
  for (const g of desiredGroups) {
    try {
      await admin.members.insert({ groupKey: g, requestBody: { email: googleEmail } });
      added.push(g);
    } catch (e) {}
  }
  for (const g of MAPPED_GROUPS) {
    if (!desiredGroups.has(g)) {
      try {
        await admin.members.delete({ groupKey: g, memberKey: googleEmail });
        removed.push(g);
      } catch {}
    }
  }
  await auditLog(`[Sync] ${googleEmail} added:[${added}] removed:[${removed}]`);
  return { added, removed };
}

// ---- Routes ----
app.get("/", (_req, res) => res.send("✅ Sovrani Google Link Service running"));

app.get("/auth/link", (req, res) => {
  const discordId = req.query.discordId;
  if (!discordId) return res.status(400).send("Missing Discord ID");
  const auth = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(
    REDIRECT_URI
  )}&response_type=code&scope=openid%20email%20profile&state=${discordId}`;
  res.redirect(auth);
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    const code = req.query.code, discordId = req.query.state;
    const tokenRes = await nodeFetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI, grant_type: "authorization_code",
      }),
    });
    const tokenData = await tokenRes.json();
    const userInfo = await (await nodeFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    })).json();
    const googleEmail = userInfo.email;
    const existing = await getUser(discordId);
    if (existing && existing !== googleEmail) {
      return res.status(400).send(`This Discord ID is already linked to ${existing}`);
    }
    await saveUser(discordId, googleEmail);
    const { added, removed } = await syncGroups(discordId);
    await auditLog(`[Link] ${googleEmail} linked to ${discordId}`);
    res.send(`✅ Linked ${googleEmail}<br>Added: ${added.join(", ") || "none"}<br>Removed: ${removed.join(", ") || "none"}`);
  } catch (e) {
    res.status(500).send("Internal error");
  }
});

app.post("/internal/changeemail", async (req, res) => {
  try {
    if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
    const { discordId, newEmail } = req.body;
    await saveUser(discordId, newEmail);
    const result = await syncGroups(discordId);
    await auditLog(`[Email Change] ${discordId} → ${newEmail}`);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).send("Internal error");
  }
});

app.post("/internal/unlink", async (req, res) => {
  try {
    if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
    const { discordId } = req.body;
    const email = await getUser(discordId);
    if (!email) return res.json({ ok: true, removed: [], note: "No link found" });
    const admin = getAdminClient();
    for (const g of MAPPED_GROUPS) {
      try { await admin.members.delete({ groupKey: g, memberKey: email }); } catch {}
    }
    await deleteUser(discordId);
    await auditLog(`[Unlink] ${discordId} (${email}) unlinked`);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).send("Internal error");
  }
});

app.get("/wake", (_req, res) => res.send("✅ Server awake"));

// ---- Start ----
app.listen(PORT, () => console.log(`🚀 Running on ${BASE_URL}`));
const exported = require("./bot.js");
client = exported?.client;
module.exports = { syncGroups };