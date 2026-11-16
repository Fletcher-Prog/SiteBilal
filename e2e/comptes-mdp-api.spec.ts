import { test, expect, type APIRequestContext } from '@playwright/test';

const BASE = `http://localhost:${process.env.PORT || 3001}/api`;
const NONE = { Authorization: '' };
const login = (request: APIRequestContext, identifiant: string, password: string) =>
  request.post(`${BASE}/auth/login`, { headers: NONE, data: { identifiant, password } });

async function fresh(request: APIRequestContext, name: string, email: string, extra: Record<string, any> = {}) {
  for (const u of await (await request.get(`${BASE}/auth/users`)).json())
    if (u.name.toLowerCase() === name.toLowerCase() || (email && u.email?.toLowerCase() === email.toLowerCase())) await request.delete(`${BASE}/auth/users/${u.id}`);
  const res = await request.post(`${BASE}/auth/users`, { data: { name, email, password: 'Depart-2026!', role: 'user', permissions: ['planning'], ...extra } });
  expect(res.status()).toBe(201);
  return res.json();
}

test.describe('Connexion par nom ou email', () => {
  test('un compte « Jean Dupont » se connecte avec son email ou son nom, sans tenir compte des majuscules', async ({ request }) => {
    const u = await fresh(request, 'Jean Dupont', 'jean.dupont@traiteur-exemple.fr');
    expect((await login(request, 'jean.dupont@traiteur-exemple.fr', 'Depart-2026!')).status()).toBe(200);
    expect((await login(request, 'JEAN.DUPONT@Traiteur-Exemple.fr', 'Depart-2026!')).status()).toBe(200);
    expect((await login(request, 'jean dupont', 'Depart-2026!')).status()).toBe(200);
    expect((await login(request, 'jean.dupont@traiteur-exemple.fr', 'mauvais-mdp')).status()).toBe(401);
    await request.delete(`${BASE}/auth/users/${u.id}`);
  });

  test('identifiant manquant → 400 ; compte inconnu → 401', async ({ request }) => {
    expect((await login(request, '', 'peu-importe')).status()).toBe(400);
    expect((await login(request, 'personne@nulle-part.fr', 'peu-importe1')).status()).toBe(401);
  });

  test('nom ou email déjà utilisé → 409', async ({ request }) => {
    const u = await fresh(request, 'Unique Test', 'unique.test@exemple.fr');
    expect((await request.post(`${BASE}/auth/users`, { data: { name: 'UNIQUE TEST', password: 'motdepasse-1' } })).status()).toBe(409);
    expect((await request.post(`${BASE}/auth/users`, { data: { name: 'Autre Nom', email: 'Unique.Test@exemple.fr', password: 'motdepasse-1' } })).status()).toBe(409);
    await request.delete(`${BASE}/auth/users/${u.id}`);
  });
});

test.describe('Mots de passe', () => {
  test('création avec un mot de passe trop court → 400', async ({ request }) => {
    expect((await request.post(`${BASE}/auth/users`, { data: { name: 'Court Mdp', password: '1234567' } })).status()).toBe(400);
  });

  test('un admin change le mot de passe : l\'ancien est refusé, le nouveau accepté', async ({ request }) => {
    const u = await fresh(request, 'Mdp Change', 'mdp.change@exemple.fr');
    expect((await request.patch(`${BASE}/auth/users/${u.id}`, { data: { password: 'court' } })).status()).toBe(400);
    const res = await request.patch(`${BASE}/auth/users/${u.id}`, { data: { password: 'Nouveau-Mdp-42' } });
    expect(res.status()).toBe(200);
    expect(await res.json()).not.toHaveProperty('password');
    expect((await login(request, 'Mdp Change', 'Depart-2026!')).status()).toBe(401);
    expect((await login(request, 'Mdp Change', 'Nouveau-Mdp-42')).status()).toBe(200);
    await request.delete(`${BASE}/auth/users/${u.id}`);
  });

  test('un non-admin (même avec « Gestion des comptes ») ne peut pas changer un mot de passe → 403', async ({ request }) => {
    const mgr = await fresh(request, 'Gestionnaire Mdp', 'gest.mdp@exemple.fr', { permissions: ['comptes', 'planning'] });
    const target = await fresh(request, 'Cible Mdp', 'cible.mdp@exemple.fr');
    const { token } = await (await login(request, 'Gestionnaire Mdp', 'Depart-2026!')).json();
    const H = { Authorization: `Bearer ${token}` };
    expect((await request.patch(`${BASE}/auth/users/${target.id}`, { headers: H, data: { password: 'Pirate-123456' } })).status()).toBe(403);
    expect((await request.patch(`${BASE}/auth/users/${mgr.id}`, { headers: H, data: { password: 'Pirate-123456' } })).status()).toBe(403);
    expect((await login(request, 'Cible Mdp', 'Depart-2026!')).status()).toBe(200);
    await request.delete(`${BASE}/auth/users/${target.id}`);
    await request.delete(`${BASE}/auth/users/${mgr.id}`);
  });

  test('la liste des comptes ne renvoie jamais les mots de passe', async ({ request }) => {
    for (const u of await (await request.get(`${BASE}/auth/users`)).json()) expect(u).not.toHaveProperty('password');
  });
});
