// server.js — Sovrani Documents backend
require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const fetch = require("node-fetch");
const { google } = require("googleapis");
const { client } = require("./bot.js");

const app = express();
app.use(cors());
app.use(bodyParser.json());

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL;
const SYNC_TOKEN = process.env.SYNC_TOKEN;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;

// ------------------- GOOGLE OAUTH ------------------- //
const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  `${BASE_URL}/auth/callback`
);

app.get("/auth/link", (req, res) => {
  const discordId = req.query.discordId;
  if (!discordId)
    return res.status(400).send("Missing Discord ID for OAuth link.");

  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: ["email", "profile"],
    state: discordId,
  });
  res.redirect(url);
});

app.get("/auth/callback", async (req, res) => {
  try {
    const { code, state } = req.query;
    const discordId = state;
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
    const { data } = await oauth2.userinfo.get();

    const userEmail = data.email;
    await saveUser(discordId, userEmail);
    await syncGroups(discordId);
    await auditLog(`[Link] ${userEmail} linked (${discordId})`);

    res.send(`
      <html>
        <head><title>Account Linked</title></head>
        <body style="font-family: Arial; background:#111; color:#ddd; text-align:center; padding-top:60px;">
          <div style="background:#1a1a1a; display:inline-block; padding:40px; border:1px solid #cb953a; border-radius:12px;">
            <h2 style="color:#cb953a;">✅ Sovrani Account Linked</h2>
            <p>Successfully linked <b>${userEmail}</b> to Discord ID <b>${discordId}</b>.</p>
            <p>You may close this window.</p>
          </div>
        </body>
      </html>
    `);
  } catch (e) {
    console.error("/auth/callback error:", e);
    res.status(500).send("OAuth callback failed.");
  }
});

// ------------------- ACCOUNT SYNC LOGIC ------------------- //
const users = new Map(); // Example in-memory store { discordId: email }

async function saveUser(discordId, email) {
  users.set(discordId, { email });
}

async function unlinkUser(discordId) {
  users.delete(discordId);
}

async function syncGroups(discordId) {
  const user = users.get(discordId);
  const guild = await client.guilds.fetch(process.env.GUILD_ID);
  const member = await guild.members.fetch(discordId).catch(() => null);
  if (!member) return { error: "Member not found" };

  // Example logic — replace with your real roles/groups
  const linkedRoleId = process.env.LINKED_ROLE_ID;

  if (user?.email) {
    await member.roles.add(linkedRoleId).catch(() => {});
    return { success: true, action: "linked" };
  } else {
    await member.roles.remove(linkedRoleId).catch(() => {});
    return { success: true, action: "unlinked" };
  }
}

// ------------------- AUDIT LOGGING ------------------- //
async function auditLog(message) {
  try {
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    if (!channel) return;
    await channel.send(`🪶 **Audit Log:** ${message}`);
  } catch (e) {
    console.error("Audit log error:", e);
  }
}

// ------------------- INTERNAL ENDPOINTS ------------------- //
app.post("/internal/changeemail", async (req, res) => {
  try {
    if (!SYNC_TOKEN || req.headers["x-sync-token"] !== SYNC_TOKEN)
      return res.status(401).send("Unauthorized");

    const { discordId, newEmail, reason } = req.body || {};
    if (!discordId || !newEmail)
      return res.status(400).send("Missing discordId or newEmail");

    await saveUser(discordId, newEmail);
    const result = await syncGroups(discordId);

    await auditLog(`[Email Change] ${newEmail} (${discordId}) ${reason || ""}`);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error("/internal/changeemail error:", e.message);
    res.status(500).send("Internal error");
  }
});

app.post("/internal/unlink", async (req, res) => {
  try {
    if (!SYNC_TOKEN || req.headers["x-sync-token"] !== SYNC_TOKEN)
      return res.status(401).send("Unauthorized");

    const { discordId, reason } = req.body || {};
    if (!discordId) return res.status(400).send("Missing discordId");

    await unlinkUser(discordId);
    const result = await syncGroups(discordId);

    await auditLog(`[Unlink] ${discordId} (${reason || "No reason"})`);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error("/internal/unlink error:", e.message);
    res.status(500).send("Internal error");
  }
});

// ------------------- WAKE ENDPOINT ------------------- //
app.get("/wake", (_, res) => res.send("✅ Server is awake"));

// ------------------- START SERVER ------------------- //
app.listen(PORT, () =>
  console.log(`🚀 Server running on ${BASE_URL}`)
);

// Export for bot.js
module.exports = { syncGroups };