// bot.js — Sovrani Google Link System Bot
require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
} = require("discord.js");
const fetch = require("node-fetch");

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const APPLICATION_ID = process.env.APPLICATION_ID;
const BASE_URL = process.env.BASE_URL;
const SYNC_TOKEN = process.env.SYNC_TOKEN;

// --------------------- Discord Client ---------------------
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once("ready", async () => {
  console.log(`🤖 Bot online as ${client.user.tag}`);
  client.user.setActivity("Waiting for /help", { type: "WATCHING" });
  await registerCommands();
});

// --------------------- Slash Command Registration ---------------------
async function registerCommands() {
  const commands = [
    new SlashCommandBuilder()
      .setName("ping")
      .setDescription("Replies with Pong!")
      .setDMPermission(true),

    new SlashCommandBuilder()
      .setName("googlelink")
      .setDescription("Link your Google Account for Sovrani access.")
      .setDMPermission(true),

    new SlashCommandBuilder()
      .setName("wakebot")
      .setDescription("Wakes up the linked Render service.")
      .setDMPermission(true),

    new SlashCommandBuilder()
      .setName("changeemail")
      .setDescription("Change your linked Google email address.")
      .addStringOption(opt =>
        opt
          .setName("email")
          .setDescription("Your new Google email address")
          .setRequired(true)
      )
      .setDMPermission(true),

    new SlashCommandBuilder()
      .setName("unlink")
      .setDescription("Unlink your Google Account and remove from all Sovrani groups.")
      .setDMPermission(true),

    new SlashCommandBuilder()
      .setName("help")
      .setDescription("List all available commands and what they do.")
      .setDMPermission(true),
  ].map(cmd => cmd.toJSON());

  try {
    const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
    await rest.put(Routes.applicationCommands(APPLICATION_ID), { body: commands });
    console.log("✅ Global slash commands registered (DM + Guild support).");
  } catch (err) {
    console.error("❌ Error registering commands:", err);
  }
}

// --------------------- Command Handling ---------------------
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isCommand()) return;

  const name = interaction.commandName;

  // /ping
  if (name === "ping") {
    return interaction.reply({ content: "🏓 Pong!", ephemeral: true });
  }

  // /help — Auto-Updating Embed
  if (name === "help") {
    await interaction.deferReply({ ephemeral: true });
    try {
      const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
      const allCommands = await rest.get(Routes.applicationCommands(APPLICATION_ID));

      const embed = new EmbedBuilder()
        .setTitle("📘 Sovrani Bot Command Reference")
        .setDescription("**👑 Supports Slash Commands (/help)**\n\nAll commands are available in both **DMs** and **servers.**")
        .setColor("#5865F2")
        .setFooter({
          text: "Sovrani | Automated Access Manager",
          iconURL: "https://cdn.discordapp.com/emojis/1109376029839224892.webp?size=96&quality=lossless",
        })
        .setTimestamp();

      for (const cmd of allCommands) {
        embed.addFields({
          name: `/${cmd.name}`,
          value: cmd.description || "No description available.",
          inline: false,
        });
      }

      return interaction.editReply({ embeds: [embed] });
    } catch (e) {
      console.error("❌ Failed to fetch commands:", e);
      return interaction.editReply({
        content: "⚠️ Could not fetch command list.",
        ephemeral: true,
      });
    }
  }

  // /googlelink
  if (name === "googlelink") {
    const link = `${BASE_URL}/auth/link?discordId=${interaction.user.id}`;
    try {
      await interaction.user.send(`🔗 Link your Google Account:\n${link}`);
      await interaction.reply({
        content: "📩 Check your DMs to continue Google verification.",
        ephemeral: true,
      });
    } catch {
      await interaction.reply({
        content: "❌ I couldn't DM you. Please open your DMs and try again.",
        ephemeral: true,
      });
    }
  }

  // /wakebot
  if (name === "wakebot") {
    await interaction.reply({
      content: "⏳ Waking the service… give it 5 seconds.",
      ephemeral: true,
    });
    try {
      await fetch(`${BASE_URL}/wake`);
      setTimeout(() => {
        interaction.followUp({
          content: "✅ Service is awake and ready!",
          ephemeral: true,
        });
      }, 5000);
    } catch {
      interaction.followUp({
        content: "⚠️ Could not reach service — try again shortly.",
        ephemeral: true,
      });
    }
  }

  // /changeemail
  if (name === "changeemail") {
    const newEmail = interaction.options.getString("email", true);

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
      return interaction.reply({
        content: "❌ That doesn't look like a valid email.",
        ephemeral: true,
      });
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
          reason: "Email changed via slash command",
        }),
      });

      if (res.ok) {
        const data = await res.json();
        await interaction.editReply(
          `✅ Email updated to **${newEmail}** and groups synced.\n\nAdded: ${data.added?.join(", ") || "None"}\nRemoved: ${data.removed?.join(", ") || "None"}`
        );
      } else {
        await interaction.editReply(
          "⚠️ Could not sync your account. Try again later or contact an admin."
        );
      }
    } catch (e) {
      console.error("changeemail error:", e);
      await interaction.editReply("❌ Internal error while updating your email.");
    }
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
          reason: "User requested unlink via slash command",
        }),
      });

      if (res.ok) {
        const data = await res.json();
        await interaction.editReply(
          `✅ Your account has been unlinked.\nRemoved from: ${data.removed?.join(", ") || "None"}`
        );
      } else {
        await interaction.editReply(
          "⚠️ Could not unlink your account. Try again later or contact an admin."
        );
      }
    } catch (e) {
      console.error("unlink error:", e);
      await interaction.editReply("❌ Internal error while unlinking your account.");
    }
  }
});

// --------------------- Start Client ---------------------
client.login(DISCORD_TOKEN);
module.exports = { client };