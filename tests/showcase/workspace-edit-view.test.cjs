const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { renderToStaticMarkup } = require('react-dom/server');

const filename = path.resolve('packages/showcase/src/workspace-edit-view.tsx');
const source = fs.readFileSync(filename, 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
loaded._compile(compiled, filename);
const { createWorkspaceToolsStore, createWorkspaceEditView } = loaded.exports;

test('editView registers its appender and renders tools without a context provider', () => {
  const store = createWorkspaceToolsStore();
  let notifications = 0;
  const unsubscribe = store.subscribe(() => notifications++);
  const noop = () => {};
  store.update({ source: 'indexeddb', isImporting: false, isClearing: false, replayRunning: false, transferToFile: noop, importProject: noop, importRxAI: noop, importReplay: noop, importLocalReplay: noop, clear: noop });
  const view = createWorkspaceEditView(store);
  const category = {};
  view.items({}, category);
  assert.equal(category.items[0].items[0].type, 'showcaseWorkspaceTools');
  const markup = renderToStaticMarkup(view.editorAppender({ type: 'showcaseWorkspaceTools' }));
  assert.match(markup, /导入 .rxai 对话/);
  assert.match(markup, /本地复现记录/);
  assert.equal(view.editorAppender({ type: 'other' }), undefined);
  assert.equal(notifications, 1);
  unsubscribe();
});
