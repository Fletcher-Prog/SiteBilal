import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

// CRUD réels via l'interface (Lieux, Trésorerie, Actions, Planning, Dashboard) + matrice des gardes de routes.
// Chaque test crée ses propres données (noms uniques, dates 2034+), nettoie les restes au début et tout à la fin.

const API = `${BASE}/api`;
const H = { headers: AUTH };
const today = () => new Date().toISOString().slice(0, 10);

const getJson = async (request: APIRequestContext, path: string) => {
  const res = await request.get(`${API}${path}`, H);
  expect(res.ok(), `GET ${path}`).toBeTruthy();
  return res.json();
};

/** Vitrine dédiée (fonctionnelle, non vendue) : supprime les restes et leurs réservations, puis la recrée. */
async function freshVitrine(request: APIRequestContext, serial: string) {
  for (const v of await getJson(request, `/vitrines?q=${encodeURIComponent(serial)}`)) {
    if (v.serial !== serial) continue;
    for (const b of (await getJson(request, '/bookings')).filter((b: any) => b.vitrine_id === v.id)) await request.delete(`${API}/bookings/${b.id}`, H);
    await request.delete(`${API}/vitrines/${v.id}`, H);
  }
  const res = await request.post(`${API}/vitrines`, { ...H, data: { serial, model: 'Vitrine Réfrigérée Test 1m20', prix_achat: 1800, prix_reparation: 0, fonctionnelle: 1 } });
  expect(res.status()).toBe(201);
  return res.json();
}

async function dropVitrine(request: APIRequestContext, id: number) {
  for (const b of (await getJson(request, '/bookings')).filter((b: any) => b.vitrine_id === id)) await request.delete(`${API}/bookings/${b.id}`, H);
  expect((await request.delete(`${API}/vitrines/${id}`, H)).ok()).toBeTruthy();
}

async function createBooking(request: APIRequestContext, data: Record<string, any>) {
  const c = await (await request.post(`${API}/bookings/check-conflict`, { ...H, data })).json();
  expect(c.conflict).toBe(false);
  const res = await request.post(`${API}/bookings`, { ...H, data });
  expect(res.status()).toBe(201);
  return res.json();
}

/** Avance le Gantt jusqu'à ce que la barre de la réservation soit rendue (fenêtre de 12 mois). */
async function scrollGanttTo(page: Page, client: string) {
  const bar = page.getByRole('button', { name: `Réservation ${client}`, exact: true });
  const next = page.getByRole('button', { name: 'Mois suivants' });
  await expect(page.getByTestId('gantt')).toBeVisible();
  await expect(page.getByText(/\d+ réservations/)).toBeVisible();
  for (let i = 0; i < 80 && (await bar.count()) === 0; i++) await next.click();
  await expect(bar).toBeVisible();
  return bar;
}

