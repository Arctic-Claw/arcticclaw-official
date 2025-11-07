// server.js — Google OAuth + Strict Group Sync + Audit + Wake + Internal Sync
// Architecture A: bot.js owns the Discord client and exports it.
// Deps: express, body-parser, node-fetch@2, googleapis, sqlite3, dotenv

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

// Audit & internal sync
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID; // Discord channel ID for audit logs
const SYNC_TOKEN = process.env.SYNC_TOKEN;             // shared secret for /internal endpoints

// Filled after requiring bot.js at the bottom
let client = null;

// ---------- Your role → group map (Discord Role ID → Google Group Email) ----------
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

// Precompute set of all mapped groups (for strict removals)
const MAPPED_GROUPS = new Set(Object.values(ROLE_TO_GROUP));

// ---------- Admin SDK (Service Account w/ Domain-Wide Delegation) ----------
function getAdminClient() {
  const jwt = new google.auth.JWT({
    email: SA_EMAIL,
    key: SA_PRIVATE_KEY,
    scopes: [
      "https://www.googleapis.com/auth/admin.directory.group.member",
      "https://www.googleapis.com/auth/admin.directory.group.readonly",
    ],
    subject: WORKSPACE_ADMIN, // impersonate admin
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

// ---------- Audit helper ----------
async function auditLog(text) {
  console.log("[AUDIT]", text);
  try {
    if (!client || !AUDIT_CHANNEL_ID) return;
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    await channel.send(text);
  } catch (e) {
    console.error("[AUDIT] send failed:", e?.message || e);
  }
}

// ---------- Core sync (STRICT) ----------
async function syncGroups(discordId) {
  const admin = getAdminClient();

  // get email from DB
  const googleEmail = await getUser(discordId);
  if (!googleEmail) {
    console.log(`[syncGroups] No Google email stored for ${discordId}. Skipping.`);
    return { added: [], removed: [], skipped: true };
  }

  // fetch Discord roles (bot.js must have logged in and exported client)
  const guild = await client.guilds.fetch(GUILD_ID);
  const member = await guild.members.fetch(discordId);
  const roleIds = new Set(member.roles.cache.map((r) => r.id));

  // desired groups from current roles
  const desiredGroups = new Set(
    Object.entries(ROLE_TO_GROUP)
      .filter(([roleId]) => roleIds.has(roleId))
      .map(([, groupEmail]) => groupEmail)
  );

  const additions = [];
  const removals = [];

  // Strict ADD
  for (const groupEmail of desiredGroups) {
    const already = await isMember(admin, groupEmail, googleEmail);
    if (!already) {
      try {
        await admin.members.insert({
          groupKey: groupEmail,
          requestBody: { email: googleEmail, role: "MEMBER" },
        });
        additions.push(groupEmail);
      } catch (e) {
        if (!(e && e.code === 409)) {
          console.error("members.insert error", groupEmail, e?.message || e);
        }
      }
    }
  }

  // Strict REMOVE
  for (const groupEmail of MAPPED_GROUPS) {
    if (!desiredGroups.has(groupEmail)) {
      const present = await isMember(admin, groupEmail, googleEmail);
      if (present) {
        try {
          await admin.members.delete({ groupKey: groupEmail, memberKey: googleEmail });
          removals.push(groupEmail);
        } catch (e) {
          console.error("members.delete error", groupEmail, e?.message || e);
        }
      }
    }
  }

  await auditLog(
    `[Google Sync] ${googleEmail} (discordId=${discordId}) added:[${additions.join(
      ", "
    )}] removed:[${removals.join(", ")}]`
  );

  console.log(`[syncGroups] ${googleEmail} added:[${additions}] removed:[${removals}]`);
  return { added: additions, removed: removals, skipped: false };
}

// ---------- Routes ----------
app.get("/", (_req, res) => res.send("✅ Server & bot are running!"));

// Start OAuth — DM link hits here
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

// OAuth callback — store email → sync now (strict)
app.get("/auth/google/callback", async (req, res) => {
  try {
    const code = req.query.code;
    const discordId = req.query.state;
    if (!code || !discordId) return res.status(400).send("Missing code or state.");

    // exchange code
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
    if (!accessToken) {
      console.error("Token exchange failed:", tokenData);
      return res.status(400).send("Failed to get access token.");
    }

    // get user email
    const userInfoRes = await nodeFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userInfo = await userInfoRes.json();
    const googleEmail = userInfo.email;
    if (!googleEmail) return res.status(400).send("Unable to read Google email.");

    // persist mapping
    await saveUser(discordId, googleEmail);

    // strict sync now
    const { added, removed } = await syncGroups(discordId);

    // audit
    await auditLog(`[Google Link] ${googleEmail} linked to discordId=${discordId}`);

    // reply to browser
    res.send(`
      <h2>✅ Google linked & groups synced</h2>
      <p><b>Google:</b> ${googleEmail}</p>
      <p><b>Added to:</b> ${added.length ? added.join(", ") : "None"}</p>
      <p><b>Removed from:</b> ${removed.length ? removed.join(", ") : "None"}</p>
      <p>You can close this tab.</p>
    `);
  } catch (err) {
    console.error("Callback error:", err);
    res.status(500).send("Internal error. Check logs.");
  }
});

// ---- Internal sync endpoint (bot -> server). Secured by x-sync-token ----
// Accepts either:
//  - { discordId, reason }  → just performs strict sync
//  - { discordId, newEmail, reason } → updates email, then strict sync
app.post("/internal/sync", async (req, res) => {
  try {
    if (!SYNC_TOKEN || req.headers["x-sync-token"] !== SYNC_TOKEN) {
      return res.status(401).send("Unauthorized");
    }
    const { discordId, newEmail, reason } = req.body || {};
    if (!discordId) return res.status(400).send("Missing discordId");

    if (newEmail) {
      await saveUser(discordId, newEmail);
      await auditLog(`[Email Update] discordId=${discordId} -> ${newEmail}`);
    }

    const result = await syncGroups(discordId);
    await auditLog(
      `[Sync Triggered] by bot for discordId=${discordId}${reason ? ` (${reason})` : ""} -> added:[${result.added}] removed:[${result.removed}]`
    );
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error("/internal/sync error:", e?.message || e);
    res.status(500).send("Internal error");
  }
});

// ---- Internal unlink endpoint: remove from all mapped groups + delete DB row ----
app.post("/internal/unlink", async (req, res) => {
  try {
    if (!SYNC_TOKEN || req.headers["x-sync-token"] !== SYNC_TOKEN) {
      return res.status(401).send("Unauthorized");
    }
    const { discordId, reason } = req.body || {};
    if (!discordId) return res.status(400).send("Missing discordId");

    const admin = getAdminClient();
    const email = await getUser(discordId);
    if (!email) {
      return res.json({ ok: true, removed: [], note: "No mapping existed" });
    }

    const removed = [];
    for (const groupEmail of MAPPED_GROUPS) {
      const present = await isMember(admin, groupEmail, email).catch(() => false);
      if (present) {
        try {
          await admin.members.delete({ groupKey: groupEmail, memberKey: email });
          removed.push(groupEmail);
        } catch (e) {
          console.error("unlink delete error", groupEmail, e?.message || e);
        }
      }
    }

    await deleteUser(discordId);
    await auditLog(`[Unlink] discordId=${discordId} (${email}) removed from:[${removed.join(", ")}] ${reason ? `reason=${reason}` : ""}`);
    res.json({ ok: true, removed });
  } catch (e) {
    console.error("/internal/unlink error:", e?.message || e);
    res.status(500).send("Internal error");
  }
});

app.get("/testaudit", async (_req, res) => {
  await auditLog("[TEST] Audit log check");
  res.send("Sent test audit log");
});

// ---- Wake endpoint (for Render Free Tier) ----
app.get("/wake", (_req, res) => {
  res.send("✅ Server awake and bot loading…");
  console.log("[WAKE] Wake signal received — service is active.");
});
// ---- Internal unlink endpoint ----
app.post("/internal/unlink", async (req, res) => {
  try {
    if (!SYNC_TOKEN || req.headers["x-sync-token"] !== SYNC_TOKEN) {
      return res.status(401).send("Unauthorized");
    }
    const { discordId, reason } = req.body || {};
    if (!discordId) return res.status(400).send("Missing discordId");

    const googleEmail = await getUser(discordId);
    if (!googleEmail) return res.status(404).send("User not found in DB.");

    // Remove from all mapped Google Groups
    const admin = getAdminClient();
    const removals = [];
    for (const groupEmail of MAPPED_GROUPS) {
      try {
        await admin.members.delete({ groupKey: groupEmail, memberKey: googleEmail });
        removals.push(groupEmail);
      } catch (e) {
        if (e.code !== 404) console.error("unlink error:", e?.message || e);
      }
    }

    await auditLog(`[Unlink] ${googleEmail} (${discordId}) removed from: [${removals.join(", ")}] ${reason ? "Reason: " + reason : ""}`);
    res.json({ ok: true, removed: removals });
  } catch (e) {
    console.error("/internal/unlink error:", e?.message || e);
    res.status(500).send("Internal error");
  }
});

// ---- Optional: internal endpoint to change email directly ----
app.post("/internal/changeemail", async (req, res) => {
  try {
    if (!SYNC_TOKEN || req.headers["x-sync-token"] !== SYNC_TOKEN) {
      return res.status(401).send("Unauthorized");
    }
    const { discordId, newEmail, reason } = req.body || {};
    if (!discordId || !newEmail) return res.status(400).send("Missing discordId or newEmail");

    await saveUser(discordId, newEmail);
    const result = await syncGroups(discordId);

    await auditLog(`[Email Change] ${newEmail} (${discordId}) ${reason || ""}`);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error("/internal/changeemail error:", e?.message || e);
    res.status(500).send("Internal error");
  }
});

// ---------- Start server ----------
app.listen(PORT, () => console.log(`🚀 Server running on ${BASE_URL}`));

// ---------- Load bot LAST & capture client (bot.js must export { client }) ----------
const exported = require("./bot.js");
client = exported?.client;

// Optional export for tests/other modules
module.exports = { syncGroups };
