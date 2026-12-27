/* 每个 T("…") / tx("…")、LANG 表里的语言名、index.html 的 data-i18n 在英文表里都有，占位符对得上，表里没有用不到的。
 *   node test/i18n.mjs */
import fs from 'node:fs';
const root = new URL('../app/', import.meta.url).pathname;
const files = fs.readdirSync(root + 'js').filter(f => f.endsWith('.js') && f !== 'i18n.js');
const js = files.map(f => fs.readFileSync(root + 'js/' + f, 'utf8')).join('\n');
globalThis.localStorage = { getItem: () => 'en', setItem() {} };
const EN = new Function('navigator', 'document', fs.readFileSync(root + 'js/i18n.js', 'utf8') + ';return I18n.EN;')({ language: 'en' }, {});
const keys = new Set([...js.matchAll(/\b(?:T|tx)\("((?:[^"\\]|\\.)*)"/g)].map(m => JSON.parse('"' + m[1] + '"')));
for (const m of (/var LANG = \{([\s\S]*?)\};/.exec(js) || ['', ''])[1].matchAll(/: "([^"]+)"/g)) keys.add(m[1]);
for (const m of fs.readFileSync(root + 'index.html', 'utf8').matchAll(/data-i18n>([^<]+)</g)) keys.add(m[1].trim());
let bad = 0;
const holes = s => (s.match(/\{\d\}/g) || []).sort().join();
for (const k of keys) {
  if (EN[k] === undefined) { console.log('✗ 英文表里没有：' + k); bad++; }
  else if (holes(k) !== holes(EN[k])) { console.log('✗ 占位符对不上：' + k); bad++; }
}
/* T(变量) 用到的：键不是字面量，查不出来，这里列着 */
const dynamic = new Set([]);
for (const k of Object.keys(EN)) if (!keys.has(k) && !js.includes(JSON.stringify(k)) && !dynamic.has(k)) { console.log('✗ 表里多余：' + k); bad++; }
console.log(bad ? bad + ' 处不对' : '  ' + keys.size + ' 个键都有英文');
process.exit(bad ? 1 : 0);
