import { test, expect } from '@playwright/test';

test.describe('AgentSphere Full-Stack Browser E2E', () => {
  test('Login -> Dashboard -> Agents -> Knowledge -> Executions -> Approvals -> Billing -> Logout', async ({ page }) => {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto(`${appUrl}/login`);
    await page.getByRole('button', { name: /owner@acme/i }).click();
    await page.getByRole('button', { name: /Sign in/i }).click();

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Operations Dashboard' })).toBeVisible({ timeout: 10000 });

    await page.getByRole('link', { name: 'Agents' }).click();
    await expect(page.getByRole('heading', { name: 'Agent Management' })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Acme Triage & Refund Agent').first()).toBeVisible({ timeout: 10000 });

    await page.getByRole('link', { name: 'Knowledge Base' }).click();
    await expect(page.getByRole('heading', { name: 'Knowledge Management' })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('acme-sla-policy.md').first()).toBeVisible({ timeout: 10000 });

    await page.getByRole('link', { name: 'Executions' }).click();
    await expect(page.getByRole('heading', { name: 'Execution Monitoring' })).toBeVisible({ timeout: 10000 });
    const runAgentBtn = page.getByRole('button', { name: /Run Agent/i });
    await expect(runAgentBtn).toBeEnabled({ timeout: 10000 });
    await runAgentBtn.click();
    await expect(page.getByText('COMPLETED').first()).toBeVisible({ timeout: 15000 });

    await page.getByRole('link', { name: 'Approvals' }).click();
    await expect(page.getByRole('heading', { name: 'Human Approval Queue' })).toBeVisible({ timeout: 10000 });

    await page.getByRole('link', { name: 'Usage & Billing' }).click();
    await expect(page.getByRole('heading', { name: 'Usage & Billing' })).toBeVisible({ timeout: 10000 });

    await page.getByRole('link', { name: 'Platform Admin' }).click();
    await expect(page.getByRole('heading', { name: 'Platform Administration' })).toBeVisible({ timeout: 10000 });

    expect(consoleErrors).toEqual([]);
  });
});
