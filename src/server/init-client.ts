// Crée une base VitriTrack vierge pour un déploiement client : aucune donnée de démo, un seul compte administrateur.
// Usage : DB_PATH=/chemin/vitritrack.db [ADMIN_NAME=Admin] [ADMIN_EMAIL=...] [ADMIN_PASSWORD=...] npm run init:client
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { generatePassword } from './password.js';

const dbPath = resolve(process.env.DB_PATH || 'client-data/vitritrack.db');
if (existsSync(dbPath)) {
  console.error(`Refus : ${dbPath} existe déjà. Choisissez un autre DB_PATH (la base existante n'est jamais écrasée).`);
  process.exit(1);
}
mkdirSync(dirname(dbPath), { recursive: true });

const password = process.env.ADMIN_PASSWORD || generatePassword();
process.env.DB_PATH = dbPath;
process.env.SEED_DEMO = '0';
process.env.ADMIN_NAME = process.env.ADMIN_NAME || 'Admin';
process.env.ADMIN_PASSWORD = password;

const { db } = await import('./db.js');
const tables = ['vitrines', 'bookings', 'contrats', 'factures', 'flux', 'ventes', 'lieux', 'actions', 'clients', 'interventions', 'frigoristes', 'prospection'];
const counts = Object.fromEntries(tables.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));
const users = db.prepare('SELECT name, email, role FROM users').all();
db.pragma('wal_checkpoint(TRUNCATE)');
db.close();

console.log(JSON.stringify({ db: dbPath, comptes: users, donnees: counts, identifiant: process.env.ADMIN_NAME, mot_de_passe: password }, null, 2));
