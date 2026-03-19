import React from 'react';
import NotesPage from '../Notes';

interface JournalLibraryPageProps {
  onNavigate?: (key: string) => void;
}

const JournalLibraryPage: React.FC<JournalLibraryPageProps> = ({ onNavigate }) => {
  return <NotesPage onNavigate={onNavigate} requestedLibraryMode="journals" enableInternalLibrarySwitch={false} />;
};

export default JournalLibraryPage;
