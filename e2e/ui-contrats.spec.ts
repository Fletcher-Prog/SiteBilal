import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

// Page /contrats (onglets Contrats + Devis) : chaque action UI est vérifiée ensuite en base via l'API.
// Toutes les données de test portent le préfixe PREFIX et des dates en 2033 ; rien d'existant n'est touché.

const API = `${BASE}/api`;
const H = { headers: AUTH };
const PREFIX = 'UI Contrats ';
const today = () => new Date().toISOString().slice(0, 10);

async function getJson(request: APIRequestContext, path: string) {
  const r = await request.get(`${API}${path}`, H);
  expect(r.status(), `GET ${path}`).toBe(200);
  return r.json();
}

async function cleanup(request: APIRequestContext) {
  const mine = (x: any) => typeof x.client === 'string' && x.client.startsWith(PREFIX);
  for (const d of await getJson(request, '/devis-location')) if (mine(d)) await request.delete(`${API}/devis-location/${d.id}`, H);
  for (const c of await getJson(request, '/contrats')) {
    if (!mine(c)) continue;
    for (const f of await getJson(request, `/factures?contrat_id=${c.id}`)) await request.delete(`${API}/factures/${f.id}`, H);
    await request.delete(`${API}/contrats/${c.id}`, H);
  }
  for (const f of await getJson(request, '/factures')) if (mine(f)) await request.delete(`${API}/factures/${f.id}`, H);
  for (const fl of await getJson(request, '/flux')) if (mine(fl)) await request.delete(`${API}/flux/${fl.id}`, H);
}

async function createContrat(request: APIRequestContext, data: Record<string, any>) {
  const r = await request.post(`${API}/contrats`, { ...H, data });
  expect(r.status()).toBe(201);
  return r.json();
}

async function createDevis(request: APIRequestContext, data: Record<string, any>) {
  const r = await request.post(`${API}/devis-location`, { ...H, data });
  expect(r.status()).toBe(201);
  return r.json();
}

async function openContrats(page: Page) {
  await login(page);
  await page.goto(`${BASE}/contrats`);
  await expect(page.getByRole('tab', { name: 'Contrats' })).toHaveAttribute('aria-selected', 'true');
}

