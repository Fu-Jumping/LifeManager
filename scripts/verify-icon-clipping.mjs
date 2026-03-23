import { readFileSync } from 'node:fs';

const appCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

const checks = [
  {
    name: 'Ant Design icon SVGs stay visually unclipped',
    pattern: /\.anticon\s+svg\s*\{[\s\S]*overflow:\s*visible\s*;/,
  },
  {
    name: 'Button icon wrappers do not shrink in tight layouts',
    pattern: /\.ant-btn\s+\.ant-btn-icon,\s*\n\.ant-btn\s+\.anticon\s*\{[\s\S]*overflow:\s*visible\s*;[\s\S]*flex-shrink:\s*0\s*;/,
  },
];

const failures = checks.filter((check) => !check.pattern.test(appCss));

if (failures.length > 0) {
  console.error('Icon clipping verification failed:');
  failures.forEach((failure) => {
    console.error(`- ${failure.name}`);
  });
  process.exit(1);
}

console.log('Icon clipping verification passed.');
