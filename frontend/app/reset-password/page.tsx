'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiRequest } from '@/services/api-client';
import { Button, Card, Input } from '@/components/ui/primitives';

export default function ResetPasswordPage() {
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/auth/reset-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ token, newPassword }),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <Card className="w-full max-w-md p-6 space-y-4">
        <h1 className="text-xl font-bold">Set a new password</h1>
        {error && <div className="rounded bg-destructive/15 p-2 text-xs text-destructive">{error}</div>}
        {done ? (
          <div className="space-y-3">
            <div className="rounded bg-emerald-500/15 p-3 text-xs text-emerald-500">
              Password updated successfully. All old sessions were revoked.
            </div>
            <Link href="/login">
              <Button className="w-full">Go to login</Button>
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <Input required value={token} onChange={(e) => setToken(e.target.value)} placeholder="Reset token" />
            <Input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 8 chars)"
            />
            <Button type="submit" className="w-full">
              Reset password
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
