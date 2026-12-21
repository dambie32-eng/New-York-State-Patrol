
const {
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  Events
} = require("discord.js");

const Database = require("better-sqlite3");

const db = new Database("nysp_department.db");
db.pragma("journal_mode = WAL");

const ROLES = {
  accepted: "1583598736251031652",
  department: "1583999222057799780",
  ztp: "1583601073476608131",
  probationary: "1583598915977093161",
  highRank: "1584003966197305494",
  seniorHighRank: "1584004032350003392",

  training: "1584256186570772706",
  ra: "1584256028256637001",

  trooper: "1583599370329268407"
};

const CHANNELS = {
  trainingResults: "1584000512603328614",
  raRequests: "1583607634123169893",
  raResults: "1584257211012612167"
};

const RA_NOTIFICATION_ROLE = "1584017115328028802";

const RANKS = [
  { name: "Probationary Trooper", role: "1583598915977093161", level: 0 },
  { name: "Trooper", role: "1583599370329268407", level: 1 },
  { name: "Trooper First Class", role: "1583599505217953862", level: 2 },
  { name: "Master Trooper", role: "1583599623233081414", level: 3 },
  { name: "Corporal", role: "1583599815516758067", level: 4 },
  { name: "Sergeant", role: "1583599928280617040", level: 5 },
  { name: "Staff Sergeant", role: "1583600099915731046", level: 6 },
  { name: "Lieutenant", role: "1583600271676678226", level: 7 },
  { name: "Captain", role: "1583600549289533502", level: 8 },
  { name: "Major", role: "1583600632441610372", level: 9 },
  { name: "Lieutenant Colonel", role: "1583600815187304590", level: 10 },
  { name: "Colonel", role: "1583600910217642194", level: 11 }
];

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
const FOURTEEN_DAYS = 14 * 24 * 60 * 60 * 1000;

// DATABASE

db.exec(`
CREATE TABLE IF NOT EXISTS personnel (
  user_id TEXT PRIMARY KEY,
  rank_role TEXT,
  rank_name TEXT,
  hired_at INTEGER NOT NULL,
  hired_by TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  target_id TEXT,
  actor_id TEXT NOT NULL,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS patrols (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  unit TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bolos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  author_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS discipline (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS academy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  record_type TEXT NOT NULL,
  name TEXT NOT NULL,
  result TEXT NOT NULL,
  instructor_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ztp_expirations (
  user_id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ra_tracking (
  user_id TEXT PRIMARY KEY,
  hired_at INTEGER NOT NULL,
  training_passed INTEGER NOT NULL DEFAULT 0,
  ra_requested_at INTEGER,
  terminated INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ra_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  requested_at INTEGER NOT NULL,
  reviewed_by TEXT,
  result TEXT
);
`);

// HELPERS

function isHighRank(member) {
  return member.roles.cache.has(ROLES.highRank) ||
    member.roles.cache.has(ROLES.seniorHighRank);
}

function isSenior(member) {
  return member.roles.cache.has(ROLES.seniorHighRank);
}

function isManagement(member) {
  return member.permissions.has(PermissionFlagsBits.Administrator) ||
    isHighRank(member);
}

