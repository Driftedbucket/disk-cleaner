// Asks before anything is deleted: what goes, what to look at first, and whether it can come back.
(function () {
  const view = window.view;
  const { el } = window.dom;

  window.createConfirm = function createConfirm(dialog, { onConfirm }) {
    const $ = (selector) => dialog.querySelector(selector);
    let ids = [];

    function open(plan, { toTrash, platform, home }) {
      const { items, bytes, cautions, downloads, synced } = plan;
      const bin = view.binName(platform);
      const folders = view.plural(items.length, 'folder');
      ids = items.map((i) => i.id);

      $('h2').textContent = toTrash ? `Move ${folders} to the ${bin}?` : `Delete ${folders} for good?`;
      $('.confirm-what').textContent = toTrash
        ? `The ${view.bytes(bytes)} comes back only when the ${bin} is emptied.`
        : `This frees ${view.bytes(bytes)} straight away. It cannot be undone${cautions.length ? '.' : ', but everything here can be made again.'}`;

      $('.cautions').hidden = !cautions.length;
      $('.cautions ul').replaceChildren(...cautions.map((item) => {
        const li = el('li');
        li.append(el('b', '', view.fullTitle(item)), el('span', '', item.caution));
        return li;
      }));

      const note = $('.downloads');
      note.hidden = !downloads.length;
      note.textContent = downloads.length === items.length
        ? `${items.length === 1 ? 'Getting it back' : 'Getting any of them back'} needs a download.`
        : `${downloads.length} of them ${downloads.length === 1 ? 'needs' : 'need'} a download to get back.`;

      $('.synced').hidden = !synced.length;
      $('.synced').textContent = `${synced.length === items.length ? (items.length === 1 ? 'It is' : 'All of them are') : `${synced.length} of them ${synced.length === 1 ? 'is' : 'are'}`} in OneDrive, so ${items.length === 1 || synced.length === 1 ? 'it goes' : 'they go'} from OneDrive online and your other devices too.`;

      $('.going').replaceChildren(...items.map((item) => {
        const li = el('li');
        const what = el('span', 'what');
        const path = el('span', 'path', view.shortPath(item.path, home));
        path.title = item.path;
        what.append(el('b', '', view.fullTitle(item)), path);
        const needs = item.restore && item.restore.download;
        li.append(el('i', `box ${item.kind}`), what, el('span', 'needs', needs ? 'needs a download' : ''), el('span', 'size', view.bytes(item.bytes)));
        return li;
      }));

      $('.go').textContent = toTrash ? `Move to ${bin}` : `Delete ${folders}`;
      dialog.showModal();
      $('.cancel').focus();
      $('.confirm-body').scrollTop = 0;
    }

    $('.cancel').addEventListener('click', () => dialog.close());
    $('.go').addEventListener('click', () => {
      dialog.close();
      onConfirm(ids);
    });
    // A click on the dimmed backdrop lands on the dialog itself.
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

    return { open };
  };
})();