async function openDevis(page: Page) {
  await login(page);
  await page.goto(`${BASE}/contrats?onglet=devis`);
  await expect(page.getByRole('tab', { name: 'Devis' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('vue-devis')).toBeVisible();
}

const contratRow = (page: Page, client: string) => page.locator('tbody tr', { hasText: client });
// Ligne d'une facture dans la popup : contient la période + le bouton PDF, mais pas les autres périodes.
const factureRow = (dialog: Locator, page: Page, periode: string, others: string[]) => {
  let loc = dialog.locator('div').filter({ hasText: periode }).filter({ has: page.getByRole('button', { name: 'PDF', exact: true }) });
  for (const o of others) loc = loc.filter({ hasNotText: o });
  return loc;
};

test.describe('UI Contrats & Devis', () => {
  test.beforeEach(async ({ request }) => { await cleanup(request); });
  test.afterEach(async ({ request }) => { await cleanup(request); });

  test('Contrat : « Modifier » met à jour montant, caution, fin, associé et conditions (tableau + API)', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Boulangerie Test`;
    const c = await createContrat(request, {
      client: CLIENT, date_debut: '2033-01-01', date_fin: '2033-03-01', duree: 2, montant: 950, caution: 1500,
      qui: 'Oussama', conditions: 'Livraison et installation incluses',
    });

    await openContrats(page);
    const row = contratRow(page, CLIENT);
    await expect(row).toHaveCount(1);
    await expect(row.locator('td').nth(4)).toHaveText(/950/);
    await row.getByRole('button', { name: 'Modifier' }).click();

    const dialog = page.getByRole('dialog', { name: 'Modifier le contrat' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('input[name="client"]')).toHaveValue(CLIENT);
    await dialog.locator('input[name="date_fin"]').fill('2033-04-01');
    await dialog.locator('input[name="duree"]').fill(''); // recalcul automatique à partir des dates
    await dialog.locator('input[name="montant"]').fill('1250');
    await dialog.locator('input[name="caution"]').fill('1800');
    await dialog.locator('select[name="qui"]').selectOption('Bilel');
    await dialog.locator('textarea[name="conditions"]').fill('Livraison incluse, entretien mensuel par le bailleur, préavis de 90 jours');
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dialog).toHaveCount(0);

    const cells = row.locator('td');
    await expect(cells.nth(3)).toHaveText('2033-04-01');
    await expect(cells.nth(4)).toHaveText(/1\s?250/);
    await expect(cells.nth(5)).toHaveText(/1\s?800/);
    await expect(cells.nth(6)).toHaveText('Bilel');

    const saved = await getJson(request, `/contrats/${c.id}`);
    expect(saved.client).toBe(CLIENT);
    expect(saved.date_debut).toBe('2033-01-01');
    expect(saved.date_fin).toBe('2033-04-01');
    expect(saved.duree).toBe(3);
    expect(saved.montant).toBe(1250);
    expect(saved.caution).toBe(1800);
    expect(saved.qui).toBe('Bilel');
    expect(saved.conditions).toBe('Livraison incluse, entretien mensuel par le bailleur, préavis de 90 jours');
  });

  test('Contrat : enregistrer une modification ne duplique pas les factures déjà générées', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Primeur Test`;
    const c = await createContrat(request, { client: CLIENT, date_debut: '2033-01-01', date_fin: '2033-03-01', montant: 700, caution: 1200 });
    expect((await getJson(request, `/contrats/${c.id}`)).factures.map((f: any) => f.periode)).toEqual(['2033-01', '2033-02']);

    await openContrats(page);
    await contratRow(page, CLIENT).getByRole('button', { name: 'Modifier' }).click();
    const dialog = page.getByRole('dialog', { name: 'Modifier le contrat' });
    await dialog.locator('textarea[name="conditions"]').fill('Révision annuelle du loyer au 1er janvier');
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await getJson(request, `/contrats/${c.id}`)).conditions).toBe('Révision annuelle du loyer au 1er janvier');

    // Une facture par mois, pas une de plus
    expect((await getJson(request, `/contrats/${c.id}`)).factures.map((f: any) => f.periode)).toEqual(['2033-01', '2033-02']);
  });

  test('Contrat : suppression depuis la fiche (confirmation refusée puis acceptée) → ligne et API 404', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Charcuterie Test`;
    const c = await createContrat(request, { client: CLIENT, date_debut: '2033-02-01', date_fin: '2033-04-01', montant: 800, caution: 1400, qui: 'Bilel' });
    expect((await getJson(request, `/factures?contrat_id=${c.id}`)).length).toBe(2);

    await openContrats(page);
    const row = contratRow(page, CLIENT);
    await row.locator('td').first().click();
    const detail = page.getByRole('dialog', { name: `Contrat — ${CLIENT}` });
    await expect(detail).toBeVisible();
    await expect(detail).toContainText('2033-02-01');

    // Annuler la confirmation : rien n'est supprimé
    let message = '';
    page.once('dialog', (d) => { message = d.message(); d.dismiss(); });
    await detail.getByRole('button', { name: 'Supprimer' }).click();
    await expect.poll(() => message).toBe('Supprimer ce contrat ?');
    await expect(detail).toBeVisible();
    expect((await request.get(`${API}/contrats/${c.id}`, H)).status()).toBe(200);

    page.once('dialog', (d) => d.accept());
    await detail.getByRole('button', { name: 'Supprimer' }).click();
    await expect(detail).toHaveCount(0);
    await expect(row).toHaveCount(0);
    expect((await request.get(`${API}/contrats/${c.id}`, H)).status()).toBe(404);
    expect(await getJson(request, `/factures?contrat_id=${c.id}`)).toEqual([]);
  });

  test('Factures : « Marquer payée » → Payée + flux trésorerie ; « Marquer impayée » → émise', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Fromagerie Test`;
    const c = await createContrat(request, { client: CLIENT, date_debut: '2033-01-01', date_fin: '2033-03-01', montant: 640, caution: 1100, qui: 'Oussama' });
    const factures = await getJson(request, `/factures?contrat_id=${c.id}`);
    const janvier = factures.find((f: any) => f.periode === '2033-01');
    expect(janvier).toBeTruthy();
    expect(janvier.statut).not.toBe('payee');

    await openContrats(page);
    await contratRow(page, CLIENT).getByRole('button', { name: 'Factures' }).click();
    const dialog = page.getByRole('dialog', { name: `Factures — ${CLIENT}` });
    await expect(dialog).toContainText('2 facture(s)');
    await expect(dialog).toContainText(/1\s?280/);
    const row = factureRow(dialog, page, 'Janvier 2033', ['Février 2033']);
    await expect(row).toHaveCount(1);
    await expect(row.getByText('En attente')).toBeVisible();

    await row.getByRole('button', { name: 'Marquer payée', exact: true }).click();
    await expect(row.getByText('Payée', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Marquer impayée', exact: true })).toBeVisible();

    const paid = await getJson(request, `/factures/${janvier.id}`);
    expect(paid.statut).toBe('payee');
    expect(paid.date_paiement).toBe(today());
    const flux = (await getJson(request, '/flux')).filter((f: any) => f.client === CLIENT);
    expect(flux).toHaveLength(1);
    expect(flux[0].type_flux).toBe('location');
    expect(flux[0].montant).toBe(640);
    expect(flux[0].qui).toBe('Oussama');
    expect(flux[0].mois).toBe('2033-01');
    expect(flux[0].commentaire).toContain(CLIENT);
    expect(flux[0].commentaire).toContain(`#${janvier.id}`);
    // L'autre facture n'est pas touchée
    const fevrier = factures.find((f: any) => f.periode === '2033-02');
    expect((await getJson(request, `/factures/${fevrier.id}`)).statut).not.toBe('payee');

    await row.getByRole('button', { name: 'Marquer impayée', exact: true }).click();
    await expect(row.getByText('En attente')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Marquer payée', exact: true })).toBeVisible();
    const unpaid = await getJson(request, `/factures/${janvier.id}`);
    expect(unpaid.statut).toBe('emise');
    expect(unpaid.date_paiement).toBeNull();
    // Les flux créés sont supprimés par cleanup() (afterEach)
  });

  test('Aperçu PDF : contrat et facture s\'ouvrent dans l\'overlay, fermeture par « ✕ Fermer » et Échap', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Traiteur Test`;
    await createContrat(request, {
      client: CLIENT, adresse_client: '12 rue des Martyrs, 75009 Paris', tel_client: '0145789632',
      date_debut: '2033-01-01', date_fin: '2033-03-01', montant: 590, caution: 1300, qui: 'Bilel',
    });
    await openContrats(page);
    const overlay = page.locator('#pdf-overlay');
    const pdfBody = page.frameLocator('#pdf-overlay iframe').locator('body');
    const bodyOverflow = () => page.evaluate(() => document.body.style.overflow);

    // Contrat PDF → ✕ Fermer
    await contratRow(page, CLIENT).getByRole('button', { name: 'Contrat PDF' }).click();
    await expect(overlay).toBeVisible();
    await expect(overlay.getByRole('button', { name: 'Imprimer / Télécharger PDF' })).toBeVisible();
    await expect(pdfBody).toContainText('CONTRAT DE LOCATION');
    await expect(pdfBody).toContainText(CLIENT);
    await expect(pdfBody).toContainText('12 rue des Martyrs, 75009 Paris');
    expect(await bodyOverflow()).toBe('hidden');
    await overlay.getByRole('button', { name: '✕ Fermer' }).click();
    await expect(overlay).toHaveCount(0);
    expect(await bodyOverflow()).toBe('');

    // Contrat PDF → Échap
    await contratRow(page, CLIENT).getByRole('button', { name: 'Contrat PDF' }).click();
    await expect(pdfBody).toContainText(CLIENT);
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);

    // Facture PDF (depuis la popup Factures) → ✕ Fermer puis Échap
    await contratRow(page, CLIENT).getByRole('button', { name: 'Factures' }).click();
    const dialog = page.getByRole('dialog', { name: `Factures — ${CLIENT}` });
    const row = factureRow(dialog, page, 'Janvier 2033', ['Février 2033']);
    await row.getByRole('button', { name: 'PDF', exact: true }).click();
    await expect(overlay).toBeVisible();
    await expect(pdfBody).toContainText('FACTURE');
    await expect(pdfBody).toContainText(CLIENT);
    await expect(pdfBody).toContainText('Janvier 2033');
    await expect(pdfBody).toContainText(/590/);
    await overlay.getByRole('button', { name: '✕ Fermer' }).click();
    await expect(overlay).toHaveCount(0);
    await expect(dialog).toBeVisible();

    await row.getByRole('button', { name: 'PDF', exact: true }).click();
    await expect(pdfBody).toContainText(CLIENT);
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
  });

  test('Contrat : formulaire « Nouveau contrat » sans client → modale ouverte, rien créé', async ({ page, request }) => {
    const before = (await getJson(request, '/contrats')).length;
    await openContrats(page);
    const posts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/api/contrats')) posts.push(r.url()); });

    await page.getByRole('button', { name: '+ Nouveau contrat' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nouveau contrat' });
    await expect(dialog).toBeVisible();
    await dialog.locator('input[name="date_debut"]').fill('2033-06-01');
    await dialog.locator('input[name="date_fin"]').fill('2033-09-01');
    await dialog.locator('input[name="montant"]').fill('720');
    await dialog.locator('input[name="caution"]').fill('1500');
    await dialog.getByRole('button', { name: 'Enregistrer' }).click();

    await expect(dialog).toBeVisible();
    expect(await dialog.locator('input[name="client"]').evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
    expect(posts).toEqual([]);
    expect((await getJson(request, '/contrats')).length).toBe(before);
  });

  test('Devis : « Modifier » (montant, fin, statut Envoyé) → ligne et API à jour', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Devis Glacier Test`;
    const d = await createDevis(request, {
      client: CLIENT, tel_client: '0687451236', email_client: 'contact@glacier-test.fr', date_debut: '2033-05-01', date_fin: '2033-07-01',
      montant: 520, caution: 1000, qui: 'Bilel', conditions: 'Vitrine 4 bacs, livraison incluse',
    });
    expect(d.statut).toBe('brouillon');

    await openDevis(page);
    const row = page.getByTestId(`devis-${d.numero}`);
    const cells = row.locator('td');
    await expect(cells.nth(5)).toHaveText('Brouillon');
    await row.getByRole('button', { name: 'Modifier' }).click();

    const dialog = page.getByRole('dialog', { name: `Modifier le devis ${d.numero}` });
    const form = dialog.getByTestId('devis-form');
    await expect(form.locator('input[name="client"]')).toHaveValue(CLIENT);
    await form.locator('input[name="montant"]').fill('610');
    await form.locator('input[name="date_fin"]').fill('2033-08-01');
    await form.locator('select[name="statut"]').selectOption('envoye');
    await form.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(cells.nth(5)).toHaveText('Envoyé');
    await expect(cells.nth(4)).toHaveText(/610/);
    await expect(cells.nth(3)).toContainText('01/08/2033');
    await expect(row.getByRole('button', { name: 'Envoyé' })).toHaveCount(0);

    const saved = await getJson(request, `/devis-location/${d.id}`);
    expect(saved.statut).toBe('envoye');
    expect(saved.montant).toBe(610);
    expect(saved.date_fin).toBe('2033-08-01');
    expect(saved.date_debut).toBe('2033-05-01');
    expect(saved.caution).toBe(1000);
    expect(saved.qui).toBe('Bilel');
    expect(saved.tel_client).toBe('0687451236');
    expect(saved.conditions).toBe('Vitrine 4 bacs, livraison incluse');
    expect(saved.contrat_id).toBeNull();
  });

  test('Devis : « Refuser » → statut Refusé (ligne + API)', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Devis Épicerie Fine Test`;
    const d = await createDevis(request, { client: CLIENT, date_debut: '2033-05-01', date_fin: '2033-06-01', montant: 480, caution: 900, statut: 'envoye' });

    await openDevis(page);
    const row = page.getByTestId(`devis-${d.numero}`);
    await expect(row.locator('td').nth(5)).toHaveText('Envoyé');
    await row.getByRole('button', { name: 'Refuser' }).click();
    await expect(row.locator('td').nth(5)).toHaveText('Refusé');
    await expect(row.getByRole('button', { name: 'Refuser' })).toHaveCount(0);
    expect((await getJson(request, `/devis-location/${d.id}`)).statut).toBe('refuse');
  });

  test('Devis : suppression via 🗑 (confirmation) → disparu de la liste et de l\'API', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Devis Chocolatier Test`;
    const d = await createDevis(request, { client: CLIENT, date_debut: '2033-10-01', date_fin: '2033-12-01', montant: 550, caution: 1000 });

    await openDevis(page);
    const row = page.getByTestId(`devis-${d.numero}`);
    await expect(row).toBeVisible();
    let message = '';
    page.once('dialog', (dlg) => { message = dlg.message(); dlg.accept(); });
    await page.getByRole('button', { name: `Supprimer ${d.numero}` }).click();
    await expect(row).toHaveCount(0);
    expect(message).toBe(`Supprimer le devis ${d.numero} ?`);
    expect((await request.get(`${API}/devis-location/${d.id}`, H)).status()).toBe(404);
  });

  test('Devis accepté : pas de « Modifier », « Voir le contrat » bascule sur l\'onglet Contrats', async ({ page, request }) => {
    const CLIENT = `${PREFIX}Devis Caviste Test`;
    const d = await createDevis(request, { client: CLIENT, date_debut: '2033-03-01', date_fin: '2033-05-01', montant: 670, caution: 1200, qui: 'Oussama', statut: 'accepte' });
    expect(d.statut).toBe('accepte');
    expect(d.contrat_id).toBeTruthy();

    await openDevis(page);
    const row = page.getByTestId(`devis-${d.numero}`);
    await expect(row.locator('td').nth(5)).toContainText('Accepté');
    await expect(row).toContainText(`contrat #${d.contrat_id}`);
    await expect(row.getByRole('button', { name: 'Modifier' })).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Accepter' })).toHaveCount(0);
    await expect(row.getByRole('button', { name: `Supprimer ${d.numero}` })).toHaveCount(0);

    await row.getByRole('button', { name: 'Voir le contrat' }).click();
    await expect(page.getByRole('tab', { name: 'Contrats' })).toHaveAttribute('aria-selected', 'true');
    await expect(page).not.toHaveURL(/onglet=devis/);
    const contrat = contratRow(page, CLIENT);
    await expect(contrat).toHaveCount(1);
    await expect(contrat.locator('td').nth(2)).toHaveText('2033-03-01');
    await expect(contrat.locator('td').nth(6)).toHaveText('Oussama');
  });
});
