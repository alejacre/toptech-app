interface OAuthDividerProps {
  text: string;
}

export function OAuthDivider({ text }: OAuthDividerProps): React.ReactNode {
  return (
    <div className="relative my-4">
      <div className="absolute inset-0 flex items-center">
        <span className="w-full border-t" />
      </div>
      <div className="relative flex justify-center text-xs">
        <span className="bg-card px-2 text-muted-foreground">{text}</span>
      </div>
    </div>
  );
}
