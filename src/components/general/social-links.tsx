import { Linkedin, Instagram } from 'lucide-react';
import { cn } from '@/lib/utils';

const socialLinks = [
  {
    href: 'https://www.linkedin.com/',
    icon: Linkedin,
    label: 'LinkedIn',
  },
  {
    href: 'https://www.instagram.com/toptech.es/',
    icon: Instagram,
    label: 'Instagram',
  },
];

interface SocialLinksProps {
  className?: string;
}

export function SocialLinks({ className }: SocialLinksProps) {
  return (
    <div className={cn('flex items-center gap-1', className)}>
      {socialLinks.map(({ href, icon: Icon, label }) => (
        <a
          key={label}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-accent-link transition-colors"
          aria-label={label}
        >
          <Icon className="size-5" />
        </a>
      ))}
    </div>
  );
}
