// server.js — Sovrani Documents: Google OAuth + Group Sync + Audit + Internal API
require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const nodeFetch = require("node-fetch");
const { google } = require("googleapis");
const { saveUser, getUser, deleteUser } = require("./db");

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

// Client filled later by bot.js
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
    if (err && err.code === 404) return false;
    throw err;
  }
}

// ---------- Audit Helper ----------
async function auditLog(text) {
  console.log("[AUDIT]", text);
  try {
    if (!client || !AUDIT_CHANNEL_ID) return;
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    await channel.send({ embeds: [{
      color: parseInt("cb953a", 16),
      title: "📋 Audit Log",
      description: text,
      timestamp: new Date()
    }]});
  } catch (e) {
    console.error("[AUDIT] Failed:", e.message);
  }
}

// ---------- Sync Roles ↔ Google Groups ----------
async function syncGroups(discordId) {
  const admin = getAdminClient();
  const googleEmail = await getUser(discordId);
  if (!googleEmail) {
    console.log(`[syncGroups] No email for ${discordId}.`);
    return { added: [], removed: [], skipped: true };
  }

  const guild = await client.guilds.fetch(GUILD_ID);
  const member = await guild.members.fetch(discordId);
  const roleIds = new Set(member.roles.cache.map(r => r.id));

  const desiredGroups = new Set(
    Object.entries(ROLE_TO_GROUP)
      .filter(([roleId]) => roleIds.has(roleId))
      .map(([, group]) => group)
  );

  const additions = [];
  const removals = [];

  for (const group of desiredGroups) {
    const already = await isMember(admin, group, googleEmail);
    if (!already) {
      try {
        await admin.members.insert({ groupKey: group, requestBody: { email: googleEmail, role: "MEMBER" } });
        additions.push(group);
      } catch (e) {
        if (e.code !== 409) console.error("Add error:", e.message);
      }
    }
  }

  for (const group of MAPPED_GROUPS) {
    if (!desiredGroups.has(group)) {
      const present = await isMember(admin, group, googleEmail).catch(() => false);
      if (present) {
        try {
          await admin.members.delete({ groupKey: group, memberKey: googleEmail });
          removals.push(group);
        } catch (e) {
          console.error("Remove error:", e.message);
        }
      }
    }
  }

  await auditLog(`[Sync] ${googleEmail} (discordId=${discordId}) added:[${additions}] removed:[${removals}]`);
  return { added: additions, removed: removals, skipped: false };
}

// ---------- Routes ----------
app.get("/", (_req, res) => res.send("✅ Sovrani Documents server online!"));

// OAuth Step 1
app.get("/auth/link", (req, res) => {
  const discordId = req.query.discordId;
  if (!discordId) return res.status(400).send("Missing Discord ID.");

  const scope = "openid email profile";
  const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(
    REDIRECT_URI
  )}&response_type=code&scope=${encodeURIComponent(scope)}&access_type=offline&state=${encodeURIComponent(discordId)}`;

  res.redirect(url);
});

// OAuth Step 2: Callback
app.get("/auth/google/callback", async (req, res) => {
  try {
    const code = req.query.code;
    const discordId = req.query.state;
    if (!code || !discordId) return res.status(400).send("Missing code or state.");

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
    if (!accessToken) return res.status(400).send("Failed to get access token.");

    const userInfoRes = await nodeFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userInfo = await userInfoRes.json();
    const googleEmail = userInfo.email;
    if (!googleEmail) return res.status(400).send("Unable to read email.");

    // Prevent multiple emails linked to same Discord ID
    const existingEmail = await getUser(discordId);
    if (existingEmail && existingEmail !== googleEmail) {
      return res
        .status(400)
        .send(`<h3>⚠️ You already linked ${existingEmail}.</h3><p>Use /unlink first if you wish to change it.</p>`);
    }

    await saveUser(discordId, googleEmail);
    const result = await syncGroups(discordId);
    await auditLog(`[Google Link] ${googleEmail} linked to Discord ID ${discordId}`);

    res.send(`
      <h2>✅ Google linked & groups synced</h2>
      <p><b>Email:</b> ${googleEmail}</p>
      <p><b>Added to:</b> ${result.added.join(", ") || "None"}</p>
      <p><b>Removed from:</b> ${result.removed.join(", ") || "None"}</p>
      <p>You can close this tab.</p>
    `);
  } catch (e) {
    console.error("Callback error:", e);
    res.status(500).send("Internal error.");
  }
});

// Internal Sync Endpoint
app.post("/internal/sync", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
  const { discordId } = req.body;
  if (!discordId) return res.status(400).send("Missing Discord ID");
  const result = await syncGroups(discordId);
  res.json({ ok: true, ...result });
});

// Change Email
app.post("/internal/changeemail", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
  const { discordId, newEmail } = req.body;
  if (!discordId || !newEmail) return res.status(400).send("Missing data");
  await saveUser(discordId, newEmail);
  const result = await syncGroups(discordId);
  await auditLog(`[Email Changed] ${newEmail} (${discordId})`);
  res.json({ ok: true, ...result });
});

// Unlink
app.post("/internal/unlink", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
  const { discordId } = req.body;
  const email = await getUser(discordId);
  if (!email) return res.json({ ok: true, note: "No email found" });

  const admin = getAdminClient();
  const removed = [];
  for (const group of MAPPED_GROUPS) {
    const member = await isMember(admin, group, email).catch(() => false);
    if (member) {
      await admin.members.delete({ groupKey: group, memberKey: email });
      removed.push(group);
    }
  }
  await deleteUser(discordId);
  await auditLog(`[Unlink] ${email} removed from all groups`);
  res.json({ ok: true, removed });
});

// Wake endpoint
app.get("/wake", (_req, res) => {
  console.log("[WAKE] Server pinged.");
  res.send("✅ Server awake and bot loading…");
});

// Start server
app.listen(PORT, () => console.log(`🚀 Server running on ${BASE_URL}`));

// Load bot last
const exported = require("./bot.js");
client = exported?.client;