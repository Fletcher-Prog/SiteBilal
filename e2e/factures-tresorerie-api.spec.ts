import { test, expect } from '@playwright/test';

const BASE = `http://localhost:${process.env.PORT || 3001}/api`;
const CLIENT = 'Flux Unique Fromagerie';

test('paiement de facture : un seul encaissement en trésorerie, annulé si la facture repasse impayée', async ({ request }) => {
  for (const c of await (await request.get(`${BASE}/contrats`)).json()) if (c.client === CLIENT) {
    for (const f of await (await request.get(`${BASE}/factures?contrat_id=${c.id}`)).json()) await request.delete(`${BASE}/factures/${f.id}`);
    await request.delete(`${BASE}/contrats/${c.id}`);
  }
  const c = await (await request.post(`${BASE}/contrats`, { data: { client: CLIENT, date_debut: '2036-02-01', date_fin: '2036-03-01', montant: 380, qui: 'Bilel' } })).json();
  const [f] = await (await request.get(`${BASE}/factures?contrat_id=${c.id}`)).json();
  const fluxDe = async () => (await (await request.get(`${BASE}/flux`)).json()).filter((x: any) => x.facture_id === f.id);

  // Une facture par contrat et par mois, même après plusieurs enregistrements du contrat
  await request.put(`${BASE}/contrats/${c.id}`, { data: { montant: 380, conditions: 'Révision' } });
  await request.put(`${BASE}/contrats/${c.id}`, { data: { montant: 380 } });
  expect(await (await request.get(`${BASE}/factures?contrat_id=${c.id}`)).json()).toHaveLength(1);

  await request.put(`${BASE}/factures/${f.id}/payer`, { data: {} });
  await request.put(`${BASE}/factures/${f.id}/payer`, { data: {} });
  const apres = await fluxDe();
  expect(apres).toHaveLength(1);
  expect(apres[0].montant).toBe(380);
  expect(apres[0].qui).toBe('Bilel');

  const imp = await request.put(`${BASE}/factures/${f.id}/impayee`, { data: {} });
  expect((await imp.json()).statut).toBe('emise');
  expect(await fluxDe()).toHaveLength(0);

  await request.put(`${BASE}/factures/${f.id}/payer`, { data: {} });
  expect(await fluxDe()).toHaveLength(1);

  await request.put(`${BASE}/factures/${f.id}/impayee`, { data: {} });
  await request.delete(`${BASE}/factures/${f.id}`);
  await request.delete(`${BASE}/contrats/${c.id}`);
});

test('PUT /factures/999999/payer et /impayee → 404', async ({ request }) => {
  expect((await request.put(`${BASE}/factures/999999/payer`, { data: {} })).status()).toBe(404);
  expect((await request.put(`${BASE}/factures/999999/impayee`, { data: {} })).status()).toBe(404);
});
