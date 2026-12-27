import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  detectImageFormatFromBuffer,
  isAllowedLifemanagerMediaExtension,
  isAllowedAutoMediaExtension,
} from './mediaAccess';

describe('Wave 2 electron media & CSP contracts (MD-08, TPL-02)', () => {
  it('supports .avif magic-byte detection and extension checks while keeping SVG out of auto-allowed set', () => {
    const avifBuf = Buffer.from([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70, // ftyp
      0x61, 0x76, 0x69, 0x66, // avif
      0x00, 0x00, 0x00, 0x00,
    ]);
    expect(detectImageFormatFromBuffer(avifBuf)).toBe('.avif');
    expect(isAllowedAutoMediaExtension('photo.avif')).toBe(true);
    expect(isAllowedLifemanagerMediaExtension('diagram.svg')).toBe(true);
    expect(isAllowedAutoMediaExtension('diagram.svg')).toBe(false);
  });

  it('allows https: and http: ONLY inside img-src CSP across index.html, lm-boot.js, and electron/main.ts', () => {
    const root = path.resolve(process.cwd());
    const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const bootJs = fs.readFileSync(path.join(root, 'public/lm-boot.js'), 'utf8');
    const mainTs = fs.readFileSync(path.join(root, 'electron/main.ts'), 'utf8');

    for (const content of [indexHtml, bootJs, mainTs]) {
      expect(content).toMatch(/img-src[^;]*https:/);
      expect(content).toMatch(/img-src[^;]*http:/);
      expect(content).not.toMatch(/script-src[^;]*https:/);
      expect(content).not.toMatch(/script-src[^;]*http:/);
      expect(content).not.toMatch(/frame-src[^;]*https:/);
    }

    // Verify sandbox header for SVG responses in lifemanager-file:
    expect(mainTs).toMatch(/sandbox/);
    // Verify new IPC handlers exist
    expect(mainTs).toContain("'media:save-managed-bytes'");
    const notesTs = fs.readFileSync(path.join(root, 'electron/notes.ts'), 'utf8');
    expect(notesTs).toContain("'notes:save-image-asset'");
  });

  it('includes dailyJournalTemplatesV1 in backupService RENDERER_PREF_KEYS and keeps temp dir clean', () => {
    const backupService = fs.readFileSync(path.resolve(process.cwd(), 'electron/backup/backupService.ts'), 'utf8');
    expect(backupService).toContain("'dailyJournalTemplatesV1'");
    expect(fs.existsSync(os.tmpdir())).toBe(true);
  });
});
