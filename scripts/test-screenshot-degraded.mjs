/**
 * 0.2 单测：没有附件服务时 browser_screenshot 应降级为元数据，而不是整条工具失败。
 */
import { apply } from '../lib/index.js';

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

const tools = new Map();
const routes = new Map();
let dispose = null;
const webServer = {
  register(definition) {
    routes.set(definition.path, definition);
    return () => routes.delete(definition.path);
  },
  registerUpgrade() {
    return () => {};
  },
};
const ctx = {
  webServer,
  tools: {
    register(definition) {
      tools.set(definition.name, definition);
      return () => tools.delete(definition.name);
    },
  },
  logger: { info() {}, warn() {} },
  get(name) {
    if (name === 'webServer') return webServer;
    if (name === 'tools') return ctx.tools;
    // No attachments service in this fake host: the degraded path is the target.
    return undefined;
  },
  effect(callback) {
    dispose = callback();
    return dispose;
  },
};

try {
  apply(ctx);
  const screenshot = tools.get('browser_screenshot');
  expect('browser_screenshot 已注册', screenshot !== undefined);

  const result = await screenshot.execute({});
  console.log('result:', JSON.stringify({ ...result, image: undefined }));
  expect('无附件服务时返回 saved:false', result.saved === false, result.saved);
  expect('给出原因 no-attachments', result.reason === 'no-attachments', result.reason);
  expect('仍然报告字节数', typeof result.bytes === 'number' && result.bytes > 0, result.bytes);
  expect('不携带 image 字段', result.image === undefined);

  const rendered = screenshot.output.render({}, result);
  expect('render 只产出文本块', Array.isArray(rendered) && rendered.length === 1 && rendered[0].type === 'text', rendered.length);
  expect('render 文本写明未存储', String(rendered[0].text).includes('not stored'), String(rendered[0].text).slice(0, 60));
} catch (error) {
  failed += 1;
  console.log('FAIL  exception — ' + String(error));
} finally {
  if (dispose !== null) {
    try {
      await dispose();
    } catch {}
  }
  await new Promise((r) => setTimeout(r, 1200));
}

console.log('== 汇总：' + passed + ' passed, ' + failed + ' failed ==');
process.exit(failed === 0 ? 0 : 1);
