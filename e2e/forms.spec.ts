import { test, expect, type APIRequestContext } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

// Chaque formulaire est rempli avec des données réalistes, soumis, puis la persistance est vérifiée via l'API.
// Les données créées ont des noms uniques (suffixe « Forms E2E ») et sont supprimées en fin de test.

const API = `${BASE}/api`;
const H = { headers: AUTH };

const getJson = async (request: APIRequestContext, path: string) => {
  const res = await request.get(`${API}${path}`, H);
  expect(res.ok(), `GET ${path}`).toBeTruthy();
  return res.json();
};

/** Supprime les vitrines restantes portant ce n° de série (et leurs réservations / contrats). */
async function purgeVitrine(request: APIRequestContext, serial: string) {
  for (const v of (await getJson(request, `/vitrines?q=${encodeURIComponent(serial)}`)).filter((v: any) => v.serial === serial)) {
    for (const b of (await getJson(request, '/bookings')).filter((b: any) => b.vitrine_id === v.id)) await request.delete(`${API}/bookings/${b.id}`, H);
    for (const c of (await getJson(request, '/contrats')).filter((c: any) => c.vitrine_id === v.id)) await request.delete(`${API}/contrats/${c.id}`, H);
    await request.delete(`${API}/vitrines/${v.id}`, H);
  }
}

async function freshVitrine(request: APIRequestContext, serial: string, extra: Record<string, any> = {}) {
  await purgeVitrine(request, serial);
  const res = await request.post(`${API}/vitrines`, { ...H, data: { serial, model: 'Vitrine Bombée Réfrigérée 1m50', prix_achat: 2100, prix_reparation: 150, date_achat: '2025-03-12', fonctionnelle: 1, ...extra } });
  expect(res.status()).toBe(201);
  return res.json();
}

async function purgeContrats(request: APIRequestContext, client: string) {
  for (const c of (await getJson(request, '/contrats')).filter((c: any) => c.client === client)) await request.delete(`${API}/contrats/${c.id}`, H);
  for (const f of await getJson(request, `/factures?client=${encodeURIComponent(client)}`)) await request.delete(`${API}/factures/${f.id}`, H);
  for (const f of (await getJson(request, '/flux')).filter((f: any) => f.client === client)) await request.delete(`${API}/flux/${f.id}`, H);
}

