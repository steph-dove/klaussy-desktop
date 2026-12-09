// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Todo panel module — add, toggle done, delete, render, persist todos via UI state.
window.TodoPanel = window.TodoPanel || {};

(function(TP) {
  TP.panelEl = undefined;
  TP.listEl = undefined;
  TP.inputEl = undefined;
  TP.emptyEl = undefined;
  TP.todos = []; // { id, text, done }
  TP.nextId = 1;
  TP.visible = false;

  TP.init = function () {
    TP.panelEl = document.getElementById('todo-panel');
    TP.listEl = document.getElementById('todo-list');
    TP.inputEl = document.getElementById('todo-input');
    TP.emptyEl = document.getElementById('todo-empty');

    document.getElementById('btn-todo').addEventListener('click', function () {
      TP.toggle(!TP.visible);
    });
    document.getElementById('btn-close-todo').addEventListener('click', function () {
      TP.toggle(false);
    });
    document.getElementById('btn-add-todo').addEventListener('click', function () {
      TP.add();
    });
    TP.inputEl.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        TP.add();
      }
    });

    window.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && TP.visible) {
        event.preventDefault();
        TP.toggle(false);
      }
    });

    TP.restore();
  };

  TP.toggle = function (show) {
    if (show === undefined) show = !TP.visible;
    if (show === TP.visible) return;
    TP.visible = show;
    if (show) {
      TP.panelEl.hidden = false;
      TP.panelEl.removeAttribute('hidden');
      document.getElementById('btn-todo').setAttribute('aria-expanded', 'true');
      TP.inputEl.focus();
    } else {
      TP.panelEl.hidden = true;
      TP.panelEl.setAttribute('hidden', '');
      document.getElementById('btn-todo').setAttribute('aria-expanded', 'false');
      document.getElementById('btn-todo').focus();
    }
    TP.save();
  };

  TP.add = function () {
    var text = (TP.inputEl.value || '').trim();
    if (!text) return;
    TP.todos.push({ id: TP.nextId++, text: text, done: false });
    TP.inputEl.value = '';
    TP.save();
    TP.render();
  };

  TP.toggleDone = function (id) {
    var item = TP.todos.find(function (t) { return t.id === id; });
    if (!item) return;
    item.done = !item.done;
    TP.save();
    TP.render();
  };

  TP.delete = function (id) {
    TP.todos = TP.todos.filter(function (t) { return t.id !== id; });
    TP.save();
    TP.render();
  };

  TP.save = function () {
    if (window.klaus && window.klaus.session && window.klaus.session.saveUIState) {
      window.klaus.session.saveUIState({ todos: TP.todos, nextId: TP.nextId }).catch(function (e) {
        console.error('TodoPanel: failed to persist todos', e);
      });
    }
  };

  TP.restore = function () {
    if (window.klaus && window.klaus.session && window.klaus.session.getUIState) {
      return window.klaus.session.getUIState().then(function (state) {
        if (state && Array.isArray(state.todos)) {
          TP.todos = state.todos.map(function (t) { return { id: t.id, text: t.text, done: !!t.done }; });
          TP.nextId = state.nextId || (Math.max(0, ...TP.todos.map(function (t) { return t.id; })) + 1);
        }
        TP.render();
      }).catch(function (_e) {
        TP.render();
      });
    }
    return Promise.resolve().then(function () { TP.render(); });
  };

  TP.render = function () {
    var focused = document.activeElement;
    var focusedOnItem = focused && TP.listEl.contains(focused);

    while (TP.listEl.firstChild) TP.listEl.removeChild(TP.listEl.firstChild);

    if (TP.todos.length === 0) {
      TP.emptyEl.hidden = false;
      TP.emptyEl.removeAttribute('hidden');
      if (focusedOnItem) TP.inputEl.focus();
      return;
    }

    TP.emptyEl.hidden = true;

    TP.todos.forEach(function (t) {
      var li = document.createElement('li');
      li.className = 'todo-item';
      if (t.done) li.classList.add('todo-item-done');

      var checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.id = 'todo-' + t.id;
      checkbox.checked = !!t.done;
      checkbox.setAttribute('aria-checked', t.done ? 'true' : 'false');
      checkbox.addEventListener('change', function () { TP.toggleDone(t.id); });

      var label = document.createElement('label');
      label.htmlFor = 'todo-' + t.id;
      label.textContent = t.text;

      var del = document.createElement('button');
      del.className = 'todo-delete';
      del.setAttribute('aria-label', 'Delete todo');
      del.title = 'Delete todo';
      del.textContent = '×';
      del.addEventListener('click', function (event) {
        event.stopPropagation();
        TP.delete(t.id);
      });

      li.appendChild(checkbox);
      li.appendChild(label);
      li.appendChild(del);
      TP.listEl.appendChild(li);
    });

    if (focusedOnItem) focused.focus();
  };
})(window.TodoPanel);

document.addEventListener('DOMContentLoaded', function () {
  window.TodoPanel.init();
});
