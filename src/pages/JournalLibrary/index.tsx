import React from 'react';
import JournalLibraryWorkspace from './JournalLibraryWorkspace';

interface JournalLibraryPageProps {
  onNavigate?: (key: string) => void;
}

const JournalLibraryPage: React.FC<JournalLibraryPageProps> = ({ onNavigate }) => {
  return <JournalLibraryWorkspace onNavigate={onNavigate} />;
};

export default JournalLibraryPage;
