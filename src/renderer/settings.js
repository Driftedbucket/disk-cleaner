// The settings panel: where to look, what counts as old, and what is kept off the list.
(function () {
  const { cleanError, binName, shortPath } = window.view;
  const { el, button } = window.dom;

  window.createSettings = function createSettings(dialog, { api, getState, onChange }) {
    const $ = (selector) => dialog.querySelector(selector);
    const days = $('#old-days');
    const trash = $('#to-trash');
    let drawn = '';

    function pathRow(path, home, label, aria, onClick) {
      const li = el('li');
      const text = el('span', 'path-text', shortPath(path, home));
      text.title = path;
      const act = button('btn small', label, onClick);
      act.setAttribute('aria-label', `${aria} ${path}`);
      li.append(text, act);
      return li;
    }

    function draw() {
      const state = getState();
      if (!state) return;
      const { settings, home, platform } = state;
      const key = JSON.stringify([settings, home, platform]);
      // Rows are rebuilt only when something changed: a scan in the background sends state five
      // times a second, and would keep taking the focus from under the keyboard.
      if (key !== drawn) {
        drawn = key;
        const roots = settings.roots || [];
        const ignore = settings.ignore || [];
        $('.roots').replaceChildren(...roots.map((root) => pathRow(root, home, 'Remove', 'Stop looking in',
          () => change(() => api.removeRoot(root), 'Could not remove the folder', '.add-root'))));
        $('.roots-empty').hidden = roots.length > 0;
        $('.ignored').replaceChildren(...ignore.map((path) => pathRow(path, home, 'Show again', 'Show again:',
          () => change(() => api.unignore(path), 'Could not bring it back', '.close'))));
        $('.ignored-empty').hidden = ignore.length > 0;
        const bin = binName(platform);
        $('.switch span').textContent = `Move folders to the ${bin}`;
        $('#trash-hint').textContent = `Safer, but the space comes back only when the ${bin} is emptied. Large folders can take much longer.`;
        trash.checked = Boolean(settings.toTrash);
      }
      if (document.activeElement !== days) days.value = String(settings.oldDays);
    }

    // Every change goes to the main process, which answers with the settings it saved.
    async function change(call, failed, focusAfter) {
      try {
        const saved = await call();
        if (saved && Array.isArray(saved.roots)) onChange(saved);
      } catch (err) {
        window.toast({ title: failed, text: cleanError(err), bad: true });
        drawn = '';
      }
      draw();
      if (focusAfter && dialog.open && !dialog.contains(document.activeElement)) $(focusAfter).focus();
    }

    const addRoot = () => change(() => api.addRoot(), 'Could not add a folder');
    $('.add-root').addEventListener('click', addRoot);
    days.addEventListener('change', () => {
      const n = Number(days.value);
      if (!(Number.isInteger(n) && n >= 1 && n <= 3650)) {
        window.toast({ title: 'Pick a whole number of days from 1 to 3650', bad: true });
        days.value = String(getState().settings.oldDays);
        return;
      }
      change(() => api.setOldDays(n), 'Could not save the number of days');
    });
    trash.addEventListener('change', () => change(() => api.setToTrash(trash.checked), 'Could not save the setting'));
    $('.close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

    return {
      open() {
        draw();
        dialog.showModal();
      },
      draw() { if (dialog.open) draw(); },
      addRoot,
    };
  };
})();
