import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LoginPage from '@/app/login/page';
import { StatePanel } from '@/components/ui/primitives';
import { AppProviders } from '@/providers/AppProviders';
import { apiRequestWithMeta, clearStoredTokens, setStoredTokens } from '@/services/api-client';

describe('AgentSphere Frontend UI, Validation & API Client', () => {
  it('renders StatePanel loading, error, and empty states safely', () => {
    const { rerender } = render(<StatePanel loading />);
    expect(screen.getByText(/Loading data/i)).toBeInTheDocument();

    rerender(<StatePanel error="Unauthorized access" />);
    expect(screen.getByText('Unauthorized access')).toBeInTheDocument();

    rerender(<StatePanel empty emptyMessage="No agents configured." />);
    expect(screen.getByText('No agents configured.')).toBeInTheDocument();
  });

  it('validates login form inputs and shows backend error safely on invalid credentials', async () => {
    clearStoredTokens();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          data: null,
          error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(
      <AppProviders>
        <LoginPage />
      </AppProviders>
    );

    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));
    await waitFor(() => {
      expect(screen.getByText(/Enter a valid email/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /owner@acme/i }));
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(screen.getByText('Invalid email or password')).toBeInTheDocument();
    });

    fetchMock.mockRestore();
  });

  it('deduplicates concurrent 401 refresh calls and preserves pagination metadata', async () => {
    setStoredTokens('expired-access', 'valid-refresh', 'org-1');
    let refreshCount = 0;

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        return new Response(
          JSON.stringify({
            success: true,
            data: { accessToken: 'fresh-access', refreshToken: 'fresh-refresh' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const auth = new Headers(init?.headers).get('Authorization');
      if (auth === 'Bearer expired-access') {
        return new Response(
          JSON.stringify({ success: false, data: null, error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: [{ id: 'a1' }],
          meta: { page: 1, limit: 10, total: 25 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const [r1, r2, r3] = await Promise.all([
      apiRequestWithMeta<Array<{ id: string }>>('/agents?page=1&limit=10'),
      apiRequestWithMeta<Array<{ id: string }>>('/executions?page=1&limit=10'),
      apiRequestWithMeta<Array<{ id: string }>>('/audit?page=1&limit=10'),
    ]);

    expect(refreshCount).toBe(1);
    expect(r1.meta?.total).toBe(25);
    expect(r2.data[0].id).toBe('a1');
    expect(r3.meta?.page).toBe(1);

    fetchMock.mockRestore();
    clearStoredTokens();
  });
});
