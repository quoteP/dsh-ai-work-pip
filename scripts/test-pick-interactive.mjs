/**
 * 拾取的"可交互优先"验证：
 *   - 点标题（h1）→ 不应把 h1 交给 Agent，要么拒绝，要么换成内部/相邻的可交互元素
 *   - 点按钮 → 命中按钮本身
 *   - 点按钮内文字 → 仍是按钮
 *   - 点空白 → 拒绝并说明原因
 */
import { Browser } from '../lib/browser.js';

const html = encodeURIComponent(`<!doctype html><title>pick2</title><body style="margin:0;font:20px system-ui">
  <h1 style="margin:10px;height:60px">Just a heading</h1>
  <div style="margin:10px;height:80px;background:#eee">plain text block</div>
  <button id="b" onclick="window.__hit='b'" style="margin:10px;width:200px;height:60px">Click <span id="inner">me</span></button>
  <div style="margin:10px;height:120px;padding:10px;border:1px solid #ccc" id="card">
    <p>card text</p>
    <input id="q" placeholder="inside card">
  </div>
  <div style="margin:10px;height:120px;padding:10px;border:1px solid #ccc" id="multi">
    <p>two controls, ambiguous</p>
    <button id="m1">one</button>
    <button id="m2">two</button>
  </div>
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
const pick = (x, y) => browser.pickAt(x / 1000, y / 700);

try {
  await browser.start();
  await browser.navigate('data:text/html;charset=utf-8,' + html);
  await new Promise((r) => setTimeout(r, 300));

  // heading: 10..70 x, 10..70 y → center (120, 40)
  const heading = await pick(120, 40);
  console.log('heading pick:', JSON.stringify(heading));
  expect('点标题不会被当成可操作元素', heading.ok === false || heading.tag !== 'h1', heading);

  // plain text block → center (120, 120)
  const textBlock = await pick(120, 120);
  expect('点纯文本块被拒绝或改指向', textBlock.ok === false || textBlock.tag !== 'div', textBlock);

  // button → center (110, 210)
  const button = await pick(110, 210);
  expect('点按钮命中按钮', button.ok === true && button.tag === 'button', button);
  expect('按钮 ref 与快照一致', typeof button.ref === 'string' && button.ref.startsWith('e'), button.ref);

  // button inner span → (110, 210) 已是同一区域，改点右上角文字附近
  const inner = await pick(150, 205);
  expect('点按钮内文字仍命中按钮', inner.ok === true && inner.tag === 'button', inner);

  // card padding → 应换成卡片内的 input（向下找可交互子元素）
  const card = await pick(300, 300);
  console.log('card pick:', JSON.stringify(card));
  expect('点卡片空白处会换成内部可交互元素', card.ok === true && (card.tag === 'input' || card.adjusted === true), card);

  // 容器里有两个控件时语义不明：不应该随手挑一个按钮
  const multi = await pick(300, 460);
  console.log('multi pick:', JSON.stringify(multi));
  expect('容器内多个控件时不瞎换（拒绝或仍指向可交互元素）', multi.ok === false || multi.adjusted !== true, multi);

  // click the picked button and verify the handler ran
  const ref = button.ref;
  await browser.click({ ref });
  const hit = await browser.evaluate('window.__hit || null');
  expect('按拾取的 ref 点击命中按钮', hit === 'b', hit);
} catch (error) {
  failed += 1;
  console.log('FAIL  exception — ' + String(error));
} finally {
  await browser.close();
  await new Promise((r) => setTimeout(r, 800));
}

console.log('== 汇总：' + passed + ' passed, ' + failed + ' failed ==');
process.exit(failed === 0 ? 0 : 1);
