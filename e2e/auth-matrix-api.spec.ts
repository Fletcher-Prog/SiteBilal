import { test, expect } from '@playwright/test';

const BASE = `http://localhost:${process.env.PORT || 3001}/api`;
const NONE = { Authorization: '' };

// Inventaire de toutes les routes de l'API (méthode, chemin). :id remplacé par 1.
const ROUTES: [string, string][] = [
  ['PUT', '/actions/:id/toggle'],
  ['GET', '/actions'],
  ['POST', '/actions'],
  ['PUT', '/actions/:id'],
  ['DELETE', '/actions/:id'],
  ['POST', '/auth/login'],
  ['GET', '/auth/users'],
  ['POST', '/auth/users'],
  ['PATCH', '/auth/users/:id'],
  ['DELETE', '/auth/users/:id'],
  ['POST', '/auth/logout'],
  ['GET', '/auth/me'],
  ['GET', '/bookings'],
  ['POST', '/bookings/check-conflict'],
  ['GET', '/bookings/:id/details'],
  ['POST', '/bookings'],
  ['PUT', '/bookings/:id'],
  ['DELETE', '/bookings/:id'],
  ['GET', '/clients'],
  ['POST', '/clients'],
  ['PUT', '/clients/:id'],
  ['DELETE', '/clients/:id'],
  ['GET', '/contrats'],
  ['GET', '/contrats/:id'],
  ['POST', '/contrats'],
  ['PUT', '/contrats/:id'],
  ['DELETE', '/contrats/:id'],
  ['GET', '/dashboard'],
  ['GET', '/devis-location'],
  ['GET', '/devis-location/:id'],
  ['POST', '/devis-location'],
  ['PUT', '/devis-location/:id'],
  ['POST', '/devis-location/:id/accepter'],
  ['DELETE', '/devis-location/:id'],
  ['GET', '/factures'],
  ['GET', '/factures/:id'],
  ['POST', '/factures'],
  ['PUT', '/factures/:id'],
  ['PUT', '/factures/:id/payer'],
  ['PUT', '/factures/:id/impayee'],
  ['POST', '/factures/regenerate'],
  ['DELETE', '/factures/:id'],
  ['GET', '/flux/stats'],
  ['GET', '/flux'],
  ['POST', '/flux'],
  ['PUT', '/flux/:id'],
  ['DELETE', '/flux/:id'],
  ['GET', '/frigoristes'],
  ['POST', '/frigoristes'],
  ['PUT', '/frigoristes/:id'],
  ['DELETE', '/frigoristes/:id'],
  ['GET', '/interventions'],
  ['POST', '/interventions'],
  ['PUT', '/interventions/:id'],
  ['DELETE', '/interventions/:id'],
  ['GET', '/lieux'],
  ['POST', '/lieux'],
  ['PUT', '/lieux/:id'],
  ['DELETE', '/lieux/:id'],
  ['GET', '/prospection'],
  ['POST', '/prospection'],
  ['PUT', '/prospection/:id'],
  ['DELETE', '/prospection/:id'],
  ['GET', '/settings'],
  ['PUT', '/settings'],
  ['POST', '/ventes'],
  ['PUT', '/ventes/:id'],
  ['GET', '/ventes'],
  ['DELETE', '/ventes/:id'],
  ['GET', '/vitrines'],
  ['GET', '/vitrines/:id'],
  ['POST', '/vitrines'],
  ['PUT', '/vitrines/:id/status'],
  ['PUT', '/vitrines/:id/nfc'],
  ['PUT', '/vitrines/:id'],
  ['DELETE', '/vitrines/:id'],
];

// Droits requis par ressource (lecture '*' = tout compte connecté), miroir de src/server/auth.ts
const RULES: Record<string, { read: string[] | '*'; write: string[] }> = {
  vitrines: { read: '*', write: ['vitrines'] }, interventions: { read: '*', write: ['vitrines'] }, frigoristes: { read: '*', write: ['vitrines'] },
  lieux: { read: '*', write: ['lieux'] }, bookings: { read: '*', write: ['planning', 'dashboard'] }, clients: { read: '*', write: ['contrats'] },
  settings: { read: '*', write: ['parametres'] }, contrats: { read: ['contrats', 'planning'], write: ['contrats'] },
  factures: { read: ['contrats', 'planning', 'dashboard'], write: ['contrats', 'dashboard'] }, 'devis-location': { read: ['contrats', 'vitrines'], write: ['contrats', 'vitrines'] },
  prospection: { read: ['contrats'], write: ['contrats'] }, flux: { read: ['tresorerie'], write: ['tresorerie'] }, ventes: { read: ['ventes'], write: ['ventes'] },
  actions: { read: ['actions'], write: ['actions'] }, dashboard: { read: ['dashboard'], write: ['dashboard'] },
};
const call = (request: any, m: string, path: string, headers: any) =>
  request.fetch(`${BASE}${path.replace(/:id/g, '1')}`, { method: m, headers, data: m === 'GET' || m === 'DELETE' ? undefined : {} });

test.describe('Matrice 401 — aucune route sans connexion', () => {
  for (const [m, p] of ROUTES) {
    if (m === 'POST' && p === '/auth/login') continue;
    test(`${m} ${p} sans token → 401`, async ({ request }) => {
      expect((await call(request, m, p, NONE)).status()).toBe(401);
    });
  }
});

test.describe('Matrice 403 — compte sans aucun droit', () => {
  let H: Record<string, string> = {};
  let uid = 0;
  test.beforeAll(async ({ playwright }) => {
    const admin = await playwright.request.newContext({ extraHTTPHeaders: (await import('./helpers')).AUTH });
    for (const u of await (await admin.get(`${BASE}/auth/users`)).json()) if (u.name === 'Matrice Sans Droit') await admin.delete(`${BASE}/auth/users/${u.id}`);
    uid = (await (await admin.post(`${BASE}/auth/users`, { data: { name: 'Matrice Sans Droit', password: 'motdepasse-1', role: 'user', permissions: [] } })).json()).id;
    const { token } = await (await admin.post(`${BASE}/auth/login`, { headers: NONE, data: { identifiant: 'Matrice Sans Droit', password: 'motdepasse-1' } })).json();
    H = { Authorization: `Bearer ${token}` };
    await admin.dispose();
  });
  test.afterAll(async ({ playwright }) => {
    const admin = await playwright.request.newContext({ extraHTTPHeaders: (await import('./helpers')).AUTH });
    await admin.delete(`${BASE}/auth/users/${uid}`);
    await admin.dispose();
  });

  for (const [m, p] of ROUTES) {
    const seg = p.split('/')[1];
    if (seg === 'auth' && !p.startsWith('/auth/users')) continue;
    const rule = RULES[seg];
    const forbidden = seg === 'auth' || !rule || (m === 'GET' ? rule.read !== '*' : true);
    if (!rule && seg !== 'auth') continue;
    test(`${m} ${p} sans droit → ${forbidden ? '403' : 'autorisé (lecture partagée)'}`, async ({ request }) => {
      const s = (await call(request, m, p, H)).status();
      if (forbidden) expect(s).toBe(403);
      else expect([401, 403]).not.toContain(s);
    });
  }
});
