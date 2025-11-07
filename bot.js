// bot.js — Sovrani Documents Discord Bot
require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  EmbedBuilder,
  PermissionFlagsBits,
  ActivityType,
  ChannelType,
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
    GatewayIntentBits.DirectMessages,
  ],
});

// ---------- Slash Command Registration ----------
const commands = [
  { name: "help", description: "List all Sovrani bot commands." },
  { name: "googlelink", description: "Link your Google account via DM." },
  {
    name: "changeemail",
    description: "Change your linked Google email.",
    options: [
      {
        name: "email",
        description: "Your new Google email",
        type: 3,
        required: true,
      },
    ],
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
      { name: "channel", description: "Channel to send announcement", type: 7, required: true },
      { name: "pingrole", description: "Role to ping", type: 8, required: false },
    ],
  },
];

const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
(async () => {
  try {
    console.log("🌀 Registering slash commands...");
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), {
      body: commands,
    });
    console.log("✅ Slash commands registered");
  } catch (err) {
    console.error("❌ Command registration failed:", err);
  }
})();

// ---------- Helper: Audit Log ----------
async function embedAudit(title, desc, user, success = true) {
  try {
    const color = success ? "#cb953a" : "#d4a259";
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID).catch(() => null);
    if (!channel) return;
    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(success ? `🟢 ${title}` : `⚠️ ${title}`)
      .setDescription(desc)
      .setFooter({
        text: `Executed by ${user?.tag || "System"}`,
        iconURL: user?.displayAvatarURL() || null,
      })
      .setTimestamp();
    await channel.send({ embeds: [embed] });
  } catch (e) {
    console.error("[AUDIT ERROR]", e.message);
  }
}

// ---------- Command Handler ----------
client.on("interactionCreate", async (i) => {
  if (!i.isChatInputCommand()) return;
  const n = i.commandName;
  const u = i.user;

  try {
    switch (n) {
      // ---------------- Help ----------------
      case "help": {
        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle("📘 Sovrani Bot Commands")
          .setDescription(`
**/googlelink** — Link your Google account.  
**/changeemail** — Change your linked email.  
**/unlink** — Unlink your Google account.  
**/announce** — Admin-only announcement.  
**/wake** — Wake the Render server.
`)
          .setFooter({ text: "Sovrani Documents", iconURL: client.user.displayAvatarURL() })
          .setTimestamp();

        await i.reply({ embeds: [embed], flags: 64 });
        await embedAudit("Help", "Displayed help menu.", u);
        break;
      }

      // ---------------- Google Link ----------------
      case "googlelink": {
        const link = `${BASE_URL}/auth/link?discordId=${u.id}`;
        try {
          await u.send(`🔗 Link your Google Account:\n${link}`);
          await i.reply({ content: "📩 Check your DMs to continue Google verification.", flags: 64 });
          await embedAudit("Google Link", `DM sent to ${u.tag}`, u);
        } catch {
          await i.reply({ content: "❌ I couldn't DM you. Open your DMs.", flags: 64 });
          await embedAudit("Google Link Failed", "Could not send DM.", u, false);
        }
        break;
      }

      // ---------------- Change Email ----------------
      case "changeemail": {
        const newEmail = i.options.getString("email");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
          await i.reply({ content: "❌ Invalid email format.", flags: 64 });
          await embedAudit("Change Email", "Invalid email format entered.", u, false);
          return;
        }

        await i.deferReply({ flags: 64 });
        try {
          const res = await fetch(`${BASE_URL}/internal/changeemail`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sync-token": SYNC_TOKEN.toString(),
            },
            body: JSON.stringify({
              discordId: u.id,
              newEmail,
              reason: "Changed via /changeemail",
            }),
          });

          if (res.ok) {
            await i.editReply(`✅ Email updated to **${newEmail}** and groups re-synced.`);
            await embedAudit("Change Email", `Updated to ${newEmail}`, u);
          } else {
            await i.editReply("⚠️ Could not reach sync server.");
            await embedAudit("Change Email Failed", "Sync server error.", u, false);
          }
        } catch (err) {
          await i.editReply("⚠️ Could not reach sync server.");
          await embedAudit("Change Email Error", err.message, u, false);
        }
        break;
      }

      // ---------------- Unlink ----------------
      case "unlink": {
        await i.deferReply({ flags: 64 });
        try {
          const res = await fetch(`${BASE_URL}/internal/unlink`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sync-token": SYNC_TOKEN.toString(),
            },
            body: JSON.stringify({
              discordId: u.id,
              reason: "Manual unlink via /unlink",
            }),
          });

          if (res.ok) {
            await i.editReply("✅ Successfully unlinked your Google account and removed groups.");
            await embedAudit("Unlink", "User unlinked their account.", u);
          } else {
            await i.editReply("⚠️ Could not reach sync server.");
            await embedAudit("Unlink Failed", "Sync server unreachable.", u, false);
          }
        } catch (e) {
          await i.editReply("⚠️ Could not reach sync server.");
          await embedAudit("Unlink Error", e.message, u, false);
        }
        break;
      }

      // ---------------- Wake ----------------
      case "wake": {
        await i.deferReply({ flags: 64 });
        try {
          await fetch(`${BASE_URL}/wake`);
          await i.editReply("✅ Render service is awake and ready!");
          await embedAudit("Wake", "Render server pinged successfully.", u);
        } catch (e) {
          await i.editReply("⚠️ Could not reach server.");
          await embedAudit("Wake Error", e.message, u, false);
        }
        break;
      }

      // ---------------- Announce ----------------
      case "announce": {
        if (!i.member.permissions.has(PermissionFlagsBits.Administrator)) {
          await i.reply({ content: "❌ Only admins can use this command.", flags: 64 });
          await embedAudit("Announce Denied", "Non-admin attempted announcement.", u, false);
          return;
        }

        const title = i.options.getString("title");
        const message = i.options.getString("message");
        const targetChannel = i.options.getChannel("channel");
        const pingRole = i.options.getRole("pingrole");

        if (!targetChannel || targetChannel.type !== ChannelType.GuildText) {
          await i.reply({ content: "⚠️ Invalid channel selected.", flags: 64 });
          await embedAudit("Announce Failed", "Invalid channel.", u, false);
          return;
        }

        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle(title)
          .setDescription(message)
          .setFooter({ text: `Announced by ${u.tag}`, iconURL: u.displayAvatarURL() })
          .setTimestamp();

        await targetChannel.send({ content: pingRole ? `${pingRole}` : null, embeds: [embed] });
        await i.reply({ content: `📢 Announcement sent to ${targetChannel}.`, flags: 64 });

        const logDetails = `
**Channel:** ${targetChannel}
${pingRole ? `**Pinged:** ${pingRole}` : "*No ping role*"}
**Title:** ${title}
**Message:** ${message.length > 1000 ? message.slice(0, 1000) + "..." : message}
`;
        await embedAudit("Announcement", logDetails, u);
        break;
      }
    }
  } catch (err) {
    console.error(`❌ Command /${n} failed:`, err);
    if (!i.replied) await i.reply({ content: "⚠️ Command failed. Check logs.", flags: 64 });
    await embedAudit("Command Error", err.message, u, false);
  }
});

// ---------- Status ----------
client.once("ready", () => {
  console.log(`🤖 Logged in as ${client.user.tag}`);
  client.user.setActivity("/help | Sovrani Docs", { type: ActivityType.Watching });
});

client.login(DISCORD_TOKEN);
module.exports = { client };