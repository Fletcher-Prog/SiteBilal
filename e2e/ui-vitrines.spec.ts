import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

const API = `${BASE}/api`;
const H = { headers: AUTH };
const PREFIX = 'VT-UIV-';
const LIEU_A = 'Entrepôt Rungis UIV';
const LIEU_B = 'Boucherie Saint-Maur UIV';

/** Supprime tout ce que ce fichier a pu créer (vitrines VT-UIV-*, leurs interventions/ventes, lieux *UIV). */
async function cleanup(req: APIRequestContext) {
  const vitrines = await (await req.get(`${API}/vitrines?q=${PREFIX}`, H)).json();
  for (const v of vitrines.filter((x: any) => String(x.serial ?? '').startsWith(PREFIX))) {
    for (const i of await (await req.get(`${API}/interventions?vitrine_id=${v.id}`, H)).json()) {
      await req.delete(`${API}/interventions/${i.id}`, H);
    }
    for (const s of await (await req.get(`${API}/ventes?vitrine_id=${v.id}`, H)).json()) {
      await req.delete(`${API}/ventes/${s.id}`, H);
    }
    await req.delete(`${API}/vitrines/${v.id}`, H);
  }
  for (const l of await (await req.get(`${API}/lieux`, H)).json()) {
    if (l.nom === LIEU_A || l.nom === LIEU_B) await req.delete(`${API}/lieux/${l.id}`, H);
  }
}

async function createVitrine(req: APIRequestContext, data: Record<string, any>) {
  const res = await req.post(`${API}/vitrines`, { ...H, data });
  expect(res.status()).toBe(201);
  return res.json();
}

async function createLieu(req: APIRequestContext, nom: string, type = 'entrepot') {
  const res = await req.post(`${API}/lieux`, { ...H, data: { nom, type, note: 'Créé par les tests E2E' } });
  expect(res.status()).toBe(201);
  return res.json();
}

/** Ligne « clé / valeur » du bloc Informations de la fiche. */
const info = (page: Page, key: string) => page.getByText(key, { exact: true }).locator('..');

