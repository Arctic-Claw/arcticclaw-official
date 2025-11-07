// server.js — Sovrani Documents OAuth + Google Group Sync + Audit
// Dependencies: express, body-parser, node-fetch@2, googleapis, dotenv, sqlite3, cors
// Make sure you install: npm i express body-parser node-fetch@2 googleapis sqlite3 dotenv cors

const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const nodeFetch = require("node-fetch");
const { google } = require("googleapis");
const { saveUser, getUser, deleteUser } = require("./db");
require("dotenv").config();

const app = express();
app.use(cors());
app.use(bodyParser.json());

// ---------- ENV ----------
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL;
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REDIRECT_URI = `${BASE_URL}/auth/google/callback`;

const SA_EMAIL = process.env.GOOGLE_SA_EMAIL;
const SA_PRIVATE_KEY = (process.env.GOOGLE_SA_PRIVATE_KEY || "").replace(/\\n/g, "\n");
const WORKSPACE_ADMIN = process.env.GOOGLE_WORKSPACE_ADMIN;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;
const SYNC_TOKEN = process.env.SYNC_TOKEN;
const GUILD_ID = process.env.GUILD_ID;

// ---------- Role → Group Map ----------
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

// ---------- Admin SDK ----------
function getAdminClient() {
  const jwt = new google.auth.JWT({
    email: SA_EMAIL,
    key: SA_PRIVATE_KEY,
    scopes: [
      "https://www.googleapis.com/auth/admin.directory.group.member",
      "https://www.googleapis.com/auth/admin.directory.group.readonly"
    ],
    subject: WORKSPACE_ADMIN // must be Super Admin
  });
  return google.admin({ version: "directory_v1", auth: jwt });
}

// ---------- Discord client from bot.js ----------
let client = null;

// ---------- Audit Helper ----------
async function auditLog(text) {
  console.log("[AUDIT]", text);
  try {
    if (!client || !AUDIT_CHANNEL_ID) return;
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    if (channel) await channel.send(text);
  } catch (e) {
    console.error("[AUDIT ERROR]", e?.message || e);
  }
}

// ---------- Google Group Sync ----------
async function syncGroups(discordId) {
  const admin = getAdminClient();
  const googleEmail = await getUser(discordId);
  if (!googleEmail) {
    console.log(`[syncGroups] No Google email stored for ${discordId}.`);
    return { added: [], removed: [], skipped: true };
  }

  const guild = await client.guilds.fetch(GUILD_ID);
  const member = await guild.members.fetch(discordId);
  const roleIds = new Set(member.roles.cache.map((r) => r.id));

  const desiredGroups = new Set(
    Object.entries(ROLE_TO_GROUP)
      .filter(([roleId]) => roleIds.has(roleId))
      .map(([, groupEmail]) => groupEmail)
  );

  const added = [];
  const removed = [];

  // Add missing memberships
  for (const groupEmail of desiredGroups) {
    try {
      await admin.members.insert({
        groupKey: groupEmail,
        requestBody: { email: googleEmail, role: "MEMBER" }
      });
      added.push(groupEmail);
    } catch (e) {
      if (e.code !== 409) console.error("add error", groupEmail, e.message);
    }
  }

  // Remove unneeded ones
  for (const groupEmail of MAPPED_GROUPS) {
    if (!desiredGroups.has(groupEmail)) {
      try {
        await admin.members.delete({ groupKey: groupEmail, memberKey: googleEmail });
        removed.push(groupEmail);
      } catch (e) {
        if (e.code !== 404) console.error("remove error", groupEmail, e.message);
      }
    }
  }

  await auditLog(
    `[Sync] ${googleEmail} (discordId=${discordId}) added:[${added.join(", ")}] removed:[${removed.join(", ")}]`
  );
  return { added, removed };
}

// ---------- OAuth Flow ----------
app.get("/", (_req, res) => res.send("✅ Sovrani sync server running."));

app.get("/auth/link", (req, res) => {
  const discordId = req.query.discordId;
  if (!discordId) return res.status(400).send("Missing Discord ID");

  const scope = "openid email profile";
  const authURL =
    `https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&response_type=code&scope=${encodeURIComponent(scope)}` +
    `&access_type=offline&state=${encodeURIComponent(discordId)}`;

  res.redirect(authURL);
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    const code = req.query.code;
    const discordId = req.query.state;
    if (!code || !discordId) return res.status(400).send("Missing code or state");

    // exchange code for tokens
    const tokenRes = await nodeFetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: "authorization_code"
      })
    });
    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    if (!accessToken) return res.status(400).send("Failed to get access token.");

    // get user email
    const info = await nodeFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` }
    }).then((r) => r.json());

    const googleEmail = info.email;
    if (!googleEmail) return res.status(400).send("Could not read email.");

    // check if already linked
    const existing = await getUser(discordId);
    if (existing && existing !== googleEmail) {
      return res.status(400).send("Discord user already linked to another email.");
    }

    // save mapping
    await saveUser(discordId, googleEmail);
    const { added, removed } = await syncGroups(discordId);
    await auditLog(`[Google Link] ${googleEmail} linked to ${discordId}`);

    res.send(`
      <h2>✅ Sovrani Account Linked</h2>
      <p><b>Email:</b> ${googleEmail}</p>
      <p><b>Added:</b> ${added.join(", ") || "None"}</p>
      <p><b>Removed:</b> ${removed.join(", ") || "None"}</p>
      <p>You can close this tab.</p>
    `);
  } catch (err) {
    console.error("Callback error:", err.message);
    res.status(500).send("Internal error during OAuth callback.");
  }
});

// ---------- Internal Endpoints ----------
app.post("/internal/sync", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { discordId, reason } = req.body || {};
  if (!discordId) return res.status(400).send("Missing discordId");

  const result = await syncGroups(discordId);
  await auditLog(`[Sync Triggered] ${discordId} ${reason || ""}`);
  res.json({ ok: true, ...result });
});

app.post("/internal/changeemail", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { discordId, newEmail } = req.body || {};
  if (!discordId || !newEmail)
    return res.status(400).send("Missing discordId or newEmail");

  await saveUser(discordId, newEmail);
  const result = await syncGroups(discordId);
  await auditLog(`[Email Change] ${discordId} -> ${newEmail}`);
  res.json({ ok: true, ...result });
});

app.post("/internal/unlink", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { discordId } = req.body || {};
  if (!discordId) return res.status(400).send("Missing discordId");

  const admin = getAdminClient();
  const email = await getUser(discordId);
  if (!email) return res.json({ ok: true, removed: [], note: "No mapping existed" });

  const removed = [];
  for (const group of MAPPED_GROUPS) {
    try {
      await admin.members.delete({ groupKey: group, memberKey: email });
      removed.push(group);
    } catch (e) {
      if (e.code !== 404) console.error("unlink error", group, e.message);
    }
  }

  await deleteUser(discordId);
  await auditLog(`[Unlink] ${email} removed from: [${removed.join(", ")}]`);
  res.json({ ok: true, removed });
});

// ---------- Wake ----------
app.get("/wake", (_req, res) => {
  console.log("[WAKE] Ping received.");
  res.send("✅ Server awake and bot online.");
});

// ---------- Start ----------
app.listen(PORT, () => {
  console.log(`🚀 Running on ${BASE_URL}`);
});

// ---------- Load bot ----------
const exported = require("./bot.js");
client = exported?.client;
module.exports = { syncGroups };