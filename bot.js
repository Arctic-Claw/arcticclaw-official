// bot.js — Slash commands, reactions, embed audit logs, and admin announcements
require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  EmbedBuilder,
  PermissionFlagsBits,
  ActivityType
} = require("discord.js");
const fetch = require("node-fetch");

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const BASE_URL = process.env.BASE_URL;
const SYNC_TOKEN = process.env.SYNC_TOKEN;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ]
});

// ---------- Slash Command Definitions ----------
const commands = [
  { name: "googlelink", description: "Get your Google link verification DM." },
  {
    name: "changeemail",
    description: "Change your linked Google email.",
    options: [{ name: "email", description: "Your new Google email.", type: 3, required: true }]
  },
  { name: "unlink", description: "Unlink your Google account." },
  { name: "wake", description: "Wake up the Render server (if sleeping)." },
  {
    name: "announce",
    description: "Make an announcement (Admin only).",
    default_member_permissions: PermissionFlagsBits.Administrator.toString(),
    options: [
      { name: "title", description: "Announcement title", type: 3, required: true },
      { name: "message", description: "Announcement body", type: 3, required: true },
      { name: "pingrole", description: "Role to ping", type: 8, required: false }
    ]
  }
];

const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
(async () => {
  try {
    console.log("🌀 Registering slash commands...");
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log("✅ Slash commands registered.");
  } catch (err) {
    console.error("Command registration failed:", err);
  }
})();

// ---------- Embed Audit Logger ----------
async function embedAudit(command, description, user, success = true) {
  const color = "#cb953a";
  const channel = await client.channels.fetch(AUDIT_CHANNEL_ID).catch(() => null);
  if (!channel) return;

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(success ? `✅ ${command}` : `⚠️ ${command}`)
    .setDescription(description)
    .setFooter({
      text: `Executed by ${user?.tag || "System"}`,
      iconURL: user?.displayAvatarURL() || null
    })
    .setTimestamp();

  await channel.send({ embeds: [embed] }).catch(() => {});
}

