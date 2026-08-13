import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const inputFile = path.join(__dirname, '../docs/aphorism.md');
const outputFile = path.join(__dirname, '../src/assets/data/aphorisms.json');

const categoryMap = {
  '唤醒与行动': 'action',
  '深度专注': 'focus',
  '坚持与复利': 'grit',
  '时间管理哲思': 'time',
  '逆境与突破': 'challenge',
  '哲学与内省': 'wisdom',
  '治愈与松弛': 'healing',
  '极简与清醒': 'minimalism',
  '学习与认知': 'learning',
  '四字箴言/短句': 'short'
};

try {
  const data = fs.readFileSync(inputFile, 'utf8');
  
  // Extract core spirit (it's in the first group, first item usually, but hardcoded in plan)
  const coreSpirit = "种一棵树最好的时间是十年前，其次是现在。";

  const result = {
    core: coreSpirit,
    categories: {}
  };

  // Split by markdown group headings without depending on decorative emoji.
  const sections = data.split(/^###\s+/gm);
  
  sections.forEach(section => {
    if (!section.trim()) return;

    // Extract title
    // Match line: " 第一组：唤醒与行动 (Action & Start)"
    const lines = section.trim().split('\n');
    const titleLine = lines[0];
    
    // Extract "唤醒与行动" from "第一组：唤醒与行动 (Action & Start)"
    const titleMatch = titleLine.match(/：(.+?)\s*\(/);
    
    if (!titleMatch) {
        // Try fallback without group number prefix if format varies
        // But based on the file, it seems consistent: "第一组：Title (English)"
        return; 
    }
    
    const chineseTitle = titleMatch[1].trim();
    const categoryKey = categoryMap[chineseTitle];

    if (!categoryKey) {
      console.warn(`Warning: Unknown category title "${chineseTitle}" in line: ${titleLine}`);
      return;
    }

    // Extract quotes
    const quotes = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        // Match "1. Quote text"
        const quoteMatch = line.match(/^\d+\.\s*(.+)/);
        if (quoteMatch) {
            quotes.push(quoteMatch[1]);
        }
    }

    if (quotes.length > 0) {
      result.categories[categoryKey] = quotes;
    }
  });

  // Ensure directory exists
  const dir = path.dirname(outputFile);
  if (!fs.existsSync(dir)){
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(outputFile, JSON.stringify(result, null, 2), 'utf8');
  console.log(`Successfully generated aphorisms.json with ${Object.keys(result.categories).length} categories.`);

} catch (err) {
  console.error('Error parsing aphorisms:', err);
  process.exit(1);
}
