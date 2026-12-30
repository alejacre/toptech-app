interface ResultsHeaderProps {
  title: string;
  subtitle?: string;
}

/** Page title of a tool's result (the tool page hides its own header while a result shows). */
export function ResultsHeader({ title, subtitle }: ResultsHeaderProps): React.ReactElement {
  return (
    <div className="mb-4 md:mb-6">
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
    </div>
  );
}
