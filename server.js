// server.js — Sovrani Documents OAuth + Group Sync + Email Transfer + Audit
// Dependencies: express, body-parser, node-fetch@2, googleapis, sqlite3, dotenv, cors
// Install with: npm i express body-parser node-fetch@2 googleapis sqlite3 dotenv cors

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
const GOOGLE_SHEET_ID = process.env.GOOGLE_SHEET_ID;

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
  "1410610842873106522": "sovsru@arcticclawofficial.com",
  "1410610862045007932": "sovscu@arcticclawofficial.com",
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
    subject: WORKSPACE_ADMIN, // Must be a Super Admin
  });
  return google.admin({ version: "directory_v1", auth: jwt });
}

// ---------- Discord Client Link ----------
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

// ---------- Group Sync ----------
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

  // Add missing
  for (const group of desiredGroups) {
    try {
      await admin.members.insert({
        groupKey: group,
        requestBody: { email: googleEmail, role: "MEMBER" },
      });
      added.push(group);
    } catch (e) {
      if (e.code !== 409) console.error("add error", group, e.message);
    }
  }

  // Remove extra
  for (const group of MAPPED_GROUPS) {
    if (!desiredGroups.has(group)) {
      try {
        await admin.members.delete({ groupKey: group, memberKey: googleEmail });
        removed.push(group);
      } catch (e) {
        if (e.code !== 404) console.error("remove error", group, e.message);
      }
    }
  }

  await auditLog(
    `[Sync] ${googleEmail} (discordId=${discordId}) added:[${added.join(", ")}] removed:[${removed.join(", ")}]`
  );
  return { added, removed };
}

// ---------- Group Sync ----------
async function syncGroups(discordId) {
  // ... your existing group syncing logic ...
}

// ---------- Role → Tag Map ----------
const ROLE_TO_TAG = {
  "1409106850170933248": "REC",
  "1409106931137646634": "ENL1",
  "1409107301830365194": "ENL2",
  "1409107351872733346": "ENL3",
  "1414212708940779550": "CORP",
  "1414212864998379670": "SPL",
  "1414212976554016880": "SGT",
  "1414213017809326100": "STAFF SGT",
  "1418711138631290880": "DCMDR",
  "1409109530331316254": "CMDR",
  "1409109293130715227": "LT",
  "1409109445530878013": "CAPT",
  "1409109638963789834": "SOV",
};

// ---------- Get User Tag ----------
async function getUserTag(discordId) {
  try {
    const guild = await client.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(discordId);
    const tagRole = member.roles.cache.find((r) => ROLE_TO_TAG[r.id]);
    return ROLE_TO_TAG[tagRole?.id] || "N/A";
  } catch {
    return "N/A";
  }
}

// ---------- Google Sheets Helper ----------
async function updateLinkedSheet(discordId, username, tag, email) {
  try {
    const auth = new google.auth.GoogleAuth({
      credentials: {
        client_email: SA_EMAIL,
        private_key: SA_PRIVATE_KEY,
      },
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const sheets = google.sheets({ version: "v4", auth });

    const range = "LinkedUsers!E8:H50";
    const sheetData = await sheets.spreadsheets.values.get({
      spreadsheetId: GOOGLE_SHEET_ID,
      range,
    });

    const rows = sheetData.data.values || [];
    const existingRow = rows.findIndex((r) => r[2] === discordId);
    const newData = [tag, username, discordId, email];

    if (existingRow >= 0) {
      const rowNumber = existingRow + 8;
      await sheets.spreadsheets.values.update({
        spreadsheetId: GOOGLE_SHEET_ID,
        range: `LinkedUsers!E${rowNumber}:H${rowNumber}`,
        valueInputOption: "USER_ENTERED",
        requestBody: { values: [newData] },
      });
      console.log(`✅ Updated sheet row ${rowNumber} for ${username}`);
    } else {
      await sheets.spreadsheets.values.append({
        spreadsheetId: GOOGLE_SHEET_ID,
        range: "LinkedUsers!E8:H50",
        valueInputOption: "USER_ENTERED",
        insertDataOption: "INSERT_ROWS",
        requestBody: { values: [newData] },
      });
      console.log(`✅ Added ${username} to sheet`);
    }
  } catch (err) {
    console.error("❌ Failed to update linked sheet:", err.message);
  }
}

async function removeFromLinkedSheet(discordId) {
  const sheets = google.sheets({
    version: "v4",
    auth: getAdminClient(), // same service account used before
  });

  const range = `'Emails + Discord ID'!E8:H50`;

  try {
    // Fetch all rows
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: GOOGLE_SHEET_ID,
      range,
    });

    const rows = res.data.values || [];
    const rowIndex = rows.findIndex((r) => r[2] === discordId); // G column (index 2 in E–H range)

    if (rowIndex === -1) {
      console.log(`⚠️ No sheet row found for Discord ID ${discordId}.`);
      return false;
    }

    // Compute absolute row position (offset from E8)
    const actualRow = 8 + rowIndex;

    // Clear the matching row
    await sheets.spreadsheets.values.clear({
      spreadsheetId: GOOGLE_SHEET_ID,
      range: `'Emails + Discord ID'!E${actualRow}:H${actualRow}`,
    });

    console.log(`🗑️ Removed row for Discord ID ${discordId} from sheet.`);
    return true;
  } catch (err) {
    console.error("❌ Failed to remove from sheet:", err.message);
    return false;
  }
}

