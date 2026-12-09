const test = require('node:test');
const assert = require('node:assert/strict');

// Stub the DOM and the preload bridge so renderer/todo-panel.js can load.
global.window = {
  addEventListener: function () {},
  klaus: {
    session: {
      saveUIState: async function () {},
      getUIState: async function () { return null; },
    },
  },
};

global.document = {
  getElementById: function () { return {}; },
  createElement: function () { return {}; },
  addEventListener: function () {},
};

require('../../renderer/todo-panel');
const TodoPanel = global.window.TodoPanel;

function withTodoPanel(getUIState) {
  let saveCalls = 0;
  let savedState = null;
  const elements = {};

  // Build a stub element with the given tag.
  function el(tag) {
    return {
      tag: tag,
      addEventListener: function () {},
      setAttribute: function (k, v) { this.attrs = this.attrs || {}; this.attrs[k] = String(v); },
      getAttribute: function (k) { return this.attrs && this.attrs[k] !== undefined ? this.attrs[k] : ''; },
      attrs: {},
      value: '',
      checked: false,
      htmlFor: '',
      textContent: '',
      className: '',
      classList: { add: function () {}, remove: function () {}, contains: function () {} },
      style: {},
      children: [],
      appendChild: function (child) { this.children.push(child); },
      removeChild: function (child) { this.children = this.children.filter((c) => c !== child); },
      get firstChild() { return this.children[0] || null; },
      get lastChild() { return this.children[this.children.length - 1] || null; },
      hidden: false,
      removeAttribute: function () {},
      focus: function () {},
      click: function () {},
    };
  }

  elements['todo-panel'] = el('div');
  elements['todo-list'] = el('ul');
  elements['todo-input'] = el('input');
  elements['todo-empty'] = el('div');
  elements['btn-todo'] = el('button');
  elements['btn-close-todo'] = el('button');
  elements['btn-add-todo'] = el('button');

  global.document.getElementById = function (id) { return elements[id] || el('div'); };

  // Stub createElement so render can build list items.
  global.document.createElement = function (tag) {
    const e = el(tag);
    if (tag === 'input') e.type = '';
    if (tag === 'label') e.htmlFor = '';
    if (tag === 'button') e.className = '';
    return e;
  };

  global.window.klaus.session.saveUIState = async function (state) {
    saveCalls++;
    savedState = state;
  };
  global.window.klaus.session.getUIState = async function () {
    return typeof getUIState === 'function' ? getUIState() : null;
  };

  // Reset module state before each call.
  TodoPanel.todos = [];
  TodoPanel.nextId = 1;
  TodoPanel.visible = false;
  TodoPanel.panelEl = undefined;
  TodoPanel.listEl = undefined;
  TodoPanel.inputEl = undefined;
  TodoPanel.emptyEl = undefined;

  // Promise that resolves once restore() has finished applying saved state.
  let restoreResolve;
  const restoreReady = new Promise((resolve) => { restoreResolve = resolve; });
  const realRestore = TodoPanel.restore.bind(TodoPanel);
  TodoPanel.restore = function () {
    const p = realRestore();
    p.then(restoreResolve, restoreResolve);
    return p;
  };

  TodoPanel.init();
  return {
    add: function (text) { TodoPanel.inputEl.value = text; TodoPanel.add(); },
    toggleDone: function (id) { TodoPanel.toggleDone(id); },
    del: function (id) { TodoPanel.delete(id); },
    getTodos: function () { return TodoPanel.todos; },
    saveCalls: function () { return saveCalls; },
    saved: function () { return savedState; },
    visible: function () { return TodoPanel.visible; },
    panelHidden: function () { return elements['todo-panel'].hidden; },
    btnExpanded: function () { return elements['btn-todo'].getAttribute('aria-expanded'); },
    inputFocused: function () { return elements['todo-input'] === TodoPanel.inputEl; },
    listChildren: function () { return elements['todo-list'].children.length; },
    restored: function () { return restoreReady; },
    elements: elements,
  };
}

test('todoPanel.add: appends a new todo', () => {
  const { add, getTodos } = withTodoPanel();
  add('Buy milk');
  assert.equal(getTodos().length, 1);
  assert.equal(getTodos()[0].text, 'Buy milk');
  assert.equal(getTodos()[0].done, false);
});

