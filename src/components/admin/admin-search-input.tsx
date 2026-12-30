'use client';

import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface AdminSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name; the placeholder says what the box matches. */
  label: string;
  placeholder: string;
  className?: string;
}

/** The one search box of an admin list: filters as you type, no submit or refresh. */
export function AdminSearchInput({ value, onChange, label, placeholder, className }: AdminSearchInputProps) {
  return (
    <div className={cn('relative', className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        size="sm"
        variant="ghost"
        value={value}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full pl-9"
      />
    </div>
  );
}