// ---------- Interaction Handler ----------
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const name = interaction.commandName;
  const user = interaction.user;

  try {
    switch (name) {
      // ---- /googlelink ----
      case "googlelink": {
        const link = `${BASE_URL}/auth/link?discordId=${user.id}`;
        try {
          await user.send(`🔗 Link your Google Account:\n${link}`);
          await interaction.reply({ content: "📩 Check your DMs to continue Google verification.", ephemeral: true });
          await embedAudit("Google Link", `Sent DM with link: ${link}`, user);
          await interaction.react?.("✅").catch(() => {});
        } catch {
          await interaction.reply({ content: "❌ I couldn't DM you. Please open your DMs.", ephemeral: true });
          await embedAudit("Google Link Failed", `Could not DM ${user.tag}`, user, false);
          await interaction.react?.("❌").catch(() => {});
        }
        break;
      }

      // ---- /changeemail ----
      case "changeemail": {
        const newEmail = interaction.options.getString("email");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
          await interaction.reply({ content: "❌ Invalid email format.", ephemeral: true });
          await interaction.react?.("❌").catch(() => {});
          return;
        }

        await interaction.deferReply({ ephemeral: true });
        try {
          await fetch(`${BASE_URL}/wake`);
          await new Promise(r => setTimeout(r, 1000));

          const res = await fetch(`${BASE_URL}/internal/changeemail`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
            body: JSON.stringify({
              discordId: user.id,
              newEmail,
              reason: "Email changed via /changeemail"
            })
          });

          if (res.ok) {
            await interaction.editReply(`✅ Email updated to **${newEmail}** and re-synced.`);
            await embedAudit("Email Change", `New email: **${newEmail}**`, user);
            await interaction.react?.("✅").catch(() => {});
          } else {
            await interaction.editReply("❌ Failed to update email. Try again later.");
            await embedAudit("Email Change Failed", `Attempted change to: ${newEmail}`, user, false);
            await interaction.react?.("❌").catch(() => {});
          }
        } catch (e) {
          await interaction.editReply("⚠️ Could not reach sync server.");
          await embedAudit("Email Change Error", e.message, user, false);
          await interaction.react?.("❌").catch(() => {});
        }
        break;
      }

      // ---- /unlink ----
      case "unlink": {
        await interaction.deferReply({ ephemeral: true });
        try {
          await fetch(`${BASE_URL}/wake`);
          await new Promise(r => setTimeout(r, 1000));

          const res = await fetch(`${BASE_URL}/internal/unlink`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
            body: JSON.stringify({ discordId: user.id, reason: "Manual unlink via /unlink" })
          });

          if (res.ok) {
            await interaction.editReply("✅ Successfully unlinked your Google account.");
            await embedAudit("Unlink", "User unlinked their Google account.", user);
            await interaction.react?.("✅").catch(() => {});
          } else {
            await interaction.editReply("⚠️ Could not reach sync server.");
            await embedAudit("Unlink Failed", "Sync server unreachable.", user, false);
            await interaction.react?.("❌").catch(() => {});
          }
        } catch (e) {
          await interaction.editReply("⚠️ Could not reach sync server.");
          await embedAudit("Unlink Error", e.message, user, false);
          await interaction.react?.("❌").catch(() => {});
        }
        break;
      }

      // ---- /wake ----
      case "wake": {
        await interaction.deferReply({ ephemeral: true });
        try {
          await fetch(`${BASE_URL}/wake`);
          await new Promise(r => setTimeout(r, 2000));
          await interaction.editReply("✅ Render service is awake and ready!");
          await embedAudit("Wake", "Render service manually woken by user.", user);
          await interaction.react?.("✅").catch(() => {});
        } catch (e) {
          await interaction.editReply("⚠️ Could not reach Render service.");
          await embedAudit("Wake Error", e.message, user, false);
          await interaction.react?.("❌").catch(() => {});
        }
        break;
      }

      // ---- /announce ----
      case "announce": {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          await interaction.reply({ content: "❌ You must be an admin to use this.", ephemeral: true });
          await embedAudit("Announce Denied", `${user.tag} tried to use /announce.`, user, false);
          await interaction.react?.("❌").catch(() => {});
          return;
        }

        const title = interaction.options.getString("title");
        const message = interaction.options.getString("message");
        const pingRole = interaction.options.getRole("pingrole");

        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle(title)
          .setDescription(message)
          .setFooter({ text: `Announced by ${user.tag}`, iconURL: user.displayAvatarURL() })
          .setTimestamp();

        const content = pingRole ? `${pingRole}` : null;

        await interaction.channel.send({ content, embeds: [embed] });
        await interaction.reply({ content: "📢 Announcement sent!", ephemeral: true });
        const details = `**Title:** ${title}\n**Pinged Role:** ${pingRole ? pingRole.name : "None"}\n**Message:** ${message}`;
        await embedAudit("Announcement", details, user);
        await interaction.react?.("✅").catch(() => {});
        break;
      }

      default:
        await interaction.reply({ content: "❌ Unknown command.", ephemeral: true });
        await embedAudit("Unknown Command", `User ran: /${name}`, user, false);
        await interaction.react?.("❌").catch(() => {});
    }
  } catch (err) {
    console.error(`Command /${name} failed:`, err);
    await interaction.reply({ content: "⚠️ Command failed. Check logs.", ephemeral: true });
    await embedAudit("Command Error", err.message, user, false);
    await interaction.react?.("❌").catch(() => {});
  }
});

// ---------- Status ----------
client.once("ready", () => {
  console.log(`🤖 Logged in as ${client.user.tag}`);
  client.user.setActivity("/help | Sovrani Docs", { type: ActivityType.Watching });
});

client.login(DISCORD_TOKEN);

// Export client
module.exports = { client };