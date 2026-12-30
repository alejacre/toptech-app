import { foldText } from '@/lib/utils/fold-text';

/**
 * Key skills the user actually named during onboarding.
 *
 * The profile's `keySkills` reach CV Roast's gate as user-confirmed facts, so a
 * skill the model guessed from a role ("Data Analyst" → "SQL") would let a later
 * rewrite claim it as grounded. The prompt forbids guesses; this drops any that
 * slip through before the profile is saved. A skill counts as named when one of
 * its words (three letters or more, or a short token such as "C#" or "R") shows
 * up in the user's answers, accents and case ignored.
 */
function tokens(text: string): string[] {
  return foldText(text)
    .split(/[^\p{L}\p{N}+#.]+/u)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
}

export function keepStatedSkills(skills: unknown, answers: ReadonlyArray<{ response: string }>): string[] {
  if (!Array.isArray(skills)) return [];
  const said = new Set(answers.flatMap((answer) => tokens(answer.response)));
  return skills.filter((skill): skill is string => {
    if (typeof skill !== 'string' || !skill.trim()) return false;
    const words = tokens(skill);
    const meaningful = words.filter((word) => word.length >= 3 || /[+#]/.test(word));
    const candidates = meaningful.length > 0 ? meaningful : words;
    return candidates.some((word) => said.has(word));
  });
}
