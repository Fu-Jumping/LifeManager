
const path = require('path');

function check(root, resolved) {
    const rel = path.relative(root, resolved);
    const isAbs = path.isAbsolute(rel);
    const startsWithDotDot = rel.startsWith('..');
    const allowed = !startsWithDotDot && !isAbs;
    console.log(`Root: ${root}, Resolved: ${resolved}`);
    console.log(`  Relative: ${rel}`);
    console.log(`  IsAbsolute: ${isAbs}`);
    console.log(`  StartsWith..: ${startsWithDotDot}`);
    console.log(`  Allowed: ${allowed}`);
    console.log('---');
}

// 模拟场景
console.log('--- Same Drive ---');
check('C:\\Users\\App', 'C:\\Users\\App\\test.jpg');
check('c:\\users\\app', 'C:\\Users\\App\\test.jpg'); // 大小写差异

console.log('--- Different Drive ---');
check('C:\\Users\\App', 'D:\\Music\\song.mp3');

console.log('--- Drive Root ---');
check('D:\\', 'D:\\Music\\song.mp3');
check('D:', 'D:\\Music\\song.mp3'); // 不带斜杠的根

console.log('--- Extra Roots Scenario ---');
// 假设用户添加了 D:\Music
const allowedRoots = ['C:\\Users\\Default', 'D:\\Music'];
const target = 'D:\\Music\\song.mp3';

const isAllowed = allowedRoots.some(root => {
    const rel = path.relative(root, target);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
});
console.log(`Global Check for ${target}: ${isAllowed}`);
