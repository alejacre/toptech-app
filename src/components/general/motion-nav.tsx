'use client';

import type React from 'react';
import { m } from 'framer-motion';

interface MotionNavProps {
  children: React.ReactNode;
}

export default function MotionNav({ children }: MotionNavProps) {
  return (
    // Pulled over the body's top inset; the solid band under the status bar keeps
    // page content from scrolling behind the clock (zero on screens without one).
    <m.header
      className="sticky top-0 -mt-[env(safe-area-inset-top)] w-full z-50 select-none bg-transparent"
      initial={false}
    >
      <div className="h-[env(safe-area-inset-top)] bg-background" aria-hidden="true" />
      <div className="h-4" />
      <div className="mx-auto w-[95%] max-w-7xl">
        <m.div
          className="w-full rounded-lg transition-[background-color,border-color,box-shadow] duration-300 bg-background shadow-sm px-4 md:px-6 border border-border"
          layout
        >
          {children}
        </m.div>
      </div>
    </m.header>
  );
}
