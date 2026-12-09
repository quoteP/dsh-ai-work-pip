/**
 * C 步单测：pickAt 把画面比例解析成元素 + ref（人点选回传的宿主侧）。
 */
import { Browser } from '../lib/browser.js';

const html = encodeURIComponent(`<!doctype html><title>pick</title><body style="margin:0;font:20px sans-serif">
  <button id="go" onclick="window.__clicked='go'" style="position:absolute;left:40px;top:40px;width:200px;height:60px">Go</button>
  <div style="position:absolute;left:40px;top:200px;width:300px;height:80px">plain text</div>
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
  await new Promise((r) => setTimeout(r, 300));

  // 1. Pick before any snapshot: the host must tag the page itself.
  const firstPick = await browser.pickAt(140 / 1000, 70 / 700);
  console.log('pick(button center, no prior snapshot):', JSON.stringify(firstPick));
  expect('未快照时 pickAt 仍返回 ref', firstPick.ok === true && typeof firstPick.ref === 'string' && firstPick.ref.length > 1, firstPick);
  expect('命中的是按钮', firstPick.tag === 'button' && firstPick.text === 'Go', { tag: firstPick.tag, text: firstPick.text });

  // 2. Same node, same ref as a later snapshot (stability across the two paths).
  const snap = await browser.snapshot();
  const buttonRef = snap.items.find((i) => i.tag === 'button')?.ref;
  expect('pickAt 的 ref 与 snapshot 一致', firstPick.ref === buttonRef, { pick: firstPick.ref, snapshot: buttonRef });

  // 3. Clicking the picked ref hits the same element.
  await browser.click({ ref: firstPick.ref });
  const clicked = await browser.evaluate('window.__clicked || null');
  expect('用 pickAt 的 ref 点击命中按钮', clicked === 'go', clicked);

  // 4. A point outside any element (viewport corner padding) reports empty.
  const empty = await browser.pickAt(0, 0);
  console.log('pick(0,0):', JSON.stringify(empty));
  expect('空白处返回 ok:false 且带原因', empty.ok === false && typeof empty.reason === 'string', empty);

  // 5. Clamping: fractions outside 0..1 do not throw.
  const clamped = await browser.pickAt(2.5, -1);
  expect('越界比例被夹紧且不抛错', typeof clamped.ok === 'boolean', clamped);
} catch (error) {
  failed += 1;
  console.log('FAIL  exception — ' + String(error));
} finally {
  await browser.close();
  await new Promise((r) => setTimeout(r, 800));
}

console.log('== 汇总：' + passed + ' passed, ' + failed + ' failed ==');
process.exit(failed === 0 ? 0 : 1);
