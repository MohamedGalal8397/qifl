'use strict';
(async () => {
  const root = document.getElementById('scratchRoot');
  try {
    let transport = window.scratchVault;
    if (!transport) {
      if (!window.opener) throw Error('Open Scratchpad from your unlocked main notebook.');
      const channel = await new Promise((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(Error('Your main notebook is unavailable. Open it and launch Scratchpad again.')),
          6000
        );
        const receive = e => {
          if (
            e.source !== opener ||
            e.origin !== location.origin ||
            e.data?.type !== 'daftar:scratch-port' ||
            !e.ports[0]
          )
            return;
          clearTimeout(timeout);
          window.removeEventListener('message', receive);
          resolve(e.ports[0]);
        };
        window.addEventListener('message', receive);
        opener.postMessage(
          { type: 'daftar:scratch-connect' },
          location.origin === 'null' ? '*' : location.origin
        );
      });
      let next = 0;
      const waiting = new Map(),
        listeners = new Set();
      channel.onmessage = e => {
        if (e.data.type === 'changed') {
          listeners.forEach(f => f());
          return;
        }
        if (e.data.type === 'lock') {
          window.scratchWorkspace?.lock();
          return;
        }
        if (e.data.type === 'select') {
          window.scratchWorkspace?.open(e.data.id);
          return;
        }
        const p = waiting.get(e.data.id);
        if (p) {
          waiting.delete(e.data.id);
          clearTimeout(p.timer);
          e.data.error ? p.reject(Error(e.data.error)) : p.resolve(e.data.result);
        }
      };
      const call = (action, request) =>
        new Promise((resolve, reject) => {
          const id = ++next,
            timer = setTimeout(() => {
              waiting.delete(id);
              reject(Error('Main notebook did not respond. Keep this draft and retry.'));
            }, 8000);
          waiting.set(id, { resolve, reject, timer });
          channel.postMessage({ id, action, request });
        });
      transport = {
        read: () => call('read'),
        change: request => call('change', request),
        dirty: value => channel.postMessage({ action: 'dirty', value }),
        onChange: callback => {
          listeners.add(callback);
          return () => listeners.delete(callback);
        },
        focusMain: () => opener.focus()
      };
      setInterval(() => {
        if (opener.closed) window.scratchWorkspace?.lock();
      }, 1000);
    }
    window.scratchWorkspace = await mountScratchpad(
      root,
      transport,
      decodeURIComponent(location.hash.slice(1))
    );
    window.scratchVault?.onSelect(id => window.scratchWorkspace.open(id));
  } catch (error) {
    root.replaceChildren();
    const h = document.createElement('h1');
    h.textContent = 'Scratchpad';
    const p = document.createElement('p');
    p.textContent = error.message;
    const a = document.createElement('a');
    a.href = 'index.html#scratchpad';
    a.textContent = 'Open the notebook in full-page Scratchpad mode';
    root.append(h, p, a);
  }
})();
