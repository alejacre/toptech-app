// Desktop sidebar collapsed state, persisted in localStorage and shared by the
// sidebar and the layout (which offsets the main column) via a window event.
const STORAGE_KEY = 'admin-sidebar-collapsed';
const TOGGLE_EVENT = 'admin-sidebar-toggle';

export function getSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved ? JSON.parse(saved) : false;
}

export function subscribeSidebarCollapsed(callback: () => void): () => void {
  window.addEventListener('storage', callback);
  window.addEventListener(TOGGLE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(TOGGLE_EVENT, callback);
  };
}

export function setSidebarCollapsed(value: boolean): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  window.dispatchEvent(new CustomEvent(TOGGLE_EVENT, { detail: value }));
}
