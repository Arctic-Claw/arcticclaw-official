require("dotenv").config();
const { 
  Client, 
  GatewayIntentBits, 
  REST, 
  Routes, 
  SlashCommandBuilder, 
  EmbedBuilder, 
  PermissionFlagsBits 
} = require("discord.js");
const fetch = require("node-fetch");

// ---------- ENV ----------
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const BASE_URL = process.env.BASE_URL;
const SYNC_TOKEN = process.env.SYNC_TOKEN;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;
const CLIENT_ID = process.env.CLIENT_ID;

// ---------- Client ----------
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: ["CHANNEL"],
});

// ---------- Slash Commands ----------
const commands = [
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show available commands"),

  new SlashCommandBuilder()
    .setName("googlelink")
    .setDescription("Link your Google Account for Sovrani access"),

  new SlashCommandBuilder()
    .setName("wakebot")
    .setDescription("Wake the bot if it's asleep (Render free-tier)"),

  new SlashCommandBuilder()
    .setName("changeemail")
    .setDescription("Change your linked Google email address")
    .addStringOption(option =>
      option.setName("email")
        .setDescription("Your new email (e.g. you@example.com)")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("unlink")
    .setDescription("Unlink your Google account from Sovrani"),

  new SlashCommandBuilder()
    .setName("announce")
    .setDescription("Send a styled announcement to a channel (Admins only)")
    .addStringOption(option =>
      option.setName("title")
        .setDescription("Announcement title")
        .setRequired(true)
    )
    .addStringOption(option =>
      option.setName("message")
        .setDescription("The main body of the announcement")
        .setRequired(true)
    )
    .addChannelOption(option =>
      option.setName("channel")
        .setDescription("The channel to post in")
        .setRequired(true)
    )
    .addRoleOption(option =>
      option.setName("role")
        .setDescription("Optionally mention a role")
        .setRequired(false)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
].map(cmd => cmd.toJSON());

// ---------- Register Commands ----------
async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  try {
    console.log("🔄 Registering global slash commands...");
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log("✅ Slash commands registered.");
  } catch (err) {
    console.error("Command registration failed:", err);
  }
}

// ---------- Audit Log Helper ----------
function getTimestamp() {
  const now = new Date();
  return now.toLocaleString("en-US", { timeZone: "Pacific/Honolulu" });
}

async function logCommand(interaction, resultText) {
  try {
    if (!AUDIT_CHANNEL_ID) return;
    const channel = await interaction.client.channels.fetch(AUDIT_CHANNEL_ID);
    await channel.send(
      `[${getTimestamp()}] [COMMAND] /${interaction.commandName} by ${interaction.user.tag} (${interaction.user.id}) → ${resultText}`
    );
  } catch (err) {
    console.error("[AUDIT LOG ERROR]", err.message);
  }
}

// ---------- On Ready ----------
client.once("ready", async () => {
  console.log(`🤖 Bot online as ${client.user.tag}`);
  await registerCommands();

  client.user.setPresence({
    activities: [{ name: "/help | sovrani.gg", type: 3 }],
    status: "online",
  });
});

// ---------- Command Handler ----------
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const name = interaction.commandName;

  try {
    // /help
    if (name === "help") {
      await interaction.reply({
        content:
          "**Available Commands:**\n" +
          "• `/googlelink` → Link your Google account\n" +
          "• `/changeemail <email>` → Change your linked email\n" +
          "• `/unlink` → Unlink your account\n" +
          "• `/wakebot` → Wake the service\n" +
          "• `/announce` → Post an announcement (admins only)\n",
        ephemeral: true,
      });
      await logCommand(interaction, "Displayed help ✅");
      return;
    }

    // /announce
    if (name === "announce") {
      const title = interaction.options.getString("title");
      const message = interaction.options.getString("message");
      const channel = interaction.options.getChannel("channel");
      const role = interaction.options.getRole("role");

      if (!channel.isTextBased()) {
        await interaction.reply({ content: "❌ Selected channel is not text-based.", ephemeral: true });
        await logCommand(interaction, "Failed ❌ (Invalid channel)");
        return;
      }

      const embed = new EmbedBuilder()
        .setColor("#cb953a")
        .setTitle(`📢 ${title}`)
        .setDescription(message)
        .setFooter({
          text: `Announced by ${interaction.user.tag}`,
          iconURL: interaction.user.displayAvatarURL(),
        })
        .setTimestamp();

      const mention = role ? `${role}` : "";

      await channel.send({ content: mention, embeds: [embed] });
      await interaction.reply({ content: `✅ Announcement sent in ${channel}`, ephemeral: true });
      await logCommand(interaction, `Announcement posted in #${channel.name} ${role ? `(pinged ${role.name})` : ""} ✅`);
      return;
    }

    // /googlelink
    if (name === "googlelink") {
      const link = `${BASE_URL}/auth/link?discordId=${interaction.user.id}`;
      try {
        await interaction.user.send(`🔗 Link your Google Account:\n${link}`);
        await interaction.reply({ content: "📩 Check your DMs to continue Google verification.", ephemeral: true });
        await logCommand(interaction, "Sent Google link ✅");
      } catch {
        await interaction.reply({ content: "❌ I couldn't DM you. Open your DMs and try again.", ephemeral: true });
        await logCommand(interaction, "Failed ❌ (DMs closed)");
      }
      return;
    }

    // /wakebot
    if (name === "wakebot") {
      const url = `${BASE_URL}/wake`;
      await interaction.reply({ content: "⏳ Waking the service… give it a few seconds.", ephemeral: true });
      try {
        await fetch(url);
        setTimeout(async () => {
          await interaction.followUp({ content: "✅ Bot is awake and ready!", ephemeral: true });
          await logCommand(interaction, "Service woke ✅");
        }, 5000);
      } catch {
        await interaction.followUp({ content: "⚠️ Could not reach service — try again shortly.", ephemeral: true });
        await logCommand(interaction, "Failed ⚠️ (Wake request failed)");
      }
      return;
    }

    // /changeemail
    if (name === "changeemail") {
      const newEmail = interaction.options.getString("email", true);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
        await interaction.reply({ content: "❌ That doesn't look like a valid email.", ephemeral: true });
        await logCommand(interaction, "Failed ❌ (Invalid email)");
        return;
      }

      await interaction.deferReply({ ephemeral: true });
      try {
        const res = await fetch(`${BASE_URL}/internal/changeemail`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sync-token": SYNC_TOKEN,
          },
          body: JSON.stringify({
            discordId: interaction.user.id,
            newEmail,
            reason: "Email changed via /changeemail",
          }),
        });

        if (res.ok) {
          await interaction.editReply(`✅ Email updated and groups re-synced for **${newEmail}**`);
          await logCommand(interaction, `Success ✅ (Updated to ${newEmail})`);
        } else {
          await interaction.editReply("⚠️ Email updated, but sync server returned an error.");
          await logCommand(interaction, "Failed ⚠️ (Server error)");
        }
      } catch (err) {
        await interaction.editReply("❌ Failed to update email. Try again later.");
        await logCommand(interaction, "Failed ❌ (Internal error)");
      }
      return;
    }

    // /unlink
    if (name === "unlink") {
      await interaction.deferReply({ ephemeral: true });
      try {
        const res = await fetch(`${BASE_URL}/internal/unlink`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sync-token": SYNC_TOKEN,
          },
          body: JSON.stringify({
            discordId: interaction.user.id,
            reason: "Unlinked via /unlink",
          }),
        });

        if (res.ok) {
          await interaction.editReply("✅ Your Google account has been unlinked and removed from all groups.");
          await logCommand(interaction, "Unlinked ✅");
        } else {
          await interaction.editReply("⚠️ Failed to unlink your account. Try again later.");
          await logCommand(interaction, "Failed ⚠️ (Server error)");
        }
      } catch (err) {
        await interaction.editReply("❌ Could not reach the sync server.");
        await logCommand(interaction, "Failed ❌ (Internal error)");
      }
      return;
    }
  } catch (err) {
    console.error("Command error:", err);
    await logCommand(interaction, `Error ❌ (${err.message})`);
  }
});

// ---------- Start ----------
client.login(DISCORD_TOKEN);
module.exports = { client };