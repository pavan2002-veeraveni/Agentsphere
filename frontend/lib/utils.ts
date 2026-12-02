import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(val: number): string {
  return `$${val.toFixed(4)}`;
}

export function formatNumber(val: number): string {
  return new Intl.NumberFormat().format(val);
}
