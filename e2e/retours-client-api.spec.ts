import { test, expect, type APIRequestContext } from '@playwright/test';

// Retours client du 11/12/2026 : devis→réservation, ventes au tableau de bord, factures de vente,
// état de réservation réversible, interventions modifiables/supprimables.
const API = `http://localhost:${process.env.PORT || 3001}/api`;

async function vitrine(request: APIRequestContext, serial: string) {
  for (const v of await (await request.get(`${API}/vitrines?q=${serial}`)).json()) {
    for (const c of await (await request.get(`${API}/contrats`)).json()) if (c.vitrine_id === v.id) await request.delete(`${API}/contrats/${c.id}`);
    for (const b of (await (await request.get(`${API}/vitrines/${v.id}`)).json()).bookings) await request.delete(`${API}/bookings/${b.id}`);
    if (v.vente_id) {
      for (const f of await (await request.get(`${API}/factures?vente_id=${v.vente_id}`)).json()) await request.delete(`${API}/factures/${f.id}`);
      await request.delete(`${API}/ventes/${v.vente_id}`);
    }
    await request.delete(`${API}/vitrines/${v.id}`);
  }
  return (await request.post(`${API}/vitrines`, { data: { serial, model: 'Vitrine pâtissière 1m20', prix_achat: 1000, fonctionnelle: 1 } })).json();
}
const bookingsOf = async (request: APIRequestContext, id: number) => (await (await request.get(`${API}/vitrines/${id}`)).json()).bookings;

test.describe('Devis accepté → réservation au planning (remarque 5)', () => {
  test('location courte 620 € : réservation créée, état suit la facture, CA courte et CA vitrine', async ({ request }) => {
    const v = await vitrine(request, 'VT-RC-DEVIS');
    const d = await (await request.post(`${API}/devis-location`, { data: { client: 'Ferme Test Bastide', vitrine_id: v.id, date_debut: '2033-05-10', date_fin: '2033-05-20', montant_fixe: 620, tel_client: '0611223344', adresse_client: '12 rue des Lilas, Melun', qui: 'Bilel' } })).json();
    const acc = await request.post(`${API}/devis-location/${d.id}/accepter`);
    expect(acc.status()).toBe(200);
    const contratId = (await acc.json()).contrat_id;

    const [b] = await bookingsOf(request, v.id);
    expect(b).toMatchObject({ contrat_id: contratId, client_name: 'Ferme Test Bastide', start_date: '2033-05-10', date_fin: '2033-05-20', type_duree: 'courte', duree_jours: 10, montant: 620, etat: 'impaye', tel_client: '0611223344', adresse_livraison: '12 rue des Lilas, Melun' });

    // Impayé compté une seule fois (la facture), pas en double avec la réservation
    const dash = await (await request.get(`${API}/dashboard`)).json();
    expect(dash.impayes.detail.filter((r: any) => r.source === 'booking' && r.id === b.id)).toHaveLength(0);
    expect(dash.impayes.detail.filter((r: any) => r.source === 'facture' && r.client_name === 'Ferme Test Bastide')).toHaveLength(1);

    // Paiement de la facture → réservation payée → CA courte durée sur la période
    const [f] = await (await request.get(`${API}/factures?contrat_id=${contratId}`)).json();
    const caAvant = (await (await request.get(`${API}/dashboard`)).json()).ca_location.total;
    expect((await request.put(`${API}/factures/${f.id}/payer`)).status()).toBe(200);
    expect((await bookingsOf(request, v.id))[0]).toMatchObject({ etat: 'paye' });
    const per = await (await request.get(`${API}/dashboard?from=2033-05-01&to=2033-05-31`)).json();
    expect(per.ca_courte).toBe(620);
    // CA location : +620 (la facture), pas +1240 (facture + réservation)
    expect((await (await request.get(`${API}/dashboard`)).json()).ca_location.total - caAvant).toBe(620);

    // Retour en impayé → la réservation suit
    await request.put(`${API}/factures/${f.id}/impayee`);
    expect((await bookingsOf(request, v.id))[0].etat).toBe('impaye');

    // Modification du contrat → réservation mise à jour
    await request.put(`${API}/contrats/${contratId}`, { data: { date_fin: '2033-05-17' } });
    expect((await bookingsOf(request, v.id))[0]).toMatchObject({ date_fin: '2033-05-17', duree_jours: 7 });

    // Suppression du contrat → réservation supprimée
    await request.delete(`${API}/contrats/${contratId}`);
    expect(await bookingsOf(request, v.id)).toHaveLength(0);
  });

  test('contrat longue durée créé directement : réservation en mois, montant = total des factures', async ({ request }) => {
    const v = await vitrine(request, 'VT-RC-LONG');
    const c = await (await request.post(`${API}/contrats`, { data: { client: 'Épicerie Longue', vitrine_id: v.id, date_debut: '2033-01-01', date_fin: '2033-04-01', montant: 300 } })).json();
    const [b] = await bookingsOf(request, v.id);
    expect(b).toMatchObject({ contrat_id: c.id, type_duree: 'longue', duration_months: 3, montant: 900, etat: 'impaye' });
    // Un état posé à la main (annulée) n'est pas écrasé par la synchro
    await request.put(`${API}/bookings/${b.id}`, { data: { etat: 'annulee' } });
    const [f] = await (await request.get(`${API}/factures?contrat_id=${c.id}`)).json();
    await request.put(`${API}/factures/${f.id}/payer`);
    expect((await bookingsOf(request, v.id))[0].etat).toBe('annulee');
    // Facture supprimée → montant recalculé
    await request.delete(`${API}/factures/${f.id}`);
    expect((await bookingsOf(request, v.id))[0].montant).toBe(600);
    await request.delete(`${API}/contrats/${c.id}`);
  });

  test('contrat sans vitrine : pas de réservation ; vitrine ajoutée ensuite → réservation créée', async ({ request }) => {
    const v = await vitrine(request, 'VT-RC-SANS');
    const c = await (await request.post(`${API}/contrats`, { data: { client: 'Sans Vitrine SARL', date_debut: '2033-08-01', date_fin: '2033-08-05', montant_fixe: 200 } })).json();
    expect(await bookingsOf(request, v.id)).toHaveLength(0);
    await request.put(`${API}/contrats/${c.id}`, { data: { vitrine_id: v.id } });
    expect(await bookingsOf(request, v.id)).toHaveLength(1);
    await request.put(`${API}/contrats/${c.id}`, { data: { vitrine_id: null } });
    expect(await bookingsOf(request, v.id)).toHaveLength(0);
    await request.delete(`${API}/contrats/${c.id}`);
  });
});

