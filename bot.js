// bot.js — owns the Discord client, commands + exports client
require("dotenv").config();
const { Client, GatewayIntentBits, PermissionsBitField } = require("discord.js");
const fetch = require("node-fetch");

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const BASE_URL = process.env.BASE_URL;
const SYNC_TOKEN = process.env.SYNC_TOKEN;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once("ready", () => {
  console.log(`🤖 Bot online as ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  // 1) Ping
  if (message.content === "!ping") {
    return message.reply("🏓 Pong!");
  }

  // 2) Google link — sends DM
  if (message.content === "!googlelink") {
    const link = `${BASE_URL}/auth/link?discordId=${message.author.id}`;
    try {
      await message.author.send(`🔗 Link your Google Account:\n${link}`);
      await message.reply("📩 Check your DMs to continue Google verification.");
    } catch {
      await message.reply("❌ I couldn't DM you. Open your DMs and try again.");
    }
    return;
  }

  // 3) Wake server (Render free tier) — WAKE A (simple 5s wait)
  if (message.content === "!wakebot") {
    const url = `${BASE_URL}/wake`;
    await message.reply("⏳ Waking the service… give it ~5 seconds.");
    try {
      await fetch(url);
      setTimeout(() => message.reply("✅ Bot is awake and ready!"), 5000);
    } catch {
      message.reply("⚠️ Could not reach service — try again shortly.");
    }
    return;
  }

  // 4) Change email + force strict sync
  if (message.content.startsWith("!changeemail ")) {
    const newEmail = message.content.trim().split(/\s+/)[1];
    if (!newEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
      return message.reply("❌ Usage: `!changeemail you@example.com`");
    }

    try {
      const res = await fetch(`${BASE_URL}/internal/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-token": SYNC_TOKEN,
        },
        body: JSON.stringify({
          discordId: message.author.id,
          newEmail,
          reason: "changeemail",
        }),
      });

      if (res.ok) {
        const data = await res.json();
        await message.reply(
          `✅ Updated your email to **${newEmail}** and synced.\nAdded: [${data.added.join(", ") || "None"}] • Removed: [${data.removed.join(", ") || "None"}]`
        );
      } else if (res.status === 401) {
        await message.reply("⚠️ Sync refused (auth). Admin must set the same SYNC_TOKEN on bot & server.");
      } else {
        await message.reply("⚠️ Sync server error. Try again later.");
      }
    } catch (e) {
      console.error("!changeemail error:", e?.message || e);
      await message.reply("❌ Could not update your email right now. Try again later.");
    }
    return;
  }

  // 5) Unlink (admin-only): remove from all mapped groups and delete DB row
  if (message.content.startsWith("!unlink ")) {
    // require Manage Guild permission or allow guild owner
    const isAdmin =
      message.member?.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
      message.author.id === message.guild?.ownerId;

    if (!isAdmin) {
      return message.reply("❌ You need **Manage Server** permission to use `!unlink`.");
    }

    const target =
      message.mentions.users.first()?.id ||
      message.content.trim().split(/\s+/)[1];
    if (!target) {
      return message.reply("❌ Usage: `!unlink @user` or `!unlink <discordId>`");
    }

    try {
      const res = await fetch(`${BASE_URL}/internal/unlink`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-token": SYNC_TOKEN,
        },
        body: JSON.stringify({
          discordId: target,
          reason: `manual unlink by ${message.author.tag} (${message.author.id})`,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        await message.reply(
          `🧹 Unlinked <@${target}>. Removed from: [${(data.removed || []).join(", ") || "None"}]`
        );
      } else if (res.status === 401) {
        await message.reply("⚠️ Unlink refused (auth). SYNC_TOKEN mismatch.");
      } else {
        await message.reply("⚠️ Unlink server error. Check logs.");
      }
    } catch (e) {
      console.error("!unlink error:", e?.message || e);
      await message.reply("❌ Could not unlink right now. Try again later.");
    }
    return;
  }
});

// Login the bot once
client.login(DISCORD_TOKEN);

// export client for server.js (audit + sync use it)
module.exports = { client };
