import { test, expect } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

const API = `${BASE}/api`;

test.describe('Connexion et mots de passe (interface)', () => {
  test('la page de connexion n\'a plus les comptes de démo', async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await expect(page.locator('input[name="identifiant"]')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Oussama');
    await expect(page.locator('body')).not.toContainText('bilel@vitritrack.fr');
    await expect(page.getByRole('button')).toHaveCount(1);
  });

  test('admin change le mot de passe d\'un compte ; le compte se connecte avec son email via le formulaire', async ({ page }) => {
    const NAME = 'Sophie Martin';
    const EMAIL = 'sophie.martin@boucherie-exemple.fr';
    for (const u of await (await page.request.get(`${API}/auth/users`, { headers: AUTH })).json())
      if (u.name === NAME || u.email === EMAIL) await page.request.delete(`${API}/auth/users/${u.id}`, { headers: AUTH });
    const u = await (await page.request.post(`${API}/auth/users`, { headers: AUTH, data: { name: NAME, email: EMAIL, password: 'Provisoire-1', role: 'user', permissions: ['planning'] } })).json();

    await login(page);
    await page.goto(`${BASE}/parametres`);
    const row = page.getByTestId(`compte-${NAME}`);
    await row.getByRole('button', { name: 'Mot de passe', exact: true }).click();
    await row.locator('input[name="new-password"]').fill('court');
    await expect(row.getByRole('button', { name: 'Enregistrer le mot de passe' })).toBeDisabled();
    await row.locator('input[name="new-password"]').fill('Sophie-Vitrines-2026');
    await row.getByRole('button', { name: 'Enregistrer le mot de passe' }).click();
    await expect(page.getByTestId('comptes')).toContainText('Mot de passe modifié');

    // Connexion réelle par le formulaire, avec l'email
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${BASE}/login`);
    await page.locator('input[name="identifiant"]').fill(EMAIL);
    await page.locator('input[name="password"]').fill('Provisoire-1');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.locator('body')).toContainText('Identifiants invalides');
    await page.locator('input[name="password"]').fill('Sophie-Vitrines-2026');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page).toHaveURL(/\/planning$/);
    await expect(page.locator('header')).toContainText(NAME);

    await page.request.delete(`${API}/auth/users/${u.id}`, { headers: AUTH });
  });
});
