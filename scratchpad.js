'use strict';
// Shared editor for the dedicated window and the full-page popup fallback.
window.mountScratchpad = async function (root, transport, selectedId = '') {
  const escape = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  let state,
    active = '',
    dirty = false,
    sequence = 0,
    timer,
    busy = null,
    search = '',
    folder = '',
    dead = false,
    pending = false;
  const selected = new Set(),
    $ = id => root.querySelector('[data-scratch="' + id + '"]');
  root.innerHTML = `<div class="notepad-toolbar"><h1>Scratchpad</h1><button data-scratch="new">New</button><button data-scratch="refresh">Refresh</button><button data-scratch="privacy">Page privacy</button><a href="index.html" data-scratch="main">Main notebook</a><span data-scratch="status" role="status">Loading…</span></div><div class="notepad-layout"><details class="notepad-documents" open><summary>Documents & folders</summary><label>Search<input data-scratch="search" type="search" placeholder="Search temporary notes"></label><label>Folder<select data-scratch="filter"></select></label><div class="notepad-actions"><button data-scratch="newFolder">New folder</button><button data-scratch="renameFolder">Rename</button><button data-scratch="deleteFolder">Delete folder</button></div><div data-scratch="list"></div><div class="notepad-actions"><button data-scratch="clearSelected">Clear selected</button><button data-scratch="clearAll">Clear all</button></div></details><section class="notepad-editor"><div class="notepad-actions"><label>Move to folder<select data-scratch="folder"></select></label><button data-scratch="convert">Convert to note</button><button data-scratch="clear">Clear entry</button><button data-scratch="retry">Retry save</button></div><label class="notepad-text-label">Temporary note<textarea data-scratch="body" spellcheck="true" dir="auto" placeholder="Write or paste anything…"></textarea></label></section></div>`;
  const status = (text, error = false) => {
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
  };
  const resize = () => {
    const e = $('body');
    e.style.height = 'auto';
    e.style.height = Math.max(480, e.scrollHeight) + 'px';
  };
  const folderOptions = (rows, all = false) =>
    `<option value="">${all ? 'All folders' : 'No folder'}</option>` +
    rows.map(f => `<option value="${escape(f.id)}">${escape(f.title)}</option>`).join('');
  function draw() {
    $('filter').innerHTML = folderOptions(state.scratchFolders, true);
    $('filter').value = folder;
    const currentFolder = $('folder').value;
    $('folder').innerHTML = folderOptions(state.scratchFolders);
    $('folder').value = dirty ? currentFolder : state.scratchpads.find(e => e.id === active)?.folderId || '';
    const rows = state.scratchpads
      .filter(e => (!folder || e.folderId === folder) && e.body.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => b.updated.localeCompare(a.updated));
    $('list').innerHTML =
      rows
        .map(
          e =>
            `<div class="notepad-document ${e.id === active ? 'active' : ''}"><input type="checkbox" aria-label="Select temporary entry" data-pick="${escape(e.id)}" ${selected.has(e.id) ? 'checked' : ''}><button data-open="${escape(e.id)}" dir="auto">${escape(e.body.split('\n')[0].slice(0, 75) || 'Untitled temporary note')}</button></div>`
        )
        .join('') || '<p>No matching notes.</p>';
    $('body').disabled = $('folder').disabled = !active;
    for (const id of ['convert', 'clear']) $(id).disabled = !active;
    for (const id of ['renameFolder', 'deleteFolder']) $(id).disabled = !folder;
  }
  async function refresh() {
    if (dead) return;
    const next = await transport.read();
    state = next;
    window.applyPrivacyDefault?.(state.settings?.defaultPrivacyMode || 'OFF');
    if (!dirty) {
      if (!state.scratchpads.some(e => e.id === active)) active = state.scratchpads[0]?.id || '';
      $('body').value = state.scratchpads.find(e => e.id === active)?.body || '';
      resize();
    }
    draw();
  }
  async function flush() {
    clearTimeout(timer);
    if (busy) {
      await busy;
      if (dirty) return flush();
      return true;
    }
    if (!dirty || !active) return true;
    const entry = state.scratchpads.find(e => e.id === active);
    if (!entry) {
      status('Entry was removed in another window. Copy your draft before refreshing.', true);
      return false;
    }
    const request = {
        action: 'save',
        id: active,
        body: $('body').value,
        folderId: $('folder').value,
        revision: entry.revision || 0
      },
      version = sequence;
    status('Saving…');
    busy = (async () => {
      try {
        state = await transport.change(request);
        if (version === sequence) {
          dirty = false;
          transport.dirty?.(false);
        }
        draw();
        status(dirty ? 'Saving…' : 'Saved');
        return true;
      } catch (error) {
        status(error.message || 'Save failed. Your draft is still here. Retry before closing.', true);
        return false;
      } finally {
        busy = null;
      }
    })();
    const ok = await busy;
    if (ok && dirty) return flush();
    return ok;
  }
  async function change(request) {
    if (pending) return null;
    if (!(await flush())) return null;
    pending = true;
    try {
      state = await transport.change(request);
      status('Saved');
      return state;
    } catch (error) {
      status(error.message || 'Could not save. Please retry.', true);
      return null;
    } finally {
      pending = false;
      draw();
    }
  }
  async function open(id) {
    if (!(await flush())) return;
    active = id;
    const e = state.scratchpads.find(e => e.id === id);
    $('body').value = e?.body || '';
    $('folder').value = e?.folderId || '';
    draw();
    resize();
    $('body').focus();
    if (location.pathname.endsWith('scratchpad.html'))
      history.replaceState(null, '', '#' + encodeURIComponent(id));
  }
  function ask(title, fields, onSubmit) {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = `<form><h2>${title}</h2>${fields}<p role="alert"></p><div class="modal-actions"><button type="submit" class="primary">Save</button><button type="button">Cancel</button></div></form>`;
    root.append(dialog);
    const close = () => {
      dialog.close();
      dialog.remove();
    };
    dialog.querySelector('[type=button]').onclick = close;
    dialog.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      if (e.submitter.disabled) return;
      e.submitter.disabled = true;
      try {
        if (await onSubmit(Object.fromEntries(new FormData(e.target)))) close();
        else dialog.querySelector('[role=alert]').textContent = $('status').textContent;
      } catch (error) {
        dialog.querySelector('[role=alert]').textContent = error.message;
      } finally {
        e.submitter.disabled = false;
      }
    };
    dialog.addEventListener('cancel', () => dialog.remove());
    dialog.showModal();
  }
  async function clear(ids) {
    if (
      !ids.length ||
      !confirm(`Permanently clear ${ids.length} temporary entries? Permanent notes are kept.`)
    )
      return;
    if (await change({ action: 'clear', ids })) {
      selected.clear();
      if (!state.scratchpads.length) await change({ action: 'create', folderId: '' });
      active = state.scratchpads[0]?.id || '';
      await open(active);
    }
  }
  $('new').onclick = async () => {
    const previous = new Set(state.scratchpads.map(e => e.id));
    if (await change({ action: 'create', folderId: folder }))
      await open(state.scratchpads.find(e => !previous.has(e.id)).id);
  };
  $('body').oninput = () => {
    dirty = true;
    sequence++;
    transport.dirty?.(true);
    status('Saving…');
    resize();
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  };
  $('folder').onchange = () => {
    dirty = true;
    sequence++;
    transport.dirty?.(true);
    flush();
  };
  $('retry').onclick = flush;
  $('refresh').onclick = async () => {
    if (dirty && !confirm('Reload this note and discard the unsaved draft? Copy it first if you need it.'))
      return;
    dirty = false;
    transport.dirty?.(false);
    await refresh();
  // Opening the Scratchpad should mean you can type straight away.
  if (!state.scratchpads.length) state = await transport.change({ action: 'create', folderId: '' });
    status('Saved');
  };
  $('filter').onchange = () => {
    folder = $('filter').value;
    draw();
  };
  $('search').oninput = () => {
    search = $('search').value;
    draw();
  };
  $('list').onclick = e => {
    const b = e.target.closest('[data-open]');
    if (b) open(b.dataset.open);
  };
  $('list').onchange = e => {
    if (e.target.dataset.pick) {
      e.target.checked ? selected.add(e.target.dataset.pick) : selected.delete(e.target.dataset.pick);
    }
  };
  $('newFolder').onclick = () =>
    ask('New folder', '<label>Folder name<input name="title" required maxlength="160"></label>', v =>
      change({ action: 'folderCreate', title: v.title })
    );
  $('renameFolder').onclick = () =>
    ask(
      'Rename folder',
      `<label>Folder name<input name="title" required maxlength="160" value="${escape(state.scratchFolders.find(f => f.id === folder)?.title)}"></label>`,
      v => change({ action: 'folderRename', id: folder, title: v.title })
    );
  $('deleteFolder').onclick = async () => {
    if (confirm('Delete this folder? Entries will move to No folder.')) {
      const id = folder;
      folder = '';
      await change({ action: 'folderDelete', id });
    }
  };
  $('clearSelected').onclick = () => clear([...selected]);
  $('clearAll').onclick = () => clear(state.scratchpads.map(e => e.id));
  $('clear').onclick = () => clear([active]);
  $('convert').onclick = async () => {
    if (!(await flush())) return;
    ask(
      'Convert to permanent note',
      `<label>Title<input name="title" required maxlength="160" value="${escape($('body').value.split('\n')[0].slice(0, 100))}"></label><label>Destination folder<select name="folderId">${folderOptions(state.noteFolders)}</select></label><label>Or create a new note folder<input name="newFolder" maxlength="160"></label>`,
      async v => {
        let destination = v.folderId;
        if (v.newFolder.trim()) {
          const known = new Set(state.noteFolders.map(f => f.id));
          if (!(await change({ action: 'noteFolderCreate', title: v.newFolder }))) return false;
          destination = state.noteFolders.find(f => !known.has(f.id)).id;
        }
        if (!(await change({ action: 'convert', id: active, title: v.title, folderId: destination })))
          return false;
        await open(state.scratchpads[0]?.id || '');
        return true;
      }
    );
  };
  $('privacy').onclick = () => window.pagePrivacy?.open();
  $('main').onclick = async e => {
    e.preventDefault();
    if (await flush()) transport.focusMain?.();
  };
  window.addEventListener('blur', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
  });
  await refresh();
  // Opening the Scratchpad should mean you can type straight away.
  if (!state.scratchpads.length) state = await transport.change({ action: 'create', folderId: '' });
  if (selectedId && state.scratchpads.some(e => e.id === selectedId)) await open(selectedId);
  else if (active) await open(active);
  status('Saved');
  window.pagePrivacy?.configure({ saveDefault: mode => change({ action: 'privacy', mode }) });
  const unsubscribe = transport.onChange?.(() => {
    if (!dirty && !busy) refresh().catch(() => lock());
  });
  function lock() {
    dead = true;
    clearTimeout(timer);
    root.innerHTML = '<h1>Notebook locked</h1><p>Reopen Scratchpad from your unlocked main notebook.</p>';
    unsubscribe?.();
    window.pagePrivacy?.disable();
  }
  return {
    flush,
    open,
    refresh,
    lock,
    get dirty() {
      return dirty || !!busy;
    }
  };
};
