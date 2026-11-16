import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { verifyPassword } from '../src/server/password';

// Base client : aucune donnée de démo, un seul compte administrateur au mot de passe haché.
test.describe('npm run init:client — base vierge pour un client', () => {
  const run = (env: Record<string, string>) =>
    execFileSync('npx', ['tsx', 'src/server/init-client.ts'], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  test('crée une base vide avec un seul admin, puis refuse d\'écraser une base existante', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vitritrack-client-'));
    const dbPath = join(dir, 'vitritrack.db');
    try {
      const out = JSON.parse(run({ DB_PATH: dbPath, ADMIN_NAME: 'Admin Test', SEED_DEMO: '1' }));
      expect(out.identifiant).toBe('Admin Test');
      expect(out.mot_de_passe.length).toBeGreaterThanOrEqual(12);
      for (const [, n] of Object.entries(out.donnees)) expect(n).toBe(0);
      expect(out.comptes).toEqual([{ name: 'Admin Test', email: '', role: 'admin' }]);

      const db = new Database(dbPath, { readonly: true });
      const users = db.prepare('SELECT name, password, role FROM users').all() as any[];
      expect(users).toHaveLength(1);
      expect(users[0].password.startsWith('scrypt$')).toBe(true);
      expect(verifyPassword(out.mot_de_passe, users[0].password)).toBe(true);
      expect(users.some((u) => ['Bilel', 'Oussama'].includes(u.name))).toBe(false);
      const tpl = db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key IN ('template_contrat_html','template_facture_html')").get() as any;
      expect(tpl.n).toBe(2);
      db.close();

      expect(() => run({ DB_PATH: dbPath })).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
