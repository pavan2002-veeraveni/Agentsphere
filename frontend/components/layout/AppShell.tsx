'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Bot,
  CheckSquare,
  Cpu,
  CreditCard,
  Database,
  FileCode2,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldAlert,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth, useTheme } from '@/providers/AppProviders';
import { Badge, Button } from '@/components/ui/primitives';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/agents', label: 'Agents', icon: Bot, permission: 'agents:read' },
  { href: '/prompts', label: 'Prompts', icon: FileCode2, permission: 'prompts:read' },
  { href: '/workflows', label: 'Workflows', icon: GitBranch, permission: 'workflows:read' },
  { href: '/tools', label: 'Tool Registry', icon: Wrench, permission: 'tools:read' },
  { href: '/knowledge', label: 'Knowledge Base', icon: Database, permission: 'knowledge:read' },
  { href: '/executions', label: 'Executions', icon: Activity, permission: 'executions:read' },
  { href: '/approvals', label: 'Approvals', icon: CheckSquare, permission: 'approvals:read' },
  { href: '/providers', label: 'Providers', icon: Cpu, permission: 'providers:read' },
  { href: '/billing', label: 'Usage & Billing', icon: CreditCard, permission: 'usage:read' },
  { href: '/settings', label: 'Organization', icon: Settings, permission: 'organization:read' },
  { href: '/admin', label: 'Platform Admin', icon: ShieldAlert, adminOnly: true },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, organizations, activeOrgId, roleSlug, loading, switchOrganization, logout, hasPermission } =
    useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-muted-foreground text-sm">
        Verifying AgentSphere session...
      </div>
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (item.adminOnly) return Boolean(user.isPlatformAdmin || roleSlug === 'PLATFORM_ADMIN');
    if (item.permission) return hasPermission(item.permission);
    return true;
  });

  const navContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-4">
        <div className="flex items-center justify-between px-2">
          <Link href="/dashboard" className="flex items-center gap-2 font-bold text-lg tracking-tight">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground text-sm">
              AS
            </span>
            AgentSphere
          </Link>
          <button className="lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-1">
          <label className="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Active Organization
          </label>
          <select
            value={activeOrgId || ''}
            onChange={(e) => void switchOrganization(e.target.value)}
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium"
            aria-label="Switch active organization"
          >
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name} ({org.role.replace('_', ' ')})
              </option>
            ))}
          </select>
        </div>

        <nav className="space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-border pt-4 space-y-3">
        <div className="px-2 space-y-1">
          <p className="text-xs font-semibold truncate">{user.fullName}</p>
          <p className="text-[11px] text-muted-foreground truncate">{user.email}</p>
          <Badge tone="info">{roleSlug}</Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="flex-1" onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === 'dark' ? 'Light' : 'Dark'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-background">
      <aside className="hidden lg:block w-64 shrink-0 border-r border-border bg-card">{navContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-64 bg-card border-r border-border h-full">{navContent}</aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="lg:hidden flex items-center justify-between border-b border-border bg-card px-4 py-3">
          <button onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-semibold text-sm">AgentSphere</span>
          <Button variant="ghost" size="sm" onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </header>
        <main className="flex-1 p-4 md:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">{children}</main>
      </div>
    </div>
  );
}