function log(action, targetId, actorId, details = "") {
  db.prepare(`
    INSERT INTO audit_logs
    (action, target_id, actor_id, details, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(action, targetId, actorId, details, Date.now());
}

function getCurrentRank(member) {
  return RANKS.find(r => member.roles.cache.has(r.role)) || null;
}

function rankByName(name) {
  return RANKS.find(r => r.name.toLowerCase() === name.toLowerCase());
}

async function sendToChannel(client, channelId, message) {
  const channel = await client.channels.fetch(channelId);

  if (!channel || !channel.isTextBased() || !channel.send) {
    throw new Error(`Channel ${channelId} not found or is not text-based.`);
  }

  return channel.send(message);
}

async function replaceRank(member, nextRank) {
  const rankIds = RANKS.map(r => r.role);

  const remove = rankIds.filter(
    id => member.roles.cache.has(id) && id !== nextRank.role
  );

  if (remove.length) await member.roles.remove(remove);

  if (!member.roles.cache.has(nextRank.role)) {
    await member.roles.add(nextRank.role);
  }

  if (nextRank.level >= 4 && nextRank.level <= 8) {
    if (!member.roles.cache.has(ROLES.highRank)) {
      await member.roles.add(ROLES.highRank);
    }

    if (member.roles.cache.has(ROLES.seniorHighRank)) {
      await member.roles.remove(ROLES.seniorHighRank);
    }
  } else if (nextRank.level >= 9) {
    if (member.roles.cache.has(ROLES.highRank)) {
      await member.roles.remove(ROLES.highRank);
    }

    if (!member.roles.cache.has(ROLES.seniorHighRank)) {
      await member.roles.add(ROLES.seniorHighRank);
    }
  } else {
    const staffRoles = [ROLES.highRank, ROLES.seniorHighRank]
      .filter(id => member.roles.cache.has(id));

    if (staffRoles.length) await member.roles.remove(staffRoles);
  }

  if (nextRank.level >= 1) {
    const probationRoles = [ROLES.ztp, ROLES.probationary]
      .filter(id => member.roles.cache.has(id));

    if (probationRoles.length) {
      await member.roles.remove(probationRoles);
    }

    db.prepare(
      "DELETE FROM ztp_expirations WHERE user_id = ?"
    ).run(member.id);
  }
}

// TERMINATION

async function terminateTrooper(guild, userId, reason, actorId) {
  const member = await guild.members.fetch(userId).catch(() => null);

  if (member) {
    const remove = [
      ...RANKS.map(r => r.role),
      ROLES.accepted,
      ROLES.department,
      ROLES.ztp,
      ROLES.probationary,
      ROLES.highRank,
      ROLES.seniorHighRank,
      ROLES.training,
      ROLES.ra
    ];

    const existing = remove.filter(
      id => member.roles.cache.has(id)
    );

    if (existing.length) {
      await member.roles.remove(existing, reason);
    }
  }

  db.prepare(
    "UPDATE personnel SET active = 0 WHERE user_id = ?"
  ).run(userId);

  db.prepare(
    "UPDATE ra_tracking SET terminated = 1 WHERE user_id = ?"
  ).run(userId);

  db.prepare(
    "DELETE FROM ztp_expirations WHERE user_id = ?"
  ).run(userId);

  log("AUTO_TERMINATION", userId, actorId, reason);

  return member;
}

// ZTP EXPIRATION

async function expireZTP(client) {
  const expired = db.prepare(
    "SELECT * FROM ztp_expirations WHERE expires_at <= ?"
  ).all(Date.now());

  for (const row of expired) {
    try {
      const guild = await client.guilds.fetch(process.env.GUILD_ID);
      const member = await guild.members.fetch(row.user_id);

      if (member.roles.cache.has(ROLES.ztp)) {
        await member.roles.remove(
          ROLES.ztp,
          "Two-week ZTP period completed"
        );
      }

      log(
        "ZTP_EXPIRED",
        member.id,
        client.user.id,
        "Two-week ZTP completed; probationary rank retained."
      );
    } catch (error) {
      console.error("ZTP expiry error:", error.message);
    }

    db.prepare(
      "DELETE FROM ztp_expirations WHERE user_id = ?"
    ).run(row.user_id);
  }
}

// 7-DAY R/A DEADLINE CHECK

async function checkRADDeadlines(client) {
  const expired = db.prepare(`
    SELECT p.user_id, p.hired_at
    FROM personnel p
    JOIN ra_tracking r ON r.user_id = p.user_id
    WHERE p.active = 1
      AND r.terminated = 0
      AND r.ra_requested_at IS NULL
      AND r.hired_at <= ?
  `).all(Date.now() - SEVEN_DAYS);

  if (!expired.length) return;

  const guild = await client.guilds.fetch(process.env.GUILD_ID);

  for (const row of expired) {
    try {
      await terminateTrooper(
        guild,
        row.user_id,
        "Failed to submit a Ride Along request within 7 days of hiring.",
        client.user.id
      );

      await sendToChannel(client, CHANNELS.raResults, {
        embeds: [
          new EmbedBuilder()
            .setColor(0xE74C3C)
            .setTitle("Automatic Termination")
            .setDescription(
              `<@${row.user_id}> was terminated for failing to request a Ride Along within 7 days of hiring.`
            )
            .setTimestamp()
        ],
        allowedMentions: { parse: [] }
      });
    } catch (error) {
      console.error("R/A deadline error:", error);
    }
  }
}

// COMMANDS

const commands = [
  new SlashCommandBuilder()
    .setName("hire")
    .setDescription("Hire an accepted applicant.")
    .addUserOption(o =>
      o.setName("member").setDescription("Accepted applicant").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("fire")
    .setDescription("Remove a member from the department.")
    .addUserOption(o =>
      o.setName("member").setDescription("Member to remove").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("promote")
    .setDescription("Promote a department member.")
    .addUserOption(o =>
      o.setName("member").setDescription("Member").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("rank").setDescription("New rank").setRequired(true)
        .addChoices(...RANKS.map(r => ({ name: r.name, value: r.name })))
    ),

  new SlashCommandBuilder()
    .setName("demote")
    .setDescription("Demote a department member.")
    .addUserOption(o =>
      o.setName("member").setDescription("Member").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("rank").setDescription("New rank").setRequired(true)
        .addChoices(...RANKS.map(r => ({ name: r.name, value: r.name })))
    ),

  new SlashCommandBuilder()
    .setName("rank")
    .setDescription("Check a member's rank.")
    .addUserOption(o =>
      o.setName("member").setDescription("Member").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("roster")
    .setDescription("Show the active department roster."),

  new SlashCommandBuilder()
    .setName("patrol")
    .setDescription("Start or end your patrol.")
    .addStringOption(o =>
      o.setName("action").setDescription("Patrol action").setRequired(true)
        .addChoices(
          { name: "Start", value: "start" },
          { name: "End", value: "end" }
        )
    )
    .addStringOption(o =>
      o.setName("unit").setDescription("Unit/callsign").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("bolo")
    .setDescription("Create or close a BOLO.")
    .addStringOption(o =>
      o.setName("action").setDescription("Action").setRequired(true)
        .addChoices(
          { name: "Create", value: "create" },
          { name: "Close", value: "close" }
        )
    )
    .addStringOption(o =>
      o.setName("title").setDescription("BOLO title or ID").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("details").setDescription("Description when creating").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("incident")
    .setDescription("Submit an incident report.")
    .addStringOption(o =>
      o.setName("title").setDescription("Incident title").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("details").setDescription("Incident details").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("warn")
    .setDescription("Issue a department warning.")
    .addUserOption(o =>
      o.setName("member").setDescription("Member").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("strike")
    .setDescription("Issue a department strike.")
    .addUserOption(o =>
      o.setName("member").setDescription("Member").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("training")
    .setDescription("Record a training result.")
    .addUserOption(o =>
      o.setName("member").setDescription("Trainee").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("name").setDescription("Training name").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("result").setDescription("Enter Pass or Fail").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("exam")
    .setDescription("Record an academy exam result.")
    .addUserOption(o =>
      o.setName("member").setDescription("Candidate").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("name").setDescription("Exam name").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("result").setDescription("Pass/fail/score").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("certify")
    .setDescription("Record a certification.")
    .addUserOption(o =>
      o.setName("member").setDescription("Member").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("name").setDescription("Certification").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("logs")
    .setDescription("View recent department audit logs.")
    .addIntegerOption(o =>
      o.setName("count").setDescription("Number of entries (1-15)")
        .setMinValue(1).setMaxValue(15).setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("request-ra")
    .setDescription("Submit your Ride Along request."),

  new SlashCommandBuilder()
    .setName("ra-result")
    .setDescription("Record a Ride Along result.")
    .addUserOption(o =>
      o.setName("member").setDescription("Trooper").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("result").setDescription("Ride Along result").setRequired(true)
        .addChoices(
          { name: "Pass", value: "PASS" },
          { name: "Fail", value: "FAIL" }
        )
    )
    .addStringOption(o =>
      o.setName("notes").setDescription("Instructor notes").setRequired(false)
    )
].map(c => c.toJSON());

// COMMAND HANDLER

async function handleDepartment(interaction, client) {
  const name = interaction.commandName;
  const guild = interaction.guild;

  if (!guild) {
    return interaction.reply({
      content: "This command must be used in the server.",
      ephemeral: true
    });
  }

  const actor = await guild.members.fetch(interaction.user.id);

  const managementCommands = [
    "hire", "fire", "promote", "demote", "warn", "strike",
    "certify", "training", "exam", "bolo", "incident",
    "logs", "ra-result"
  ];

  if (
    managementCommands.includes(name) &&
    !isManagement(actor)
  ) {
    return interaction.reply({
      content: "You need High Rank or Senior High Rank permissions.",
      ephemeral: true
    });
  }

  // HIRE

  if (name === "hire") {
    const target = await guild.members.fetch(
      interaction.options.getUser("member").id
    );

    if (target.id === guild.ownerId) {
      return interaction.reply({
        content: "The server owner cannot be processed as a normal hire.",
        ephemeral: true
      });
    }

    const probation = RANKS[0];
    const now = Date.now();

    await target.roles.add([
      ROLES.accepted,
      ROLES.department,
      ROLES.ztp,
      ROLES.probationary,
      ROLES.training,
      ROLES.ra
    ]);

    await replaceRank(target, probation);

    db.prepare(`
      INSERT OR REPLACE INTO ztp_expirations (user_id, expires_at)
      VALUES (?, ?)
    `).run(target.id, now + FOURTEEN_DAYS);

    db.prepare(`
      INSERT OR REPLACE INTO personnel
      (user_id, rank_role, rank_name, hired_at, hired_by, active)
      VALUES (?, ?, ?, ?, ?, 1)
    `).run(
      target.id,
      probation.role,
      probation.name,
      now,
      actor.id
    );

    db.prepare(`
      INSERT OR REPLACE INTO ra_tracking
      (user_id, hired_at, training_passed, ra_requested_at, terminated)
      VALUES (?, ?, 0, NULL, 0)
    `).run(target.id, now);

    log(
      "HIRE",
      target.id,
      actor.id,
      "Training and R/A roles assigned. Seven-day R/A deadline started."
    );

    return interaction.reply(
      `${target} has been hired as **Probationary Trooper**.\n` +
      "Training and R/A roles assigned.\n" +
      "They must pass training and request an R/A within 7 days."
    );
  }

  // FIRE

  if (name === "fire") {
    const target = await guild.members.fetch(
      interaction.options.getUser("member").id
    );

    if (
      !isSenior(actor) &&
      !actor.permissions.has(PermissionFlagsBits.Administrator)
    ) {
      return interaction.reply({
        content: "Only Senior High Rank can fire department members.",
        ephemeral: true
      });
    }

    const reason = interaction.options.getString("reason");

    await terminateTrooper(guild, target.id, reason, actor.id);

    return interaction.reply(
      `${target} has been removed from the department. Reason: ${reason}`
    );
  }

  // PROMOTION AND DEMOTION

  if (name === "promote" || name === "demote") {
    const target = await guild.members.fetch(
      interaction.options.getUser("member").id
    );

    const next = rankByName(interaction.options.getString("rank"));
    const current = getCurrentRank(target);

    if (!next) {
      return interaction.reply({
        content: "That rank was not found.",
        ephemeral: true
      });
    }

    if (!current) {
      return interaction.reply({
        content: "That member does not have a recognized rank.",
        ephemeral: true
      });
    }

    if (
      name === "promote" &&
      next.level <= current.level
    ) {
      return interaction.reply({
        content: "The selected rank is not higher.",
        ephemeral: true
      });
    }

    if (
      name === "demote" &&
      next.level >= current.level
    ) {
      return interaction.reply({
        content: "The selected rank is not lower.",
        ephemeral: true
      });
    }

    if (
      next.level >= 9 &&
      !isSenior(actor) &&
      !actor.permissions.has(PermissionFlagsBits.Administrator)
    ) {
      return interaction.reply({
        content: "Only Senior High Rank can manage Major through Colonel.",
        ephemeral: true
      });
    }

    await replaceRank(target, next);

    db.prepare(`
      UPDATE personnel
      SET rank_role = ?, rank_name = ?, active = 1
      WHERE user_id = ?
    `).run(next.role, next.name, target.id);

    log(
      name.toUpperCase(),
      target.id,
      actor.id,
      `${current.name} -> ${next.name}`
    );

    return interaction.reply(
      `${target} ${name === "promote" ? "promoted" : "demoted"} from **${current.name}** to **${next.name}**.`
    );
  }

  // RANK

  if (name === "rank") {
    const target = await guild.members.fetch(
      interaction.options.getUser("member").id
    );

    const current = getCurrentRank(target);

    const ztp = db.prepare(
      "SELECT expires_at FROM ztp_expirations WHERE user_id = ?"
    ).get(target.id);

    return interaction.reply(
      `${target}'s rank: **${current?.name || "Not ranked"}**` +
      (ztp
        ? `\nZTP expires: <t:${Math.floor(ztp.expires_at / 1000)}:F>`
        : "")
    );
  }

  // ROSTER

  if (name === "roster") {
    const rows = db.prepare(`
      SELECT user_id, rank_name
      FROM personnel
      WHERE active = 1
      ORDER BY hired_at ASC
    `).all();

    if (!rows.length) {
      return interaction.reply("No active personnel records yet.");
    }

    const lines = rows.slice(0, 40).map(
      r => `<@${r.user_id}> — **${r.rank_name || "Unranked"}**`
    );

    return interaction.reply({
      content: `**NYSP Active Roster (${rows.length})**\n${lines.join("\n")}`,
      allowedMentions: { parse: [] }
    });
  }

  // PATROL

  if (name === "patrol") {
    const action = interaction.options.getString("action");
    const unit = interaction.options.getString("unit") || "Unassigned";

    if (action === "start") {
      const active = db.prepare(`
        SELECT id FROM patrols
        WHERE user_id = ? AND status = 'ACTIVE'
      `).get(actor.id);

      if (active) {
        return interaction.reply({
          content: "You already have an active patrol.",
          ephemeral: true
        });
      }

      const result = db.prepare(`
        INSERT INTO patrols (user_id, unit, started_at, status)
        VALUES (?, ?, ?, 'ACTIVE')
      `).run(actor.id, unit, Date.now());

      log(
        "PATROL_START",
        actor.id,
        actor.id,
        `Unit ${unit}; patrol ${result.lastInsertRowid}`
      );

      return interaction.reply(
        `🚓 ${interaction.user} is now on patrol. Unit: **${unit}**`
      );
    }

    const active = db.prepare(`
      SELECT * FROM patrols
      WHERE user_id = ? AND status = 'ACTIVE'
    `).get(actor.id);

    if (!active) {
      return interaction.reply({
        content: "You do not have an active patrol.",
        ephemeral: true
      });
    }

    db.prepare(`
      UPDATE patrols
      SET ended_at = ?, status = 'ENDED'
      WHERE id = ?
    `).run(Date.now(), active.id);

    log("PATROL_END", actor.id, actor.id, `Patrol ${active.id}`);

    return interaction.reply(
      `Patrol ended. Duration: **${Math.round(
        (Date.now() - active.started_at) / 60000
      )} minutes**.`
    );
  }

  // BOLO

  if (name === "bolo") {
    const action = interaction.options.getString("action");
    const title = interaction.options.getString("title");

    if (action === "create") {
      const details = interaction.options.getString("details");

      if (!details) {
        return interaction.reply({
          content: "Provide details when creating a BOLO.",
          ephemeral: true
        });
      }

      const result = db.prepare(`
        INSERT INTO bolos (title, details, created_by, created_at)
        VALUES (?, ?, ?, ?)
      `).run(title, details, actor.id, Date.now());

      log(
        "BOLO_CREATE",
        null,
        actor.id,
        `BOLO #${result.lastInsertRowid}: ${title}`
      );

      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xE67E22)
            .setTitle(`BOLO #${result.lastInsertRowid}: ${title}`)
            .setDescription(details)
            .setFooter({ text: `Issued by ${interaction.user.tag}` })
            .setTimestamp()
        ]
      });
    }

    const id = Number(title.replace("#", ""));

    if (!Number.isInteger(id)) {
      return interaction.reply({
        content: "Enter the BOLO number in the title field.",
        ephemeral: true
      });
    }

    const result = db.prepare(`
      UPDATE bolos SET active = 0
      WHERE id = ? AND active = 1
    `).run(id);

    if (!result.changes) {
      return interaction.reply({
        content: "Active BOLO not found.",
        ephemeral: true
      });
    }

    log("BOLO_CLOSE", null, actor.id, `BOLO #${id}`);

    return interaction.reply(`BOLO #${id} closed.`);
  }

  // INCIDENT

  if (name === "incident") {
    const title = interaction.options.getString("title");
    const details = interaction.options.getString("details");

    const result = db.prepare(`
      INSERT INTO incidents (title, details, author_id, created_at)
      VALUES (?, ?, ?, ?)
    `).run(title, details, actor.id, Date.now());

    log(
      "INCIDENT_REPORT",
      null,
      actor.id,
      `Incident #${result.lastInsertRowid}: ${title}`
    );

    return interaction.reply({
      content: `Incident report **#${result.lastInsertRowid}** saved.`,
      ephemeral: true
    });
  }

  // WARN AND STRIKE

  if (name === "warn" || name === "strike") {
    const target = await guild.members.fetch(
      interaction.options.getUser("member").id
    );

    const reason = interaction.options.getString("reason");

    db.prepare(`
      INSERT INTO discipline
      (user_id, kind, reason, actor_id, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(target.id, name.toUpperCase(), reason, actor.id, Date.now());

    log(name.toUpperCase(), target.id, actor.id, reason);

    return interaction.reply(
      `${target} received a department **${name}**. Reason: ${reason}`
    );
  }

  // TRAINING, EXAM AND CERTIFICATION

  if (
    name === "training" ||
    name === "exam" ||
    name === "certify"
  ) {
    const target = await guild.members.fetch(
      interaction.options.getUser("member").id
    );

    const recordName = interaction.options.getString("name");

    const result = name === "certify"
      ? "Awarded"
      : interaction.options.getString("result");

    db.prepare(`
      INSERT INTO academy
      (user_id, record_type, name, result, instructor_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      target.id,
      name.toUpperCase(),
      recordName,
      result,
      actor.id,
      Date.now()
    );

    log(
      name.toUpperCase(),
      target.id,
      actor.id,
      `${recordName}: ${result}`
    );

    if (name === "training") {
      const normalized = result.trim().toLowerCase();
      const passed = /^(pass|passed)\b/.test(normalized);

      if (passed) {
        const tracking = db.prepare(
          "SELECT * FROM ra_tracking WHERE user_id = ?"
        ).get(target.id);

        if (!tracking || tracking.terminated) {
          return interaction.reply({
            content: "No active training/deadline record exists for this member. Check their hire record.",
            ephemeral: true
          });
        }

        await target.roles.remove(
          ROLES.training,
          "Training successfully passed"
        ).catch(error => {
          if (error.code !== 10011) throw error;
        });

        db.prepare(`
          UPDATE ra_tracking
          SET training_passed = 1
          WHERE user_id = ?
        `).run(target.id);

        log(
          "TRAINING_PASSED",
          target.id,
          actor.id,
          `${recordName}: ${result}`
        );
      }

      await sendToChannel(client, CHANNELS.trainingResults, {
        embeds: [
          new EmbedBuilder()
            .setColor(passed ? 0x2ECC71 : 0xE74C3C)
            .setTitle("Training Result")
            .addFields(
              { name: "Trainee", value: `${target}`, inline: true },
              { name: "Training", value: recordName, inline: true },
              { name: "Result", value: result, inline: true },
              { name: "Instructor", value: `${interaction.user}` }
            )
            .setTimestamp()
        ]
      });

      return interaction.reply(
        passed
          ? `${target} passed training. The Training role has been removed. They can now request an R/A.`
          : `${target}'s training result has been recorded. The Training role remains until they pass.`
      );
    }

    return interaction.reply(
      `Academy record saved for ${target}: **${recordName}** — ${result}.`
    );
  }

  // REQUEST R/A

  if (name === "request-ra") {
    const personnel = db.prepare(`
      SELECT active FROM personnel WHERE user_id = ?
    `).get(actor.id);

    const tracking = db.prepare(`
      SELECT * FROM ra_tracking WHERE user_id = ?
    `).get(actor.id);

    if (!personnel || !personnel.active || !tracking || tracking.terminated) {
      return interaction.reply({
        content: "You do not have an active department hire record.",
        ephemeral: true
      });
    }

    if (!tracking.training_passed || actor.roles.cache.has(ROLES.training)) {
      return interaction.reply({
        content: "You must pass training before requesting a Ride Along.",
        ephemeral: true
      });
    }

    const previous = db.prepare(`
      SELECT * FROM ra_requests
      WHERE user_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(actor.id);

    if (previous && previous.status === "PENDING") {
      return interaction.reply({
        content: "You already have a pending R/A request.",
        ephemeral: true
      });
    }

    if (!actor.roles.cache.has(ROLES.ra)) {
      await actor.roles.add(ROLES.ra);
    }

    const now = Date.now();

    const request = db.prepare(`
      INSERT INTO ra_requests (user_id, status, requested_at)
      VALUES (?, 'PENDING', ?)
    `).run(actor.id, now);

    db.prepare(`
      UPDATE ra_tracking
      SET ra_requested_at = COALESCE(ra_requested_at, ?)
      WHERE user_id = ?
    `).run(now, actor.id);

    log(
      "RA_REQUEST",
      actor.id,
      actor.id,
      `R/A request #${request.lastInsertRowid}`
    );

    await sendToChannel(client, CHANNELS.raRequests, {
      content: `<@&${RA_NOTIFICATION_ROLE}>`,
      embeds: [
        new EmbedBuilder()
          .setColor(0x3498DB)
          .setTitle("New Ride Along Request")
          .setDescription(`${actor} has submitted a Ride Along request.`)
          .addFields(
            { name: "Trooper", value: `${actor}`, inline: true },
            { name: "Request ID", value: `#${request.lastInsertRowid}`, inline: true },
            { name: "Status", value: "PENDING", inline: true }
          )
          .setTimestamp()
          .setFooter({ text: "New York State Patrol" })
      ],
      allowedMentions: {
        roles: [RA_NOTIFICATION_ROLE],
        users: []
      }
    });

    return interaction.reply({
      content: "Your Ride Along request has been submitted. High Rank has been notified.",
      ephemeral: true
    });
  }

  // R/A RESULT

  if (name === "ra-result") {
    const target = await guild.members.fetch(
      interaction.options.getUser("member").id
    );

    const result = interaction.options.getString("result");
    const notes = interaction.options.getString("notes") || "No additional notes.";

    const tracking = db.prepare(`
      SELECT * FROM ra_tracking WHERE user_id = ?
    `).get(target.id);

    if (!tracking || tracking.terminated || !tracking.training_passed) {
      return interaction.reply({
        content: "This member does not have a valid training/R/A record.",
        ephemeral: true
      });
    }

    const pending = db.prepare(`
      SELECT * FROM ra_requests
      WHERE user_id = ? AND status = 'PENDING'
      ORDER BY id DESC LIMIT 1
    `).get(target.id);

    if (!pending) {
      return interaction.reply({
        content: "This member does not have a pending R/A request.",
        ephemeral: true
      });
    }

    const passed = result === "PASS";

    db.prepare(`
      UPDATE ra_requests
      SET status = ?, reviewed_by = ?, result = ?
      WHERE id = ?
    `).run(
      passed ? "PASSED" : "FAILED",
      actor.id,
      notes,
      pending.id
    );

    if (passed) {
      if (target.roles.cache.has(ROLES.ra)) {
        await target.roles.remove(
          ROLES.ra,
          "Ride Along successfully passed"
        );
      }
    }

    log(
      passed ? "RA_PASSED" : "RA_FAILED",
      target.id,
      actor.id,
      notes
    );

    await sendToChannel(client, CHANNELS.raResults, {
      embeds: [
        new EmbedBuilder()
          .setColor(passed ? 0x2ECC71 : 0xE74C3C)
          .setTitle("Ride Along Result")
          .addFields(
            { name: "Trooper", value: `${target}`, inline: true },
            { name: "Result", value: passed ? "PASSED" : "FAILED", inline: true },
            { name: "Instructor", value: `${interaction.user}`, inline: true },
            { name: "Notes", value: notes }
          )
          .setTimestamp()
          .setFooter({ text: "New York State Patrol" })
      ]
    });

    return interaction.reply(
      passed
        ? `${target} passed their Ride Along. Their R/A role has been removed.`
        : `${target} failed their Ride Along. Their R/A role remains and they may submit another request.`
    );
  }

  // LOGS

  if (name === "logs") {
    const count = interaction.options.getInteger("count") || 10;

    const rows = db.prepare(`
      SELECT * FROM audit_logs
      ORDER BY id DESC LIMIT ?
    `).all(count);

    if (!rows.length) {
      return interaction.reply("No department logs yet.");
    }

    const lines = rows.map(r =>
      `\`#${r.id}\` **${r.action}** | <@${r.actor_id}> → ` +
      `${r.target_id ? `<@${r.target_id}>` : "N/A"}\n` +
      `${String(r.details || "").slice(0, 180)}`
    );

    return interaction.reply({
      content: `**Recent Department Logs**\n${lines.join("\n\n")}`,
      allowedMentions: { parse: [] }
    });
  }
}

// STARTUP

function setupDepartment(client) {
  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand()) return;

    if (!commands.some(c => c.name === interaction.commandName)) {
      return;
    }

    try {
      await handleDepartment(interaction, client);
    } catch (error) {
      console.error("DEPARTMENT COMMAND ERROR:", error);

      const message =
        "The command failed. Check the bot's role hierarchy, permissions and Codespaces terminal.";

      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({
          content: message,
          ephemeral: true
        }).catch(() => {});
      } else {
        await interaction.reply({
          content: message,
          ephemeral: true
        }).catch(() => {});
      }
    }
  });

  client.once(Events.ClientReady, () => {
    console.log("NYSP Department system loaded.");

    expireZTP(client).catch(console.error);
    checkRADDeadlines(client).catch(console.error);

    setInterval(() => {
      expireZTP(client).catch(console.error);
      checkRADDeadlines(client).catch(console.error);
    }, 60 * 60 * 1000);
  });
}

module.exports = { commands, setupDepartment };
