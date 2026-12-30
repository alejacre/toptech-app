/** Numbered points; the block around them carries the title. */
export function NumberedList({ items }: { items: string[] }): React.ReactNode {
  return (
    <ol className="list-decimal space-y-3 pl-6 text-foreground marker:text-muted-foreground">
      {items.map((item, i) => (
        <li key={i} className="pl-1 leading-relaxed">
          {item}
        </li>
      ))}
    </ol>
  );
}
