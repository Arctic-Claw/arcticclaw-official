// server.js — Sovrani OAuth, Group Sync & LOA Logger
require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const { google } = require("googleapis");
const nodeFetch = require("node-fetch");
const { saveUser, getUser, deleteUser } = require("./db");
const { client } = require("./bot.js");

const app = express();
app.use(bodyParser.json());
app.use(cors());

// ---------- ENV ----------
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL;
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REDIRECT_URI = `${BASE_URL}/auth/google/callback`;
const SA_EMAIL = process.env.GOOGLE_SA_EMAIL;
const SA_PRIVATE_KEY = (process.env.GOOGLE_SA_PRIVATE_KEY || "").replace(/\\n/g, "\n");
const WORKSPACE_ADMIN = process.env.GOOGLE_WORKSPACE_ADMIN;
const SYNC_TOKEN = process.env.SYNC_TOKEN;
const GUILD_ID = process.env.GUILD_ID;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;
const GOOGLE_SHEET_ID = process.env.GOOGLE_SHEET_ID;

// ---------- Role → Google Group Map ----------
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
    if (channel) await channel.send(text);
  } catch (e) {
    console.error("[AUDIT] send failed:", e?.message || e);
  }
}

// ---------- Core Sync ----------
async function syncGroups(discordId) {
  const admin = getAdminClient();
  const googleEmail = await getUser(discordId);
  if (!googleEmail) return { added: [], removed: [], skipped: true };

  const guild = await client.guilds.fetch(GUILD_ID);
  const member = await guild.members.fetch(discordId);
  const roleIds = new Set(member.roles.cache.map((r) => r.id));

  const desiredGroups = new Set(
    Object.entries(ROLE_TO_GROUP)
      .filter(([roleId]) => roleIds.has(roleId))
      .map(([, groupEmail]) => groupEmail)
  );

  const additions = [];
  const removals = [];

  // Add missing memberships
  for (const groupEmail of desiredGroups) {
    if (!(await isMember(admin, groupEmail, googleEmail))) {
      try {
        await admin.members.insert({
          groupKey: groupEmail,
          requestBody: { email: googleEmail, role: "MEMBER" },
        });
        additions.push(groupEmail);
      } catch (e) {
        if (e.code !== 409) console.error("Insert error", groupEmail, e.message);
      }
    }
  }

  // Remove extras
  for (const groupEmail of MAPPED_GROUPS) {
    if (!desiredGroups.has(groupEmail)) {
      const present = await isMember(admin, groupEmail, googleEmail);
      if (present) {
        try {
          await admin.members.delete({ groupKey: groupEmail, memberKey: googleEmail });
          removals.push(groupEmail);
        } catch (e) {
          console.error("Delete error", groupEmail, e.message);
        }
      }
    }
  }

  await auditLog(
    `[Google Sync] ${googleEmail} added:[${additions}] removed:[${removals}]`
  );
  return { added: additions, removed: removals };
}

// ---------- Routes ----------
app.get("/", (_req, res) => res.send("✅ Sovrani server & bot online."));

// OAuth start
app.get("/auth/link", (req, res) => {
  const discordId = req.query.discordId;
  if (!discordId) return res.status(400).send("Missing Discord ID");
  const scope = "openid email profile";
  const url =
    `https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&response_type=code&scope=${encodeURIComponent(scope)}` +
    `&access_type=offline&state=${encodeURIComponent(discordId)}`;
  res.redirect(url);
});

// OAuth callback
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
    if (!accessToken) return res.status(400).send("Failed to get token.");

    const userInfoRes = await nodeFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userInfo = await userInfoRes.json();
    const googleEmail = userInfo.email;
    if (!googleEmail) return res.status(400).send("No email found.");

    await saveUser(discordId, googleEmail);
    const result = await syncGroups(discordId);
    await auditLog(`[Google Link] ${googleEmail} linked for ${discordId}`);

    res.send(`<h2>✅ Linked & synced</h2><p>Email: ${googleEmail}</p>`);
  } catch (err) {
    console.error("Callback error:", err);
    res.status(500).send("Internal error.");
  }
});

