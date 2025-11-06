// bot.js — owns the Discord client, slash commands + legacy "!" support + exports client
require("dotenv").config();
const { Client, GatewayIntentBits, PermissionsBitField, REST, Routes } = require("discord.js");
const fetch = require("node-fetch");

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const APPLICATION_ID = process.env.APPLICATION_ID; // your bot's application/client ID
const GUILD_ID = process.env.GUILD_ID;             // guild-scoped registration for instant updates
const BASE_URL = process.env.BASE_URL;
const SYNC_TOKEN = process.env.SYNC_TOKEN;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // only needed for legacy "!" commands
  ],
});

/* ===========================
   1) Slash Command Definitions
   =========================== */
const slashCommands = [
  {
    name: "ping",
    description: "Check if the bot is online.",
  },
  {
    name: "googlelink",
    description: "DMs you a link to connect your Google account.",
  },
  {
    name: "wakebot",
    description: "Wake the Render server (free-tier).",
  },
  {
    name: "changeemail",
    description: "Update your linked Google email and re-sync your groups.",
    options: [
      {
        name: "email",
        description: "Your new Google email (you@domain.com)",
        type: 3, // STRING
        required: true,
      },
    ],
  },
  {
    name: "unlink",
    description: "Admin: Unlink a user and remove them from mapped Google Groups.",
    options: [
      {
        name: "user",
        description: "User to unlink",
        type: 6, // USER
        required: true,
      },
    ],
  },
];

/* ===================================
   2) Register slash commands (per guild)
   =================================== */
async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(APPLICATION_ID, GUILD_ID), {
    body: slashCommands,
  });
  console.log("✅ Slash commands registered for guild:", GUILD_ID);
}

/* ===========================
   3) Ready
   =========================== */
client.once("ready", async () => {
  console.log(`🤖 Bot online as ${client.user.tag}`);
  try {
    await registerCommands();
  } catch (e) {
    console.error("Slash registration failed:", e?.message || e);
  }
});

