'use client';

import { createContext, use, useState, type ReactNode } from 'react';

interface MobileMenuContextValue {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
}

const MobileMenuContext = createContext<MobileMenuContextValue | null>(null);

export function MobileMenuProvider({ children }: { children: ReactNode }): React.ReactNode {
  const [isOpen, setIsOpen] = useState(false);
  return <MobileMenuContext.Provider value={{ isOpen, setIsOpen }}>{children}</MobileMenuContext.Provider>;
}

export function useMobileMenu(): MobileMenuContextValue {
  const context = use(MobileMenuContext);
  if (!context) {
    throw new Error('useMobileMenu must be used within a MobileMenuProvider');
  }
  return context;
}
