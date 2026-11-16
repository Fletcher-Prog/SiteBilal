import { test, expect, type APIRequestContext } from '@playwright/test';

const BASE = `http://localhost:${process.env.PORT || 3001}/api`;

async function cleanup(request: APIRequestContext, client: string) {
  for (const c of await (await request.get(`${BASE}/contrats`)).json()) {
    if (c.client !== client) continue;
    for (const f of await (await request.get(`${BASE}/factures?contrat_id=${c.id}`)).json()) await request.delete(`${BASE}/factures/${f.id}`);
    await request.delete(`${BASE}/contrats/${c.id}`);
  }
  for (const d of await (await request.get(`${BASE}/devis-location`)).json()) if (d.client === client) await request.delete(`${BASE}/devis-location/${d.id}`);
}

test.describe('Devis → acceptation → contrat → factures', () => {
  test('devis mensuel accepté : contrat créé avec les infos du devis et une facture par mois', async ({ request }) => {
    const CLIENT = 'Devis Workflow Traiteur';
    await cleanup(request, CLIENT);
    const v = (await (await request.get(`${BASE}/vitrines?vendue=0`)).json())[0];

    const res = await request.post(`${BASE}/devis-location`, { data: { client: CLIENT, vitrine_id: v.id, date_debut: '2031-01-01', date_fin: '2031-04-01', montant: 500, caution: 900, qui: 'Oussama', tel_client: '0601020304', conditions: 'Livraison incluse' } });
    expect(res.status()).toBe(201);
    const d = await res.json();
    expect(d.statut).toBe('brouillon');
    expect(d.contrat_id).toBeNull();
    expect(d.numero).toMatch(/^DL-\d{4}-\d{3}$/);

    expect((await request.put(`${BASE}/devis-location/${d.id}`, { data: { statut: 'envoye' } })).status()).toBe(200);

    const acc = await request.post(`${BASE}/devis-location/${d.id}/accepter`);
    expect(acc.status()).toBe(200);
    const a = await acc.json();
    expect(a.statut).toBe('accepte');
    expect(a.contrat_id).toBeTruthy();
    expect(a.date_acceptation).toBeTruthy();
    expect(a.nb_factures).toBe(3);

    const c = await (await request.get(`${BASE}/contrats/${a.contrat_id}`)).json();
    expect(c.client).toBe(CLIENT);
    expect(c.vitrine_id).toBe(v.id);
    expect(c.montant).toBe(500);
    expect(c.caution).toBe(900);
    expect(c.qui).toBe('Oussama');
    expect(c.conditions).toBe('Livraison incluse');
    expect(c.factures.map((f: any) => f.periode)).toEqual(['2031-01', '2031-02', '2031-03']);

    // Idempotent : une 2e acceptation ne crée ni contrat ni factures en plus
    const again = await (await request.post(`${BASE}/devis-location/${d.id}/accepter`)).json();
    expect(again.contrat_id).toBe(a.contrat_id);
    expect(again.nb_factures).toBe(3);

    // Un devis accepté est figé
    expect((await request.put(`${BASE}/devis-location/${d.id}`, { data: { statut: 'brouillon' } })).status()).toBe(409);
    expect((await request.put(`${BASE}/devis-location/${d.id}`, { data: { montant: 1 } })).status()).toBe(409);

    await cleanup(request, CLIENT);
  });

  test('passer le statut à « accepte » (PUT) déclenche aussi la création ; montant fixe → une facture unique', async ({ request }) => {
    const CLIENT = 'Devis Fixe Salon';
    await cleanup(request, CLIENT);
    const d = await (await request.post(`${BASE}/devis-location`, { data: { client: CLIENT, date_debut: '2031-06-10', date_fin: '2031-06-22', montant_fixe: 420 } })).json();
    const r = await request.put(`${BASE}/devis-location/${d.id}`, { data: { statut: 'accepte' } });
    expect(r.status()).toBe(200);
    const a = await r.json();
    expect(a.nb_factures).toBe(1);
    const f = await (await request.get(`${BASE}/factures?contrat_id=${a.contrat_id}`)).json();
    expect(f[0].montant).toBe(420);
    await cleanup(request, CLIENT);
  });

  test('création directe au statut accepté → contrat immédiat', async ({ request }) => {
    const CLIENT = 'Devis Direct Accepte';
    await cleanup(request, CLIENT);
    const res = await request.post(`${BASE}/devis-location`, { data: { client: CLIENT, date_debut: '2031-09-01', date_fin: '2031-10-01', montant: 300, statut: 'accepte' } });
    expect(res.status()).toBe(201);
    const d = await res.json();
    expect(d.statut).toBe('accepte');
    expect(d.contrat_id).toBeTruthy();
    await cleanup(request, CLIENT);
  });

  test('erreurs : statut invalide → 400, acceptation sans date → 400 (rien créé), devis inconnu → 404', async ({ request }) => {
    expect((await request.post(`${BASE}/devis-location`, { data: { client: 'X', statut: 'signe' } })).status()).toBe(400);
    const CLIENT = 'Devis Sans Date';
    await cleanup(request, CLIENT);
    const nbContrats = (await (await request.get(`${BASE}/contrats`)).json()).length;
    const d = await (await request.post(`${BASE}/devis-location`, { data: { client: CLIENT, montant: 100 } })).json();
    expect((await request.post(`${BASE}/devis-location/${d.id}/accepter`)).status()).toBe(400);
    expect((await request.put(`${BASE}/devis-location/${d.id}`, { data: { statut: 'nimporte' } })).status()).toBe(400);
    expect((await (await request.get(`${BASE}/contrats`)).json()).length).toBe(nbContrats);
    expect((await (await request.get(`${BASE}/devis-location/${d.id}`)).json()).statut).toBe('brouillon');
    expect((await request.post(`${BASE}/devis-location/999999/accepter`)).status()).toBe(404);
    await cleanup(request, CLIENT);
  });

  test('sans le droit « contrats » → 403 sur les devis', async ({ request }) => {
    for (const u of await (await request.get(`${BASE}/auth/users`)).json()) if (u.name === 'Devis Sans Droit') await request.delete(`${BASE}/auth/users/${u.id}`);
    const u = await (await request.post(`${BASE}/auth/users`, { data: { name: 'Devis Sans Droit', password: 'motdepasse-1', role: 'user', permissions: ['planning'] } })).json();
    const { token } = await (await request.post(`${BASE}/auth/login`, { headers: { Authorization: '' }, data: { identifiant: 'Devis Sans Droit', password: 'motdepasse-1' } })).json();
    const H = { Authorization: `Bearer ${token}` };
    expect((await request.get(`${BASE}/devis-location`, { headers: H })).status()).toBe(403);
    expect((await request.post(`${BASE}/devis-location/1/accepter`, { headers: H })).status()).toBe(403);
    await request.delete(`${BASE}/auth/users/${u.id}`);
  });
});
