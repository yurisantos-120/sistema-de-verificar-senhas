const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const dbPath = path.join(__dirname, 'data.db');

const db = new sqlite3.Database(dbPath);

function columnExists(table, columnName) {
  return new Promise((resolve, reject) => {
    db.all(`PRAGMA table_info(${table})`, (err, rows) => {
      if (err) return reject(err);
      resolve(rows.some((row) => row.name === columnName));
    });
  });
}

async function ensureTargetColumns() {
  const existsHost = await columnExists('targets', 'host');
  if (!existsHost) {
    db.run('ALTER TABLE targets ADD COLUMN host TEXT');
  }

  const existsPort = await columnExists('targets', 'port');
  if (!existsPort) {
    db.run('ALTER TABLE targets ADD COLUMN port INTEGER');
  }

  const existsProfileId = await columnExists('targets', 'profile_id');
  if (!existsProfileId) {
    db.run('ALTER TABLE targets ADD COLUMN profile_id INTEGER');
  }
}

function initializeDatabase() {
  db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS credentials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      password TEXT NOT NULL
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      protocol TEXT NOT NULL CHECK (protocol IN ('http', 'https')),
      login_path TEXT NOT NULL,
      method TEXT NOT NULL CHECK (method IN ('POST', 'BASIC')),
      username_field TEXT NOT NULL,
      password_field TEXT NOT NULL,
      success_redirect TEXT NOT NULL,
      logout_path TEXT,
      logout_method TEXT NOT NULL DEFAULT 'GET' CHECK (logout_method IN ('GET', 'POST')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT,
      host TEXT,
      port INTEGER,
      profile_id INTEGER,
      FOREIGN KEY(profile_id) REFERENCES profiles(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_id INTEGER,
      username TEXT,
      password TEXT,
      success INTEGER,
      status_code INTEGER,
      message TEXT,
      checked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(target_id) REFERENCES targets(id)
    )`);

    db.run('PRAGMA foreign_keys = ON');
  });
}

initializeDatabase();

// Ensure target table columns exist (for upgrades)
ensureTargetColumns().catch((err) => console.error('Erro ao validar colunas da tabela targets:', err));

// Ensure profiles table has logout_method column (migration for older DBs)
columnExists('profiles', 'logout_method')
  .then((exists) => {
    if (!exists) {
      try {
        db.run("ALTER TABLE profiles ADD COLUMN logout_method TEXT DEFAULT 'GET'");
        console.log('Added logout_method column to profiles');
      } catch (e) {
        console.error('Failed to add logout_method column:', e);
      }
    }
  })
  .catch((e) => console.error('Erro ao verificar coluna logout_method:', e));

module.exports = db;