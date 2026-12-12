import { test, expect, type APIRequestContext } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

// Retours client du 11/12/2026 — parcours réels dans l'interface.
const API = `${BASE}/api`;
const H = { headers: AUTH };
const today = () => new Date().toISOString().slice(0, 10);

async function vitrine(request: APIRequestContext, serial: string) {
  for (const v of await (await request.get(`${API}/vitrines?q=${serial}`, H)).json()) {
    for (const c of await (await request.get(`${API}/contrats`, H)).json()) if (c.vitrine_id === v.id) await request.delete(`${API}/contrats/${c.id}`, H);
    for (const b of (await (await request.get(`${API}/vitrines/${v.id}`, H)).json()).bookings) await request.delete(`${API}/bookings/${b.id}`, H);
    if (v.vente_id) {
      for (const f of await (await request.get(`${API}/factures?vente_id=${v.vente_id}`, H)).json()) await request.delete(`${API}/factures/${f.id}`, H);
      await request.delete(`${API}/ventes/${v.vente_id}`, H);
    }
    await request.delete(`${API}/vitrines/${v.id}`, H);
  }
  return (await request.post(`${API}/vitrines`, { ...H, data: { serial, model: 'Vitrine boucherie 2m', prix_achat: 1200, prix_reparation: 0, fonctionnelle: 1 } })).json();
}

test('vente : « Générer la facture » → champs acheteur → facture de vente en PDF, puis réimpression', async ({ page }) => {
  const v = await vitrine(page.request, 'VT-RCUI-FAC');
  await login(page);
  await page.goto(`${BASE}/vitrines/${v.id}`);
  await page.getByRole('button', { name: 'Vendre cette vitrine' }).click();
  const form = page.getByTestId('vente-form');
  await form.locator('input[name="prix_vente"]').fill('2300');
  await form.getByRole('button', { name: 'Générer la facture' }).click();
  const fac = page.getByTestId('facture-vente');
  await fac.locator('input[name="facture_client"]').fill('Boucherie Benali');
  await fac.locator('input[name="facture_adresse"]').fill('8 avenue Foch, Créteil');
  await fac.locator('input[name="facture_tel"]').fill('0698765432');
  await form.getByRole('button', { name: 'Valider + facture' }).click();

  const pdf = page.frameLocator('#pdf-overlay iframe');
  await expect(pdf.locator('body')).toContainText('Vente vitrine réfrigérée');
  await expect(pdf.locator('body')).toContainText('Boucherie Benali');
  await expect(pdf.locator('body')).toContainText('8 avenue Foch, Créteil');
  await expect(pdf.locator('body')).not.toContainText('reste la propriété');
  await page.getByRole('button', { name: '✕ Fermer' }).click();
  await expect(page.locator('h1')).toContainText('Vendue');

  // Réouverture : la facture existante est retrouvée et pré-remplie
  await page.getByRole('button', { name: 'Modifier la vente' }).click();
  await page.getByRole('button', { name: 'Modifier / réimprimer la facture' }).click();
  await expect(page.getByTestId('facture-vente').locator('input[name="facture_client"]')).toHaveValue('Boucherie Benali');
  // « Ne pas générer » referme la section facture
  await page.getByRole('button', { name: 'Ne pas générer de facture' }).click();
  await expect(page.getByTestId('facture-vente')).toHaveCount(0);
});

test('tableau de bord : gains et quantité vendue sur la période choisie', async ({ page }) => {
  const v = await vitrine(page.request, 'VT-RCUI-DASH');
  await page.request.post(`${API}/ventes`, { ...H, data: { vitrine_id: v.id, prix_achat: 1200, frais: 100, prix_vente: 2000, date_vente: '2036-04-12' } });
  await login(page);
  await page.goto(`${BASE}/`);
  await page.getByLabel('Du').fill('2036-04-01');
  await page.getByLabel('Au').fill('2036-04-30');
  await expect(page.getByText('Ventes sur la période')).toBeVisible();
  await expect(page.getByTestId('ventes-quantite')).toHaveText('1');
  await expect(page.getByTestId('ventes-gains')).toContainText('700');
});

