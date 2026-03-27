import React, { useEffect } from 'react';
import {
  AdmonitionDirectiveDescriptor,
  codeBlockPlugin,
  codeMirrorPlugin,
  directivesPlugin,
  frontmatterPlugin,
  headingsPlugin,
  imagePlugin,
  linkDialogPlugin,
  linkPlugin,
  listsPlugin,
  MDXEditor,
  quotePlugin,
  tablePlugin,
  thematicBreakPlugin,
} from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';

const codeBlockLanguages: Record<string, string> = {
  txt: 'Plain text',
  ts: 'TypeScript',
  tsx: 'TSX',
  js: 'JavaScript',
  jsx: 'JSX',
  json: 'JSON',
  md: 'Markdown',
  css: 'CSS',
  html: 'HTML',
  bash: 'Bash',
  sql: 'SQL',
  yaml: 'YAML',
  py: 'Python',
  java: 'Java',
  cpp: 'C++',
  c: 'C',
  cs: 'C#',
  go: 'Go',
  rs: 'Rust',
  php: 'PHP',
  rb: 'Ruby',
  swift: 'Swift',
  kt: 'Kotlin',
  xml: 'XML',
  dockerfile: 'Dockerfile',
  sh: 'Shell',
  zsh: 'Zsh',
};

interface NotesExportRendererProps {
  markdown: string;
  onRendered?: () => void;
}

const NotesExportRenderer: React.FC<NotesExportRendererProps> = ({ markdown, onRendered }) => {
  useEffect(() => {
    onRendered?.();
  }, [onRendered]);

  return (
    <MDXEditor
      markdown={markdown}
      readOnly
      className="notes-export-mdx"
      plugins={[
        headingsPlugin(),
        listsPlugin(),
        quotePlugin(),
        thematicBreakPlugin(),
        linkPlugin(),
        linkDialogPlugin(),
        imagePlugin(),
        tablePlugin(),
        frontmatterPlugin(),
        codeBlockPlugin({ defaultCodeBlockLanguage: 'txt' }),
        codeMirrorPlugin({
          codeBlockLanguages,
          autoLoadLanguageSupport: true,
        }),
        directivesPlugin({ directiveDescriptors: [AdmonitionDirectiveDescriptor] }),
      ]}
    />
  );
};

export default NotesExportRenderer;