// ---------- OAuth Routes ----------
app.get("/", (_req, res) => res.send("✅ Sovrani Sync Server Running."));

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

    // Exchange code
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

    // Get user info
    const userInfo = await nodeFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    }).then((r) => r.json());

    const googleEmail = userInfo.email;
    if (!googleEmail) return res.status(400).send("Unable to read Google email.");

    // Prevent duplicate linking
    const existing = await getUser(discordId);
    if (existing && existing !== googleEmail) {
      return res.status(400).send("Discord account already linked to another email.");
    }

    // Save mapping
    await saveUser(discordId, googleEmail);
    const { added, removed } = await syncGroups(discordId);
    await auditLog(`[Google Link] ${googleEmail} linked to Discord ${discordId}`);

    // ✅ Add user to Google Sheet
    const tag = await getUserTag(discordId);
    const guild = await client.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(discordId);
    const username = member.user.tag;
    await updateLinkedSheet(discordId, username, tag, googleEmail);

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

// Strict Sync
app.post("/internal/sync", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { discordId, reason } = req.body || {};
  if (!discordId) return res.status(400).send("Missing discordId");

  const result = await syncGroups(discordId);
  await auditLog(`[Sync Triggered] ${discordId} ${reason || ""}`);
  res.json({ ok: true, ...result });
});

// -------------------- AUTH LINK CALLBACK --------------------
app.get("/auth/link", async (req, res) => {
  const discordId = req.query.discordId;
  if (!discordId) return res.status(400).send("Missing Discord ID");

  res.send(`
    <h2>🔗 Sovrani Account Link</h2>
    <p>This endpoint will link your Google account.</p>
    <p>Discord ID: <b>${discordId}</b></p>
  `);
});

// -------------------- TEST LINK (Manual Simulation) --------------------
// Temporary route to manually link your account for testing
app.get("/test/link", async (req, res) => {
  const discordId = req.query.discordId;
  const email = req.query.email;

  if (!discordId || !email) {
    return res.status(400).send("Missing discordId or email query parameter");
  }

  try {
    linkAccount(discordId, email);
    console.log(`✅ Test linked ${discordId} → ${email}`);
    res.send(`<h2>✅ Linked ${discordId} to ${email}</h2>`);
  } catch (err) {
    console.error("TestLink Error:", err);
    res.status(500).send("Failed to link test account");
  }
});

// -------------------- PERSISTENT LINKED ACCOUNT STORE --------------------
const fs = require("fs");
const path = require("path");

const LINKED_FILE = path.join(__dirname, "linkedAccounts.json");

let linkedAccounts = new Map();
try {
  if (fs.existsSync(LINKED_FILE)) {
    const data = JSON.parse(fs.readFileSync(LINKED_FILE, "utf8"));
    linkedAccounts = new Map(Object.entries(data));
    console.log(`✅ Loaded ${linkedAccounts.size} linked accounts from disk`);
  }
} catch (err) {
  console.error("⚠️ Failed to load linkedAccounts.json:", err);
}

function getLinkedAccount(id) {
  return linkedAccounts.get(id);
}

function linkAccount(id, email) {
  linkedAccounts.set(id, email);
  saveLinkedAccounts();
}

function unlinkAccount(id) {
  linkedAccounts.delete(id);
  saveLinkedAccounts();
}

function saveLinkedAccounts() {
  const obj = Object.fromEntries(linkedAccounts);
  fs.writeFileSync(LINKED_FILE, JSON.stringify(obj, null, 2));
  console.log("💾 linkedAccounts.json updated");
}

