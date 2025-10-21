const { Client, GatewayIntentBits } = require("discord.js");
const fetch = require("node-fetch");                       // for wake + internal sync calls
const { saveUser, updateUserEmail } = require("./db");     // update mapping
require("dotenv").config();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

// Simple audit helper (bot-side). If AUDIT_CHANNEL_ID not set, logs to console.
async function audit(text) {
  console.log("[AUDIT]", text);
  try {
    const channelId = process.env.AUDIT_CHANNEL_ID;
    if (!channelId) return;
    const channel = await client.channels.fetch(channelId);
    await channel.send(text);
  } catch (e) {
    console.error("[AUDIT] send failed:", e?.message || e);
  }
}

client.once("ready", () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
});

// Commands
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  // !ping
  if (message.content === "!ping") {
    return message.reply("Pong! 🏓");
  }

  // !googlelink
  if (message.content === "!googlelink") {
    const link = `${process.env.BASE_URL}/auth/link?discordId=${message.author.id}`;
    try {
      await message.author.send(`Click here to link your Google account: ${link}`);
      await message.reply("📩 Check your DMs to continue Google verification.");
      await audit(`[Google Link DM] Sent to ${message.author.tag} (${message.author.id})`);
    } catch {
      await message.reply("❌ I couldn't DM you. Open your DMs and try again.");
    }
    return;
  }

  // !wakebot (Render free-tier wake)
  if (message.content === "!wakebot") {
    const url = `${process.env.BASE_URL}/wake`;
    await message.reply("⏳ Waking the service… give it a few seconds.");
    try {
      await fetch(url);
      setTimeout(() => {
        message.reply("✅ Bot is online and ready!");
      }, 5000);
      await audit(`[Wake] invoked by ${message.author.tag} (${message.author.id})`);
    } catch {
      message.reply("⚠️ Could not reach the service — try again in a moment.");
    }
    return;
  }

  // !changeemail new@example.com
  if (message.content.startsWith("!changeemail ")) {
    const parts = message.content.trim().split(/\s+/);
    const newEmail = parts[1];

    if (!newEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
      return message.reply("❌ Please provide a valid email. Example: `!changeemail your.name@example.com`");
    }

    try {
      // Save/update locally
      const existed = await updateUserEmail(message.author.id, newEmail).catch(() => false);
      if (!existed) {
        // If no existing row, insert it
        await saveUser(message.author.id, newEmail);
      }

      await message.reply(`✅ Updated your email to **${newEmail}**. Syncing your groups now…`);
      await audit(`[Email Changed] ${message.author.tag} (${message.author.id}) -> ${newEmail}`);

      // Ask server to run strict sync immediately (secure internal endpoint)
      const resp = await fetch(`${process.env.BASE_URL}/internal/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-token": process.env.SYNC_TOKEN || ""
        },
        body: JSON.stringify({ discordId: message.author.id, reason: "changeemail" })
      });

      if (resp.ok) {
        const data = await resp.json();
        await message.reply(`🔁 Sync complete. Added: [${data.added.join(", ") || "None"}], Removed: [${data.removed.join(", ") || "None"}].`);
      } else if (resp.status === 401) {
        await message.reply("⚠️ Sync server refused the request (auth). Ask an admin to set `SYNC_TOKEN` on the server.");
      } else {
        await message.reply("⚠️ Sync server error. Try again later.");
      }
    } catch (e) {
      console.error("!changeemail error:", e?.message || e);
      await message.reply("❌ Could not update your email right now. Try again later.");
    }

    return;
  }
});

client.login(process.env.DISCORD_TOKEN);
