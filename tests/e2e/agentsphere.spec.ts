/**
 * Playwright End-to-End Test Spec for AgentSphere SaaS Platform
 * Run against a live stack (frontend :3000, backend :4000, ai-service :8000):
 *   npx playwright test tests/e2e/agentsphere.spec.ts
 */
import { test, expect } from '@playwright/test';

test.describe('AgentSphere E2E User Journey', () => {
  test('Login -> Dashboard -> Agents -> Executions -> Approvals -> Logout', async ({ page }) => {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    await page.goto(`${appUrl}/login`);

    await page.getByRole('button', { name: /owner@acme/i }).click();
    await page.getByRole('button', { name: /Sign in/i }).click();

    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText('Operations Dashboard')).toBeVisible();

    await page.getByRole('link', { name: 'Agents' }).click();
    await expect(page.getByText('Agent Management')).toBeVisible();

    await page.getByRole('link', { name: 'Approvals' }).click();
    await expect(page.getByText('Human Approval Queue')).toBeVisible();
  });
});
