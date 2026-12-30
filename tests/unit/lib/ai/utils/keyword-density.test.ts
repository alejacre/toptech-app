import { describe, it, expect } from 'vitest';
import { calculateKeywordDensity } from '@/lib/ai/utils/keyword-density';

describe('calculateKeywordDensity', () => {
  describe('tokenization', () => {
    it('should lowercase and split on whitespace', () => {
      const result = calculateKeywordDensity('Hello World Test', ['hello']);
      expect(result.roleKeywords[0].count).toBe(1);
      expect(result.totalWords).toBe(3);
    });

    it('should strip punctuation', () => {
      const result = calculateKeywordDensity('Hello, world! Test.', ['hello']);
      expect(result.roleKeywords[0].count).toBe(1);
    });

    it('should filter single-char tokens', () => {
      const result = calculateKeywordDensity('I am a developer', ['developer']);
      expect(result.totalWords).toBe(2); // 'am' and 'developer' (I and a are single-char)
    });

    it('should handle unicode letters', () => {
      const result = calculateKeywordDensity('Développeur senior expérimenté', ['développeur']);
      expect(result.roleKeywords[0].count).toBe(1);
    });
  });

  describe('single-word counting', () => {
    it('should count exact matches', () => {
      const text = 'react developer using react and react native';
      const result = calculateKeywordDensity(text, ['react']);
      expect(result.roleKeywords[0].count).toBe(3);
    });

    it('should return 0 for keywords not in text', () => {
      const result = calculateKeywordDensity('hello world', ['python']);
      expect(result.roleKeywords[0].count).toBe(0);
      expect(result.roleKeywords[0].density).toBe(0);
    });
  });

  describe('multi-word counting', () => {
    it('should count multi-word keywords via sliding window', () => {
      const text = 'machine learning engineer doing machine learning research in machine learning';
      const result = calculateKeywordDensity(text, ['machine learning']);
      expect(result.roleKeywords[0].count).toBe(3);
    });

    it('should not match partial multi-word sequences', () => {
      const text = 'machine gun learning curve';
      const result = calculateKeywordDensity(text, ['machine learning']);
      expect(result.roleKeywords[0].count).toBe(0);
    });
  });

  describe('density calculation', () => {
    it('should calculate density as percentage', () => {
      // 11 words total (all > 1 char), 'react' appears 2 times → 2/11*100 = 18.18%
      const text = 'react is great for building react apps with typescript and redux';
      const result = calculateKeywordDensity(text, ['react']);
      expect(result.roleKeywords[0].density).toBe(18.18);
    });

    it('should cap overall score at 100', () => {
      // All keywords present with high density
      const text = 'react react react react react react react react react react';
      const result = calculateKeywordDensity(text, ['react']);
      expect(result.overallDensityScore).toBeGreaterThan(50);
      expect(result.overallDensityScore).toBeLessThanOrEqual(100);
    });
  });

  describe('overall score', () => {
    it('should return 0 when text is empty', () => {
      const result = calculateKeywordDensity('', ['react', 'typescript']);
      expect(result.overallDensityScore).toBe(0);
      expect(result.totalWords).toBe(0);
    });

    it('should return 0 when keywords array is empty', () => {
      const result = calculateKeywordDensity('hello world foo bar', []);
      expect(result.overallDensityScore).toBe(0);
    });

    it('should give higher score when more keywords are found', () => {
      const text = 'react typescript nodejs developer building apps';
      const resultFew = calculateKeywordDensity(text, ['react', 'python', 'java', 'rust']);
      const resultAll = calculateKeywordDensity(text, ['react', 'typescript', 'nodejs', 'developer']);
      expect(resultAll.overallDensityScore).toBeGreaterThan(resultFew.overallDensityScore);
    });

    it('should incorporate density score (cap at 5%)', () => {
      // 20 total words, keyword appears 1 time = 5% density → max density contribution
      const words = Array(19).fill('filler').join(' ') + ' react';
      const result = calculateKeywordDensity(words, ['react']);
      expect(result.overallDensityScore).toBeGreaterThan(0);
    });
  });

  describe('edge cases', () => {
    it('should handle whitespace-only text', () => {
      const result = calculateKeywordDensity('   \n\t  ', ['react']);
      expect(result.totalWords).toBe(0);
      expect(result.overallDensityScore).toBe(0);
    });

    it('keeps + and # so C++ and C# are their own keywords', () => {
      const result = calculateKeywordDensity('c++ is great and C# too, c++ again', ['C++', 'c#', 'C']);
      expect(result.roleKeywords.map((k) => k.count)).toEqual([2, 1, 0]);
    });

    it('counts possessives and Italian elisions for the bare word', () => {
      const text = "Google's ads team, nell'azienda e dell'azienda, l'équipe Kubernetes' cluster";
      const result = calculateKeywordDensity(text, ['Google', 'azienda', 'équipe', 'Kubernetes']);
      expect(result.roleKeywords.map((k) => k.count)).toEqual([1, 2, 1, 1]);
    });

    it('counts one-letter keywords without matching stray letters', () => {
      const text = "Analista de datos con R y C. R&D, #R, l'équipe, c'est C++ et F#.";
      const result = calculateKeywordDensity(text, ['R', 'C', 'R&D', 'équipe', 'F#']);
      expect(result.roleKeywords.map((k) => k.count)).toEqual([2, 1, 1, 1, 1]);
    });

    it('should handle duplicate keywords in list', () => {
      const result = calculateKeywordDensity('react developer', ['react', 'react']);
      expect(result.roleKeywords).toHaveLength(2);
      expect(result.roleKeywords[0].count).toBe(1);
      expect(result.roleKeywords[1].count).toBe(1);
    });
  });
});
