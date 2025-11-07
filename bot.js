require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  EmbedBuilder,
  PermissionFlagsBits,
  ActivityType,
  ChannelType
} = require("discord.js");
const fetch = require("node-fetch");

const {
  DISCORD_TOKEN,
  CLIENT_ID,
  GUILD_ID,
  BASE_URL,
  SYNC_TOKEN,
  AUDIT_CHANNEL_ID
} = process.env;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ]
});

// ---------- Register Slash Commands ----------
const commands = [
  { name: "help", description: "List all Sovrani commands" },
  { name: "googlelink", description: "Link your Google account via DM" },
  {
    name: "changeemail",
    description: "Change your linked Google email",
    options: [{ name: "email", description: "New Google email", type: 3, required: true }]
  },
  { name: "unlink", description: "Unlink your Google account" },
  { name: "wake", description: "Wake the Render server" },
  {
    name: "announce",
    description: "Send a server announcement (Admins only)",
    default_member_permissions: PermissionFlagsBits.Administrator.toString(),
    options: [
      { name: "title", description: "Announcement title", type: 3, required: true },
      { name: "message", description: "Announcement body text", type: 3, required: true },
      { name: "channel", description: "Channel to send announcement in", type: 7, required: true },
      { name: "pingrole", description: "Role to ping", type: 8, required: false },
    ]
  }
];

(async () => {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
  console.log("✅ Slash commands registered");
})();

// ---------- Embed Audit Helper ----------
async function audit(command, desc, user, ok = true) {
  const embed = new EmbedBuilder()
    .setColor("#cb953a")
    .setTitle(ok ? `✅ ${command}` : `⚠️ ${command}`)
    .setDescription(desc)
    .setFooter({ text: user.tag, iconURL: user.displayAvatarURL() })
    .setTimestamp();
  try {
    const ch = await client.channels.fetch(AUDIT_CHANNEL_ID);
    await ch.send({ embeds: [embed] });
  } catch {}
}

// ---------- Command Handler ----------
client.on("interactionCreate", async (i) => {
  if (!i.isChatInputCommand()) return;
  const u = i.user;
  const n = i.commandName;

  try {
    switch (n) {
      // /help
      case "help": {
        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle("📘 Sovrani Documents — Command List")
          .setDescription(
            "Below are the available commands you can use with the Sovrani Documents bot.\n\u200b"
          )
          .addFields(
            { name: "🔗 /googlelink", value: "Link your Google account via DM." },
            { name: "✉️ /changeemail", value: "Change your linked Google email address." },
            { name: "🧹 /unlink", value: "Unlink your Google account from Discord." },
            { name: "💤 /wake", value: "Wake up the Render server manually." },
            {
              name: "📢 /announce",
              value: "Send a styled announcement embed. *(Admins only)*"
            }
          )
          .setFooter({ text: "Sovrani Documents", iconURL: client.user.displayAvatarURL() })
          .setTimestamp();

        await i.reply({ embeds: [embed], flags: 64 });
        await audit("Help", "Displayed help menu", u);
        break;
      }

      // /googlelink
      case "googlelink": {
        const link = `${BASE_URL}/auth/link?discordId=${u.id}`;
        try {
          await u.send(`🔗 Link your Google Account:\n${link}`);
          await i.reply({ content: "📩 Check your DMs to continue verification.", flags: 64 });
          await audit("Google Link", `DM sent to ${u.tag}`, u);
        } catch {
          await i.reply({ content: "❌ I couldn't DM you. Please open your DMs.", flags: 64 });
          await audit("Google Link Failed", "Could not send DM.", u, false);
        }
        break;
      }

      // /changeemail
      case "changeemail": {
        const newEmail = i.options.getString("email");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
          await i.reply({ content: "❌ Invalid email format.", flags: 64 });
          await audit("Change Email", "Invalid email format", u, false);
          return;
        }

        await i.deferReply({ flags: 64 });
        const res = await fetch(`${BASE_URL}/internal/changeemail`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
          body: JSON.stringify({ discordId: u.id, newEmail })
        });
        if (res.ok) {
          await i.editReply(`✅ Email updated to **${newEmail}** and synced.`);
          await audit("Change Email", `Changed to ${newEmail}`, u);
        } else {
          await i.editReply("⚠️ Could not reach sync server.");
          await audit("Change Email Failed", "Sync server error", u, false);
        }
        break;
      }

      // /unlink
      case "unlink": {
        await i.deferReply({ flags: 64 });
        const res = await fetch(`${BASE_URL}/internal/unlink`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
          body: JSON.stringify({ discordId: u.id })
        });
        if (res.ok) {
          await i.editReply("✅ Successfully unlinked your Google account.");
          await audit("Unlink", "User unlinked their account.", u);
        } else {
          await i.editReply("⚠️ Could not reach sync server.");
          await audit("Unlink Failed", "Sync server unreachable.", u, false);
        }
        break;
      }

      // /wake
      case "wake": {
        await i.reply({ content: "⏳ Waking the Render server...", flags: 64 });
        try {
          await fetch(`${BASE_URL}/wake`);
          await i.followUp({ content: "✅ Render service is awake and ready!", flags: 64 });
          await audit("Wake", "Server pinged", u);
        } catch (e) {
          await i.followUp({ content: "⚠️ Could not reach server.", flags: 64 });
          await audit("Wake Error", e.message, u, false);
        }
        break;
      }

      // /announce
      case "announce": {
        if (!i.member.permissions.has(PermissionFlagsBits.Administrator)) {
          await i.reply({ content: "❌ Only admins can use this command.", flags: 64 });
          await audit("Announce Denied", "Non-admin attempted announcement.", u, false);
          return;
        }

        const title = i.options.getString("title");
        const message = i.options.getString("message");
        const targetChannel = i.options.getChannel("channel");
        const pingRole = i.options.getRole("pingrole");

        if (!targetChannel || targetChannel.type !== ChannelType.GuildText) {
          await i.reply({
            content: "⚠️ Please select a valid text channel.",
            flags: 64
          });
          await audit("Announce Failed", "Invalid channel selected.", u, false);
          return;
        }

        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle(title)
          .setDescription(message)
          .setFooter({ text: `Announced by ${u.tag}`, iconURL: u.displayAvatarURL() })
          .setTimestamp();

        await targetChannel.send({ content: pingRole ? `${pingRole}` : null, embeds: [embed] });

        await i.reply({
          content: `📢 Announcement sent to ${targetChannel}.`,
          flags: 64
        });

        const logDetails = `**Channel:** ${targetChannel}\n${pingRole ? `**Pinged:** ${pingRole}` : "*No ping role*"}\n**Title:** ${title}`;
        await audit("Announcement", logDetails, u);
        break;
      }
    }
  } catch (err) {
    console.error(`❌ Command /${n} failed:`, err);
    if (!i.replied)
      await i.reply({ content: "⚠️ Command failed. Check logs.", flags: 64 });
    await audit("Command Error", err.message, u, false);
  }
});

// ---------- Status ----------
client.once("clientReady", () => {
  console.log(`🤖 Logged in as ${client.user.tag}`);
  client.user.setActivity("/help | Sovrani Docs", { type: ActivityType.Watching });
});

client.login(DISCORD_TOKEN);
module.exports = { client };