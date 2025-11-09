const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "users.json");
let users = {};

try {
  if (fs.existsSync(FILE)) {
    users = JSON.parse(fs.readFileSync(FILE, "utf8"));
    console.log(`✅ Loaded ${Object.keys(users).length} linked users from disk`);
  }
} catch (err) {
  console.error("Failed to load users:", err);
}

function saveUser(discordId, googleEmail) {
  users[discordId] = googleEmail;
  fs.writeFileSync(FILE, JSON.stringify(users, null, 2));
}

function getUser(discordId) {
  return users[discordId] || null;
}

function deleteUser(discordId) {
  delete users[discordId];
  fs.writeFileSync(FILE, JSON.stringify(users, null, 2));
}

module.exports = { saveUser, getUser, deleteUser };
