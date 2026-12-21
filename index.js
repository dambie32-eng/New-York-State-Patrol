
require("dotenv").config();

const setupAsk = require("./ask");

const {
  commands: departmentCommands,
  setupDepartment
} = require("./department");

const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  AuditLogEvent
} = require("discord.js");

// ROLE AND CHANNEL IDS
const HIGH_RANK_ROLE_ID = "1584003966197305494";
const SENIOR_HIGH_RANK_ROLE_ID = "1584004032350003392";

const LOA_CHANNEL_ID = "1584228619973042299";
const LOA_ROLE_ID = "1584201315259650198";

const LOCKDOWN_LOG_CHANNEL = "1584203404979470356";

const LOCKDOWN_ALERT_ROLES = [
  HIGH_RANK_ROLE_ID,
  SENIOR_HIGH_RANK_ROLE_ID
];

// BOT SETUP
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

// LOAD SYSTEMS
setupAsk(client);
setupDepartment(client);

// LOCKDOWN BACKUPS
const lockdownState = new Map();

// BASE COMMANDS
const baseCommands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check if the bot is online"),

  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show NYSP bot commands"),

  new SlashCommandBuilder()
    .setName("loa")
    .setDescription("Submit a leave of absence request")
    .addStringOption(option =>
      option
        .setName("reason")
        .setDescription("Why are you requesting leave?")
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName("duration")
        .setDescription("How long will you be away?")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("ask")
    .setDescription("Open a private AI assistant session"),

  new SlashCommandBuilder()
    .setName("unlockdown")
    .setDescription("Restore server permissions after lockdown")
].map(command => command.toJSON());

const allCommands = [
  ...baseCommands,
  ...departmentCommands
];

// BOT READY
client.once(Events.ClientReady, async () => {
  console.log(`Online as ${client.user.tag}`);

  try {
    const rest = new REST({ version: "10" }).setToken(
      process.env.DISCORD_TOKEN
    );

    await rest.put(
      Routes.applicationGuildCommands(
        process.env.CLIENT_ID,
        process.env.GUILD_ID
      ),
      { body: allCommands }
    );

    console.log(`Registered ${allCommands.length} slash commands.`);
  } catch (error) {
    console.error("Command registration error:", error);
  }
});

// BOT JOIN LOCKDOWN
client.on(Events.GuildMemberAdd, async member => {
  if (!member.user.bot) return;

  const guild = member.guild;

  console.log(`SECURITY ALERT: Bot joined: ${member.user.tag}`);

  try {
    // Avoid activating a second lockdown over an existing backup
    if (lockdownState.has(guild.id)) {
      console.log("Lockdown already active.");
      return;
    }

    // Identify inviter when possible
    let inviter = "Unknown";

    try {
      const auditLogs = await guild.fetchAuditLogs({
        type: AuditLogEvent.BotAdd,
        limit: 10
      });

      const entry = auditLogs.entries.find(log =>
        log.target?.id === member.id &&
        Date.now() - log.createdTimestamp < 30000
      );

      if (entry?.executor) {
        inviter = `${entry.executor.tag} (${entry.executor.id})`;
      }
    } catch (error) {
      console.log("Could not retrieve inviter.");
    }

    // Save existing permissions before changing anything
    const originalPermissions = [];

    for (const channel of guild.channels.cache.values()) {
      if (!channel.permissionOverwrites) continue;

      const overwrite = channel.permissionOverwrites.cache.get(
        guild.roles.everyone.id
      );

      originalPermissions.push({
        channelId: channel.id,
        existed: Boolean(overwrite),
        allow: overwrite?.allow.bitfield.toString() || "0",
        deny: overwrite?.deny.bitfield.toString() || "0"
      });
    }

    // Save backup before applying lockdown
    lockdownState.set(guild.id, originalPermissions);

    let lockedChannels = 0;

    // Lock text channels and threads
    for (const channel of guild.channels.cache.values()) {
      if (!channel.permissionOverwrites) continue;

      try {
        await channel.permissionOverwrites.edit(
          guild.roles.everyone,
          {
            SendMessages: false,
            SendMessagesInThreads: false,
            CreatePublicThreads: false,
            CreatePrivateThreads: false
          },
          {
            reason: `Automatic lockdown: bot ${member.user.tag} joined`
          }
        );

        lockedChannels++;

      } catch (error) {
        console.error(
          `Could not lock ${channel.name}:`,
          error.message
        );
      }
    }

    // LOG LOCKDOWN
    const logChannel = await guild.channels.fetch(
      LOCKDOWN_LOG_CHANNEL
    ).catch(() => null);

    if (logChannel && logChannel.isTextBased()) {
      const alertPings = LOCKDOWN_ALERT_ROLES
        .map(id => `<@&${id}>`)
        .join(" ");

      const embed = new EmbedBuilder()
        .setColor(0xE74C3C)
        .setTitle("SERVER LOCKDOWN ACTIVATED")
        .setDescription(
          "A new bot joined the server. Automatic security lockdown activated."
        )
        .addFields(
          {
            name: "Bot",
            value: `${member.user.tag}\n${member.id}`
          },
          {
            name: "Invited By",
            value: inviter
          },
          {
            name: "Channels Locked",
            value: String(lockedChannels)
          },
          {
            name: "Server",
            value: guild.name
          }
        )
        .setTimestamp()
        .setFooter({
          text: "New York State Patrol Security"
        });

      await logChannel.send({
        content: alertPings,
        embeds: [embed],
        allowedMentions: {
          roles: LOCKDOWN_ALERT_ROLES
        }
      });
    }

    console.log("SERVER LOCKDOWN ACTIVATED.");

  } catch (error) {
    console.error("LOCKDOWN ERROR:", error);
  }
});

