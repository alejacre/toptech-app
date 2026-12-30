/** Section of a result: flat on a phone, a card from `sm` up. */
export function ResponsiveSection({ children }: { children: React.ReactNode }): React.ReactNode {
  return <div className="sm:rounded-lg sm:border sm:border-border sm:bg-card sm:p-6 md:p-8">{children}</div>;
}
