// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { EMAIL_REGEX } from '@/lib/constants/validation';

describe('Validation Constants', () => {
  describe('EMAIL_REGEX', () => {
    it('should match valid simple emails', () => {
      expect(EMAIL_REGEX.test('test@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user@domain.org')).toBe(true);
      expect(EMAIL_REGEX.test('name@company.co.uk')).toBe(true);
    });

    it('should match emails with plus signs', () => {
      expect(EMAIL_REGEX.test('user+tag@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('test+filter@domain.org')).toBe(true);
    });

    it('should match emails with dots in local part', () => {
      expect(EMAIL_REGEX.test('first.last@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('a.b.c@domain.org')).toBe(true);
    });

    it('should match emails with numbers', () => {
      expect(EMAIL_REGEX.test('user123@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('123@domain.org')).toBe(true);
    });

    it('should match emails with special characters in local part', () => {
      expect(EMAIL_REGEX.test('user!def@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user#tag@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user$amount@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user%percent@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user&and@example.com')).toBe(true);
      expect(EMAIL_REGEX.test("user'quote@example.com")).toBe(true);
      expect(EMAIL_REGEX.test('user*star@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user=equal@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user?question@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user^caret@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user`backtick@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user{brace@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user|pipe@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user}brace@example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user~tilde@example.com')).toBe(true);
    });

    it('should match emails with subdomains', () => {
      expect(EMAIL_REGEX.test('user@mail.example.com')).toBe(true);
      expect(EMAIL_REGEX.test('user@subdomain.domain.co.uk')).toBe(true);
    });

    it('should reject emails without @', () => {
      expect(EMAIL_REGEX.test('userexample.com')).toBe(false);
      expect(EMAIL_REGEX.test('noatsign')).toBe(false);
    });

    it('should reject emails without domain', () => {
      expect(EMAIL_REGEX.test('user@')).toBe(false);
      expect(EMAIL_REGEX.test('user@.')).toBe(false);
    });

    it('should reject emails without local part', () => {
      expect(EMAIL_REGEX.test('@example.com')).toBe(false);
    });

    it('should reject emails with spaces', () => {
      expect(EMAIL_REGEX.test('user @example.com')).toBe(false);
      expect(EMAIL_REGEX.test('user@ example.com')).toBe(false);
      expect(EMAIL_REGEX.test(' user@example.com')).toBe(false);
    });

    it('should reject emails with multiple @', () => {
      expect(EMAIL_REGEX.test('user@@example.com')).toBe(false);
      expect(EMAIL_REGEX.test('user@domain@example.com')).toBe(false);
    });

    it('should reject emails without TLD', () => {
      expect(EMAIL_REGEX.test('user@localhost')).toBe(false);
      expect(EMAIL_REGEX.test('user@domain')).toBe(false);
    });

    it('should reject empty string', () => {
      expect(EMAIL_REGEX.test('')).toBe(false);
    });

    it('should handle edge cases properly', () => {
      // Very long but valid email
      const longLocal = 'a'.repeat(64);
      expect(EMAIL_REGEX.test(`${longLocal}@example.com`)).toBe(true);

      // Domain with hyphens
      expect(EMAIL_REGEX.test('user@my-domain.com')).toBe(true);

      // Numeric domain parts
      expect(EMAIL_REGEX.test('user@123.456.com')).toBe(true);
    });
  });
});
