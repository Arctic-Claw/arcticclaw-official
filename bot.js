// bot.js — owns the Discord client, commands + exports client
require("dotenv").config();
const { Client, GatewayIntentBits } = require("discord.js");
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

// Simple log
client.once("ready", () => {
  console.log(`🤖 Bot online as ${client.user.tag}`);
});

// Commands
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

  // 3) Wake server (Render free tier)
  if (message.content === "!wakebot") {
    const url = `${BASE_URL}/wake`;
    await message.reply("⏳ Waking the service… give it 5 seconds.");
    try {
      await fetch(url);
      setTimeout(() => message.reply("✅ Bot is awake and ready!"), 5000);
    } catch {
      message.reply("⚠️ Could not reach service — try again shortly.");
    }
    return;
  }

  // 4) Change email command
  if (message.content.startsWith("!changeemail ")) {
    const newEmail = message.content.split(" ")[1];
    if (!newEmail || !newEmail.includes("@")) {
      return message.reply("❌ Usage: `!changeemail you@example.com`");
    }

    try {
      const res = await fetch(`${BASE_URL}/internal/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-token": SYNC_TOKEN,
        },
        body: JSON.stringify({ discordId: message.author.id, reason: "Email changed" }),
      });

      if (res.status === 200) {
        await message.reply(`✅ Email updated and groups re-synced for **${newEmail}**`);
      } else {
        await message.reply("⚠️ Email updated, but sync server returned an error. Check logs.");
      }
    } catch (err) {
      console.error(err);
      message.reply("❌ Failed to update email. Check logs.");
    }
    return;
  }
});

// Login the bot
client.login(DISCORD_TOKEN);

// export client for server.js (audit + sync use it)
module.exports = { client };

client.login(process.env.DISCORD_TOKEN);