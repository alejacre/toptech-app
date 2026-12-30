/** Title that opens every mock interview result section, with an optional score or button at its right. */
export function ResultSectionHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-display text-lg font-bold text-foreground md:text-xl">{title}</h2>
      {children}
    </header>
  );
}

/** "12 / 25" score shown in a section header. */
export function ScoreOutOf({ score, maxScore }: { score: number; maxScore: number }) {
  return (
    <div className="text-right">
      <span className="text-2xl font-bold text-foreground">{score}</span>
      <span className="text-muted-foreground"> / {maxScore}</span>
    </div>
  );
}

/** Titled list of improvement points. */
export function FeedbackList({ title, points }: { title: string; points: string[] }) {
  if (points.length === 0) return null;
  return (
    <div>
      <h3 className="mb-2 font-bold text-foreground">{title}</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-foreground marker:text-muted-foreground">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </div>
  );
}
