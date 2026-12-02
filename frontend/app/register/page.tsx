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

const registerSchema = z.object({
  fullName: z.string().min(2, 'Full name required'),
  organizationName: z.string().min(2, 'Organization name required'),
  email: z.string().email(),
  password: z.string().min(8, 'Minimum 8 characters'),
});

type RegisterForm = z.infer<typeof registerSchema>;

export default function RegisterPage() {
  const router = useRouter();
  const { refreshMe } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm>({ resolver: zodResolver(registerSchema) });

  const onSubmit = async (values: RegisterForm) => {
    setError(null);
    try {
      const data = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        organization: { id: string };
      }>('/auth/register', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify(values),
      });
      setStoredTokens(data.accessToken, data.refreshToken, data.organization.id);
      await refreshMe();
      router.replace('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <Card className="w-full max-w-md p-6 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Create AgentSphere Workspace</h1>
          <p className="text-sm text-muted-foreground">Provision an isolated multi-tenant organization</p>
        </div>
        {error && <div className="rounded-md bg-destructive/15 p-3 text-xs text-destructive">{error}</div>}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
          <div>
            <label className="text-xs font-medium">Full Name</label>
            <Input {...register('fullName')} placeholder="Ada Lovelace" />
            {errors.fullName && <p className="text-xs text-destructive">{errors.fullName.message}</p>}
          </div>
          <div>
            <label className="text-xs font-medium">Organization Name</label>
            <Input {...register('organizationName')} placeholder="Analytical Engines Inc" />
            {errors.organizationName && (
              <p className="text-xs text-destructive">{errors.organizationName.message}</p>
            )}
          </div>
          <div>
            <label className="text-xs font-medium">Work Email</label>
            <Input type="email" {...register('email')} placeholder="ada@analytical.io" />
            {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
          </div>
          <div>
            <label className="text-xs font-medium">Password</label>
            <Input type="password" {...register('password')} placeholder="Min 8 chars" />
            {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
          </div>
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Creating workspace...' : 'Create workspace'}
          </Button>
        </form>
        <p className="text-xs text-center text-muted-foreground">
          Already have an account?{' '}
          <Link href="/login" className="text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}
