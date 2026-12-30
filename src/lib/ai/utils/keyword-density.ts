/**
 * Server-side keyword density calculator for LinkedIn profile text.
 * Computes real density metrics instead of relying on LLM estimates.
 */

export interface KeywordDensityResult {
  roleKeywords: Array<{ keyword: string; count: number; density: number }>;
  totalWords: number;
  overallDensityScore: number;
}

/**
 * Tokenize text into lowercase words, stripping punctuation but keeping what
 * makes a technology name: `c++`, `c#`, `f#`, `r&d`. Hashtags lose their `#`,
 * French/Italian elisions their article (`l'équipe` -> `équipe`,
 * `dell'azienda` -> `azienda`) and English possessives their `'s`
 * (`Google's` -> `google`), so keywords match and no stray letter is left to
 * match a one-letter keyword (C, R).
 * One-letter tokens stay so those keywords can match.
 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s+#&'’-]/gu, ' ')
    .split(/\s+/)
    .map((token) =>
      token
        .replace(/^[-+#&'’]+/u, '')
        .replace(/[-&'’]+$/u, '')
        .replace(/^\p{L}{1,5}['’](?=\p{L}{2})/u, '')
        .replace(/['’]s$/u, ''),
    )
    .filter((token) => token.length > 0);
}

/** Words that count toward density: one-letter tokens ("a", "y", "I") are not words of the profile. */
function isCountedWord(token: string): boolean {
  return token.length > 1;
}

/**
 * Count occurrences of a keyword (may be multi-word) in a token array.
 * Case-insensitive. For multi-word keywords, checks consecutive tokens.
 */
function countKeyword(tokens: string[], keyword: string): number {
  const keyTokens = tokenize(keyword);
  if (keyTokens.length === 0) return 0;

  // Single-word keyword: simple filter
  if (keyTokens.length === 1) {
    return tokens.filter((t) => t === keyTokens[0]).length;
  }

  // Multi-word keyword: sliding window
  let count = 0;
  for (let i = 0; i <= tokens.length - keyTokens.length; i++) {
    const isMatch = keyTokens.every((keyToken, j) => tokens[i + j] === keyToken);
    if (isMatch) count++;
  }
  return count;
}

/**
 * Calculate keyword density for a list of keywords in a given text.
 *
 * @param text - The full profile text to analyze
 * @param keywords - Keywords to measure density for
 * @returns Density results with per-keyword counts and an overall score 0-100
 */
export function calculateKeywordDensity(text: string, keywords: string[]): KeywordDensityResult {
  const tokens = tokenize(text);
  const totalWords = tokens.filter(isCountedWord).length;

  if (totalWords === 0 || keywords.length === 0) {
    return {
      roleKeywords: keywords.map((keyword) => ({ keyword, count: 0, density: 0 })),
      totalWords,
      overallDensityScore: 0,
    };
  }

  const roleKeywords = keywords.map((keyword) => {
    const count = countKeyword(tokens, keyword);
    const density = parseFloat(((count / totalWords) * 100).toFixed(2));
    return { keyword, count, density };
  });

  // Calculate overall score (0-100) based on coverage and density
  const foundKeywords = roleKeywords.filter((k) => k.count > 0);
  const coverageScore = (foundKeywords.length / keywords.length) * 50;

  const totalDensity = roleKeywords.reduce((sum, k) => sum + k.density, 0);
  const avgDensity = totalDensity / keywords.length;
  const densityScore = Math.min(avgDensity / 5, 1) * 50; // Cap at 5% density

  const overallDensityScore = Math.round(coverageScore + densityScore);

  return { roleKeywords, totalWords, overallDensityScore };
}
