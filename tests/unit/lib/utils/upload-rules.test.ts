// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  acceptAttribute,
  checkFile,
  CV_FILE_RULE,
  DOCX_MIME,
  fileFormat,
  LINKEDIN_SCREENSHOT_RULE,
  MATERIAL_FILE_RULE,
  maxMb,
  PROFILE_IMAGE_FILE_RULE,
} from '@/lib/utils/upload-rules';
import { CV_SOURCE_RULE, PROFILE_IMAGE_RULE } from '../../../../convex/lib/uploadGuards';

const MB = 1024 * 1024;
const file = (name: string, type: string, size = 1024) => ({ name, type, size });

describe('fileFormat', () => {
  it('tells PDF from DOCX by extension, else by MIME type, so a download named "cv" still parses', () => {
    expect(fileFormat(file('CV.PDF', 'application/octet-stream'), CV_FILE_RULE)).toBe('pdf');
    expect(fileFormat(file('cv', DOCX_MIME), CV_FILE_RULE)).toBe('docx');
    expect(fileFormat(file('cv', 'application/pdf; charset=binary'), CV_FILE_RULE)).toBe('pdf');
    expect(fileFormat(file('notes.markdown', 'text/plain'), MATERIAL_FILE_RULE)).toBe('md');
    expect(fileFormat(file('cv.txt', 'text/plain'), CV_FILE_RULE)).toBeUndefined();
  });

  it('never matches a key inherited from Object.prototype', () => {
    expect(fileFormat(file('cv.constructor', ''), CV_FILE_RULE)).toBeUndefined();
    expect(fileFormat(file('cv', 'toString'), CV_FILE_RULE)).toBeUndefined();
  });

  it('judges images by MIME type alone: a made-up name proves nothing', () => {
    expect(fileFormat(file('shot.png', ''), LINKEDIN_SCREENSHOT_RULE)).toBeUndefined();
    expect(fileFormat(file('image', 'image/png'), LINKEDIN_SCREENSHOT_RULE)).toBe('image/png');
  });
});

describe('checkFile', () => {
  it('passes a file up to the rule size and refuses one byte more', () => {
    expect(checkFile(file('cv.pdf', 'application/pdf', 5 * MB), CV_FILE_RULE)).toEqual({ valid: true, format: 'pdf' });
    expect(checkFile(file('cv.pdf', 'application/pdf', 5 * MB + 1), CV_FILE_RULE)).toEqual({
      valid: false,
      reason: 'size',
    });
    expect(checkFile(file('foto.png', 'image/png'), MATERIAL_FILE_RULE)).toEqual({ valid: false, reason: 'type' });
  });

  it('gives the input accept list and the hint size from the same rule', () => {
    expect(acceptAttribute(CV_FILE_RULE)).toBe(`.pdf,.docx,application/pdf,${DOCX_MIME}`);
    expect(maxMb(CV_FILE_RULE)).toBe(5);
    expect(maxMb(LINKEDIN_SCREENSHOT_RULE)).toBe(4);
  });
});

describe('the server guard reads the same rules', () => {
  it('accepts on upload what the browser accepts, and the same sizes', () => {
    for (const type of Object.keys(PROFILE_IMAGE_FILE_RULE.mimeTypes)) {
      expect(PROFILE_IMAGE_RULE.allowsType(type)).toBe(true);
    }
    expect(PROFILE_IMAGE_RULE.allowsType('image/avif')).toBe(true);
    expect(PROFILE_IMAGE_RULE.allowsType('image/svg+xml')).toBe(false);
    expect(PROFILE_IMAGE_RULE.maxBytes).toBe(PROFILE_IMAGE_FILE_RULE.maxBytes);
    for (const type of Object.keys(CV_FILE_RULE.mimeTypes)) expect(CV_SOURCE_RULE.allowsType(type)).toBe(true);
    expect(CV_SOURCE_RULE.maxBytes).toBe(CV_FILE_RULE.maxBytes);
  });
});