test.describe('UI CRUD — pages secondaires', () => {
  test('Lieux — modifier un lieu via le formulaire puis le supprimer (confirm)', async ({ page }) => {
    const A = 'Lieu Misc E2E — Entrepôt Rungis';
    const B = 'Lieu Misc E2E — Garage Vitry';
    for (const l of (await getJson(page.request, '/lieux')).filter((l: any) => String(l.nom).startsWith('Lieu Misc E2E'))) await page.request.delete(`${API}/lieux/${l.id}`, H);
    const lieu = await (await page.request.post(`${API}/lieux`, { ...H, data: { nom: A, type: 'Entrepôt', note: 'Quai 3' } })).json();
    expect(lieu.id).toBeTruthy();

    await login(page);
    await page.goto(`${BASE}/lieux`);
    const card = (nom: string) => page.getByRole('heading', { name: nom, exact: true }).locator('xpath=ancestor::div[contains(@class,"flex-col")][1]');
    await expect(card(A)).toContainText('Entrepôt');
    await expect(card(A)).toContainText('Quai 3');

    // Modification
    await card(A).getByRole('button', { name: 'Modifier' }).click();
    const dlg = page.getByRole('dialog', { name: 'Modifier le lieu' });
    await expect(dlg.locator('input[name="nom"]')).toHaveValue(A);
    await dlg.locator('input[name="nom"]').fill(B);
    await dlg.locator('input[name="type"]').fill('Garage');
    await dlg.locator('textarea[name="note"]').fill('Accès par la rue Jean Jaurès, code 4512');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();
    await expect(card(B)).toContainText('Accès par la rue Jean Jaurès');
    await expect(page.getByRole('heading', { name: A, exact: true })).toHaveCount(0);
    const edited = (await getJson(page.request, '/lieux')).find((l: any) => l.id === lieu.id);
    expect(edited).toMatchObject({ nom: B, type: 'Garage', note: 'Accès par la rue Jean Jaurès, code 4512' });

    // Suppression annulée (window.confirm → Annuler) : rien ne bouge
    page.once('dialog', (d) => { expect(d.message()).toContain(B); d.dismiss(); });
    await card(B).getByRole('button', { name: 'Supprimer' }).click();
    await expect(card(B)).toBeVisible();
    expect((await getJson(page.request, '/lieux')).some((l: any) => l.id === lieu.id)).toBe(true);

    // Suppression confirmée
    page.once('dialog', (d) => d.accept());
    await card(B).getByRole('button', { name: 'Supprimer' }).click();
    await expect(page.getByRole('heading', { name: B, exact: true })).toHaveCount(0);
    await expect.poll(async () => (await getJson(page.request, '/lieux')).some((l: any) => l.id === lieu.id)).toBe(false);
  });

  const MOIS = '2034-03';
  const CLI_IN = 'Flux Misc E2E — Boulangerie Dupont';
  const CLI_OUT = 'Flux Misc E2E — Réparation compresseur';
  async function fluxFixtures(request: APIRequestContext) {
    for (const f of (await getJson(request, '/flux')).filter((f: any) => String(f.client || '').startsWith('Flux Misc E2E'))) await request.delete(`${API}/flux/${f.id}`, H);
    const fin = await (await request.post(`${API}/flux`, { ...H, data: { type_flux: 'entree', montant: 1234, qui: 'Bilel', client: CLI_IN, date: `${MOIS}-10`, mois: MOIS, commentaire: 'Location mars' } })).json();
    const fout = await (await request.post(`${API}/flux`, { ...H, data: { type_flux: 'sortie', montant: 400, qui: 'Oussama', client: CLI_OUT, date: `${MOIS}-18`, mois: MOIS, commentaire: 'Pièces' } })).json();
    expect(fin.id && fout.id).toBeTruthy();
    return { fin, fout };
  }

  test('Trésorerie — modifier le montant d\'un flux via le formulaire → API à jour, mois et date conservés', async ({ page }) => {
    const { fin, fout } = await fluxFixtures(page.request);
    await login(page);
    await page.goto(`${BASE}/tresorerie`);
    await page.getByLabel('Mois').selectOption(MOIS);
    const rowIn = page.locator('tr', { hasText: CLI_IN });
    await expect(rowIn).toContainText(/1\s?234/);

    await rowIn.getByRole('button', { name: 'Modifier' }).click();
    const dlg = page.getByRole('dialog', { name: 'Modifier le flux' });
    await expect(dlg.locator('input[name="montant"]')).toHaveValue('1234');
    await expect(dlg.locator('select[name="qui"]')).toHaveValue('Bilel');
    // On ne touche qu'au montant et au commentaire : le flux doit rester en mars 2034
    await dlg.locator('input[name="montant"]').fill('1500');
    await dlg.locator('textarea[name="commentaire"]').fill('Location mars — 2 vitrines');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();

    const edited = (await getJson(page.request, '/flux')).find((f: any) => f.id === fin.id);
    expect(edited).toMatchObject({ montant: 1500, commentaire: 'Location mars — 2 vitrines', type_flux: 'entree', qui: 'Bilel', client: CLI_IN });
    expect(edited.mois, 'le mois du flux ne doit pas changer quand on modifie seulement le montant').toBe(MOIS);
    expect(edited.date, 'la date saisie du flux doit être conservée').toBe(`${MOIS}-10`);
    await expect(rowIn).toContainText(/1\s?500/);

    for (const id of [fin.id, fout.id]) expect((await page.request.delete(`${API}/flux/${id}`, H)).ok()).toBeTruthy();
  });

  test('Trésorerie — filtres Mois / Entrées-Sorties / Ma caisse : totaux = données API', async ({ page }) => {
    const { fin, fout } = await fluxFixtures(page.request);
    await login(page);
    await page.goto(`${BASE}/tresorerie`);
    await page.getByLabel('Mois').selectOption(MOIS);
    const rowIn = page.locator('tr', { hasText: CLI_IN });
    const rowOut = page.locator('tr', { hasText: CLI_OUT });
    await expect(rowIn).toContainText(/1\s?234/);
    await expect(rowOut).toContainText('400');

    // Totaux du mois = somme des flux API du mois
    const ofMonth = (await getJson(page.request, `/flux?mois=${MOIS}`)) as any[];
    const isOut = (f: any) => String(f.type_flux).toLowerCase().startsWith('sortie');
    const sum = (l: any[]) => l.reduce((s, f) => s + Number(f.montant || 0), 0);
    // Valeur d'un KPI (div suivant le libellé), au format fr-FR « 1 234 € » (espaces insécables)
    const kpi = (label: string) => page.getByText(label, { exact: true }).locator('xpath=following-sibling::div[1]');
    const n = (v: number) => new RegExp(`^${v < 0 ? '[−-]' : ''}${String(Math.abs(Math.round(v))).replace(/\B(?=(\d{3})+(?!\d))/g, '\\s?')}\\s?€$`);
    expect(sum(ofMonth.filter((f) => !isOut(f)))).toBe(1234);
    expect(sum(ofMonth.filter(isOut))).toBe(400);
    await expect(kpi(`Entrées ${MOIS}`)).toHaveText(n(1234));
    await expect(kpi(`Sorties ${MOIS}`)).toHaveText(n(400));
    await expect(kpi('Solde')).toHaveText(n(834));

    // Filtre Sorties / Entrées
    await page.getByRole('button', { name: 'Sorties', exact: true }).click();
    await expect(rowOut).toBeVisible();
    await expect(rowIn).toHaveCount(0);
    await page.getByRole('button', { name: 'Entrées', exact: true }).click();
    await expect(rowIn).toBeVisible();
    await expect(rowOut).toHaveCount(0);
    await page.getByRole('button', { name: 'Tous', exact: true }).click();

    // Ma caisse (Bilel) : seuls ses flux, totaux recalculés
    const mine = ofMonth.filter((f) => String(f.qui).toLowerCase() === 'bilel');
    await page.getByRole('button', { name: 'Ma caisse' }).click();
    await expect(rowIn).toBeVisible();
    await expect(rowOut).toHaveCount(0);
    await expect(kpi(`Entrées ${MOIS}`)).toHaveText(n(sum(mine.filter((f) => !isOut(f)))));
    await expect(kpi(`Sorties ${MOIS}`)).toHaveText(n(sum(mine.filter(isOut))));
    await expect(kpi('Solde')).toHaveText(n(1234));
    await page.getByRole('button', { name: 'Toutes les caisses' }).click();
    await expect(rowOut).toBeVisible();

    // Tous les mois : les KPI repassent sur le total général de l'API
    await page.getByLabel('Mois').selectOption('');
    const all = (await getJson(page.request, '/flux')) as any[];
    await expect(kpi('Entrées (total)')).toHaveText(n(sum(all.filter((f) => !isOut(f)))));
    await expect(kpi('Sorties (total)')).toHaveText(n(sum(all.filter(isOut))));

    // Pas de bouton de suppression d'un flux dans la page : nettoyage via l'API
    await expect(rowIn.getByRole('button', { name: /Supprimer/ })).toHaveCount(0);
    for (const id of [fin.id, fout.id]) expect((await page.request.delete(`${API}/flux/${id}`, H)).ok()).toBeTruthy();
  });

  test('Actions — cocher / filtrer / supprimer une action via l\'UI', async ({ page }) => {
    const T = 'Action Misc E2E — Relancer Boucherie Martin';
    for (const a of (await getJson(page.request, '/actions')).filter((a: any) => String(a.titre).startsWith('Action Misc E2E'))) await page.request.delete(`${API}/actions/${a.id}`, H);
    const act = await (await page.request.post(`${API}/actions`, { ...H, data: { titre: T, commentaire: 'Facture de septembre', fait: 0 } })).json();

    await login(page);
    await page.goto(`${BASE}/actions`);
    const row = page.locator('li', { hasText: T });
    await expect(row).toContainText('Facture de septembre');
    const box = row.getByRole('checkbox', { name: `Marquer « ${T} »` });
    await expect(box).not.toBeChecked();

    await box.click();
    await expect(box).toBeChecked();
    await expect.poll(async () => (await getJson(page.request, '/actions')).find((a: any) => a.id === act.id)?.fait).toBe(1);

    await page.getByRole('button', { name: 'À faire', exact: true }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('button', { name: 'Faites', exact: true }).click();
    await expect(row).toBeVisible();

    // Décocher → repasse à faire
    await row.getByRole('checkbox').click();
    await expect(row).toHaveCount(0);
    await expect.poll(async () => (await getJson(page.request, '/actions')).find((a: any) => a.id === act.id)?.fait).toBe(0);
    await page.getByRole('button', { name: 'Toutes', exact: true }).click();

    // Suppression annulée puis confirmée
    page.once('dialog', (d) => d.dismiss());
    await row.getByRole('button', { name: 'Supprimer' }).click();
    await expect(row).toBeVisible();
    expect((await getJson(page.request, '/actions')).some((a: any) => a.id === act.id)).toBe(true);
    page.once('dialog', (d) => { expect(d.message()).toContain('Supprimer cette action'); d.accept(); });
    await row.getByRole('button', { name: 'Supprimer' }).click();
    await expect(row).toHaveCount(0);
    await expect.poll(async () => (await getJson(page.request, '/actions')).some((a: any) => a.id === act.id)).toBe(false);
    // Pas d'édition d'une action existante dans l'UI (aucun bouton Modifier)
    await expect(page.getByRole('button', { name: 'Modifier' })).toHaveCount(0);
  });

  test('Planning — clic sur la barre → fiche → Modifier montant + date de fin → API à jour', async ({ page }) => {
    const CLIENT = 'Planning Misc E2E — Traiteur Lemoine';
    const v = await freshVitrine(page.request, 'MISC-PLAN-01');
    const b = await createBooking(page.request, { vitrine_id: v.id, client_name: CLIENT, start_date: '2034-05-01', duration_months: 2, montant: 650, qui: 'Bilel', tel_client: '0611223344', type_duree: 'longue', etat: 'impaye' });

    await login(page);
    await page.goto(`${BASE}/planning`);
    const bar = await scrollGanttTo(page, CLIENT);
    await bar.click();
    const detail = page.getByTestId('booking-detail');
    await expect(detail).toContainText(CLIENT);
    await expect(detail).toContainText('650');
    await expect(detail).toContainText('0611223344');
    await detail.getByRole('button', { name: 'Modifier' }).click();

    const dlg = page.getByRole('dialog', { name: 'Modifier la réservation' });
    await expect(dlg.getByLabel('Client *', { exact: true })).toHaveValue(CLIENT);
    await expect(dlg.getByLabel('Vitrine *')).toHaveValue(String(v.id));
    await expect(dlg.getByLabel('Montant (€)')).toHaveValue('650');
    await dlg.getByLabel('Montant (€)').fill('2400');
    await dlg.getByLabel('Date de fin').fill('2034-08-15');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();

    await expect.poll(async () => {
      const x = (await getJson(page.request, '/bookings')).find((y: any) => y.id === b.id);
      return [x?.montant, x?.date_fin, x?.start_date, x?.client_name, x?.vitrine_id, x?.etat];
    }).toEqual([2400, '2034-08-15', '2034-05-01', CLIENT, v.id, 'impaye']);

    // La fiche relue reflète les nouvelles valeurs
    await (await scrollGanttTo(page, CLIENT)).click();
    await expect(detail).toContainText(/2\s?400/);
    await expect(detail).toContainText('15/08/2034');

    await dropVitrine(page.request, v.id);
  });

  test('Planning — le formulaire refuse une réservation en conflit (même vitrine, dates qui se chevauchent)', async ({ page }) => {
    const BASE_CLIENT = 'Planning Misc E2E — Fromagerie Roux';
    const NEW_CLIENT = 'Planning Misc E2E — Conflit Salon';
    const v = await freshVitrine(page.request, 'MISC-PLAN-02');
    await createBooking(page.request, { vitrine_id: v.id, client_name: BASE_CLIENT, start_date: '2034-05-01', duration_months: 3, montant: 900, qui: 'Bilel', type_duree: 'longue', etat: 'impaye' });

    await login(page);
    await page.goto(`${BASE}/planning`);
    await expect(page.getByTestId('gantt')).toBeVisible();
    await page.getByRole('button', { name: '+ Ajouter une réservation' }).click();
    const dlg = page.getByRole('dialog', { name: 'Ajouter une réservation' });
    await dlg.getByLabel('Vitrine *').selectOption(String(v.id));
    await dlg.getByLabel('Client *', { exact: true }).fill(NEW_CLIENT);
    await dlg.getByLabel('Date de début *').fill('2034-06-10');
    await dlg.getByLabel('Durée (mois)', { exact: true }).fill('1');
    await dlg.getByLabel('Montant (€)').fill('300');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();

    await expect(dlg.getByRole('alert')).toContainText('Conflit');
    await expect(dlg.getByRole('alert')).toContainText(BASE_CLIENT);
    await expect(dlg).toBeVisible();
    const mine = (await getJson(page.request, '/bookings')).filter((x: any) => x.vitrine_id === v.id);
    expect(mine.map((x: any) => x.client_name)).toEqual([BASE_CLIENT]);

    await dlg.getByRole('button', { name: 'Annuler' }).click();
    await dropVitrine(page.request, v.id);
  });

  test('Dashboard — impayé listé, filtre de dates, « Marquer payé » → etat paye + date_paiement', async ({ page }) => {
    const CLIENT = 'Dashboard Misc E2E — Pâtisserie Girard';
    const v = await freshVitrine(page.request, 'MISC-DASH-01');
    const b = await createBooking(page.request, { vitrine_id: v.id, client_name: CLIENT, start_date: '2034-06-01', duration_months: 1, montant: 875, qui: 'Bilel', tel_client: '0699887766', type_duree: 'longue', etat: 'impaye' });

    await login(page);
    await page.goto(`${BASE}/`);
    const impCard = page.getByText('Impayés', { exact: true }).locator('..');
    const row = page.locator('tr', { hasText: CLIENT });
    await expect(row).toContainText('875');
    await expect(row).toContainText('0699887766');

    // Plage contenant la réservation : le compteur suit l'API
    await page.getByLabel('Du').fill('2034-06-01');
    await page.getByLabel('Au').fill('2034-06-30');
    const inRange = await getJson(page.request, '/dashboard?from=2034-06-01&to=2034-06-30');
    expect(inRange.impayes.detail.some((x: any) => x.id === b.id && x.source === 'booking')).toBe(true);
    await expect(impCard).toContainText(`${inRange.impayes.count} impayé`);
    await expect(row).toBeVisible();

    // Plage future vide : 0 impayé, « tout est réglé »
    await page.getByLabel('Du').fill('2041-01-01');
    await page.getByLabel('Au').fill('2041-12-31');
    const empty = await getJson(page.request, '/dashboard?from=2041-01-01&to=2041-12-31');
    expect(empty.impayes.count).toBe(0);
    await expect(impCard).toContainText('tout est réglé');
    await expect(impCard).toContainText('0');
    await expect(row).toHaveCount(0);

    // Réinitialiser puis marquer payé
    await page.getByRole('button', { name: 'Réinitialiser' }).click();
    await expect(page.getByLabel('Du')).toHaveValue('');
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Marquer payé' }).click();
    await expect(row).toHaveCount(0);
    await expect.poll(async () => {
      const x = (await getJson(page.request, '/bookings')).find((y: any) => y.id === b.id);
      return [x?.etat, x?.date_paiement];
    }).toEqual(['paye', today()]);

    await dropVitrine(page.request, v.id);
  });
});

test.describe('Gardes de routes par permissions', () => {
  async function freshUser(request: APIRequestContext, name: string, permissions: string[]) {
    const prev = (await getJson(request, '/auth/users')).find((u: any) => u.name === name);
    if (prev) await request.delete(`${API}/auth/users/${prev.id}`, H);
    const res = await request.post(`${API}/auth/users`, { ...H, data: { name, password: 'misc-e2e-pass1', role: 'user', permissions } });
    expect(res.status()).toBe(201);
    const u = (await getJson(request, '/auth/users')).find((x: any) => x.name === name);
    expect(u.permissions).toEqual(permissions);
    return u;
  }

  test('compte « planning » seul : toutes les autres pages redirigent vers /planning', async ({ page }) => {
    const u = await freshUser(page.request, 'E2E Misc Planning', ['planning']);
    await page.goto(`${BASE}/login`);
    await page.evaluate(() => localStorage.clear());
    await login(page, 'E2E Misc Planning', 'misc-e2e-pass1');

    await page.goto(`${BASE}/planning`);
    await expect(page).toHaveURL(/\/planning$/);
    await expect(page.getByRole('heading', { name: 'Planning' })).toBeVisible();
    for (const path of ['/', '/vitrines', '/vitrines/1', '/contrats', '/tresorerie', '/lieux', '/actions', '/parametres', '/ventes']) {
      await page.goto(`${BASE}${path}`);
      await expect(page, `redirection depuis ${path}`).toHaveURL(/\/planning$/);
      await expect(page.getByTestId('gantt')).toBeVisible();
    }
    await page.request.delete(`${API}/auth/users/${u.id}`, H);
  });

  test('compte sans aucune permission : message « aucune page »', async ({ page }) => {
    const u = await freshUser(page.request, 'E2E Misc Aucun', []);
    await page.goto(`${BASE}/login`);
    await page.evaluate(() => localStorage.clear());
    await login(page, 'E2E Misc Aucun', 'misc-e2e-pass1');
    for (const path of ['/', '/planning', '/tresorerie']) {
      await page.goto(`${BASE}${path}`);
      await expect(page.getByText("Votre compte n'a accès à aucune page")).toBeVisible();
      await expect(page.getByTestId('gantt')).toHaveCount(0);
    }
    await page.request.delete(`${API}/auth/users/${u.id}`, H);
  });
});
