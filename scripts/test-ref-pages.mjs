/**
 * 跨页面 ref 隔离验证：两个页面都有 h1/p，导航后 ref 必须变化，同页内必须稳定。
 */
import { Browser } from '../lib/browser.js';

const pageA = encodeURIComponent('<!doctype html><title>A</title><body><h1>A title</h1><p>A body</p><button id="a">go</button></body>');
const pageB = encodeURIComponent('<!doctype html><title>B</title><body><h1>B title</h1><p>B body</p><button id="a">go</button></body>');

let passed = 0;
let failed = 0;
const expect = (name, condition, detail) => {
  if (condition) {
    passed += 1;
    console.log('PASS  ' + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail)));
  } else {
    failed += 1;
    console.log('FAIL  ' + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail)));
  }
};

const browser = new Browser({ headless: true, width: 900, height: 600, log: () => {} });
try {
  await browser.start();
  await browser.navigate('data:text/html;charset=utf-8,' + pageA);
  await new Promise((r) => setTimeout(r, 300));
  const first = await browser.snapshot();
  const again = await browser.snapshot();
  const h1A = first.items.find((item) => item.tag === 'h1')?.ref;
  expect('同一页两次快照 h1 ref 不变', h1A === again.items.find((item) => item.tag === 'h1')?.ref, h1A);

  await browser.navigate('data:text/html;charset=utf-8,' + pageB);
  await new Promise((r) => setTimeout(r, 300));
  const second = await browser.snapshot();
  const h1B = second.items.find((item) => item.tag === 'h1')?.ref;
  expect('导航后 h1 ref 变化（页面盐生效）', h1A !== h1B, { before: h1A, after: h1B });

  // The ids are identical on both pages; only the salt separates them.
  const aIds = first.items.filter((item) => item.text === 'go').map((item) => item.ref);
  const bIds = second.items.filter((item) => item.text === 'go').map((item) => item.ref);
  expect('同 id 元素跨页面 ref 也不同', aIds.length === 1 && bIds.length === 1 && aIds[0] !== bIds[0], { a: aIds[0], b: bIds[0] });
} catch (error) {
  failed += 1;
  console.log('FAIL  exception — ' + String(error));
} finally {
  await browser.close();
  await new Promise((r) => setTimeout(r, 800));
}

console.log('== 汇总：' + passed + ' passed, ' + failed + ' failed ==');
process.exit(failed === 0 ? 0 : 1);
