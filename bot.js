const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  EmbedBuilder,
  PermissionFlagsBits,
  ChannelType,
  ActivityType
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
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages],
});

client.once("ready", () => {
  console.log(`🤖 Logged in as ${client.user.tag}`);
  client.user.setPresence({
    activities: [{ name: "Sovrani Documents", type: ActivityType.Watching }],
    status: "online",
  });
});

// -------------------- Register Commands --------------------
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
      name: "updateemail",
      description: "Re-sync your Google account and update your group memberships.",
    },
    {
      name: "updateuser",
      description: "Force-update another user’s Google account groups.",
      default_member_permissions: PermissionFlagsBits.Administrator,
      options: [
        {
          name: "user",
          description: "Select the user to update.",
          type: 6, // USER
          required: true,
        },
      ],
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
      name: "announce",
      description: "Send a server announcement (Admins only)",
      default_member_permissions: String(PermissionFlagsBits.Administrator),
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
      name: "loa",
      description: "Submit a Leave of Absence (LOA)",
      options: [
        {
          name: "tag",
          description: "Your Sovrani tag or division",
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
          name: "start_date",
          description: "Start date (MM/DD/YYYY)",
          type: 3,
          required: true,
        },
        {
          name: "end_date",
          description: "End date (MM/DD/YYYY)",
          type: 3,
          required: true,
        },
        {
          name: "reason",
          description: "Reason for your LOA",
          type: 3,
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

// -------------------- Audit Helper --------------------
async function audit(title, details, user, success = true) {
  try {
    const channel = await client.channels.fetch(AUDIT_CHANNEL_ID);
    const embed = new EmbedBuilder()
      .setColor(success ? "#cb953a" : "#cb953a")
      .setTitle(`📜 ${title}`)
      .setDescription(details)
      .setFooter({ text: user?.tag || "System", iconURL: user?.displayAvatarURL() })
      .setTimestamp();
    await channel.send({ embeds: [embed] });
  } catch (e) {
    console.error("Audit error:", e);
  }
}

// -------------------- Command Handling --------------------
client.on("interactionCreate", async (i) => {
  if (!i.isChatInputCommand()) return;

  const n = i.commandName;
  const u = i.user;

  try {
    switch (n) {
      // -------------------- HELP --------------------
      case "help": {
        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle("📘 Sovrani Documents Bot Commands")
          .setDescription(
            "**/googlelink** – Link your Google account via DM\n" +
            "**/changeemail** – Change your linked Google email\n" +
            "**/updateemail** – Re-sync your account and update your Google Groups\n" +
            "**/unlink** – Unlink your Google account\n" +
            "**/loa** – Submit a Leave of Absence\n" +
            "**/updateuser** – Refresh a user's groups and remove outdated ones (admins only\n" +
            "**/wake** – Wake the server if it’s asleep (admins only)\n" +
            "**/announce** – Send a public announcement (admins only)"
          )
          .setFooter({ text: "Sovrani Documents", iconURL: client.user.displayAvatarURL() })
          .setTimestamp();
        await i.reply({ embeds: [embed], flags: 64 });
        break;
      }

      // -------------------- GOOGLE LINK --------------------
      case "googlelink": {
        const dm = await u.createDM();
        const link = `${BASE_URL}/auth/link?discordId=${u.id}`;
        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle("🔗 Link Your Google Account")
          .setDescription(`Click the link below to link your Sovrani Google account:\n[Link Google Account](${link})`)
          .setFooter({ text: "Sovrani Documents • Secure Link", iconURL: client.user.displayAvatarURL() })
          .setTimestamp();
        await dm.send({ embeds: [embed] });
        await i.reply({ content: "✅ Check your DMs for the linking link.", flags: 64 });
        await audit("Google Link Requested", `DM sent to ${u.tag} (${u.id})`, u);
        break;
      }

      // -------------------- CHANGE EMAIL --------------------
      case "changeemail": {
        const newEmail = i.options.getString("email");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
          const invalid = new EmbedBuilder()
            .setColor("#cb953a")
            .setTitle("⚠️ Invalid Email")
            .setDescription("That doesn’t look like a valid email address.")
            .setFooter({ text: `Attempted by ${u.tag}`, iconURL: u.displayAvatarURL() })
            .setTimestamp();
          await i.reply({ embeds: [invalid], flags: 64 });
          await audit("Change Email Failed", "Invalid email format entered.", u, false);
          return;
        }

        await i.deferReply({ flags: 64 });
        try {
          const res = await fetch(`${BASE_URL}/internal/changeemail`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
            body: JSON.stringify({
              discordId: u.id,
              newEmail,
              reason: "Email changed via /changeemail",
            }),
          });

          const data = await res.json();

          if (res.ok && data.ok) {
            const embed = new EmbedBuilder()
              .setColor("#cb953a")
              .setTitle("✅ Email Updated & Groups Transferred")
              .setDescription(
                `**New Email:** ${newEmail}\n**Transferred Groups:** ${
                  data.transferred?.length ? data.transferred.join(", ") : "None"
                }\n**Removed from Old:** ${
                  data.removed?.length ? data.removed.join(", ") : "None"
                }`
              )
              .setFooter({ text: `Changed by ${u.tag}`, iconURL: u.displayAvatarURL() })
              .setTimestamp();

            await i.editReply({ embeds: [embed] });
            await audit(
              "Change Email",
              `Transferred groups from old email to new: ${newEmail}`,
              u
            );
          } else {
            const fail = new EmbedBuilder()
              .setColor("#cb953a")
              .setTitle("⚠️ Email Change Failed")
              .setDescription("Could not reach sync server or encountered an internal error.")
              .setFooter({ text: `Attempted by ${u.tag}`, iconURL: u.displayAvatarURL() })
              .setTimestamp();
            await i.editReply({ embeds: [fail] });
            await audit("Change Email Failed", "Sync server error.", u, false);
          }
        } catch (e) {
          const errEmbed = new EmbedBuilder()
            .setColor("#cb953a")
            .setTitle("⚠️ Unexpected Error")
            .setDescription(`\`${e.message}\``)
            .setFooter({ text: `Attempted by ${u.tag}`, iconURL: u.displayAvatarURL() })
            .setTimestamp();
          await i.editReply({ embeds: [errEmbed] });
          await audit("Change Email Error", e.message, u, false);
        }
        break;
      }

      // -------------------- UNLINK --------------------
      case "unlink": {
        await i.deferReply({ flags: 64 });
        try {
          const res = await fetch(`${BASE_URL}/internal/unlink`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
            body: JSON.stringify({ discordId: u.id }),
          });

          const data = await res.json();
          if (res.ok && data.ok) {
            const embed = new EmbedBuilder()
              .setColor("#cb953a")
              .setTitle("🗑️ Account Unlinked")
              .setDescription(
                `Removed your email from:\n${data.removed.join(", ") || "No groups removed."}`
              )
              .setFooter({ text: `Requested by ${u.tag}`, iconURL: u.displayAvatarURL() })
              .setTimestamp();
            await i.editReply({ embeds: [embed] });
            await audit("Unlink", `Removed ${u.tag} from all linked groups.`, u);
          }
        } catch (e) {
          await i.editReply({
            content: "⚠️ Failed to unlink. Check logs.",
            flags: 64,
          });
          await audit("Unlink Error", e.message, u, false);
        }
        break;
      }

      // -------------------- WAKE --------------------
      case "wake": {
        try {
          const res = await fetch(`${BASE_URL}/wake`);
          if (res.ok) {
            await i.reply({ content: "✅ Server is awake.", flags: 64 });
            await audit("Wake", "Server ping successful.", u);
          } else {
            await i.reply({ content: "⚠️ Server unreachable.", flags: 64 });
            await audit("Wake Failed", "Server unreachable.", u, false);
          }
        } catch (e) {
          await i.reply({ content: "⚠️ Wake request failed.", flags: 64 });
          await audit("Wake Error", e.message, u, false);
        }
        break;
      }
      
      // -------------------- LOA --------------------
      case "loa": {
        const tag = i.options.getString("tag");
        const start = i.options.getString("start_date");
        const end = i.options.getString("end_date");
        const reason = i.options.getString("reason");

        const startDate = new Date(start);
        const endDate = new Date(end);
        const diffDays = Math.ceil((endDate - startDate) / (1000 * 60 * 60 * 24));

        await i.deferReply({ flags: 64 });
        try {
          const res = await fetch(`${BASE_URL}/internal/loa`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-sync-token": SYNC_TOKEN },
            body: JSON.stringify({ tag, discordId: u.id, username: u.tag, start, end, length: diffDays, reason }),
          });

          if (res.ok) {
            const embed = new EmbedBuilder()
              .setColor("#cb953a")
              .setTitle("📝 LOA Logged Successfully")
              .setDescription(
                `**Tag:** ${tag}\n**User:** ${u.tag}\n**Start:** ${start}\n**End:** ${end}\n**Length:** ${diffDays} days\n**Reason:** ${reason}`
              )
              .setFooter({ text: "Sovrani LOA System", iconURL: u.displayAvatarURL() })
              .setTimestamp();
            await i.editReply({ embeds: [embed] });
            await audit("LOA Logged", `${u.tag} logged LOA for ${diffDays} days`, u);
          } else {
            await i.editReply({ content: "⚠️ LOA submission failed.", flags: 64 });
            await audit("LOA Failed", "Server rejected LOA request.", u, false);
          }
        } catch (e) {
          await i.editReply({ content: "⚠️ Could not reach LOA server.", flags: 64 });
          await audit("LOA Error", e.message, u, false);
        }
        break;
      }

      // -------------------- UPDATE EMAIL --------------------
      case "updateemail": {
        await i.deferReply({ flags: 64 });
        try {
          const res = await fetch(`${BASE_URL}/internal/updateself`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sync-token": SYNC_TOKEN,
            },
            body: JSON.stringify({
              discordId: i.user.id,
              username: i.user.username,
              roles: i.member.roles.cache.map(r => r.name),
            }),
          });

          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Sync failed.");

          const embed = new EmbedBuilder()
            .setColor("#cb953a")
            .setTitle("✅ Update Complete")
            .setDescription("Your account and groups have been successfully updated.")
            .setFooter({ text: `Executed by ${i.user.tag}`, iconURL: i.user.displayAvatarURL() })
            .setTimestamp();

          await i.editReply({ embeds: [embed] });
        } catch (err) {
          console.error("Update Email Error:", err);
          await i.editReply({
            embeds: [
              new EmbedBuilder()
                .setColor("Red")
                .setTitle("⚠️ Update Failed")
                .setDescription("There was a problem updating your account. Try again later."),
            ],
          });
        }
        break;
      }

      // -------------------- UPDATE USER --------------------
      case "updateuser": {
        if (!i.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return i.reply({ content: "❌ Only admins can run this command.", flags: 64 });
        }

        const target = i.options.getUser("user");
        await i.deferReply({ flags: 64 });

        try {
          const res = await fetch(`${BASE_URL}/internal/updateuser`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sync-token": SYNC_TOKEN,
            },
            body: JSON.stringify({
              discordId: target.id,
              username: target.username,
            }),
          });

          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Update failed.");

          await i.editReply({
            embeds: [
              new EmbedBuilder()
                .setColor("#cb953a")
                .setTitle("✅ User Update Complete")
                .setDescription(`Groups for **${target.tag}** have been refreshed.`)
                .setTimestamp(),
            ],
          });
        } catch (err) {
          console.error("Update User Error:", err);
          await i.editReply({
            embeds: [
              new EmbedBuilder()
                .setColor("Red")
                .setTitle("⚠️ Update Failed")
                .setDescription("Could not update this user’s groups."),
            ],
          });
        }
        break;
      }

      // -------------------- ANNOUNCE --------------------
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
          await i.reply({ content: "⚠️ Please select a valid text channel.", flags: 64 });
          await audit("Announce Failed", "Invalid channel selected.", u, false);
          return;
        }

        const embed = new EmbedBuilder()
          .setColor("#cb953a")
          .setTitle(title)
          .setDescription(message)
          .setFooter({ text: `Announced by ${u.tag}`, iconURL: u.displayAvatarURL() })
          .setTimestamp();

        await targetChannel.send({
          content: pingRole ? `${pingRole}` : null,
          embeds: [embed],
        });

        await i.reply({
          content: `📢 Announcement sent to ${targetChannel}.`,
          flags: 64,
        });

        const logDetails = `**Channel:** ${targetChannel}\n${pingRole ? `**Pinged:** ${pingRole}` : "*No ping role*"}\n**Title:** ${title}\n**Message:** ${message}`;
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

client.login(DISCORD_TOKEN);
module.exports = { client };