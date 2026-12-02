'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { apiRequest } from '@/services/api-client';
import { setStoredTokens, useAuth } from '@/providers/AppProviders';
import { Button, Card, Input } from '@/components/ui/primitives';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const { refreshMe } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (values: LoginForm) => {
    setError(null);
    try {
      const data = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        activeOrganization: { id: string };
      }>('/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify(values),
      });
      setStoredTokens(data.accessToken, data.refreshToken, data.activeOrganization.id);
      await refreshMe();
      router.replace('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <Card className="w-full max-w-md p-6 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">Sign in to AgentSphere</h1>
          <p className="text-sm text-muted-foreground">
            Multi-tenant AI agent, knowledge, and workflow automation
          </p>
        </div>

        {error && (
          <div className="rounded-md bg-destructive/15 p-3 text-xs text-destructive">{error}</div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-medium">Work Email</label>
            <Input type="email" placeholder="owner@acme.ai" {...register('email')} />
            {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Password</label>
            <Input type="password" placeholder="••••••••" {...register('password')} />
            {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
          </div>
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>

        <div className="rounded-lg border border-border p-3 space-y-2 bg-muted/40">
          <p className="text-[11px] font-semibold uppercase text-muted-foreground">
            Seeded Demo Accounts (Password: Password123!)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {['owner@acme.ai', 'builder@acme.ai', 'operator@acme.ai', 'auditor@acme.ai', 'owner@globex.io'].map(
              (email) => (
                <Button
                  key={email}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setValue('email', email);
                    setValue('password', 'Password123!');
                  }}
                >
                  {email.split('@')[0]}@{email.split('@')[1].split('.')[0]}
                </Button>
              )
            )}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <Link href="/register" className="hover:underline text-primary">
            Create organization account
          </Link>
          <Link href="/forgot-password" className="hover:underline">
            Forgot password?
          </Link>
        </div>
      </Card>
    </div>
  );
}
