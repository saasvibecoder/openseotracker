import { expect, test, type Page } from '@playwright/test';

const uniqueEmail = () => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
const strongPassword = 'Str0ng-Passphrase!42';

async function register(page: Page, name: string, email: string): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(strongPassword);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function openUserMenu(page: Page): Promise<void> {
  const menuButton = page.locator('button[aria-haspopup="menu"]');
  await expect(menuButton).toBeVisible();
  await expect(async () => {
    await menuButton.click();
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  }).toPass();
  await expect(page.getByRole('menu')).toBeVisible();
}

test('public homepage renders', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/OpenSeoTracker/);
});

test('register creates an account and lands on the dashboard', async ({ page }) => {
  await register(page, 'E2E Register', uniqueEmail());
  await expect(page.locator('body')).toContainText('E2E Register');
});

test('registered user can log in and reach the protected dashboard', async ({ page }) => {
  const email = uniqueEmail();
  await register(page, 'E2E Login', email);

  await openUserMenu(page);
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(strongPassword);
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('protected route redirects anonymous visitors to login', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=/);
});

test('unknown page renders the 404 page', async ({ page }) => {
  await page.goto('/definitely-not-a-page');
  await expect(page.locator('body')).toContainText('404');
});

test('React islands hydrate: user menu opens and closes', async ({ page }) => {
  await register(page, 'E2E Islands', uniqueEmail());

  const menuButton = page.locator('button[aria-haspopup="menu"]');
  await openUserMenu(page);

  await page.keyboard.press('Escape');
  await page.mouse.click(10, 300);
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false', { timeout: 10_000 });
});
