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
require("dotenv").config();

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const BASE_URL = process.env.BASE_URL;
const SYNC_TOKEN = process.env.SYNC_TOKEN;
const AUDIT_CHANNEL_ID = process.env.AUDIT_CHANNEL_ID;

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

// -------------------- Audit Log Helper --------------------
async function auditLog(title, details, user = null, success = true) {
  try {
    if (!client || !AUDIT_CHANNEL_ID) return;
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    if (!channel) return;

    const embed = new EmbedBuilder()
      .setColor(success ? "#cb953a" : "#a83232")
      .setTitle(`📜 ${title}`)
      .setDescription(details)
      .setFooter({ text: user?.tag || "System", iconURL: user?.displayAvatarURL() })
      .setTimestamp();

    await channel.send({ embeds: [embed] });
    console.log(`[AUDIT] ${title}: ${details}`);
  } catch (err) {
    console.error("[AUDIT ERROR]", err.message);
  }
}

// -------------------- Slash Command Registration --------------------
(async () => {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  const commands = [
    {
      name: "help",
      description: "List all Sovrani commands",
    },
    {
      name: "googlelink",
      description: "Link your Google account via DM",
    },
    {
      name: "changeemail",
      description: "Change your linked Google email",
      options: [
        {
          name: "email",
          description: "New Google email",
          type: 3,
          required: true,
        },
      ],
    },
    {
      name: "unlink",
      description: "Unlink your Google account",
    },
    {
      name: "wake",
      description: "Wake the Render server",
    },
    {
      name: "loa",
      description: "Submit a Leave of Absence",
      options: [
        {
          name: "tag",
          description: "Select your TAG",
          type: 3,
          required: true,
          choices: [
            { name: "Recruit (REC)", value: "REC" },
            { name: "Enlisted 1 (ENL1)", value: "ENL1" },
            { name: "Enlisted 2 (ENL2)", value: "ENL2" },
            { name: "Enlisted 3 (ENL3)", value: "ENL3" },
            { name: "Corporal (CORP)", value: "CORP" },
            { name: "Specialist (SPL)", value: "SPL" },
            { name: "Sergeant (SGT)", value: "SGT" },
            { name: "Staff Sergeant (STAFF SGT)", value: "STAFF SGT" },
            { name: "Deputy Commander (DCMDR)", value: "DCMDR" },
            { name: "Commander (CMDR)", value: "CMDR" },
            { name: "Lieutenant (LT)", value: "LT" },
            { name: "Captain (CAPT)", value: "CAPT" },
            { name: "Leadership (SOV)", value: "SOV" },
          ],
        },
        {
          name: "start",
          description: "Start date (MM/DD/YYYY)",
          type: 3,
          required: true,
        },
        {
          name: "end",
          description: "End date (MM/DD/YYYY)",
          type: 3,
          required: true,
        },
        {
          name: "reason",
          description: "Reason for LOA",
          type: 3,
          required: true,
        },
      ],
    },
    {
      name: "announce",
      description: "Send a server announcement (Admins only)",
      default_member_permissions: "8",
      options: [
        {
          name: "title",
          description: "Announcement title",
          type: 3,
          required: true,
        },
        {
          name: "message",
          description: "Announcement body text",
          type: 3,
          required: true,
        },
        {
          name: "channel",
          description: "Channel to send announcement in",
          type: 7,
          required: true,
        },
        {
          name: "pingrole",
          description: "Role to ping",
          type: 8,
          required: false,
        },
      ],
    },
    {
      name: "updateemail",
      description: "Update your Google-linked roles manually",
    },
    {
      name: "updateuser",
      description: "Force update a user’s linked roles (Admins only)",
      default_member_permissions: "8",
      options: [
        {
          name: "user",
          description: "Select a user to update",
          type: 6,
          required: true,
        },
      ],
    },
  ];

  try {
    console.log("🌀 Registering slash commands...");
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log("✅ Slash commands registered.");
  } catch (err) {
    console.error("❌ Failed to register commands:", err);
  }
})();

