import { test, expect, type APIRequestContext } from '@playwright/test';

// Projet « api » : les requêtes partent avec le jeton admin (Bilel) par défaut.
const BASE = `http://localhost:${process.env.PORT || 3001}/api`;
const NONE = { Authorization: '' };
const PWD = 'Associe-Test-2026';

async function freshUser(request: APIRequestContext, name: string, data: Record<string, unknown> = {}) {
  for (const u of await (await request.get(`${BASE}/auth/users`)).json()) if (u.name === name) await request.delete(`${BASE}/auth/users/${u.id}`);
  const res = await request.post(`${BASE}/auth/users`, { data: { name, password: PWD, role: 'user', permissions: ['planning'], ...data } });
  expect(res.status()).toBe(201);
  return res.json();
}
const associes = async (request: APIRequestContext, headers?: Record<string, string>) => {
  const res = await request.get(`${BASE}/auth/associes`, headers ? { headers } : undefined);
  expect(res.status()).toBe(200);
  return (await res.json()).map((a: any) => a.name) as string[];
};

test.describe('Associés (comptes cochés « Associé »)', () => {
  test('GET /auth/associes : comptes associés de la démo, sans token → 401', async ({ request }) => {
    const names = await associes(request);
    expect(names).toEqual(expect.arrayContaining(['Bilel', 'Oussama']));
    expect((await request.get(`${BASE}/auth/associes`, { headers: NONE })).status()).toBe(401);
  });

  test('création avec associé, décocher / recocher, désactivé → retiré de la liste', async ({ request }) => {
    const u = await freshUser(request, 'Associe Karim', { associe: true });
    expect(u.associe).toBe(1);
    expect(await associes(request)).toContain('Associe Karim');

    let r = await request.patch(`${BASE}/auth/users/${u.id}`, { data: { associe: false } });
    expect(r.status()).toBe(200);
    expect((await r.json()).associe).toBe(0);
    expect(await associes(request)).not.toContain('Associe Karim');

    r = await request.patch(`${BASE}/auth/users/${u.id}`, { data: { associe: true } });
    expect((await r.json()).associe).toBe(1);
    // Une autre modification (accès) ne touche pas à la case associé
    r = await request.patch(`${BASE}/auth/users/${u.id}`, { data: { permissions: ['planning', 'tresorerie'] } });
    expect((await r.json()).associe).toBe(1);

    await request.patch(`${BASE}/auth/users/${u.id}`, { data: { active: false } });
    expect(await associes(request)).not.toContain('Associe Karim');
    await request.delete(`${BASE}/auth/users/${u.id}`);
  });

  test('un compte sans « comptes » lit la liste des associés mais pas les comptes ; un compte non associé n\'y est pas', async ({ request }) => {
    const u = await freshUser(request, 'Associe Lecteur', { associe: false });
    const login = await request.post(`${BASE}/auth/login`, { data: { name: 'Associe Lecteur', password: PWD }, headers: NONE });
    const H = { Authorization: `Bearer ${(await login.json()).token}` };
    const names = await associes(request, H);
    expect(names).toEqual(expect.arrayContaining(['Bilel', 'Oussama']));
    expect(names).not.toContain('Associe Lecteur');
    expect((await request.get(`${BASE}/auth/users`, { headers: H })).status()).toBe(403);
    expect((await request.patch(`${BASE}/auth/users/${u.id}`, { headers: H, data: { associe: true } })).status()).toBe(403);
    await request.delete(`${BASE}/auth/users/${u.id}`);
  });

  test('tableau de bord : une trésorerie par associé (dont un nouvel associé avec ses flux)', async ({ request }) => {
    const u = await freshUser(request, 'Associe Nadia', { associe: true });
    const flux = await (await request.post(`${BASE}/flux`, { data: { type_flux: 'entree', montant: 432, qui: 'Associe Nadia', client: 'Dash Associe E2E', mois: '2035-02', date: '2035-02-10' } })).json();
    try {
      const dash = await (await request.get(`${BASE}/dashboard?from=2035-02-01&to=2035-02-28`)).json();
      const parNom = Object.fromEntries(dash.tresorerie_associes.map((a: any) => [a.qui, a]));
      expect(Object.keys(parNom)).toEqual(expect.arrayContaining(['Bilel', 'Oussama', 'Associe Nadia']));
      expect(parNom['Associe Nadia'].total).toBe(432);
      expect(dash.tresorerie_bilel).toBeUndefined();
    } finally {
      await request.delete(`${BASE}/flux/${flux.id}`);
      await request.delete(`${BASE}/auth/users/${u.id}`);
    }
  });

  test('la liste des comptes et /auth/me renvoient la case associé', async ({ request }) => {
    const users = await (await request.get(`${BASE}/auth/users`)).json();
    expect(users.find((u: any) => u.name === 'Bilel').associe).toBe(1);
    expect((await (await request.get(`${BASE}/auth/me`)).json()).associe).toBe(1);
  });
});
