import { test, expect, type Page } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

const API = `${BASE}/api`;
const NAME = 'Associe Yanis';
const PWD = 'Associe-Yanis-2026';

const users = async (page: Page): Promise<any[]> => (await page.request.get(`${API}/auth/users`, { headers: AUTH })).json();
const cleanup = async (page: Page) => {
  for (const u of await users(page)) if (u.name === NAME) await page.request.delete(`${API}/auth/users/${u.id}`, { headers: AUTH });
  for (const f of await (await page.request.get(`${API}/flux`, { headers: AUTH })).json())
    if (f.client === 'Associe UI E2E') await page.request.delete(`${API}/flux/${f.id}`, { headers: AUTH });
};

test.describe('Associés : case dans Comptes, compte connecté choisi par défaut', () => {
  test.beforeEach(async ({ page }) => cleanup(page));
  test.afterEach(async ({ page }) => cleanup(page));

  test('admin crée un associé via le formulaire, puis décoche / recoche la case sur sa ligne', async ({ page }) => {
    await login(page);
    await page.goto(`${BASE}/parametres`);
    const comptes = page.getByTestId('comptes');
    await expect(comptes.locator('input[name="associe-Bilel"]')).toBeChecked();

    await comptes.getByRole('button', { name: 'Ajouter un compte' }).click();
    await comptes.locator('input[name="name"]').fill(NAME);
    await comptes.locator('input[name="email"]').fill('yanis.associe@froid-exemple.fr');
    await comptes.locator('input[name="password"]').fill(PWD);
    await comptes.locator('input[name="associe"]').check();
    await comptes.locator('input[name="perm-tresorerie"]').check();
    await comptes.getByRole('button', { name: 'Créer' }).click();

    const box = page.getByTestId(`compte-${NAME}`).locator(`input[name="associe-${NAME}"]`);
    await expect(box).toBeChecked();
    expect((await users(page)).find((u) => u.name === NAME).associe).toBe(1);

    await box.uncheck();
    await expect(box).not.toBeChecked();
    await expect.poll(async () => (await users(page)).find((u) => u.name === NAME).associe).toBe(0);
    await page.reload();
    await expect(page.getByTestId(`compte-${NAME}`).locator(`input[name="associe-${NAME}"]`)).not.toBeChecked();

    await page.getByTestId(`compte-${NAME}`).locator(`input[name="associe-${NAME}"]`).check();
    await expect.poll(async () => (await users(page)).find((u) => u.name === NAME).associe).toBe(1);
  });

  test('connecté avec un autre associé : Trésorerie, Planning et Contrats proposent ce compte par défaut', async ({ page }) => {
    const res = await page.request.post(`${API}/auth/users`, { headers: AUTH, data: { name: NAME, password: PWD, role: 'user', associe: true, permissions: ['tresorerie', 'planning', 'contrats', 'vitrines'] } });
    expect(res.status()).toBe(201);
    await login(page, NAME, PWD);

    // Trésorerie : nouveau flux → associé = compte connecté, Bilel et Oussama proposés
    await page.goto(`${BASE}/tresorerie`);
    await page.getByRole('button', { name: '+ Ajouter un flux' }).click();
    const dlg = page.getByRole('dialog', { name: 'Nouveau flux' });
    const qui = dlg.locator('select[name="qui"]');
    await expect(qui).toHaveValue(NAME);
    expect((await qui.locator('option').allTextContents()).sort()).toEqual(['Associe Yanis', 'Bilel', 'Commun', 'Oussama']);
    await dlg.locator('input[name="montant"]').fill('180');
    await dlg.locator('input[name="date"]').fill('2035-03-04');
    await dlg.locator('input[name="client"]').fill('Associe UI E2E');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(dlg).toBeHidden();
    const flux = (await (await page.request.get(`${API}/flux`, { headers: AUTH })).json()).filter((f: any) => f.client === 'Associe UI E2E');
    expect(flux).toHaveLength(1);
    expect(flux[0].qui).toBe(NAME);

    // Planning : « Encaissé par » = compte connecté ; transporteur proposé parmi les associés
    await page.goto(`${BASE}/planning`);
    await page.getByRole('button', { name: '+ Ajouter une réservation' }).click();
    const resa = page.getByRole('dialog', { name: 'Ajouter une réservation' });
    await expect(resa.getByLabel('Encaissé par')).toHaveValue(NAME);
    await expect(resa.locator('datalist#transporteurs option[value="Oussama"]')).toHaveCount(1);
    await resa.getByRole('button', { name: 'Annuler' }).click();

    // Contrats : nouveau contrat → associé = compte connecté
    await page.goto(`${BASE}/contrats`);
    await page.getByRole('button', { name: '+ Nouveau contrat' }).click();
    await expect(page.getByRole('dialog', { name: 'Nouveau contrat' }).locator('select[name="qui"]')).toHaveValue(NAME);
  });
});
