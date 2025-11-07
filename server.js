// server.js — Google OAuth + Strict Group Sync + Audit + Wake + Internal Sync
// Includes: one-email-per-user protection + wake safeguard

const express = require("express");
const bodyParser = require("body-parser");
const nodeFetch = require("node-fetch");
const { google } = require("googleapis");
const { saveUser, getUser, deleteUser } = require("./db");
require("dotenv").config();

const app = express();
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
const GUILD_ID = process.env.GUILD_ID;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;
const SYNC_TOKEN = process.env.SYNC_TOKEN;

// Filled after requiring bot.js
let client = null;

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
  "1409109638963789834": "sovcommand@arcticclawofficial.com",
  "1409109638963789834": "sovoverseer@arcticclawofficial.com",
  "1409109638963789834": "sovmoderation@arcticclawofficial.com",
  "1409109638963789834": "sovsda@arcticclawofficial.com",
};

const MAPPED_GROUPS = new Set(Object.values(ROLE_TO_GROUP));

// ---------- Google Admin ----------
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

async function isMember(admin, groupEmail, memberEmail) {
  try {
    await admin.members.get({ groupKey: groupEmail, memberKey: memberEmail });
    return true;
  } catch (err) {
    if (err.code === 404) return false;
    throw err;
  }
}

// ---------- Audit Helper ----------
async function auditLog(text) {
  console.log("[AUDIT]", text);
  try {
    if (!client || !AUDIT_CHANNEL_ID) return;
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    await channel.send(text);
  } catch (e) {
    console.error("[AUDIT] failed:", e.message);
  }
}

// ---------- Core Sync ----------
async function syncGroups(discordId) {
  const admin = getAdminClient();
  const googleEmail = await getUser(discordId);
  if (!googleEmail) {
    console.log(`[syncGroups] No email stored for ${discordId}`);
    return { added: [], removed: [], skipped: true };
  }

  const guild = await client.guilds.fetch(GUILD_ID);
  const member = await guild.members.fetch(discordId);
  const roleIds = new Set(member.roles.cache.map((r) => r.id));

  const desiredGroups = new Set(
    Object.entries(ROLE_TO_GROUP)
      .filter(([roleId]) => roleIds.has(roleId))
      .map(([, group]) => group)
  );

  const added = [];
  const removed = [];

  for (const group of desiredGroups) {
    const already = await isMember(admin, group, googleEmail);
    if (!already) {
      try {
        await admin.members.insert({ groupKey: group, requestBody: { email: googleEmail, role: "MEMBER" } });
        added.push(group);
      } catch (e) {
        if (e.code !== 409) console.error("Add error:", group, e.message);
      }
    }
  }

  for (const group of MAPPED_GROUPS) {
    if (!desiredGroups.has(group)) {
      const present = await isMember(admin, group, googleEmail);
      if (present) {
        try {
          await admin.members.delete({ groupKey: group, memberKey: googleEmail });
          removed.push(group);
        } catch (e) {
          console.error("Remove error:", group, e.message);
        }
      }
    }
  }

  await auditLog(`[Sync] ${googleEmail} (${discordId}) added:[${added}] removed:[${removed}]`);
  return { added, removed };
}

// ---------- OAuth Routes ----------
app.get("/", (_req, res) => res.send("✅ Server online"));

// Start OAuth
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

// OAuth callback
app.get("/auth/google/callback", async (req, res) => {
  try {
    const code = req.query.code;
    const discordId = req.query.state;
    if (!code || !discordId) return res.status(400).send("Missing code/state");

    const tokenRes = await nodeFetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: "authorization_code",
      }),
    });
    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    if (!accessToken) return res.status(400).send("Failed token exchange");

    const userInfoRes = await nodeFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userInfo = await userInfoRes.json();
    const googleEmail = userInfo.email;

    if (!googleEmail) return res.status(400).send("No email found");

    // 🚫 Prevent multiple links per Discord ID
    const existingEmail = await getUser(discordId);
    if (existingEmail && existingEmail !== googleEmail) {
      await auditLog(`[Link Denied] ${discordId} tried ${googleEmail}, already linked to ${existingEmail}`);
      return res.status(400).send(`
        <h2>⚠️ Already Linked</h2>
        <p>Your Discord account is already linked to <b>${existingEmail}</b>.</p>
        <p>Please use /unlink in Discord before linking another account.</p>
      `);
    }

    await saveUser(discordId, googleEmail);
    const { added, removed } = await syncGroups(discordId);
    await auditLog(`[Linked] ${googleEmail} (${discordId})`);

    res.send(`
      <h2>✅ Google Linked & Synced</h2>
      <p><b>Google:</b> ${googleEmail}</p>
      <p><b>Added:</b> ${added.join(", ") || "None"}</p>
      <p><b>Removed:</b> ${removed.join(", ") || "None"}</p>
      <p>You can close this tab.</p>
    `);
  } catch (err) {
    console.error("Callback error:", err.message);
    res.status(500).send("Internal error");
  }
});

// ---------- Internal Endpoints ----------
async function wakeRender() {
  try {
    await nodeFetch(`${BASE_URL}/wake`);
  } catch {
    console.warn("Wake skipped (Render may be sleeping)");
  }
}

// Change Email
app.post("/internal/changeemail", async (req, res) => {
  await wakeRender();
  try {
    if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
    const { discordId, newEmail, reason } = req.body || {};
    if (!discordId || !newEmail) return res.status(400).send("Missing data");

    await saveUser(discordId, newEmail);
    const result = await syncGroups(discordId);
    await auditLog(`[Email Change] ${newEmail} (${discordId}) ${reason || ""}`);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error("/changeemail:", e.message);
    res.status(500).send("Internal error");
  }
});

// Unlink
app.post("/internal/unlink", async (req, res) => {
  await wakeRender();
  try {
    if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
    const { discordId, reason } = req.body || {};
    if (!discordId) return res.status(400).send("Missing discordId");

    const admin = getAdminClient();
    const email = await getUser(discordId);
    if (!email) return res.json({ ok: true, removed: [], note: "No mapping" });

    const removed = [];
    for (const group of MAPPED_GROUPS) {
      const present = await isMember(admin, group, email).catch(() => false);
      if (present) {
        await admin.members.delete({ groupKey: group, memberKey: email }).catch(() => {});
        removed.push(group);
      }
    }

    await deleteUser(discordId);
    await auditLog(`[Unlink] ${discordId} (${email}) removed from: [${removed.join(", ")}] ${reason || ""}`);
    res.json({ ok: true, removed });
  } catch (e) {
    console.error("/unlink:", e.message);
    res.status(500).send("Internal error");
  }
});

// Wake endpoint
app.get("/wake", (_req, res) => {
  console.log("[WAKE] pinged");
  res.send("✅ Awake");
});

// ---------- Start Server ----------
app.listen(PORT, () => console.log(`🚀 Server running on ${BASE_URL}`));

// ---------- Import Bot ----------
const exported = require("./bot.js");
client = exported?.client;
module.exports = { syncGroups };