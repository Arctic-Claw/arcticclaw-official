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
    description: "Admin announcement",
    default_member_permissions: PermissionFlagsBits.Administrator.toString(),
    options: [
      { name: "title", description: "Announcement title", type: 3, required: true },
      { name: "message", description: "Announcement body", type: 3, required: true },
      { name: "pingrole", description: "Role to ping", type: 8, required: false }
    ]
  }
];

// Register commands
(async () => {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
  console.log("✅ Slash commands registered");
})();

// Embed audit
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

client.on("interactionCreate", async (i) => {
  if (!i.isChatInputCommand()) return;
  const u = i.user, n = i.commandName;
  try {
    switch (n) {
      case "help":
        return i.reply({
          embeds: [new EmbedBuilder()
            .setColor("#cb953a")
            .setTitle("📘 Sovrani Docs Bot")
            .setDescription("**/googlelink** Link your Google account\n**/changeemail** Change linked email\n**/unlink** Unlink Google account\n**/wake** Wake server\n**/announce** Admin only")
            .setFooter({ text: "Sovrani Documents" })
            .setTimestamp()],
          ephemeral: true
        });

      case "googlelink": {
        const link = `${BASE_URL}/auth/link?discordId=${u.id}`;
        try {
          await u.send(`🔗 Link your Google Account:\n${link}`);
          await i.reply({ content: "📩 Check your DMs.", ephemeral: true });
          await audit("Google Link", `DM sent to ${u.tag}`, u);
        } catch {
          await i.reply({ content: "❌ Please open DMs.", ephemeral: true });
        }
        break;
      }

      case "changeemail": {
        const email = i.options.getString("email");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
          return i.reply({ content: "❌ Invalid email.", ephemeral: true });
        await i.deferReply({ ephemeral: true });
        const res = await fetch(`${BASE_URL}/internal/changeemail`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
          body: JSON.stringify({ discordId: u.id, newEmail: email })
        });
        if (res.ok) {
          await i.editReply(`✅ Updated email to **${email}**`);
          await audit("Change Email", `→ ${email}`, u);
        } else await i.editReply("⚠️ Server error.");
        break;
      }

      case "unlink": {
        await i.deferReply({ ephemeral: true });
        const res = await fetch(`${BASE_URL}/internal/unlink`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
          body: JSON.stringify({ discordId: u.id })
        });
        if (res.ok) {
          await i.editReply("✅ Account unlinked.");
          await audit("Unlink", "User unlinked.", u);
        } else await i.editReply("⚠️ Server error.");
        break;
      }

      case "wake":
        await i.reply({ content: "⏳ Waking Render server...", ephemeral: true });
        await fetch(`${BASE_URL}/wake`);
        await i.followUp({ content: "✅ Server awake.", ephemeral: true });
        await audit("Wake", "Render pinged", u);
        break;

      case "announce":
        if (!i.member.permissions.has(PermissionFlagsBits.Administrator))
          return i.reply({ content: "❌ Admins only.", ephemeral: true });
        const t = i.options.getString("title");
        const m = i.options.getString("message");
        const r = i.options.getRole("pingrole");
        const emb = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle(t)
          .setDescription(m)
          .setFooter({ text: `By ${u.tag}`, iconURL: u.displayAvatarURL() })
          .setTimestamp();
        await i.channel.send({ content: r ? `${r}` : null, embeds: [emb] });
        await i.reply({ content: "📢 Sent.", ephemeral: true });
        await audit("Announcement", `${t}`, u);
        break;
    }
  } catch (e) {
    await i.reply({ content: "⚠️ Error occurred.", ephemeral: true });
  }
});

client.once("ready", () => {
  console.log(`🤖 Logged in as ${client.user.tag}`);
  client.user.setActivity("/help | Sovrani Docs", { type: ActivityType.Watching });
});

client.login(DISCORD_TOKEN);
module.exports = { client };