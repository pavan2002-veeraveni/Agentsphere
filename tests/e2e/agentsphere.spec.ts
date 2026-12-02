import { test, expect } from '@playwright/test';

test.describe('AgentSphere Full-Stack Browser E2E', () => {
  test('Login -> Dashboard -> Agents -> Knowledge -> Executions -> Approvals -> Billing -> Logout', async ({ page }) => {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto(`${appUrl}/login`);
    await page.getByRole('button', { name: /owner@acme/i }).click();
    await page.getByRole('button', { name: /Sign in/i }).click();

    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText('Operations Dashboard')).toBeVisible();

    await page.getByRole('link', { name: 'Agents' }).click();
    await expect(page.getByText('Agent Management')).toBeVisible();
    await expect(page.getByText('Acme Triage & Refund Agent')).toBeVisible();

    await page.getByRole('link', { name: 'Knowledge Base' }).click();
    await expect(page.getByText('Knowledge Management')).toBeVisible();
    await expect(page.getByText('acme-sla-policy.md')).toBeVisible();

    await page.getByRole('link', { name: 'Executions' }).click();
    await expect(page.getByText('Execution Monitoring')).toBeVisible();
    await page.getByRole('button', { name: /Run Agent/i }).click();
    await expect(page.getByText('COMPLETED').first()).toBeVisible({ timeout: 15000 });

    await page.getByRole('link', { name: 'Approvals' }).click();
    await expect(page.getByText('Human Approval Queue')).toBeVisible();

    await page.getByRole('link', { name: 'Usage & Billing' }).click();
    await expect(page.getByText('Usage & Billing')).toBeVisible();

    await page.getByRole('link', { name: 'Platform Admin' }).click();
    await expect(page.getByText('Platform Administration')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