test('réservation passée en « Payé » par erreur → repasse en « Impayé » ; durée calculée depuis les dates', async ({ page }) => {
  const v = await vitrine(page.request, 'VT-RCUI-RESA');
  const b = await (await page.request.post(`${API}/bookings`, { ...H, data: { vitrine_id: v.id, client_name: 'Pâtisserie Erreur Paye', start_date: today(), duration_months: 1, montant: 500, etat: 'paye' } })).json();
  await login(page);
  await page.goto(`${BASE}/planning`);
  await page.getByRole('button', { name: 'Réservation Pâtisserie Erreur Paye' }).click();
  await page.getByTestId('booking-detail').getByRole('button', { name: 'Modifier' }).click();
  const dlg = page.getByRole('dialog', { name: 'Modifier la réservation' });
  await expect(dlg.locator('select[name="etat"]')).toHaveValue('paye');
  await dlg.locator('select[name="etat"]').selectOption('impaye');
  // Remarque 6 : saisir la date de fin calcule le nombre de jours
  const end = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  await dlg.getByLabel('Date de fin').fill(end);
  await expect(dlg.getByLabel('Type de durée')).toHaveValue('courte');
  await expect(dlg.locator('input[name="duree"]')).toHaveValue('9');
  await expect(dlg).toContainText('Calculée depuis les dates');
  await dlg.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dlg).toHaveCount(0);
  const saved = (await (await page.request.get(`${API}/bookings`, H)).json()).find((x: any) => x.id === b.id);
  expect(saved).toMatchObject({ etat: 'impaye', date_paiement: null, type_duree: 'courte', duree_jours: 9, date_fin: end });
});

test('nouvelle réservation : durée en mois calculée depuis les dates en longue durée', async ({ page }) => {
  await login(page);
  await page.goto(`${BASE}/planning`);
  await page.getByRole('button', { name: '+ Ajouter une réservation' }).click();
  const dlg = page.getByRole('dialog', { name: 'Ajouter une réservation' });
  await dlg.getByLabel('Date de début *').fill('2037-01-01');
  await dlg.getByLabel('Date de fin').fill('2037-04-01');
  await expect(dlg.getByLabel('Type de durée')).toHaveValue('longue');
  await expect(dlg.locator('input[name="duree"]')).toHaveValue('3');
  // Passage en courte durée : la durée devient le nombre de jours
  await dlg.getByLabel('Type de durée').selectOption('courte');
  await expect(dlg.locator('input[name="duree"]')).toHaveValue('90');
});

test('intervention mal saisie : modification puis suppression', async ({ page }) => {
  const v = await vitrine(page.request, 'VT-RCUI-INT');
  await page.request.post(`${API}/interventions`, { ...H, data: { vitrine_id: v.id, date: '2026-12-14', type: 'maintenance', notes: 'Prévue par Nasser (erreur)' } });
  await login(page);
  await page.goto(`${BASE}/vitrines/${v.id}`);
  await page.getByRole('row', { name: /Prévue par Nasser/ }).click();
  const dlg = page.getByRole('dialog', { name: "Modifier l'intervention" });
  await expect(dlg.locator('textarea[name="notes"]')).toHaveValue('Prévue par Nasser (erreur)');
  await dlg.locator('select[name="type"]').selectOption('reparation');
  await dlg.locator('input[name="cout"]').fill('150');
  await dlg.locator('textarea[name="notes"]').fill('Réparation compresseur — Nasser');
  await dlg.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('row', { name: /Réparation compresseur/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Prévue par Nasser \(erreur\)/ })).toHaveCount(0);

  await page.getByRole('row', { name: /Réparation compresseur/ }).click();
  await page.getByRole('button', { name: 'Supprimer' }).last().click();
  await page.getByRole('button', { name: 'Confirmer la suppression' }).click();
  await expect(page.getByText('Aucune intervention')).toBeVisible();
});

test('devis accepté : la vitrine affiche la réservation et son CA dans son historique', async ({ page }) => {
  const v = await vitrine(page.request, 'VT-RCUI-DEVIS');
  const d = await (await page.request.post(`${API}/devis-location`, { ...H, data: { client: 'Ferme UI Bastide', vitrine_id: v.id, date_debut: '2033-11-03', date_fin: '2033-11-13', montant_fixe: 620 } })).json();
  const c = (await (await page.request.post(`${API}/devis-location/${d.id}/accepter`, H)).json()).contrat_id;
  const [f] = await (await page.request.get(`${API}/factures?contrat_id=${c}`, H)).json();
  await page.request.put(`${API}/factures/${f.id}/payer`, H);
  await login(page);
  await page.goto(`${BASE}/vitrines/${v.id}`);
  const row = page.getByRole('row', { name: /Ferme UI Bastide/ });
  await expect(row).toContainText('10 j');
  await expect(row).toContainText('620');
  await expect(page.getByText('CA généré').locator('..')).toContainText('620');
});
