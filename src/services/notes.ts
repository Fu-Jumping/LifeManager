// src/services/notes.ts

import type { NotesAPI } from '../global';

export const getNotesAPI = (): NotesAPI => {
  if (window.notesAPI) {
    return window.notesAPI;
  }
  
  // Mock for browser dev (read-only / limited)
  console.warn('Notes API not found, using mock');
  return {
    readDir: async () => ({ success: true, data: [] }),
    readFile: async () => ({ success: true, content: '' }),
    writeFile: async () => ({ success: true }),
    create: async () => ({ success: true }),
    rename: async () => ({ success: true }),
    delete: async () => ({ success: true }),
    move: async () => ({ success: true }),
    reveal: async () => ({ success: true }),
    openPath: async () => ({ success: true }),
    importMarkdown: async () => ({ success: true }),
    getRoot: async () => '',
    setRoot: async () => ({ success: true }),
    exportPDF: async () => ({ success: true }),
    search: async () => ({ success: true, results: [] }),
  };
};
