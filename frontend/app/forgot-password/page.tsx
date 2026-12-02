'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiRequest } from '@/services/api-client';
import { Button, Card, Input } from '@/components/ui/primitives';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const data = await apiRequest<{ sent: boolean; resetToken?: string }>('/auth/forgot-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ email }),
      });
      setResult(
        data.resetToken
          ? `Reset token issued (dev preview): ${data.resetToken}`
          : 'If that account exists, a password reset link was sent.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <Card className="w-full max-w-md p-6 space-y-4">
        <h1 className="text-xl font-bold">Reset your password</h1>
        {error && <div className="rounded bg-destructive/15 p-2 text-xs text-destructive">{error}</div>}
        {result && <div className="rounded bg-emerald-500/15 p-2 text-xs text-emerald-500 break-all">{result}</div>}
        <form onSubmit={submit} className="space-y-3">
          <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@acme.ai" />
          <Button type="submit" className="w-full">
            Request reset token
          </Button>
        </form>
        <div className="flex justify-between text-xs text-muted-foreground">
          <Link href="/reset-password" className="text-primary hover:underline">
            Have a reset token?
          </Link>
          <Link href="/login" className="hover:underline">
            Back to login
          </Link>
        </div>
      </Card>
    </div>
  );
}
