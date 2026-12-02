import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LoginPage from '@/app/login/page';
import { StatePanel } from '@/components/ui/primitives';
import { AppProviders } from '@/providers/AppProviders';

describe('AgentSphere Frontend UI & Validation (Assessment 01)', () => {
  it('renders StatePanel loading, error, and empty states safely', () => {
    const { rerender } = render(<StatePanel loading />);
    expect(screen.getByText(/Loading data/i)).toBeInTheDocument();

    rerender(<StatePanel error="Unauthorized access" />);
    expect(screen.getByText('Unauthorized access')).toBeInTheDocument();

    rerender(<StatePanel empty emptyMessage="No agents configured." />);
    expect(screen.getByText('No agents configured.')).toBeInTheDocument();
  });

  it('validates login form inputs and shows backend error safely on invalid credentials', async () => {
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

    // Invalid empty submit triggers client-side Zod validation
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));
    await waitFor(() => {
      expect(screen.getByText(/Enter a valid email/i)).toBeInTheDocument();
    });

    // Click seeded owner quick-fill and submit to verify API error handling
    fireEvent.click(screen.getByRole('button', { name: /owner@acme/i }));
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(screen.getByText('Invalid email or password')).toBeInTheDocument();
    });

    fetchMock.mockRestore();
  });
});
