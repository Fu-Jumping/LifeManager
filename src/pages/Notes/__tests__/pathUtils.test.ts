import { describe, expect, it } from 'vitest';
import {
  canMovePath,
  ensureMarkdownExtension,
  getBasename,
  getDirname,
  getParentPathForDrop,
  hasMarkdownExtension,
  isSamePath,
  joinPath,
  normalizeNoteFileName,
  rewritePathPrefix,
  validateNoteSegmentName,
} from '../utils/path';

describe('notes path utils', () => {
  it('supports Windows and Unix basename/dirname', () => {
    expect(getBasename('C:\\notes\\a.md')).toBe('a.md');
    expect(getDirname('C:\\notes\\a.md')).toBe('C:\\notes');
    expect(getBasename('/home/user/note.md')).toBe('note.md');
    expect(getDirname('/home/user/note.md')).toBe('/home/user');
  });

  it('joins child paths with the source separator', () => {
    expect(joinPath('C:\\notes', 'a.md')).toBe('C:\\notes\\a.md');
    expect(joinPath('/home/user/notes', 'a.md')).toBe('/home/user/notes/a.md');
  });

  it('normalizes markdown file names without breaking uppercase extensions', () => {
    expect(ensureMarkdownExtension('hello')).toBe('hello.md');
    expect(ensureMarkdownExtension('hello.MD')).toBe('hello.MD');
    expect(hasMarkdownExtension('hello.MD')).toBe(true);
    expect(hasMarkdownExtension('hello.txt')).toBe(false);
    expect(normalizeNoteFileName(' hello world ')).toBe('hello world.md');
    expect(normalizeNoteFileName(' hello.MD ')).toBe('hello.MD');
  });

  it('rewrites exact paths and descendants after directory changes', () => {
    expect(
      rewritePathPrefix(
        'C:\\notes\\projects\\alpha.md',
        'C:\\notes\\projects',
        'C:\\notes\\archive',
      ),
    ).toBe('C:\\notes\\archive\\alpha.md');

    expect(
      rewritePathPrefix(
        'C:\\notes\\projects',
        'C:\\notes\\projects',
        'C:\\notes\\archive',
      ),
    ).toBe('C:\\notes\\archive');

    expect(
      rewritePathPrefix(
        'C:\\notes\\other\\alpha.md',
        'C:\\notes\\projects',
        'C:\\notes\\archive',
      ),
    ).toBe('C:\\notes\\other\\alpha.md');
  });

  it('derives drop parents and rejects illegal moves', () => {
    expect(getParentPathForDrop('C:\\notes\\folder', true, false)).toBe('C:\\notes\\folder');
    expect(getParentPathForDrop('C:\\notes\\folder\\a.md', false, true)).toBe('C:\\notes\\folder');
    expect(getParentPathForDrop('C:\\notes\\a.md', false, false)).toBeNull();

    expect(canMovePath('C:\\notes\\folder', 'C:\\notes')).toBe(false);
    expect(canMovePath('C:\\notes\\folder', 'C:\\notes\\folder\\nested')).toBe(false);
    expect(canMovePath('C:\\notes\\folder\\a.md', 'C:\\notes\\archive')).toBe(true);
  });

  it('validates single-segment note and folder names against empty, slashes, dot prefixes, trailing dots/spaces, reserved device names and illegal chars', () => {
    expect(validateNoteSegmentName('')).not.toBeNull();
    expect(validateNoteSegmentName('   ')).not.toBeNull();
    expect(validateNoteSegmentName('.')).not.toBeNull();
    expect(validateNoteSegmentName('..')).not.toBeNull();
    expect(validateNoteSegmentName('.hidden')).not.toBeNull();
    expect(validateNoteSegmentName('a/b')).not.toBeNull();
    expect(validateNoteSegmentName('a\\b')).not.toBeNull();
    expect(validateNoteSegmentName('bad:name')).not.toBeNull();
    expect(validateNoteSegmentName('bad*name')).not.toBeNull();
    expect(validateNoteSegmentName('bad?name')).not.toBeNull();
    expect(validateNoteSegmentName('bad"name')).not.toBeNull();
    expect(validateNoteSegmentName('bad<name>')).not.toBeNull();
    expect(validateNoteSegmentName('bad|name')).not.toBeNull();
    expect(validateNoteSegmentName('bad\x7fname')).not.toBeNull();
    expect(validateNoteSegmentName('test.')).not.toBeNull();
    expect(validateNoteSegmentName('test ')).not.toBeNull();
    expect(validateNoteSegmentName('test. ')).not.toBeNull();
    expect(validateNoteSegmentName('CON')).not.toBeNull();
    expect(validateNoteSegmentName('con.md')).not.toBeNull();
    expect(validateNoteSegmentName('PRN')).not.toBeNull();
    expect(validateNoteSegmentName('AUX')).not.toBeNull();
    expect(validateNoteSegmentName('NUL.md')).not.toBeNull();
    expect(validateNoteSegmentName('COM1')).not.toBeNull();
    expect(validateNoteSegmentName('com9.md')).not.toBeNull();
    expect(validateNoteSegmentName('LPT1')).not.toBeNull();
    expect(validateNoteSegmentName('lpt9.md')).not.toBeNull();
    expect(validateNoteSegmentName('com0')).not.toBeNull();
    expect(validateNoteSegmentName('console')).toBeNull();
    expect(validateNoteSegmentName('合法笔记.md')).toBeNull();
    expect(validateNoteSegmentName('日常文件夹')).toBeNull();
  });

  it('handles Windows drive roots and POSIX roots cleanly across path normalization, dirname, joinPath, canMovePath, and rewritePathPrefix', () => {
    expect(isSamePath('D:\\', 'D:/')).toBe(true);
    expect(isSamePath('///', '/')).toBe(true);
    expect(getDirname('D:\\note.md')).toBe('D:\\');
    expect(getDirname('D:/note.md')).toBe('D:/');
    expect(getDirname('D:\\')).toBe('D:\\');
    expect(getDirname('/')).toBe('/');
    expect(canMovePath('D:\\note.md', 'D:\\')).toBe(false);
    expect(canMovePath('D:\\note.md', 'D:/')).toBe(false);
    expect(joinPath('D:\\', 'a.md')).toBe('D:\\a.md');
    expect(joinPath('/', 'a.md')).toBe('/a.md');
    expect(rewritePathPrefix('D:\\note.md', 'D:\\', 'E:\\arc')).toBe('E:\\arc\\note.md');
    expect(rewritePathPrefix('/note.md', '/', '/arc')).toBe('/arc/note.md');
  });
});
