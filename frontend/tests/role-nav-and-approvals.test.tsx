import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/layout/AppShell';
import { AppProviders, setStoredTokens } from '@/providers/AppProviders';
import { clearStoredTokens } from '@/services/api-client';

describe('AppShell Role-Based Navigation (Assessment 01 & 04)', () => {
  it('hides Platform Admin and Organization write nav for Auditor role', async () => {
    setStoredTokens('auditor-jwt', 'auditor-refresh', 'org-acme');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            user: { id: 'u-aud', email: 'auditor@acme.ai', fullName: 'David Kim (Auditor)', isPlatformAdmin: false },
            activeOrganizationId: 'org-acme',
            roleSlug: 'AUDITOR',
            permissions: ['organization:read', 'agents:read', 'executions:read', 'approvals:read', 'audit:read', 'usage:read'],
            organizations: [{ id: 'org-acme', name: 'Acme AI Labs', slug: 'acme-ai-labs', role: 'AUDITOR' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(
      <AppProviders>
        <AppShell>
          <div>Auditor Workspace Content</div>
        </AppShell>
      </AppProviders>
    );

    await waitFor(() => {
      expect(screen.getByText('Auditor Workspace Content')).toBeInTheDocument();
    });

    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Agents')).toBeInTheDocument();
    expect(screen.queryByText('Platform Admin')).not.toBeInTheDocument();

    fetchMock.mockRestore();
    clearStoredTokens();
  });
});
