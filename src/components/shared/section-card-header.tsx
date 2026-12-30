/** Heading of one section of a tool's result. */
export function SectionCardHeader({ title }: { title: string }): React.ReactNode {
  return <h2 className="mb-4 font-display text-lg font-bold text-foreground md:mb-6 md:text-xl">{title}</h2>;
}