test.describe('Ventes au tableau de bord (remarque 2)', () => {
  test('quantité, CA et gains sur la période ; hors période exclus', async ({ request }) => {
    const a = await vitrine(request, 'VT-RC-V1');
    const b = await vitrine(request, 'VT-RC-V2');
    await request.post(`${API}/ventes`, { data: { vitrine_id: a.id, prix_achat: 1000, frais: 150, prix_vente: 1850, date_vente: '2034-02-10' } });
    await request.post(`${API}/ventes`, { data: { vitrine_id: b.id, prix_achat: 800, frais: 0, prix_vente: 1200, date_vente: '2034-03-05' } });
    const fev = await (await request.get(`${API}/dashboard?from=2034-02-01&to=2034-02-28`)).json();
    expect(fev.ventes).toEqual({ quantite: 1, ca: 1850, gains: 700 });
    const tout = await (await request.get(`${API}/dashboard?from=2034-01-01&to=2034-12-31`)).json();
    expect(tout.ventes).toEqual({ quantite: 2, ca: 3050, gains: 1100 });
    const vide = await (await request.get(`${API}/dashboard?from=2035-01-01&to=2035-12-31`)).json();
    expect(vide.ventes).toEqual({ quantite: 0, ca: 0, gains: 0 });
    expect((await (await request.get(`${API}/dashboard`)).json()).ventes.quantite).toBeGreaterThanOrEqual(2);
  });

  test('sans token : 401 ; compte sans droit « ventes » : pas de chiffres de ventes', async ({ request }) => {
    expect((await request.get(`${API}/dashboard?from=2034-01-01`, { headers: { Authorization: '' } })).status()).toBe(401);
    const old = (await (await request.get(`${API}/auth/users`)).json()).find((u: any) => u.name === 'Dash Sans Ventes');
    if (old) await request.delete(`${API}/auth/users/${old.id}`);
    expect((await request.post(`${API}/auth/users`, { data: { name: 'Dash Sans Ventes', password: 'pw-test-1', role: 'user', permissions: ['dashboard'] } })).status()).toBe(201);
    const { token } = await (await request.post(`${API}/auth/login`, { data: { name: 'Dash Sans Ventes', password: 'pw-test-1' }, headers: { Authorization: '' } })).json();
    const dash = await request.get(`${API}/dashboard`, { headers: { Authorization: `Bearer ${token}` } });
    expect(dash.status()).toBe(200);
    expect((await dash.json()).ventes).toBeUndefined();
  });
});