// ---------- Internal Sync ----------
app.post("/internal/sync", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
  const { discordId, newEmail, reason } = req.body || {};
  if (!discordId) return res.status(400).send("Missing Discord ID");

  try {
    if (newEmail) await saveUser(discordId, newEmail);
    const result = await syncGroups(discordId);
    await auditLog(`[Sync Triggered] ${discordId} (${reason || "manual"})`);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error("/internal/sync error:", e);
    res.status(500).send("Sync failed.");
  }
});

// ---------- Internal Unlink ----------
app.post("/internal/unlink", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
  const { discordId } = req.body || {};
  if (!discordId) return res.status(400).send("Missing Discord ID");

  try {
    const admin = getAdminClient();
    const email = await getUser(discordId);
    if (!email) return res.json({ ok: true, removed: [], note: "No mapping existed" });

    const removed = [];
    for (const groupEmail of MAPPED_GROUPS) {
      if (await isMember(admin, groupEmail, email)) {
        await admin.members.delete({ groupKey: groupEmail, memberKey: email });
        removed.push(groupEmail);
      }
    }

    await deleteUser(discordId);
    await auditLog(`[Unlink] ${discordId} (${email}) removed from: ${removed}`);
    res.json({ ok: true, removed });
  } catch (e) {
    console.error("/internal/unlink error:", e);
    res.status(500).send("Unlink failed.");
  }
});

// ---------- Internal Change Email ----------
app.post("/internal/changeemail", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN) return res.status(401).send("Unauthorized");
  const { discordId, newEmail } = req.body || {};
  if (!discordId || !newEmail) return res.status(400).send("Missing fields");

  try {
    const admin = getAdminClient();
    const oldEmail = await getUser(discordId);

    if (oldEmail && oldEmail !== newEmail) {
      // Remove from old email first
      for (const groupEmail of MAPPED_GROUPS) {
        if (await isMember(admin, groupEmail, oldEmail)) {
          await admin.members.delete({ groupKey: groupEmail, memberKey: oldEmail });
        }
      }
    }

    await saveUser(discordId, newEmail);
    const result = await syncGroups(discordId);

    await auditLog(`[Email Change] ${discordId}: ${oldEmail || "none"} → ${newEmail}`);
    res.json({ ok: true, transferred: result.added, removed: result.removed });
  } catch (e) {
    console.error("/internal/changeemail error:", e);
    res.status(500).send("Email change failed.");
  }
});

// ---------- Internal LOA ----------
app.post("/internal/loa", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { tag, username, start, end, length, reason } = req.body || {};
  if (!tag || !username || !start || !end || !reason)
    return res.status(400).send("Missing LOA fields");

  try {
    const auth = new google.auth.GoogleAuth({
      credentials: {
        client_email: SA_EMAIL,
        private_key: SA_PRIVATE_KEY.replace(/\\n/g, "\n"),
      },
      scopes: ["https://www.googleapis.com/auth/spreadsheets"], // ✅ Required Sheets scope
    });

    const sheets = google.sheets({ version: "v4", auth });

    const values = [[tag, username, start, end, `${length} days`, reason]];
    console.log("Appending LOA:", values);

    const response = await sheets.spreadsheets.values.append({
      spreadsheetId: process.env.GOOGLE_SHEET_ID,
      range: "LOA!E8:K47", // ✅ Use your real tab name here
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    });

    console.log("LOA Append Response:", response.statusText);
    res.json({ ok: true, result: response.data });
  } catch (err) {
    console.error("LOA append error:", err);
    res.status(500).send("Failed to log LOA.");
  }
});

// ---------- Wake ----------
app.get("/wake", (_req, res) => {
  res.send("✅ Sovrani backend active.");
});

// ---------- Start Server ----------
app.listen(PORT, () => console.log(`🚀 Running on ${BASE_URL}`));