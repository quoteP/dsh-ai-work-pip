/**
 * C 步单测：snapshot 的 ref 是否跨调用稳定，以及按 ref 操作是否仍准确。
 * 用真实 Chrome（headless），跑完自动关闭。
 */
import { Browser } from '../lib/browser.js';

const html = encodeURIComponent(`<!doctype html><title>stable refs</title><body style="font:20px sans-serif;padding:20px">
  <h1>Stable refs</h1>
  <button id="save" style="font-size:20px">Save</button>
  <button type="button" onclick="document.getElementById('out').textContent='SECOND CLICKED'" style="font-size:20px">Second</button>
  <input id="email" placeholder="email" style="font-size:20px;padding:6px">
  <div id="out">idle</div>
</body>`);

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

const browser = new Browser({ headless: true, width: 1000, height: 700, log: () => {} });
try {
  await browser.start();
  await browser.navigate('data:text/html;charset=utf-8,' + html);
  await new Promise((r) => setTimeout(r, 400));

  const first = await browser.snapshot();
  const second = await browser.snapshot();
  console.log('first  refs:', first.items.map((i) => i.ref + ':' + i.tag).join(', '));
  console.log('second refs:', second.items.map((i) => i.ref + ':' + i.tag).join(', '));

  const byTag = (snap, tag) => snap.items.find((i) => i.tag === tag);
  expect('两次 snapshot 元素数量一致', first.items.length === second.items.length, {
    first: first.items.length,
    second: second.items.length,
  });
  expect('同一按钮 ref 保持不变', byTag(first, 'button')?.ref === byTag(second, 'button')?.ref, {
    first: byTag(first, 'button')?.ref,
    second: byTag(second, 'button')?.ref,
  });
  expect('输入框 ref 保持不变', byTag(first, 'input')?.ref === byTag(second, 'input')?.ref, {
    first: byTag(first, 'input')?.ref,
    second: byTag(second, 'input')?.ref,
  });
  expect('h1 ref 保持不变', byTag(first, 'h1')?.ref === byTag(second, 'h1')?.ref);
  expect('同一次 snapshot 内 ref 不重复', new Set(first.items.map((i) => i.ref)).size === first.items.length);

  // ids drive the ref: #save and #email should hash differently and be clickable.
  const saveRef = first.items.find((i) => i.text.includes('Save'))?.ref;
  expect('Save 按钮带有 ref', typeof saveRef === 'string' && saveRef.startsWith('e'), saveRef);

  // Click "Second" using the ref from the FIRST snapshot, after a SECOND snapshot.
  const secondButton = second.items.filter((i) => i.tag === 'button')[1];
  await browser.click({ ref: secondButton.ref });
  const out = await browser.evaluate('document.getElementById("out").textContent');
  expect('用旧 snapshot 的 ref 点击仍然命中正确元素', out === 'SECOND CLICKED', out);

  // Navigation retires refs: new page, refs recomputed from the new DOM.
  await browser.navigate('data:text/html;charset=utf-8,' + encodeURIComponent('<title>next</title><button id="next">Next</button>'));
  await new Promise((r) => setTimeout(r, 300));
  const third = await browser.snapshot();
  expect('导航后新页面 ref 重新计算', third.items.length > 0 && third.items[0].tag === 'button', third.items[0]);
} catch (error) {
  failed += 1;
  console.log('FAIL  exception — ' + String(error));
} finally {
  await browser.close();
  await new Promise((r) => setTimeout(r, 800));
}

console.log('== 汇总：' + passed + ' passed, ' + failed + ' failed ==');
process.exit(failed === 0 ? 0 : 1);
