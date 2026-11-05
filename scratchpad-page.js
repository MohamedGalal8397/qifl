'use strict';
(async () => {
  const root = document.getElementById('scratchRoot'),
    vault = window.scratchVault;
  let workspace = null;
  // Closing always goes through here, so a draft is saved before the window disappears.
  await vault.onClosing(async () => {
    if (!workspace || (await workspace.flush())) await vault.close();
    else await vault.keepOpen();
  });
  try {
    const selected = await vault.ready();
    workspace = await mountScratchpad(
      root,
      {
        read: vault.read,
        change: request => vault.change(request),
        focusMain: vault.focusMain,
        onChange: callback => {
          const stop = vault.onChange(callback);
          return () => stop.then(unlisten => unlisten());
        }
      },
      selected
    );
    await vault.onSelect(id => id && workspace.open(id));
  } catch (error) {
    const heading = document.createElement('h1'),
      message = document.createElement('p');
    heading.textContent = 'Scratchpad';
    message.textContent = window.vaultError(error.message);
    root.replaceChildren(heading, message);
  }
})();