// -------------------- GOOGLE GROUP UPDATER --------------------
async function updateGoogleGroups(discordId) {
  try {
    const email = getLinkedAccount(discordId);
    if (!email) {
      console.warn(`[updateGoogleGroups] No linked account for ${discordId}`);
      return { ok: false, error: "No linked account." };
    }

    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) throw new Error("Guild not found.");

    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) throw new Error(`Member ${discordId} not found in guild.`);

    // Current roles on Discord
    const currentRoleIds = member.roles.cache.map(r => r.id);

    const added = [];
    const removed = [];

    for (const [roleId, groupEmail] of Object.entries(ROLE_GROUP_MAP)) {
      if (currentRoleIds.includes(roleId)) {
        added.push(groupEmail);
      } else {
        removed.push(groupEmail);
      }
    }

    // Simulate group updates
    console.log(`🔁 Syncing ${email}`);
    console.log("✅ Adding to:", added);
    console.log("❌ Removing from:", removed);

    await auditLog(
      "Update User Groups",
      `**Email:** ${email}\n**Added:** ${added.join(", ") || "None"}\n**Removed:** ${removed.join(", ") || "None"}`,
      null,
      true
    );

    return { ok: true };
  } catch (err) {
    console.error("updateGoogleGroups Error:", err);
    return { ok: false, error: err.message };
  }
}

// -------------------- OAuth Success (after Google login) --------------------
app.post("/internal/googlelink", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { discordId, email } = req.body;
  if (!discordId || !email) return res.status(400).send("Missing fields");

  try {
    linkAccount(discordId, email); // ✅ Persist in linkedAccounts.json
    console.log(`✅ Linked ${discordId} → ${email}`);
    await auditLog("Google Link", `${discordId} linked ${email}`, null, true);
    res.json({ ok: true });
  } catch (err) {
    console.error("GoogleLink Error:", err);
    res.status(500).send("Failed to link account");
  }
});

app.post("/internal/changeemail", async (req, res) => {
  try {
    if (req.headers["x-sync-token"] !== SYNC_TOKEN)
      return res.status(401).send("Unauthorized");

    const { discordId, newEmail, reason } = req.body || {};
    if (!discordId || !newEmail)
      return res.status(400).send("Missing discordId or newEmail");

    const admin = getAdminClient();
    const oldEmail = await getUser(discordId);
    if (!oldEmail) {
      await saveUser(discordId, newEmail);
      const result = await syncGroups(discordId);
      await auditLog(`[Email Change] Linked new email for ${discordId}: ${newEmail}`);

      // ✅ ADD THESE LINES HERE
      const tag = await getUserTag(discordId);
      const guild = await client.guilds.fetch(GUILD_ID);
      const member = await guild.members.fetch(discordId);
      const username = member.user.tag;
      await updateLinkedSheet(discordId, username, tag, newEmail);
      // ✅ END ADD

      return res.json({ ok: true, ...result, migrated: false });
    }

    const memberGroups = [];
    for (const g of MAPPED_GROUPS) {
      try {
        await admin.members.get({ groupKey: g, memberKey: oldEmail });
        memberGroups.push(g);
      } catch (e) {
        if (e.code !== 404) console.warn(`Old email not in ${g}`);
      }
    }

    const added = [];
    for (const g of memberGroups) {
      try {
        await admin.members.insert({
          groupKey: g,
          requestBody: { email: newEmail, role: "MEMBER" },
        });
        added.push(g);
      } catch (e) {
        if (e.code !== 409) console.error(`Insert ${g} failed:`, e.message);
      }
    }

    const removed = [];
    for (const g of memberGroups) {
      try {
        await admin.members.delete({ groupKey: g, memberKey: oldEmail });
        removed.push(g);
      } catch (e) {
        if (e.code !== 404) console.error(`Delete ${g} failed:`, e.message);
      }
    }

    await saveUser(discordId, newEmail);
    await auditLog(`[Email Transfer] ${oldEmail} → ${newEmail} (discordId=${discordId}) transferred groups: [${added.join(", ")}]`);

    // ✅ ADD THESE LINES HERE TOO (handles both cases)
    const tag = await getUserTag(discordId);
    const guild = await client.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(discordId);
    const username = member.user.tag;
    await updateLinkedSheet(discordId, username, tag, newEmail);
    // ✅ END ADD

    res.json({ ok: true, transferred: added, removed });
  } catch (e) {
    console.error("/internal/changeemail transfer error:", e);
    res.status(500).send("Internal error during email change.");
  }
});