test('todoPanel.toggleDone: flips done state', () => {
  const { add, toggleDone, getTodos } = withTodoPanel();
  add('Buy milk');
  toggleDone(1);
  assert.equal(getTodos()[0].done, true);
  toggleDone(1);
  assert.equal(getTodos()[0].done, false);
  // unknown id is a no-op
  toggleDone(99);
  assert.equal(getTodos().length, 1);
});

test('todoPanel.delete: removes a todo by id', () => {
  const { add, del, getTodos } = withTodoPanel();
  add('First');
  add('Second');
  del(1);
  assert.equal(getTodos().length, 1);
  assert.equal(getTodos()[0].text, 'Second');
  // unknown id is a no-op
  del(99);
  assert.equal(getTodos().length, 1);
});

test('todoPanel.add: ignores empty or whitespace input', () => {
  const { add, getTodos } = withTodoPanel();
  add('');
  add('   ');
  assert.equal(getTodos().length, 0);
});

test('todoPanel: persists through saveUIState on add', async () => {
  const { add, saveCalls, saved } = withTodoPanel();
  add('Persist me');
  // save() is async (getUIState then saveUIState); let it settle
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(saveCalls(), 1);
  assert.ok(Array.isArray(saved().todos));
  assert.equal(saved().todos.length, 1);
  assert.equal(saved().todos[0].text, 'Persist me');
  assert.equal(saved().todos[0].done, false);
});

test('todoPanel.restore: loads todos from saved UI state', async () => {
  const ctx = withTodoPanel(function () {
    return { todos: [{ id: 7, text: 'Restored', done: true }], nextId: 8 };
  });
  await ctx.restored();
  assert.equal(ctx.getTodos().length, 1);
  assert.equal(ctx.getTodos()[0].text, 'Restored');
  assert.equal(ctx.getTodos()[0].done, true);
  // nextId continues after the restored id
  ctx.add('New one');
  assert.equal(ctx.getTodos()[ctx.getTodos().length - 1].id, 8);
});

test('todoPanel.close: hides panel and resets aria-expanded', () => {
  const ctx = withTodoPanel();
  // open via toggle
  TodoPanel.toggle(true);
  assert.equal(ctx.panelHidden(), false);
  assert.equal(ctx.btnExpanded(), 'true');
  // close via toggle
  TodoPanel.toggle(false);
  assert.equal(ctx.panelHidden(), true);
  assert.equal(ctx.btnExpanded(), 'false');
});

test('todoPanel.toggle: does not save (persistence happens on change)', () => {
  const ctx = withTodoPanel();
  TodoPanel.toggle(true);
  // toggling alone must not trigger a save
  assert.equal(ctx.saveCalls(), 0);
  TodoPanel.toggle(false);
  assert.equal(ctx.saveCalls(), 0);
});

test('todoPanel.render: shows items and empty state', async () => {
  const ctx = withTodoPanel(function () {
    return { todos: [{ id: 1, text: 'One', done: false }], nextId: 2 };
  });
  await ctx.restored();
  // items render into the list
  assert.equal(ctx.listChildren(), 1);
  // empty state is hidden when items exist
  assert.equal(ctx.elements['todo-empty'].hidden, true);
});

test('todoPanel.render: shows empty state when no items', async () => {
  const ctx = withTodoPanel();
  await ctx.restored();
  assert.equal(ctx.listChildren(), 0);
  assert.equal(ctx.elements['todo-empty'].hidden, false);
});

test('todoPanel.restore: nextId continues after restored max id', async () => {
  const ctx = withTodoPanel(function () {
    return { todos: [{ id: 5, text: 'Old', done: false }], nextId: 6 };
  });
  await ctx.restored();
  ctx.add('New one');
  assert.equal(ctx.getTodos()[ctx.getTodos().length - 1].id, 6);
});

test('todoPanel.restore: ignores invalid restored items', async () => {
  const ctx = withTodoPanel(function () {
    return { todos: [
      { id: 1, text: 'Valid', done: false },
      { id: 'not-a-number', text: 'Bad id', done: false },
      { text: 'No id', done: false },
      { id: 2, text: 123, done: false },
    ], nextId: 3 };
  });
  await ctx.restored();
  assert.equal(ctx.getTodos().length, 1);
  assert.equal(ctx.getTodos()[0].text, 'Valid');
});