test.describe('Facture de vente (remarque 1)', () => {
  test('une seule facture par vente, filtrable, hors CA location', async ({ request }) => {
    const v = await vitrine(request, 'VT-RC-FAC');
    const vente = await (await request.post(`${API}/ventes`, { data: { vitrine_id: v.id, prix_achat: 1000, prix_vente: 2100, date_vente: '2034-06-15' } })).json();
    const r1 = await request.post(`${API}/factures`, { data: { vente_id: vente.id, vitrine_id: v.id, client: 'Boulangerie Dupont', adresse_client: '3 place du Marché, Évry', montant: 2100, statut: 'payee', date_emission: '2034-06-15' } });
    expect(r1.status()).toBe(201);
    const f1 = await r1.json();
    expect(f1.numero).toMatch(/^FC-\d{4}-\d{3}$/);
    // Régénérer = mettre à jour la même facture (même numéro)
    const r2 = await request.post(`${API}/factures`, { data: { vente_id: vente.id, client: 'Boulangerie Dupont & Fils', montant: 2100 } });
    expect(r2.status()).toBe(200);
    expect(await r2.json()).toMatchObject({ id: f1.id, numero: f1.numero, client: 'Boulangerie Dupont & Fils' });
    const list = await (await request.get(`${API}/factures?vente_id=${vente.id}`)).json();
    expect(list).toHaveLength(1);
    const dash = await (await request.get(`${API}/dashboard?from=2034-06-01&to=2034-06-30`)).json();
    expect(dash.ca_location.total).toBe(0);
  });
});

test.describe('Réservation payée par erreur (remarque 3)', () => {
  test('payé → impayé : état et date de paiement remis à zéro', async ({ request }) => {
    const v = await vitrine(request, 'VT-RC-PAYE');
    const b = await (await request.post(`${API}/bookings`, { data: { vitrine_id: v.id, client_name: 'Traiteur Erreur', start_date: '2033-09-01', duration_months: 1, montant: 400, etat: 'impaye' } })).json();
    expect((await (await request.put(`${API}/bookings/${b.id}`, { data: { etat: 'paye' } })).json()).date_paiement).toBeTruthy();
    const back = await (await request.put(`${API}/bookings/${b.id}`, { data: { etat: 'impaye' } })).json();
    expect(back).toMatchObject({ etat: 'impaye', date_paiement: null });
    expect((await request.put(`${API}/bookings/999999`, { data: { etat: 'impaye' } })).status()).toBe(404);
  });
});

test.describe('Interventions modifiables et supprimables (remarque 4)', () => {
  test('création, modification, suppression, 404', async ({ request }) => {
    const v = await vitrine(request, 'VT-RC-INT');
    const i = await (await request.post(`${API}/interventions`, { data: { vitrine_id: v.id, date: '2033-10-02', type: 'maintenance', notes: 'Mal saisie' } })).json();
    const up = await request.put(`${API}/interventions/${i.id}`, { data: { type: 'reparation', notes: 'Remplacement ventilateur', cout: 180, temperature: 4 } });
    expect(up.status()).toBe(200);
    expect(await up.json()).toMatchObject({ type: 'reparation', notes: 'Remplacement ventilateur', cout: 180, temperature: 4 });
    expect((await request.delete(`${API}/interventions/${i.id}`)).status()).toBe(200);
    expect((await request.delete(`${API}/interventions/${i.id}`)).status()).toBe(404);
    expect((await request.put(`${API}/interventions/${i.id}`, { data: { notes: 'x' } })).status()).toBe(404);
  });
});