/* ===========================
   4) Slash Command Handler
   =========================== */
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const name = interaction.commandName;

  // /ping
  if (name === "ping") {
    return interaction.reply({ content: "🏓 Pong!", ephemeral: true });
  }

  // /googlelink
  if (name === "googlelink") {
    const link = `${BASE_URL}/auth/link?discordId=${interaction.user.id}`;
    try {
      await interaction.user.send(`🔗 Link your Google Account:\n${link}`);
      return interaction.reply({
        content: "📩 I DM’d you the Google linking link. Check your DMs.",
        ephemeral: true,
      });
    } catch {
      return interaction.reply({
        content: "❌ I couldn't DM you. Open your DMs and try again.",
        ephemeral: true,
      });
    }
  }

  // /wakebot  (WAKE A: simple 5s wait)
  if (name === "wakebot") {
    await interaction.reply({ content: "⏳ Waking the service… give it ~5 seconds.", ephemeral: true });
    try {
      await fetch(`${BASE_URL}/wake`);
      setTimeout(() => {
        interaction.followUp({ content: "✅ Bot is awake and ready!", ephemeral: true }).catch(() => {});
      }, 5000);
    } catch {
      interaction.followUp({ content: "⚠️ Could not reach service — try again shortly.", ephemeral: true }).catch(() => {});
    }
    return;
  }

  // /changeemail email:<string>
  if (name === "changeemail") {
    const newEmail = interaction.options.getString("email", true);

    // Simple validation
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
      return interaction.reply({ content: "❌ That doesn't look like a valid email.", ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      const res = await fetch(`${BASE_URL}/internal/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-token": SYNC_TOKEN,
        },
        body: JSON.stringify({
          discordId: interaction.user.id,
          newEmail,
          reason: "slash-changeemail",
        }),
      });

      if (res.ok) {
        const data = await res.json();
        return interaction.editReply(
          `✅ Updated your email to **${newEmail}** and synced.\nAdded: [${data.added?.join(", ") || "None"}] • Removed: [${data.removed?.join(", ") || "None"}]`
        );
      } else if (res.status === 401) {
        return interaction.editReply("⚠️ Sync refused (auth). Admin must set the same SYNC_TOKEN on bot & server.");
      } else {
        return interaction.editReply("⚠️ Sync server error. Try again later.");
      }
    } catch (e) {
      console.error("/changeemail error:", e?.message || e);
      return interaction.editReply("❌ Could not update your email right now. Try again later.");
    }
  }

  // /unlink user:<user>  (admin-only)
  if (name === "unlink") {
    const targetUser = interaction.options.getUser("user", true);

    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    const isAdmin =
      member?.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
      interaction.user.id === interaction.guild?.ownerId;

    if (!isAdmin) {
      return interaction.reply({
        content: "❌ You need **Manage Server** permission to use `/unlink`.",
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      const res = await fetch(`${BASE_URL}/internal/unlink`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-token": SYNC_TOKEN,
        },
        body: JSON.stringify({
          discordId: targetUser.id,
          reason: `slash-unlink by ${interaction.user.tag} (${interaction.user.id})`,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        return interaction.editReply(
          `🧹 Unlinked <@${targetUser.id}>. Removed from: [${(data.removed || []).join(", ") || "None"}]`
        );
      } else if (res.status === 401) {
        return interaction.editReply("⚠️ Unlink refused (auth). SYNC_TOKEN mismatch.");
      } else {
        return interaction.editReply("⚠️ Unlink server error. Check logs.");
      }
    } catch (e) {
      console.error("/unlink error:", e?.message || e);
      return interaction.editReply("❌ Could not unlink right now. Try again later.");
    }
  }
});

/* ===========================
   5) Legacy "!" commands (optional)
   =========================== */
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  // keep these only while you transition
  if (message.content === "!ping") return message.reply("🏓 Pong!");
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
  if (message.content === "!wakebot") {
    await message.reply("⏳ Waking the service… give it ~5 seconds.");
    try {
      await fetch(`${BASE_URL}/wake`);
      setTimeout(() => message.reply("✅ Bot is awake and ready!"), 5000);
    } catch {
      message.reply("⚠️ Could not reach service — try again shortly.");
    }
    return;
  }
  if (message.content.startsWith("!changeemail ")) {
    const newEmail = message.content.trim().split(/\s+/)[1];
    if (!newEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
      return message.reply("❌ Usage: `!changeemail you@example.com`");
    }
    try {
      const res = await fetch(`${BASE_URL}/internal/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
        body: JSON.stringify({ discordId: message.author.id, newEmail, reason: "legacy-changeemail" }),
      });
      if (res.ok) {
        const data = await res.json();
        await message.reply(`✅ Updated to **${newEmail}** and synced.\nAdded: [${data.added?.join(", ") || "None"}] • Removed: [${data.removed?.join(", ") || "None"}]`);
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
  if (message.content.startsWith("!unlink ")) {
    const isAdmin = message.member?.permissions.has(PermissionsBitField.Flags.ManageGuild) || message.author.id === message.guild?.ownerId;
    if (!isAdmin) return message.reply("❌ You need **Manage Server** permission to use `!unlink`.");
    const target = message.mentions.users.first()?.id || message.content.trim().split(/\s+/)[1];
    if (!target) return message.reply("❌ Usage: `!unlink @user` or `!unlink <discordId>`");
    try {
      const res = await fetch(`${BASE_URL}/internal/unlink`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
        body: JSON.stringify({ discordId: target, reason: `legacy-unlink by ${message.author.tag} (${message.author.id})` }),
      });
      if (res.ok) {
        const data = await res.json();
        await message.reply(`🧹 Unlinked <@${target}>. Removed from: [${(data.removed || []).join(", ") || "None"}]`);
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

/* ===========================
   6) Login & export
   =========================== */
client.login(DISCORD_TOKEN);
module.exports = { client };
