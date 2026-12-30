/** Reminds the user which tracked application a tool run is linked to. */
export function JobAppBanner({ company, role }: { company: string; role: string }): React.ReactNode {
  return (
    <p className="flex flex-wrap gap-x-3 rounded-lg border border-border bg-card px-4 py-2.5 text-sm">
      <span className="font-bold text-foreground">{role}</span>
      <span className="text-muted-foreground">{company}</span>
    </p>
  );
}
