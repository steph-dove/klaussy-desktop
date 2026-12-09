const test = require('node:test');
const assert = require('node:assert/strict');

// Stub the DOM and the preload bridge so renderer/todo-panel.js can load.
global.window = global.window || {};
global.document = {
  getElementById: function () { return {}; },
  createElement: function () { return {}; },
  addEventListener: function () {},
};

global.window.klaus = {
  session: {
    saveUIState: async function () {},
    getUIState: async function () { return null; },
  },
};

require('../../renderer/todo-panel');
const TodoPanel = global.window.TodoPanel;

function withTodoPanel(getUIState) {
  let saveCalls = 0;
  const elements = {};

  // Build a stub element with the given tag.
  function el(tag) {
    return {
      tag: tag,
      addEventListener: function () {},
      setAttribute: function () {},
      getAttribute: function () { return ''; },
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
      firstChild: null,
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

  global.window.klaus.session.saveUIState = async function (state) { saveCalls++; };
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

  TodoPanel.init();
  return {
    add: function (text) { TodoPanel.inputEl.value = text; TodoPanel.add(); },
    toggleDone: function (id) { TodoPanel.toggleDone(id); },
    del: function (id) { TodoPanel.delete(id); },
    getTodos: function () { return TodoPanel.todos; },
    saveCalls: function () { return saveCalls; },
    visible: function () { return TodoPanel.visible; },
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
  const { add, saveCalls } = withTodoPanel();
  add('Persist me');
  assert.equal(saveCalls(), 1);
});

test('todoPanel.restore: loads todos from saved UI state', async () => {
  const ctx = withTodoPanel(function () {
    return { todos: [{ id: 7, text: 'Restored', done: true }], nextId: 8 };
  });
  await Promise.resolve();
  assert.equal(ctx.getTodos().length, 1);
  assert.equal(ctx.getTodos()[0].text, 'Restored');
  assert.equal(ctx.getTodos()[0].done, true);
});
