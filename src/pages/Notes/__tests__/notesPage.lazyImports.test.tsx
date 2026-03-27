import '@testing-library/jest-dom';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

describe('NotesPage lazy editor imports', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('renders the journal workspace without importing the notes editor module', async () => {
    vi.doMock('../components/Editor/MdxEditorWrapper', () => {
      throw new Error('notes editor should not be imported for journal mode');
    });

    vi.doMock('../../JournalLibrary/JournalLibraryWorkspace', () => ({
      default: () => <div data-testid="journal-workspace">journal workspace</div>,
    }));

    const { default: NotesPage } = await import('../index');

    render(<NotesPage requestedLibraryMode="journals" />);

    expect(await screen.findByTestId('journal-workspace')).toBeInTheDocument();
  });
});
