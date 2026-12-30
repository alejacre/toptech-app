/**
 * Animation constants for consistent Framer Motion animations.
 * Simplified and consolidated for clarity and maintainability.
 */

import { ANIMATION } from './design-tokens';

// Core animation values
export const STAGGER_DELAY = ANIMATION.entrance.stagger;

// Basic reveal animations
export const fadeInUp = {
  initial: { opacity: 0, y: ANIMATION.entrance.y },
  animate: { opacity: 1, y: 0 },
  transition: { duration: ANIMATION.duration.normal },
};

// Stagger animations for lists
export const staggerItem = {
  initial: { opacity: 0, y: ANIMATION.entrance.y },
  animate: { opacity: 1, y: 0 },
};

/** Items past this index share its delay, so a long list never hides its tail for seconds. */
export const MAX_STAGGER_STEPS = 8;

export function getStaggerProps(
  index: number,
  delay: number = STAGGER_DELAY,
): {
  initial: { opacity: number; y: number };
  animate: { opacity: number; y: number };
  transition: { delay: number };
} {
  return {
    ...staggerItem,
    transition: { delay: Math.min(index, MAX_STAGGER_STEPS) * delay },
  };
}

// staggerItem with a fixed (non-index) delay
export function staggerItemWithDelay(delay: number) {
  return {
    ...staggerItem,
    transition: { delay },
  };
}

// Subtle list-item reveals (smaller offsets than staggerItem)
export const staggerItemSubtle = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
};

export const slideInLeftItem = {
  initial: { opacity: 0, x: -10 },
  animate: { opacity: 1, x: 0 },
};

// Simple fade for AnimatePresence content
export const fadeInOut = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
};

// Drop-down reveal for inline banners/errors
export const fadeInDown = {
  initial: { opacity: 0, y: -10 },
  animate: { opacity: 1, y: 0 },
};

// Hover effects
export const buttonHover = {
  whileHover: { scale: 1.03 },
  whileTap: { scale: 0.97 },
};

export const pillHover = {
  whileHover: { y: -2, transition: { duration: ANIMATION.duration.fast } },
  whileTap: { scale: 0.96 },
};

// Menu animations (mobile menu, dropdowns)
export const menuContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.08, delayChildren: 0.1 },
  },
  exit: { opacity: 0, transition: { duration: ANIMATION.duration.fast } },
};

export const menuItemVariants = {
  hidden: { opacity: 0, y: ANIMATION.entrance.y },
  visible: { opacity: 1, y: 0, transition: { duration: ANIMATION.duration.normal } },
};

// Step/wizard animations (onboarding, multi-step flows)
export const stepVariants = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.35 } },
  exit: { opacity: 0, y: -10, transition: { duration: ANIMATION.duration.fast } },
};

export const bubbleVariants = {
  initial: { opacity: 0, y: 8, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: ANIMATION.duration.normal } },
};

// Collapse/expand a section by animating its height (use inside AnimatePresence
// with `initial={false}` on a container with `overflow-hidden`).
export const collapsibleSection = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: 'auto' as const },
  exit: { opacity: 0, height: 0 },
};
