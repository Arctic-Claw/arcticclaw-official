// bot.js — Sovrani Documents Discord Bot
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

// ---------- Register Slash Commands ----------
const commands = [
  { name: "help", description: "List all Sovrani bot commands." },
  { name: "googlelink", description: "Link your Google account via DM." },
  {
    name: "changeemail",
    description: "Change your linked Google email.",
    options: [{ name: "email", description: "Your new Google email", type: 3, required: true }]
  },
  { name: "unlink", description: "Unlink your Google account." },
  { name: "wake", description: "Wake up the Render server (if asleep)." },
  {
    name: "announce",
    description: "Post an announcement (Admins only).",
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
    console.error("❌ Command registration failed:", err);
  }
})();

// ---------- Helper: Audit Log Embed ----------
async function embedAudit(command, description, user, success = true) {
  try {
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
    await channel.send({ embeds: [embed] });
  } catch (e) {
    console.error("[AUDIT] Failed:", e.message);
  }
}

// ---------- Command Handler ----------
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const name = interaction.commandName;
  const user = interaction.user;

  try {
    switch (name) {
      // /help
      case "help": {
        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle("📘 Sovrani Bot Help")
          .setDescription(`
**/googlelink** — Link your Google account.  
**/changeemail** — Change your linked email.  
**/unlink** — Unlink your Google account.  
**/wake** — Wake the Render server.  
**/announce** — Admin only announcement command.
`)
          .setFooter({ text: "Sovrani Documents", iconURL: client.user.displayAvatarURL() })
          .setTimestamp();

        await interaction.reply({ embeds: [embed], ephemeral: true });
        await embedAudit("Help", "Displayed help menu", user);
        break;
      }

      // /googlelink
      case "googlelink": {
        const link = `${BASE_URL}/auth/link?discordId=${user.id}`;
        try {
          await user.send(`🔗 Link your Google Account:\n${link}`);
          await interaction.reply({ content: "📩 Check your DMs to continue verification.", ephemeral: true });
          await embedAudit("Google Link", `DM sent to ${user.tag}`, user);
        } catch {
          await interaction.reply({ content: "❌ I couldn't DM you. Please open your DMs.", ephemeral: true });
          await embedAudit("Google Link Failed", "Could not send DM.", user, false);
        }
        break;
      }

      // /changeemail
      case "changeemail": {
        const newEmail = interaction.options.getString("email");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
          await interaction.reply({ content: "❌ Invalid email format.", ephemeral: true });
          await embedAudit("Change Email", "Invalid email format entered.", user, false);
          return;
        }

        await interaction.deferReply({ ephemeral: true });
        try {
          const res = await fetch(`${BASE_URL}/internal/changeemail`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
            body: JSON.stringify({ discordId: user.id, newEmail, reason: "Changed via /changeemail" })
          });

          if (res.ok) {
            await interaction.editReply(`✅ Email updated to **${newEmail}** and re-synced.`);
            await embedAudit("Change Email", `Email changed to ${newEmail}`, user);
          } else {
            await interaction.editReply("⚠️ Could not reach sync server.");
            await embedAudit("Change Email Failed", "Sync server error.", user, false);
          }
        } catch (e) {
          await interaction.editReply("⚠️ Could not reach sync server.");
          await embedAudit("Change Email Error", e.message, user, false);
        }
        break;
      }

      // /unlink
      case "unlink": {
        await interaction.deferReply({ ephemeral: true });
        try {
          const res = await fetch(`${BASE_URL}/internal/unlink`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
            body: JSON.stringify({ discordId: user.id, reason: "Manual unlink via /unlink" })
          });

          if (res.ok) {
            await interaction.editReply("✅ Successfully unlinked your Google account.");
            await embedAudit("Unlink", "User unlinked their account.", user);
          } else {
            await interaction.editReply("⚠️ Could not reach sync server.");
            await embedAudit("Unlink Failed", "Sync server unreachable.", user, false);
          }
        } catch (e) {
          await interaction.editReply("⚠️ Could not reach sync server.");
          await embedAudit("Unlink Error", e.message, user, false);
        }
        break;
      }

      // /wake
      case "wake": {
        await interaction.deferReply({ ephemeral: true });
        try {
          await fetch(`${BASE_URL}/wake`);
          await interaction.editReply("✅ Render service is awake and ready!");
          await embedAudit("Wake", "Render server pinged.", user);
        } catch (e) {
          await interaction.editReply("⚠️ Could not reach server.");
          await embedAudit("Wake Error", e.message, user, false);
        }
        break;
      }

      // /announce
      case "announce": {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          await interaction.reply({ content: "❌ Only admins can use this command.", ephemeral: true });
          await embedAudit("Announce Denied", "Non-admin attempted announcement.", user, false);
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

        await interaction.channel.send({ content: pingRole ? `${pingRole}` : null, embeds: [embed] });
        await interaction.reply({ content: "📢 Announcement sent.", ephemeral: true });
        await embedAudit("Announcement", `**${title}** — ${message}`, user);
        break;
      }
    }
  } catch (err) {
    console.error(`❌ Command /${name} failed:`, err);
    await interaction.reply({ content: "⚠️ Command failed. Check logs.", ephemeral: true });
    await embedAudit("Command Error", err.message, user, false);
  }
});

// ---------- Status ----------
client.once("ready", () => {
  console.log(`🤖 Logged in as ${client.user.tag}`);
  client.user.setActivity("/help | Sovrani Docs", { type: ActivityType.Watching });
});

client.login(DISCORD_TOKEN);

// Export client for server.js
module.exports = { client };