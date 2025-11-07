// server.js — Sovrani Documents Sync API (Render compatible)
require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const { client } = require("./bot");

const app = express();
app.use(cors());
app.use(bodyParser.json());

const PORT = process.env.PORT || 3000;
const SYNC_TOKEN = process.env.SYNC_TOKEN;

// ✅ In-memory store (replace with database in future)
let linkedAccounts = {}; // { discordId: { email, timestamp } }

// ✅ Middleware — Token Verification
function verifyToken(req, res, next) {
  const token = req.headers["x-sync-token"];
  if (token !== SYNC_TOKEN) {
    return res.status(403).json({ success: false, message: "Invalid sync token." });
  }
  next();
}

// ---------- Wake Endpoint ----------
app.get("/wake", (req, res) => {
  res.status(200).send("✅ Sovrani Sync Server Active");
});

// ---------- Auth Link Placeholder ----------
app.get("/auth/link", (req, res) => {
  const discordId = req.query.discordId;
  if (!discordId) return res.status(400).send("Missing Discord ID.");

  res.send(`
    <h2>🔗 Sovrani Account Link</h2>
    <p>This endpoint is a placeholder for linking your Google account.</p>
    <p>Discord ID: <b>${discordId}</b></p>
  `);
});

// ---------- Change Email ----------
app.post("/internal/changeemail", verifyToken, (req, res) => {
  const { discordId, newEmail, reason } = req.body;

  if (!discordId || !newEmail)
    return res.status(400).json({ success: false, message: "Missing parameters." });

  // Prevent duplicate email use across accounts
  for (const id in linkedAccounts) {
    if (linkedAccounts[id].email === newEmail && id !== discordId) {
      return res.status(400).json({
        success: false,
        message: "This email is already linked to another Discord account.",
      });
    }
  }

  linkedAccounts[discordId] = { email: newEmail, updated: Date.now(), reason };
  console.log(`📧 Updated: ${discordId} → ${newEmail}`);

  res.status(200).json({ success: true, message: "Email updated and re-synced." });
});

// ---------- Unlink ----------
app.post("/internal/unlink", verifyToken, (req, res) => {
  const { discordId, reason } = req.body;

  if (!discordId)
    return res.status(400).json({ success: false, message: "Missing Discord ID." });

  if (!linkedAccounts[discordId]) {
    return res.status(404).json({ success: false, message: "No linked account found." });
  }

  delete linkedAccounts[discordId];
  console.log(`🗑️ Unlinked Discord ID: ${discordId}`);

  res.status(200).json({ success: true, message: "Account unlinked successfully." });
});

// ---------- Status ----------
app.get("/", (req, res) => {
  res.send("🌐 Sovrani Documents Sync API is running!");
});

// ---------- Server Start ----------
app.listen(PORT, () => {
  console.log(`🚀 Running on https://google-link-eaoq.onrender.com`);
});