// INTERACTION HANDLER
client.on(Events.InteractionCreate, async interaction => {

  // SLASH COMMANDS
  if (interaction.isChatInputCommand()) {

    if (interaction.commandName === "ping") {
      return interaction.reply("Pong! NYSP bot is online.");
    }

    if (interaction.commandName === "help") {
      return interaction.reply(
        "**NYSP BOT COMMANDS**\n\n" +
        "**General**\n" +
        "/ping\n/help\n/ask\n/loa\n\n" +
        "**Personnel**\n" +
        "/hire\n/fire\n/terminate\n/retire\n" +
        "/promote\n/demote\n/rank\n/roster\n\n" +
        "**Operations**\n" +
        "/patrol\n/bolo\n/incident\n/warn\n/strike\n\n" +
        "**Training and R/A**\n" +
        "/training\n/exam\n/certify\n/request-ra\n/ra-result\n\n" +
        "**Security**\n" +
        "/unlockdown\n\n" +
        "**Records**\n/logs"
      );
    }

    // LOA COMMAND
    if (interaction.commandName === "loa") {
      await interaction.deferReply({ ephemeral: true });

      const reason = interaction.options.getString("reason");
      const duration = interaction.options.getString("duration");

      try {
        const channel = await client.channels.fetch(
          LOA_CHANNEL_ID
        );

        if (!channel || !channel.isTextBased()) {
          return interaction.editReply("LOA channel not found.");
        }

        const embed = new EmbedBuilder()
          .setColor(0x3498DB)
          .setTitle("New LOA Request")
          .setDescription("Status: **PENDING**")
          .addFields(
            {
              name: "Trooper",
              value: `${interaction.user}`,
              inline: true
            },
            {
              name: "Duration",
              value: duration,
              inline: true
            },
            {
              name: "Reason",
              value: reason
            }
          )
          .setTimestamp()
          .setFooter({
            text: "New York State Patrol"
          });

        const buttons = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("loa_accept")
            .setLabel("Accept LOA")
            .setStyle(ButtonStyle.Success),

          new ButtonBuilder()
            .setCustomId("loa_deny")
            .setLabel("Deny LOA")
            .setStyle(ButtonStyle.Danger)
        );

        await channel.send({
          embeds: [embed],
          components: [buttons]
        });

        return interaction.editReply(
          "Your LOA request was sent to High Rank."
        );

      } catch (error) {
        console.error("LOA ERROR:", error);

        return interaction.editReply(
          "Could not submit your LOA request."
        );
      }
    }

    // UNLOCKDOWN COMMAND
    if (interaction.commandName === "unlockdown") {

      if (!interaction.guild) {
        return interaction.reply({
          content: "This only works inside the server.",
          ephemeral: true
        });
      }

      const staff = await interaction.guild.members.fetch(
        interaction.user.id
      );

      const authorized =
        staff.roles.cache.has(SENIOR_HIGH_RANK_ROLE_ID) ||
        staff.permissions.has(PermissionFlagsBits.Administrator);

      if (!authorized) {
        return interaction.reply({
          content: "Only Senior High Rank or administrators can end lockdown.",
          ephemeral: true
        });
      }

      const saved = lockdownState.get(interaction.guild.id);

      if (!saved) {
        return interaction.reply({
          content: "No active lockdown backup was found.",
          ephemeral: true
        });
      }

      await interaction.deferReply({ ephemeral: true });

      let restored = 0;

      for (const item of saved) {
        const channel = await interaction.guild.channels.fetch(
          item.channelId
        ).catch(() => null);

        if (!channel || !channel.permissionOverwrites) continue;

        try {
          if (!item.existed) {
            await channel.permissionOverwrites.delete(
              interaction.guild.roles.everyone
            );
          } else {
            await channel.permissionOverwrites.edit(
              interaction.guild.roles.everyone,
              {
                allow: BigInt(item.allow),
                deny: BigInt(item.deny)
              }
            );
          }

          restored++;

        } catch (error) {
          console.error(
            `Could not restore ${channel.name}:`,
            error.message
          );
        }
      }

      lockdownState.delete(interaction.guild.id);

      await interaction.editReply(
        `Lockdown restoration finished. Restored ${restored} channel permission settings.`
      );

      const logChannel = await interaction.guild.channels.fetch(
        LOCKDOWN_LOG_CHANNEL
      ).catch(() => null);

      if (logChannel && logChannel.isTextBased()) {
        await logChannel.send({
          embeds: [
            new EmbedBuilder()
              .setColor(0x2ECC71)
              .setTitle("SERVER LOCKDOWN ENDED")
              .setDescription(
                `Lockdown permissions restored by ${interaction.user}.`
              )
              .setTimestamp()
          ]
        }).catch(console.error);
      }

      return;
    }
  }

  // LOA BUTTONS
  if (
    interaction.isButton() &&
    ["loa_accept", "loa_deny", "loa_end"].includes(
      interaction.customId
    )
  ) {

    if (!interaction.guild) {
      return interaction.reply({
        content: "This only works in the server.",
        ephemeral: true
      });
    }

    try {
      const staff = await interaction.guild.members.fetch(
        interaction.user.id
      );

      const authorized =
        staff.roles.cache.has(HIGH_RANK_ROLE_ID) ||
        staff.roles.cache.has(SENIOR_HIGH_RANK_ROLE_ID) ||
        staff.permissions.has(PermissionFlagsBits.Administrator);

      if (!authorized) {
        return interaction.reply({
          content: "Only High Rank or Senior High Rank can manage LOA requests.",
          ephemeral: true
        });
      }

      const embed = interaction.message.embeds[0];

      const trooperField = embed?.fields.find(
        field => field.name === "Trooper"
      );

      const match = trooperField?.value.match(/^<@!?(\d+)>$/);

      if (!match) {
        return interaction.reply({
          content: "Could not identify the Trooper.",
          ephemeral: true
        });
      }

      const trooperId = match[1];

      // ACCEPT LOA
      if (interaction.customId === "loa_accept") {
        await interaction.deferUpdate();

        const trooper = await interaction.guild.members.fetch(
          trooperId
        );

        await trooper.roles.add(LOA_ROLE_ID);

        const currentName =
          trooper.nickname || trooper.user.username;

        const cleanName = currentName.replace(/^LOA\s*\|\s*/i, "");

        await trooper.setNickname(`LOA | ${cleanName}`);

        const updatedEmbed = EmbedBuilder.from(embed)
          .setColor(0x2ECC71)
          .setDescription(
            `Status: **ACCEPTED**\nApproved by: ${interaction.user}`
          );

        const endButton = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("loa_end")
            .setLabel("End LOA")
            .setStyle(ButtonStyle.Primary)
        );

        return interaction.message.edit({
          embeds: [updatedEmbed],
          components: [endButton]
        });
      }

      // DENY LOA
      if (interaction.customId === "loa_deny") {
        await interaction.deferUpdate();

        const updatedEmbed = EmbedBuilder.from(embed)
          .setColor(0xE74C3C)
          .setDescription(
            `Status: **DENIED**\nDenied by: ${interaction.user}`
          );

        return interaction.message.edit({
          embeds: [updatedEmbed],
          components: []
        });
      }

      // END LOA
      if (interaction.customId === "loa_end") {
        await interaction.deferUpdate();

        const trooper = await interaction.guild.members.fetch(
          trooperId
        );

        await trooper.roles.remove(LOA_ROLE_ID);

        const currentName =
          trooper.nickname || trooper.user.username;

        const cleanName = currentName.replace(/^LOA\s*\|\s*/i, "");

        await trooper.setNickname(cleanName);

        const updatedEmbed = EmbedBuilder.from(embed)
          .setColor(0x3498DB)
          .setDescription(
            `Status: **ENDED**\nEnded by: ${interaction.user}`
          );

        return interaction.message.edit({
          embeds: [updatedEmbed],
          components: []
        });
      }

    } catch (error) {
      console.error("LOA BUTTON ERROR:", error);

      if (interaction.deferred) {
        return interaction.followUp({
          content: "Something went wrong. Check bot permissions and role hierarchy.",
          ephemeral: true
        });
      }

      if (!interaction.replied) {
        return interaction.reply({
          content: "Something went wrong. Check bot permissions and role hierarchy.",
          ephemeral: true
        });
      }
    }
  }
});

// ENVIRONMENT CHECK
if (
  !process.env.DISCORD_TOKEN ||
  !process.env.CLIENT_ID ||
  !process.env.GUILD_ID ||
  !process.env.GROQ_API_KEY
) {
  console.error(
    "Missing required .env values. Check your environment variables."
  );

  process.exit(1);
}

// LOGIN
client.login(process.env.DISCORD_TOKEN);