// Unlink
app.post("/internal/unlink", async (req, res) => {
  try {
    if (req.headers["x-sync-token"] !== SYNC_TOKEN)
      return res.status(401).send("Unauthorized");

    const { discordId } = req.body || {};
    if (!discordId) return res.status(400).send("Missing discordId");

    const admin = getAdminClient();
    const email = await getUser(discordId);
    if (!email)
      return res.json({ ok: true, removed: [], note: "No mapping existed" });

    const removed = [];
    for (const g of MAPPED_GROUPS) {
      try {
        await admin.members.delete({ groupKey: g, memberKey: email });
        removed.push(g);
      } catch (e) {
        if (e.code !== 404) console.error("unlink error", g, e.message);
      }
    }

    await deleteUser(discordId);

    // ✅ Remove from Google Sheet
    const removedFromSheet = await removeFromLinkedSheet(discordId);

    await auditLog(
      `[Unlink] ${email} removed from: [${removed.join(", ")}] ${
        removedFromSheet ? "and deleted from sheet." : "(no sheet entry found)"
      }`
    );

    res.json({
      ok: true,
      removed,
      sheet: removedFromSheet ? "removed" : "not found",
    });
  } catch (e) {
    console.error("Unlink error:", e);
    res.status(500).send("Internal unlink error.");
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
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const sheets = google.sheets({ version: "v4", auth });

    // read formatted area
    const read = await sheets.spreadsheets.values.get({
      spreadsheetId: "1Lc_f7K0mWee04oDWOzLIh7L1c8YMNnnMKMvEdICwMQQ",
      range: "LOA!E8:J56",
    });

    const rows = read.data.values || [];
    // find first empty row within template
    let targetRow = 8;
    for (let i = 0; i < 40; i++) {
      const row = rows[i];
      if (!row || row.every(c => !c.trim())) {
        targetRow = 8 + i;
        break;
      }
      targetRow = 8 + rows.length;
    }

    const values = [[tag, username, start, end, `${length} days`, reason]];
    console.log("🪶 Writing LOA entry to row:", targetRow);

    // update instead of append to preserve formatting
    await sheets.spreadsheets.values.update({
      spreadsheetId: "1Lc_f7K0mWee04oDWOzLIh7L1c8YMNnnMKMvEdICwMQQ",
      range: `LOA!E${targetRow}:J${targetRow}`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values },
    });

    res.json({ ok: true, row: targetRow });
  } catch (err) {
    console.error("❌ LOA write error:", err);
    res.status(500).send("Failed to log LOA.");
  }
});

// -------------------- INTERNAL UPDATEUSER --------------------
app.post("/internal/updateuser", async (req, res) => {
  if (req.headers["x-sync-token"] !== SYNC_TOKEN)
    return res.status(401).send("Unauthorized");

  const { discordId } = req.body;
  if (!discordId) return res.status(400).send("Missing Discord ID");

  try {
    // Check if this user is linked
    const googleEmail = await getUser(discordId);
    if (!googleEmail) {
      console.log(`[updateuser] No linked account for ${discordId}`);
      await auditLog(`❌ [Update User Skipped] No linked account for <@${discordId}>`);
      return res.status(404).json({ ok: false, error: "No linked account." });
    }

    // Run your existing syncGroups logic
    const { added, removed } = await syncGroups(discordId);
    console.log(`[updateuser] Synced ${googleEmail}: added [${added}], removed [${removed}]`);
    await auditLog(
      `✅ [Update User] ${googleEmail} synced for Discord ${discordId}\nAdded: ${added.join(", ") || "None"}\nRemoved: ${removed.join(", ") || "None"}`
    );

    res.json({ ok: true, added, removed });
  } catch (err) {
    console.error("UpdateUser Error:", err);
    await auditLog(`[Update User Error] ${err.message}`);
    res.status(500).send("Failed to update user");
  }
});

// Wake
app.get("/wake", (_req, res) => {
  console.log("[WAKE] Ping received.");
  res.send("✅ Server awake and bot online.");
});

// ---------- Start Server ----------
app.listen(PORT, () => console.log(`🚀 Running on ${BASE_URL}`));

// ---------- Load Bot ----------
const exported = require("./bot.js");
client = exported?.client;
module.exports = { syncGroups };