// -------------------- Interaction Handler --------------------
client.on("interactionCreate", async (i) => {
  if (!i.isChatInputCommand()) return;

  try {
    const n = i.commandName;

    // -------------------- HELP --------------------
    if (n === "help") {
      const embed = new EmbedBuilder()
        .setColor("#cb953a")
        .setTitle("📘 Sovrani Bot Commands")
        .setDescription(
          "**/googlelink** – Link your Google account via DM\n" +
          "**/changeemail** – Change your linked Google email\n" +
          "**/updateemail** – Update your Google-linked roles manually\n" +
          "**/unlink** – Unlink your Google account\n" +
          "**/loa** – Submit a Leave of Absence\n" +
          "**/wake** – Wake the server if it’s asleep (admins only)\n" +
          "**/announce** – Send a public announcement (admins only)\n" +
          "**/updateuser** – Force update another user’s linked roles (admins only)"
        )
        .setFooter({ text: "Sovrani Documents", iconURL: i.client.user.displayAvatarURL() });

      await i.reply({ embeds: [embed], flags: 64 });
      return;
    }

    // -------------------- WAKE --------------------
    if (n === "wake") {
      await i.reply({ content: "🌐 Pinging the Render server...", flags: 64 });
      await fetch(`${BASE_URL}/wake`).then(() => {
        i.followUp({ content: "✅ Server is awake.", flags: 64 });
      });
      return;
    }

    // -------------------- LOA --------------------
    if (n === "loa") {
      const tag = i.options.getString("tag");
      const start = i.options.getString("start");
      const end = i.options.getString("end");
      const reason = i.options.getString("reason");
      const username = i.user.username;

      await i.deferReply({ flags: 64 });
      const response = await fetch(`${BASE_URL}/internal/loa`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-token": SYNC_TOKEN,
        },
        body: JSON.stringify({
          tag,
          username,
          start,
          end,
          length: "1", // length auto-calculated in server.js
          reason,
        }),
      });

      if (response.ok) {
        await i.editReply({ content: "✅ LOA logged successfully." });
        await auditLog("LOA Logged", `**${username}** submitted LOA: ${reason}`, i.user, true);
      } else {
        await i.editReply({ content: "⚠️ Failed to log LOA." });
        await auditLog("LOA Error", `Failed for ${username}`, i.user, false);
      }
      return;
    }

    // -------------------- ANNOUNCE --------------------
    if (n === "announce") {
      if (!i.member.permissions.has(PermissionFlagsBits.Administrator)) {
        await i.reply({ content: "❌ Only admins can use this command.", flags: 64 });
        await auditLog("Announce Denied", "Non-admin attempted announcement.", i.user, false);
        return;
      }

      const title = i.options.getString("title");
      const message = i.options.getString("message");
      const targetChannel = i.options.getChannel("channel");
      const pingRole = i.options.getRole("pingrole");

      if (!targetChannel || targetChannel.type !== ChannelType.GuildText) {
        await i.reply({ content: "⚠️ Please select a valid text channel.", flags: 64 });
        await auditLog("Announce Failed", "Invalid channel selected.", i.user, false);
        return;
      }

      const embed = new EmbedBuilder()
        .setColor("#cb953a")
        .setTitle(title)
        .setDescription(message)
        .setFooter({ text: `Announced by ${i.user.tag}`, iconURL: i.user.displayAvatarURL() })
        .setTimestamp();

      await targetChannel.send({
        content: pingRole ? `${pingRole}` : null,
        embeds: [embed],
      });

      await i.reply({ content: `📢 Announcement sent to ${targetChannel}`, flags: 64 });

      const logDetails = [
        `**Channel:** ${targetChannel}`,
        pingRole ? `**Pinged:** ${pingRole}` : "*No ping role*",
        `**Title:** ${title}`,
        `**Message:** ${message}`,
      ].join("\n");

      await auditLog("Announcement", logDetails, i.user, true);
      return;
    }

  } catch (err) {
    console.error(`❌ Command /${i.commandName} failed:`, err);
    if (!i.replied) {
      await i.reply({ content: "⚠️ Command failed. Check logs.", flags: 64 });
    }
    await auditLog("Command Error", err.message, i.user, false);
  }
});

// ---------- Status ----------
client.once("ready", () => {
  console.log(`🤖 Logged in as ${client.user.tag}`);
  client.user.setActivity("Sovrani Documents", { type: ActivityType.Watching });
});

client.login(DISCORD_TOKEN);
module.exports = { client };