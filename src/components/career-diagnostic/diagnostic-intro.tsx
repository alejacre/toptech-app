import type { ReactNode } from 'react';
import Image from 'next/image';
import type { DiagnosticCopy } from '@/lib/career-diagnostic/copy';

interface DiagnosticIntroProps {
  copy: DiagnosticCopy;
  title: string;
  body: string;
  /** How the visitor starts: the first question (short form) or a button (long form). */
  children: ReactNode;
  /** Without it, one column and Laura's credential as a line of text under the start. */
  photo?: boolean;
}

/** Diagnostic landing screen: title, pitch and Laura's signature, with or without her photo. */
export function DiagnosticIntro({ copy, title, body, children, photo = true }: DiagnosticIntroProps) {
  const pitch = (
    <>
      <h1 className="font-display font-extrabold text-5xl leading-none tracking-tight text-foreground text-balance md:text-7xl">
        {title}
      </h1>
      <p className="mt-5 text-lg text-muted-foreground md:text-xl">{body}</p>
      {children}
    </>
  );

  if (!photo) {
    return (
      <div className="mx-auto w-full max-w-3xl">
        {pitch}
        <p className="mt-6 text-sm text-muted-foreground">{copy.intro.signature}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-5xl items-center gap-10 md:grid-cols-[1fr_0.8fr] md:gap-14">
      <div>{pitch}</div>
      <figure className="order-first md:order-none">
        <Image
          src="/images/laura-lifestyle.webp"
          alt={copy.intro.photoAlt}
          width={800}
          height={1000}
          priority
          className="aspect-[2/1] w-full rounded-lg object-cover object-[50%_38%] md:aspect-[4/5]"
        />
        <figcaption className="mt-3 text-sm text-muted-foreground">{copy.intro.signature}</figcaption>
      </figure>
    </div>
  );
}