test.describe('Frontend — Forms & Interactions', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('Vitrines — create new vitrine via form', async ({ page }) => {
    const SERIAL = 'E2E-V-999';
    const LIEU = 'Lieu Forms E2E — Dépôt Ivry';
    await purgeVitrine(page.request, SERIAL);
    for (const l of (await getJson(page.request, '/lieux')).filter((l: any) => l.nom === LIEU)) await page.request.delete(`${API}/lieux/${l.id}`, H);
    const lieu = await (await page.request.post(`${API}/lieux`, { ...H, data: { nom: LIEU, type: 'Entrepôt' } })).json();

    await page.goto(`${BASE}/vitrines`);
    await page.getByRole('button', { name: '+ Ajouter une vitrine' }).click();
    const dlg = page.getByRole('dialog', { name: 'Ajouter une vitrine' });
    await dlg.getByLabel('Modèle *').fill('Vitrine E2E Test — Murale 2m');
    await dlg.getByLabel('N° de série *').fill(SERIAL);
    await dlg.getByLabel("Prix d'achat (€)").fill('2450');
    await dlg.getByLabel('Réparations (€)').fill('180');
    await dlg.getByLabel("Date d'achat").fill('2025-09-15');
    await dlg.getByLabel('Lieu').selectOption(String(lieu.id));
    await dlg.getByLabel('Commentaire').fill('Achetée d\'occasion à Rungis');
    await dlg.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await expect(dlg).toBeHidden();
    await expect(page.locator('body')).toContainText(SERIAL);

    const found = (await getJson(page.request, `/vitrines?q=${SERIAL}`)).filter((v: any) => v.serial === SERIAL);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ model: 'Vitrine E2E Test — Murale 2m', prix_achat: 2450, prix_reparation: 180, date_achat: '2025-09-15', lieu_id: lieu.id, commentaire: 'Achetée d\'occasion à Rungis', fonctionnelle: 1 });

    await purgeVitrine(page.request, SERIAL);
    expect((await page.request.delete(`${API}/lieux/${lieu.id}`, H)).ok()).toBeTruthy();
  });

  test('Lieux — create + verify in list', async ({ page }) => {
    const NOM = 'Lieu E2E Test — Garage Montreuil';
    for (const l of (await getJson(page.request, '/lieux')).filter((l: any) => l.nom === NOM)) await page.request.delete(`${API}/lieux/${l.id}`, H);

    await page.goto(`${BASE}/lieux`);
    await page.getByRole('button', { name: '+ Ajouter un lieu' }).click();
    const dlg = page.getByRole('dialog', { name: 'Nouveau lieu' });
    await dlg.locator('input[name="nom"]').fill(NOM);
    await dlg.locator('input[name="type"]').fill('Garage');
    await dlg.locator('textarea[name="note"]').fill('Box n°12, clé chez le gardien');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByRole('heading', { name: NOM, exact: true })).toBeVisible();
    await expect(page.locator('body')).toContainText('Box n°12, clé chez le gardien');

    const created = (await getJson(page.request, '/lieux')).filter((l: any) => l.nom === NOM);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: 'Garage', note: 'Box n°12, clé chez le gardien' });
    expect((await page.request.delete(`${API}/lieux/${created[0].id}`, H)).ok()).toBeTruthy();
  });

  test('Contrats — create new contrat via form', async ({ page }) => {
    const CLIENT = 'Client E2E Form — Épicerie Fine Morel';
    await purgeContrats(page.request, CLIENT);
    const v = await freshVitrine(page.request, 'FORMS-CTR-01');

    await page.goto(`${BASE}/contrats`);
    await page.getByRole('button', { name: '+ Nouveau contrat' }).click();
    const dlg = page.getByRole('dialog', { name: 'Nouveau contrat' });
    await dlg.locator('input[name="client"]').fill(CLIENT);
    await dlg.locator('select[name="vitrine_id"]').selectOption(String(v.id));
    await dlg.locator('input[name="date_debut"]').fill('2034-06-01');
    await dlg.locator('input[name="date_fin"]').fill('2034-12-01');
    await dlg.locator('input[name="montant"]').fill('400');
    await dlg.locator('input[name="caution"]').fill('1200');
    await dlg.locator('select[name="qui"]').selectOption('Bilel');
    await dlg.locator('textarea[name="conditions"]').fill('Livraison et reprise incluses');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();
    await expect(page.locator('tr', { hasText: CLIENT })).toContainText('2034-06-01');

    const created = (await getJson(page.request, '/contrats')).filter((c: any) => c.client === CLIENT);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ vitrine_id: v.id, date_debut: '2034-06-01', date_fin: '2034-12-01', montant: 400, caution: 1200, qui: 'Bilel', duree: 6, conditions: 'Livraison et reprise incluses' });
    // Factures mensuelles générées automatiquement (juin → novembre)
    const factures = await getJson(page.request, `/factures?contrat_id=${created[0].id}`);
    expect(factures.map((f: any) => f.periode).sort()).toEqual(['2034-06', '2034-07', '2034-08', '2034-09', '2034-10', '2034-11']);
    expect(factures.every((f: any) => f.montant === 400)).toBe(true);

    await purgeContrats(page.request, CLIENT);
    await purgeVitrine(page.request, 'FORMS-CTR-01');
  });

  test('Planning — create booking via form', async ({ page }) => {
    const CLIENT = 'Client Planning E2E — Salon du Chocolat';
    const v = await freshVitrine(page.request, 'FORMS-PLAN-01');

    await page.goto(`${BASE}/planning`);
    await page.getByRole('button', { name: '+ Ajouter une réservation' }).click();
    const dlg = page.getByRole('dialog', { name: 'Ajouter une réservation' });
    await dlg.getByLabel('Vitrine *').selectOption(String(v.id));
    await dlg.getByLabel('Client *', { exact: true }).fill(CLIENT);
    await dlg.getByLabel('Date de début *').fill('2034-09-01');
    await dlg.getByLabel('Durée (mois)', { exact: true }).fill('3');
    await dlg.getByLabel('Montant (€)').fill('1800');
    await dlg.getByLabel('Transporteur').fill('Bilel');
    await dlg.getByLabel('Encaissé par').selectOption('Oussama');
    await dlg.getByLabel('Téléphone client').fill('06 45 78 12 90');
    await dlg.getByLabel('Adresse de livraison').fill('12 rue de la Paix, 75002 Paris');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();

    const created = (await getJson(page.request, '/bookings')).filter((b: any) => b.vitrine_id === v.id);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      client_name: CLIENT, start_date: '2034-09-01', duration_months: 3, montant: 1800, transporteur: 'Bilel', qui: 'Oussama',
      tel_client: '06 45 78 12 90', adresse_livraison: '12 rue de la Paix, 75002 Paris', type_duree: 'longue', etat: 'impaye',
    });

    await purgeVitrine(page.request, 'FORMS-PLAN-01');
  });

  test('Trésorerie — create flux entry', async ({ page }) => {
    const CLIENT = 'Fournisseur Forms E2E — Froid Service';
    for (const f of (await getJson(page.request, '/flux')).filter((f: any) => f.client === CLIENT)) await page.request.delete(`${API}/flux/${f.id}`, H);

    await page.goto(`${BASE}/tresorerie`);
    await page.getByRole('button', { name: '+ Ajouter un flux' }).click();
    const dlg = page.getByRole('dialog', { name: 'Nouveau flux' });
    await dlg.locator('select[name="type_flux"]').selectOption('sortie');
    await dlg.locator('input[name="montant"]').fill('250');
    await dlg.locator('input[name="date"]').fill('2034-04-12');
    await expect(dlg.locator('select[name="qui"]')).toHaveValue('Bilel'); // compte connecté par défaut
    await dlg.locator('select[name="qui"]').selectOption('Oussama');
    await dlg.locator('input[name="client"]').fill(CLIENT);
    await dlg.locator('textarea[name="commentaire"]').fill('Recharge gaz R290');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();
    await expect(page.locator('tr', { hasText: CLIENT })).toContainText('250');

    const created = (await getJson(page.request, '/flux')).filter((f: any) => f.client === CLIENT);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type_flux: 'sortie', montant: 250, date: '2034-04-12', mois: '2034-04', qui: 'Oussama', commentaire: 'Recharge gaz R290' });
    expect((await page.request.delete(`${API}/flux/${created[0].id}`, H)).ok()).toBeTruthy();
  });

  test('Actions — create and toggle action', async ({ page }) => {
    const TITRE = 'Action E2E — Rappeler le frigoriste';
    for (const a of (await getJson(page.request, '/actions')).filter((a: any) => a.titre === TITRE)) await page.request.delete(`${API}/actions/${a.id}`, H);

    await page.goto(`${BASE}/actions`);
    await page.getByRole('button', { name: '+ Ajouter une action' }).click();
    const dlg = page.getByRole('dialog', { name: 'Nouvelle action' });
    await dlg.locator('input[name="titre"]').fill(TITRE);
    await dlg.locator('textarea[name="commentaire"]').fill('Vitrine V-012 : bruit compresseur');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();

    const created = (await getJson(page.request, '/actions')).filter((a: any) => a.titre === TITRE);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ commentaire: 'Vitrine V-012 : bruit compresseur', fait: 0 });

    const box = page.getByRole('checkbox', { name: `Marquer « ${TITRE} »` });
    await expect(box).not.toBeChecked();
    await box.click();
    await expect(box).toBeChecked();
    await expect.poll(async () => (await getJson(page.request, '/actions')).find((a: any) => a.id === created[0].id)?.fait).toBe(1);
    expect((await page.request.delete(`${API}/actions/${created[0].id}`, H)).ok()).toBeTruthy();
  });

  test('Dashboard — impayés section shows factures', async ({ page }) => {
    const CLIENT = 'Dashboard Impaye Forms E2E — Crèmerie Petit';
    await purgeContrats(page.request, CLIENT);
    const v = await freshVitrine(page.request, 'FORMS-DASH-01');
    // Contrat d'un mois → 1 facture générée automatiquement (2034-11), + 1 facture émise à la main (2034-12)
    const cRes = await page.request.post(`${API}/contrats`, { ...H,
      data: { client: CLIENT, vitrine_id: v.id, duree: 1, montant: 100, caution: 300, date_debut: '2034-11-01', date_fin: '2034-12-01', qui: 'Bilel' },
    });
    expect(cRes.status()).toBe(201);
    const contrat = await cRes.json();
    const fRes = await page.request.post(`${API}/factures`, { ...H,
      data: { contrat_id: contrat.id, vitrine_id: v.id, periode: '2034-12', montant: 100, client: CLIENT, statut: 'emise' },
    });
    expect(fRes.status()).toBe(201);
    const factures = await getJson(page.request, `/factures?contrat_id=${contrat.id}`);
    expect(factures).toHaveLength(2);

    const dash = await getJson(page.request, '/dashboard');
    const mine = dash.impayes.detail.filter((x: any) => x.source === 'facture' && x.client_name === CLIENT);
    expect(mine.map((x: any) => x.periode).sort()).toEqual(['2034-11', '2034-12']);

    await page.goto(`${BASE}/`);
    await expect(page.getByText('Impayés', { exact: true })).toBeVisible();
    const rows = page.locator('tr', { hasText: CLIENT });
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Facture · 2034-11' })).toHaveCount(1);
    await expect(rows.filter({ hasText: 'Facture · 2034-12' })).toHaveCount(1);
    await expect(page.getByText(new RegExp(`${dash.impayes.count} impayés? ·`))).toBeVisible();

    await purgeContrats(page.request, CLIENT);
    await purgeVitrine(page.request, 'FORMS-DASH-01');
  });

  test('Contrats — factures popup + PDF button exists', async ({ page }) => {
    const CLIENT = 'Client Factures E2E — Primeur Lambert';
    await purgeContrats(page.request, CLIENT);
    const v = await freshVitrine(page.request, 'FORMS-FAC-01');
    const contrat = await (await page.request.post(`${API}/contrats`, { ...H,
      data: { client: CLIENT, vitrine_id: v.id, montant: 350, caution: 900, date_debut: '2034-01-01', date_fin: '2034-04-01', qui: 'Bilel' },
    })).json();
    const factures = await getJson(page.request, `/factures?contrat_id=${contrat.id}`);
    expect(factures).toHaveLength(3);

    await page.goto(`${BASE}/contrats`);
    await page.locator('tr', { hasText: CLIENT }).getByRole('button', { name: 'Factures' }).click();
    const dlg = page.getByRole('dialog', { name: `Factures — ${CLIENT}` });
    await expect(dlg).toContainText('3 facture(s)');
    await expect(dlg).toContainText(/1\s?050/);
    await expect(dlg.getByRole('button', { name: 'PDF', exact: true })).toHaveCount(3);
    await expect(dlg.getByText('En attente')).toHaveCount(3);

    // Marquer la 1re facture payée → statut en base + flux de trésorerie
    await dlg.getByRole('button', { name: 'Marquer payée' }).first().click();
    await expect(dlg.getByText('Payée', { exact: true })).toHaveCount(1);
    await expect.poll(async () => (await getJson(page.request, `/factures?contrat_id=${contrat.id}`)).filter((f: any) => f.statut === 'payee').length).toBe(1);
    const flux = (await getJson(page.request, '/flux')).filter((f: any) => f.client === CLIENT);
    expect(flux).toHaveLength(1);
    expect(flux[0]).toMatchObject({ montant: 350, qui: 'Bilel' });

    // Aperçu PDF d'une facture
    await dlg.getByRole('button', { name: 'PDF', exact: true }).first().click();
    await expect(page.locator('#pdf-overlay')).toBeVisible();
    await expect(page.frameLocator('#pdf-overlay iframe').locator('body')).toContainText(CLIENT);
    await page.locator('#pdf-overlay').getByRole('button', { name: '✕ Fermer' }).click();
    await expect(page.locator('#pdf-overlay')).toHaveCount(0);

    await purgeContrats(page.request, CLIENT);
    await purgeVitrine(page.request, 'FORMS-FAC-01');
  });

  test('Contrats — contrat PDF button exists', async ({ page }) => {
    const CLIENT = 'Client PDF E2E — Fleuriste Bernard';
    await purgeContrats(page.request, CLIENT);
    const v = await freshVitrine(page.request, 'FORMS-PDF-01');
    const contrat = await (await page.request.post(`${API}/contrats`, { ...H,
      data: { client: CLIENT, vitrine_id: v.id, montant: 280, caution: 800, date_debut: '2034-02-01', date_fin: '2034-05-01', qui: 'Oussama' },
    })).json();
    expect(contrat.id).toBeTruthy();

    await page.goto(`${BASE}/contrats`);
    const pdfBtn = page.locator('tr', { hasText: CLIENT }).getByRole('button', { name: 'Contrat PDF' });
    await expect(pdfBtn).toBeVisible();
    await pdfBtn.click();
    await expect(page.locator('#pdf-overlay')).toBeVisible();
    const doc = page.frameLocator('#pdf-overlay iframe').locator('body');
    await expect(doc).toContainText(CLIENT);
    await expect(doc).toContainText('FORMS-PDF-01');
    await page.locator('#pdf-overlay').getByRole('button', { name: '✕ Fermer' }).click();
    await expect(page.locator('#pdf-overlay')).toHaveCount(0);

    await purgeContrats(page.request, CLIENT);
    await purgeVitrine(page.request, 'FORMS-PDF-01');
  });

  test('Vitrines — detail page loads with CA section', async ({ page }) => {
    const v = await freshVitrine(page.request, 'FORMS-CA-01');
    // CA généré = somme des réservations payées (900 €) ; l'impayée (300 €) n'est pas comptée
    for (const data of [
      { client_name: 'CA E2E — Payée', start_date: '2034-01-01', duration_months: 2, montant: 900, etat: 'paye' },
      { client_name: 'CA E2E — Impayée', start_date: '2034-04-01', duration_months: 1, montant: 300, etat: 'impaye' },
    ]) expect((await page.request.post(`${API}/bookings`, { ...H, data: { vitrine_id: v.id, type_duree: 'longue', qui: 'Bilel', ...data } })).status()).toBe(201);
    const detail = await getJson(page.request, `/vitrines/${v.id}`);
    expect(detail.bookings).toHaveLength(2);

    await page.goto(`${BASE}/vitrines/${v.id}`);
    await expect(page.locator('h1')).toContainText('FORMS-CA-01');
    const ca = page.getByText('CA généré', { exact: true }).locator('xpath=following-sibling::div[1]');
    await expect(ca).toHaveText(/^900\s?€$/);

    await purgeVitrine(page.request, 'FORMS-CA-01');
  });

  test('VitrineDetail — "Générer CA" button (not "devis")', async ({ page }) => {
    const v = await freshVitrine(page.request, 'FORMS-CA-02');
    expect((await page.request.post(`${API}/bookings`, { ...H, data: { vitrine_id: v.id, client_name: 'Devis E2E — Caviste Durand', start_date: '2034-03-01', duration_months: 2, montant: 1250, etat: 'paye', type_duree: 'longue', qui: 'Bilel' } })).status()).toBe(201);

    await page.goto(`${BASE}/vitrines/${v.id}`);
    // Should have "Générer CA", NOT "Générer devis"
    const btn = page.getByRole('button', { name: 'Générer CA' });
    await expect(btn).toBeVisible();
    await expect(page.getByRole('button', { name: 'Générer devis' })).toHaveCount(0);

    const [popup] = await Promise.all([page.waitForEvent('popup'), btn.click()]);
    await expect(popup.locator('h1')).toContainText('FORMS-CA-02');
    await expect(popup.locator('body')).toContainText('Devis E2E — Caviste Durand');
    await expect(popup.locator('body')).toContainText(/CA généré : 1\s?250\s?€/);
    await popup.close();

    await purgeVitrine(page.request, 'FORMS-CA-02');
  });
});