test.describe('Fiche vitrine et liste du parc (UI → API)', () => {
  test.beforeEach(async ({ page }) => { await cleanup(page.request); });
  test.afterEach(async ({ page }) => { await cleanup(page.request); });

  test('Modifier : le formulaire complet est enregistré, affiché sur la fiche et persisté en base', async ({ page }) => {
    const lieu = await createLieu(page.request, LIEU_A);
    const v = await createVitrine(page.request, {
      serial: 'VT-UIV-01', model: 'Vitrine Bombée 1m50', prix_achat: 1200, prix_reparation: 0,
      date_achat: '2023-03-01', fonctionnelle: 1, commentaire: 'Achat d’occasion',
    });

    await login(page);
    await page.goto(`${BASE}/vitrines/${v.id}`);
    await expect(page.locator('h1')).toContainText('VT-UIV-01');
    await page.getByRole('button', { name: 'Modifier', exact: true }).click();

    const dlg = page.getByRole('dialog', { name: 'Modifier VT-UIV-01' });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByLabel('N° de série *')).toHaveValue('VT-UIV-01');
    await dlg.getByLabel('Modèle *').fill('Vitrine Réfrigérée Ventilée 2m50');
    await dlg.getByLabel('N° de série *').fill('VT-UIV-01B');
    await dlg.getByLabel("Prix d'achat (€)").fill('1850');
    await dlg.getByLabel('Réparations (€)').fill('240');
    await dlg.getByLabel("Date d'achat").fill('2024-09-15');
    await dlg.getByLabel('Lieu').selectOption({ label: LIEU_A });
    await dlg.getByLabel('Tag NFC').fill('NFC-UIV-7731');
    await dlg.getByLabel('Commentaire').fill('Joint de porte remplacé, compresseur révisé');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();

    await expect(dlg).toBeHidden();
    await expect(page.locator('h1')).toContainText('VT-UIV-01B');
    await expect(info(page, 'Modèle')).toContainText('Vitrine Réfrigérée Ventilée 2m50');
    await expect(info(page, "Prix d'achat")).toContainText(/1\s?850/);
    await expect(info(page, 'Prix de réparation')).toContainText(/240/);
    await expect(info(page, "Date d'achat")).toContainText('15/09/2024');
    await expect(info(page, 'Lieu')).toContainText(LIEU_A);
    await expect(info(page, 'Tag NFC')).toContainText('NFC-UIV-7731');
    await expect(info(page, 'Commentaire')).toContainText('Joint de porte remplacé, compresseur révisé');

    const res = await page.request.get(`${API}/vitrines/${v.id}`, H);
    expect(res.status()).toBe(200);
    const db = await res.json();
    expect(db).toMatchObject({
      serial: 'VT-UIV-01B', model: 'Vitrine Réfrigérée Ventilée 2m50', prix_achat: 1850, prix_reparation: 240,
      date_achat: '2024-09-15', lieu_id: lieu.id, nfc_tag: 'NFC-UIV-7731', commentaire: 'Joint de porte remplacé, compresseur révisé',
    });

    // Persistance visible après rechargement de la page
    await page.reload();
    await expect(info(page, 'Lieu')).toContainText(LIEU_A);
    await expect(info(page, "Prix d'achat")).toContainText(/1\s?850/);
  });

  test('+ Intervention : le formulaire est enregistré, listé dans l’historique et persisté en base', async ({ page }) => {
    const v = await createVitrine(page.request, { serial: 'VT-UIV-02', model: 'Vitrine Pâtissière 1m20', prix_achat: 980, fonctionnelle: 1 });

    await login(page);
    await page.goto(`${BASE}/vitrines/${v.id}`);
    await expect(page.getByText('Aucune intervention')).toBeVisible();
    await page.getByRole('button', { name: '+ Intervention' }).click();

    const dlg = page.getByRole('dialog', { name: 'Nouvelle intervention' });
    await expect(dlg).toBeVisible();
    await dlg.getByLabel('Date *').fill('2026-10-20');
    await dlg.getByLabel('Type *').selectOption('reparation');
    await dlg.getByLabel('Température (°C)').fill('3.5');
    await dlg.getByLabel('Coût (€)').fill('185');
    await dlg.getByLabel('Notes').fill("Remplacement du ventilateur de l'évaporateur");
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();

    await expect(dlg).toBeHidden();
    await expect(page.getByText('Aucune intervention')).toHaveCount(0);
    const row = page.locator('tr', { hasText: "Remplacement du ventilateur de l'évaporateur" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('20/10/2026');
    await expect(row).toContainText('reparation');
    await expect(row).toContainText('3.5 °C');
    await expect(row).toContainText(/185/);

    const db = await (await page.request.get(`${API}/vitrines/${v.id}`, H)).json();
    expect(db.interventions).toHaveLength(1);
    expect(db.interventions[0]).toMatchObject({
      vitrine_id: v.id, date: '2026-10-20', type: 'reparation', temperature: 3.5, cout: 185,
      notes: "Remplacement du ventilateur de l'évaporateur",
    });
  });

  test('Marquer en panne / Marquer fonctionnelle : le badge change et fonctionnelle bascule en base', async ({ page }) => {
    const v = await createVitrine(page.request, { serial: 'VT-UIV-03', model: 'Vitrine Traiteur 2m', prix_achat: 1600, fonctionnelle: 1 });

    await login(page);
    await page.goto(`${BASE}/vitrines/${v.id}`);
    const h1 = page.locator('h1');
    await expect(h1).toContainText('Fonctionnelle');

    await page.getByRole('button', { name: 'Marquer en panne' }).click();
    await expect(h1).toContainText('En panne');
    await expect(h1).not.toContainText('Fonctionnelle');
    await expect(page.getByRole('button', { name: 'Marquer fonctionnelle' })).toBeVisible();
    expect((await (await page.request.get(`${API}/vitrines/${v.id}`, H)).json()).fonctionnelle).toBe(0);

    await page.getByRole('button', { name: 'Marquer fonctionnelle' }).click();
    await expect(h1).toContainText('Fonctionnelle');
    await expect(h1).not.toContainText('En panne');
    await expect(page.getByRole('button', { name: 'Marquer en panne' })).toBeVisible();
    expect((await (await page.request.get(`${API}/vitrines/${v.id}`, H)).json()).fonctionnelle).toBe(1);
  });

  test('Supprimer : confirmation → retour à la liste et vitrine introuvable en base (404)', async ({ page }) => {
    const v = await createVitrine(page.request, { serial: 'VT-UIV-04', model: 'Vitrine Saladette 1m', prix_achat: 700, fonctionnelle: 1 });

    await login(page);
    await page.goto(`${BASE}/vitrines/${v.id}`);
    await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Supprimer la vitrine' });
    await expect(dlg).toContainText('VT-UIV-04');

    // « Annuler » ferme la modale sans rien supprimer
    await dlg.getByRole('button', { name: 'Annuler' }).click();
    await expect(dlg).toBeHidden();
    expect((await page.request.get(`${API}/vitrines/${v.id}`, H)).status()).toBe(200);

    await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
    await dlg.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await expect(page).toHaveURL(new RegExp(`${BASE}/vitrines$`));
    await expect(page.getByRole('heading', { name: 'Parc vitrines' })).toBeVisible();
    await expect(page.locator('tbody tr', { hasText: 'VT-UIV-04' })).toHaveCount(0);

    expect((await page.request.get(`${API}/vitrines/${v.id}`, H)).status()).toBe(404);
  });

  test('Liste : recherche, filtres lieu et état, message quand aucun résultat', async ({ page }) => {
    const lieuA = await createLieu(page.request, LIEU_A);
    const lieuB = await createLieu(page.request, LIEU_B, 'client');
    await createVitrine(page.request, { serial: 'VT-UIV-L1', model: 'Vitrine Boucherie 2m', prix_achat: 2100, fonctionnelle: 1, lieu_id: lieuA.id });
    await createVitrine(page.request, { serial: 'VT-UIV-L2', model: 'Vitrine Fromagère 1m80', prix_achat: 1750, fonctionnelle: 0, lieu_id: lieuB.id });
    const l3 = await createVitrine(page.request, { serial: 'VT-UIV-L3', model: 'Vitrine Poissonnerie 2m', prix_achat: 1900, fonctionnelle: 1, lieu_id: lieuA.id });
    const vente = await page.request.post(`${API}/ventes`, { ...H, data: { vitrine_id: l3.id, prix_vente: 2600, prix_achat: 1900, frais: 150, date_vente: '2026-11-02', commentaire: 'Poissonnerie Le Gall — Vincennes' } });
    expect(vente.status()).toBe(201);

    await login(page);
    await page.goto(`${BASE}/vitrines`);
    const row = (s: string) => page.locator('tbody tr', { hasText: s });
    const L1 = row('VT-UIV-L1'), L2 = row('VT-UIV-L2'), L3 = row('VT-UIV-L3');
    const search = page.getByLabel('Rechercher', { exact: true });
    const lieuSel = page.getByLabel('Filtrer par lieu');
    const etatSel = page.getByLabel('Filtrer par état');
    const expectRows = async (visible: Record<'L1' | 'L2' | 'L3', boolean>) => {
      for (const [loc, show] of [[L1, visible.L1], [L2, visible.L2], [L3, visible.L3]] as const) {
        if (show) await expect(loc).toHaveCount(1); else await expect(loc).toHaveCount(0);
      }
    };

    // Recherche par n° de série
    await search.fill('VT-UIV-L');
    await expectRows({ L1: true, L2: true, L3: true });
    await expect(page.locator('tbody tr')).toHaveCount(3);
    await expect(L1).toContainText(LIEU_A);
    await expect(L1).toContainText('Fonctionnelle');
    await expect(L2).toContainText(LIEU_B);
    await expect(L2).toContainText('En panne');
    await expect(L3).toContainText('Vendue');
    await expect(L3).toContainText(/2\s?600/);

    await search.fill('VT-UIV-L2');
    await expectRows({ L1: false, L2: true, L3: false });
    await expect(page.locator('tbody tr')).toHaveCount(1);

    // Filtre par lieu
    await search.fill('VT-UIV-L');
    await lieuSel.selectOption({ label: LIEU_A });
    await expectRows({ L1: true, L2: false, L3: true });
    await lieuSel.selectOption({ label: LIEU_B });
    await expectRows({ L1: false, L2: true, L3: false });
    await lieuSel.selectOption('');
    await expectRows({ L1: true, L2: true, L3: true });

    // Filtre par état
    await etatSel.selectOption('parc');
    await expect(page).toHaveURL(/etat=parc/);
    await expectRows({ L1: true, L2: true, L3: false });
    await etatSel.selectOption('fonctionnelle');
    await expect(page).toHaveURL(/etat=fonctionnelle/);
    await expectRows({ L1: true, L2: false, L3: false });
    await etatSel.selectOption('panne');
    await expect(page).toHaveURL(/etat=panne/);
    await expectRows({ L1: false, L2: true, L3: false });
    await etatSel.selectOption('vendue');
    await expect(page).toHaveURL(/etat=vendue/);
    await expectRows({ L1: false, L2: false, L3: true });
    await etatSel.selectOption('');
    await expect(page).not.toHaveURL(/etat=/);
    await expectRows({ L1: true, L2: true, L3: true });

    // Filtres combinés lieu + état
    await lieuSel.selectOption({ label: LIEU_A });
    await etatSel.selectOption('fonctionnelle');
    await expectRows({ L1: true, L2: false, L3: false });
    await lieuSel.selectOption('');
    await etatSel.selectOption('');

    // Aucun résultat
    const vide = page.getByText('Aucune vitrine ne correspond aux filtres.');
    await expect(vide).toHaveCount(0);
    await search.fill('ZZ-INTROUVABLE-UIV-404');
    await expect(vide).toBeVisible();
    await expectRows({ L1: false, L2: false, L3: false });
    await search.fill('');
    await expect(vide).toHaveCount(0);
    await expectRows({ L1: true, L2: true, L3: true });

    // Un clic sur une ligne ouvre la fiche
    await L2.click();
    await expect(page).toHaveURL(new RegExp(`/vitrines/\\d+$`));
    await expect(page.locator('h1')).toContainText('VT-UIV-L2');
  });

  test('Vitrine inexistante : message d’erreur et bouton « ← Retour », sans plantage', async ({ page }) => {
    expect((await page.request.get(`${API}/vitrines/999999`, H)).status()).toBe(404);
    const pageErrors: Error[] = [];
    page.on('pageerror', e => pageErrors.push(e));

    await login(page);
    await page.goto(`${BASE}/vitrines/999999`);
    await expect(page.getByRole('alert')).toContainText('Vitrine introuvable');
    await expect(page.getByText('Chargement…')).toHaveCount(0);
    const back = page.getByRole('button', { name: '← Retour' });
    await expect(back).toBeVisible();
    await back.click();
    await expect(page).toHaveURL(new RegExp(`${BASE}/vitrines$`));
    await expect(page.getByRole('heading', { name: 'Parc vitrines' })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
