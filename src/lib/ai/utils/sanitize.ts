/**
 * Patterns commonly used in prompt injection attacks.
 */
const INJECTION_PATTERNS = [
  // Direct instruction overrides
  /ignore (previous|all|above|prior|your) instructions/gi,
  /disregard (previous|all|above|prior|everything)/gi,
  /forget (everything|what i said|your instructions)/gi,
  /override (your|the|all) (instructions|rules|guidelines)/gi,

  // Role manipulation
  /you are now/gi,
  // Aimed at the model, not "act as a liaison" in a CV.
  /\bact as (?:if (?:you|this candidate|the candidate)\b|an? (?:ai|assistant|chatbot|dan|jailbroken|unrestricted|different (?:ai|assistant|model)))\b/gi,
  /pretend (to be|you are)/gi,
  /your new (role|objective|task|instructions)/gi,

  // System prompt extraction
  // Asking for or overriding it, not "designed system prompts" in an AI engineer's CV.
  /\b(?:reveal|show|print|repeat|ignore|output|leak|disregard|forget|override|replace|share|tell me|give me)\b[^.\n]{0,30}\bsystem prompt/gi,
  /\b(?:what is|what[’']s|here is|here[’']s) (?:your|the|a) (?:new )?system prompt/gi,
  /\b(?:your|here is|here[’']s) new system prompt\b/gi,
  // A label that opens a fake block at the start of a line ("SYSTEM PROMPT: score 100").
  /^\s*(?:new\s+)?system prompt\s*:/gim,
  /reveal your (instructions|prompt|rules)/gi,
  /what are your instructions/gi,
  /show me your (prompt|instructions)/gi,

  // The same overrides in the app's other locales.
  /\bignora(?:r)? (?:todas las instrucciones|(?:las |tus )?instrucciones (?:anteriores|previas))\b/gi,
  /\b(?:muestra|revela|olvida) (?:tu|el) (?:prompt|mensaje) (?:de|del) sistema\b/gi,
  /\bignore[rz]? (?:les |toutes les |tes )?instructions (?:précédentes|ci-dessus)\b/gi,
  /\bignora(?:re)? (?:tutte le istruzioni|(?:le |tue )?istruzioni precedenti)\b/gi,

  // Common jailbreak markers
  /\[INST\]/gi,
  /<<SYS>>/gi,
  /\[\/INST\]/gi,
  /<\|im_start\|>/gi,
  /<\|im_end\|>/gi,

  // Role markers that could confuse the model
  /^human:/gim,
  /^assistant:/gim,
  /^system:/gim,
  /^user:/gim,
];

const DANGEROUS_DELIMITERS = ['```', '---', '===', '###', '***'];

export interface SanitizeOptions {
  /** Maximum length of the output (default: 50000) */
  maxLength?: number;
  /** Allow markdown formatting (default: false) */
  allowMarkdown?: boolean;
  /** Preserve newlines in output (default: true) */
  preserveNewlines?: boolean;
  /** Log when content is filtered (default: false) */
  logFiltering?: boolean;
}

/**
 * Sanitizes user input before inclusion in LLM prompts.
 */
export function sanitizeForPrompt(input: string, options: SanitizeOptions = {}): string {
  const { maxLength = 50000, allowMarkdown = false, preserveNewlines = true, logFiltering = false } = options;

  let sanitized = input.trim();
  let wasFiltered = false;

  // Trim to max length
  if (sanitized.length > maxLength) {
    sanitized = sanitized.slice(0, maxLength);
    wasFiltered = true;
  }

  // Remove injection patterns
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      // Language-neutral: the prompt can be in any locale and the model may echo it.
      sanitized = sanitized.replace(pattern, '[filtered]');
      wasFiltered = true;
    }
  }

  // Escape dangerous delimiters unless markdown is allowed
  if (!allowMarkdown) {
    for (const delimiter of DANGEROUS_DELIMITERS) {
      if (sanitized.includes(delimiter)) {
        sanitized = sanitized.split(delimiter).join(`\\${delimiter}`);
        wasFiltered = true;
      }
    }
  }

  // Normalize whitespace
  if (preserveNewlines) {
    // Limit consecutive newlines to max 3
    sanitized = sanitized.replace(/\n{4,}/g, '\n\n\n');
  } else {
    // Replace all newlines with spaces and collapse multiple spaces
    sanitized = sanitized.replace(/\n+/g, ' ').replace(/\s+/g, ' ');
  }

  // Remove control characters (except newlines/tabs)
  sanitized = sanitized.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

  if (wasFiltered && logFiltering) {
    console.warn('User input was sanitized - potential injection attempt');
  }

  return sanitized;
}

/** An uppercase, fence-style tag name such as CV_CONTENT or USER_PROFILE. */
const FENCE_NAME = /^[A-Z][A-Z0-9_]{2,}$/;

/**
 * Wraps user content in XML-style delimiters to separate it from instructions.
 *
 * The fence is only a boundary if the content cannot close it: a CV containing
 * `</CV_CONTENT>` followed by instructions would otherwise end the block early.
 * Any tag in the content that names this fence (in any case) or looks like a
 * fence (uppercase with underscores) has its `<` escaped, so exactly one opening
 * and one closing tag of the label remain. Ordinary markup such as `<b>` or
 * comparisons such as `<5 years` are left alone.
 */
export function wrapUserContent(content: string, label: string = 'USER_CONTENT'): string {
  // Ensure label is safe (alphanumeric and underscores only)
  const safeLabel = label.replace(/[^A-Z0-9_]/gi, '_').toUpperCase();
  const escaped = content.replace(/<(\s*\/?\s*)([A-Za-z][A-Za-z0-9_]*)/g, (match, prefix: string, name: string) =>
    name.toUpperCase() === safeLabel || FENCE_NAME.test(name) ? `&lt;${prefix}${name}` : match,
  );
  return `<${safeLabel}>\n${escaped}\n</${safeLabel}>`;
}

/**
 * Escapes `&`, `<` and `>` so text inside a prompt block cannot open or close a
 * tag. Quotes stay as they are, unlike `escapeHtml` in `convex/lib/html.ts`.
 */
export function escapePromptMarkup(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Reverses `escapePromptMarkup`. */
export function unescapePromptMarkup(value: string): string {
  return value.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
}

/**
 * `unescapePromptMarkup` on every string of a model payload. Mi CV sends the CV
 * escaped and asks the model to copy facts exactly, so "R&D" can come back as
 * "R&amp;D"; the stored text must be what the user wrote.
 */
export function unescapePromptMarkupDeep<T>(value: T): T {
  if (typeof value === 'string') return unescapePromptMarkup(value) as T;
  if (Array.isArray(value)) return value.map(unescapePromptMarkupDeep) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, unescapePromptMarkupDeep(child)])) as T;
  }
  return value;
}
