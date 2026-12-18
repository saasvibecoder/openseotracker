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
  const menuButton = page.getByRole('button', { name: /^Account menu/ });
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

  const menuButton = page.getByRole('button', { name: /^Account menu/ });
  await openUserMenu(page);

  await page.keyboard.press('Escape');
  await page.mouse.click(10, 300);
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false', { timeout: 10_000 });
});

test('user creates and deletes a project from the projects page', async ({ page }) => {
  await register(page, 'E2E Projects', uniqueEmail());

  await page.goto('/dashboard/projects');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Name').fill('E2E Project');
  await dialog.getByLabel('Description (optional)').fill('Created by Playwright');
  await dialog.getByRole('button', { name: 'Create project' }).click();

  const row = page.getByRole('row', { name: /E2E Project/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('e2e-project');

  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('row', { name: /E2E Project/ })).toHaveCount(0);
});

test('sidebar shows an organization switcher with the personal org', async ({ page }) => {
  await register(page, 'E2E Orgs', uniqueEmail());
  const switcher = page.locator('button[aria-haspopup="listbox"]').first();
  await expect(switcher).toBeVisible();
  await expect(async () => {
    await switcher.click();
    await expect(page.getByRole('option').first()).toBeVisible();
  }).toPass();
});

test('theme choice applies immediately and persists across reloads', async ({ page }) => {
  await page.goto('/');

  const themeButton = page.getByRole('button', { name: 'Change theme' });
  await expect(themeButton).toBeVisible();
  await themeButton.click();

  await page.getByRole('menuitem', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);

  await themeButton.click();
  await page.getByRole('menuitem', { name: 'Light' }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);

  await page.reload();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});

test('marketing page renders the split hero with labelled demonstration data', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Track your search');
  await expect(page.getByText('Demonstration data').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Simple, usage-based plans' })).toBeVisible();
});

test('mobile viewport shows the navigation toggle and opens the sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, 'E2E Mobile', uniqueEmail());
  const openNav = page.getByRole('button', { name: 'Open navigation' });
  await expect(openNav).toBeVisible();
  await openNav.click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
});
