'use strict';
// Visual assistance only. These controls never inspect, transmit or log page content.
(() => {
  let mode = 'OFF',
    defaultMode = 'OFF',
    regions = [],
    selecting = false,
    paused = false,
    config = {},
    initialized = false;
  const layer = document.createElement('div');
  layer.id = 'privacyLayer';
  layer.setAttribute('popover', 'manual');
  layer.hidden = true;
  layer.innerHTML =
    '<div id="privacyToolbar" role="region" aria-label="Page privacy controls"><button id="privacyToggle" type="button" aria-expanded="false" aria-controls="privacyPanel"><span class="privacy-dot"></span><span id="privacyState">Page privacy</span></button><div id="privacyPanel" hidden><div class="privacy-row"><label>Mode<select id="privacyMode"><option value="OFF">Off</option><option value="SELECTIVE_BLUR">Selective blur</option><option value="REVERSE_REVEAL">Reverse reveal</option></select></label><label>New pages<select id="privacyDefault"><option value="OFF">Off</option><option value="SELECTIVE_BLUR">Selective blur</option><option value="REVERSE_REVEAL">Reverse reveal</option></select></label></div><div class="privacy-row"><button id="privacySelect">Select region</button><button id="privacyPause">Temporarily reveal</button><button id="privacyReset">Reset</button><button id="privacyExit" class="privacy-exit">Exit</button></div><small>Hides parts of this screen only. It does not encrypt anything. In Reverse reveal, press Select region and drag over what you want to see.</small><span id="privacyNotice" role="status"></span></div></div><div id="privacyMasks"></div><div id="privacySelection" hidden></div>';
  document.body.append(layer);
  const $ = id => document.getElementById(id),
    toolbar = $('privacyToolbar'),
    masks = $('privacyMasks');
  // Collapsed, the bar is one small button, so it never covers the app.
  function setExpanded(expanded) {
    $('privacyPanel').hidden = !expanded;
    $('privacyToggle').setAttribute('aria-expanded', String(expanded));
  }
  function show() {
    layer.hidden = false;
    if (typeof layer.showPopover === 'function' && !layer.matches(':popover-open')) layer.showPopover();
  }
  function clamp(r) {
    return {
      x: Math.max(0, Math.min(innerWidth - 10, r.x)),
      y: Math.max(0, Math.min(innerHeight - 10, r.y)),
      w: Math.max(10, Math.min(innerWidth - r.x, r.w)),
      h: Math.max(10, Math.min(innerHeight - r.y, r.h))
    };
  }
  function geometry(r) {
    if (r.anchor?.isConnected) {
      const b = r.anchor.getBoundingClientRect();
      return { x: b.x + r.rx * b.width, y: b.y + r.ry * b.height, w: r.rw * b.width, h: r.rh * b.height };
    }
    return { x: r.x, y: r.y - (scrollY - r.scrollY), w: r.w, h: r.h };
  }
  function anchor(rect) {
    layer.style.visibility = 'hidden';
    let target = document.elementFromPoint(rect.x + rect.w / 2, rect.y + rect.h / 2);
    layer.style.visibility = '';
    target = target?.closest('.card,.stat,label,textarea,pre,.notepad-editor') || target;
    const b = target?.getBoundingClientRect();
    return b?.width && b?.height
      ? {
          ...rect,
          scrollY,
          anchor: target,
          rx: (rect.x - b.x) / b.width,
          ry: (rect.y - b.y) / b.height,
          rw: rect.w / b.width,
          rh: rect.h / b.height
        }
      : { ...rect, scrollY };
  }
  function box(rect, className, regionIndex) {
    const e = document.createElement('div');
    e.className = className;
    e.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${Math.max(0, rect.w)}px;height:${Math.max(0, rect.h)}px`;
    if (regionIndex !== undefined) {
      e.dataset.region = regionIndex;
      e.tabIndex = 0;
      e.setAttribute('role', 'group');
      e.setAttribute(
        'aria-label',
        'Privacy region. Arrow keys move; Shift and arrows resize; Delete removes.'
      );
      e.innerHTML =
        '<button class="privacy-remove" aria-label="Remove region">×</button><span class="privacy-resize" aria-hidden="true">↘</span>';
    }
    return e;
  }
  function render() {
    masks.replaceChildren();
    $('privacyMode').value = mode;
    $('privacyDefault').value = defaultMode;
    $('privacyState').textContent = paused
      ? 'Privacy temporarily paused'
      : mode === 'REVERSE_REVEAL'
        ? 'Reverse reveal active'
        : mode === 'SELECTIVE_BLUR'
          ? 'Selective blur active'
          : 'Privacy off';
    $('privacyPause').textContent = paused ? 'Hide again' : 'Temporarily reveal';
    layer.classList.toggle('privacy-selecting', selecting);
    if (mode === 'OFF' || paused) return;
    if (mode === 'REVERSE_REVEAL') {
      if (!regions.length) masks.append(box({ x: 0, y: 0, w: innerWidth, h: innerHeight }, 'privacy-mask'));
      else {
        const r = clamp(geometry(regions[0]));
        for (const p of [
          { x: 0, y: 0, w: innerWidth, h: r.y },
          { x: 0, y: r.y + r.h, w: innerWidth, h: innerHeight - r.y - r.h },
          { x: 0, y: r.y, w: r.x, h: r.h },
          { x: r.x + r.w, y: r.y, w: innerWidth - r.x - r.w, h: r.h }
        ])
          masks.append(box(p, 'privacy-mask'));
        masks.append(box(r, 'privacy-region privacy-reveal', 0));
      }
    } else regions.forEach((r, i) => masks.append(box(geometry(r), 'privacy-region privacy-mask', i)));
  }
  function setMode(value) {
    if (!['OFF', 'SELECTIVE_BLUR', 'REVERSE_REVEAL'].includes(value)) return;
    mode = value;
    setExpanded(value === 'REVERSE_REVEAL' || !$('privacyPanel').hidden);
    regions = [];
    paused = false;
    selecting = false;
    show();
    render();
  }
  function disable() {
    mode = 'OFF';
    regions = [];
    paused = false;
    selecting = false;
    render();
    if (layer.matches(':popover-open')) layer.hidePopover();
    layer.hidden = true;
  }
  function addRegion(rect) {
    const r = anchor(clamp(rect));
    if (mode === 'REVERSE_REVEAL') regions = [r];
    else regions.push(r);
    selecting = false;
    render();
  }
  $('privacyToggle').onclick = () => setExpanded($('privacyPanel').hidden);
  $('privacyMode').onchange = e => setMode(e.target.value);
  $('privacySelect').onclick = () => {
    if (mode === 'OFF') setMode('SELECTIVE_BLUR');
    paused = false;
    selecting = true;
    render();
    $('privacyNotice').textContent = 'Drag a region on the page. Press Escape to cancel selection.';
  };
  $('privacyReset').onclick = () => {
    regions = [];
    paused = false;
    render();
  };
  $('privacyExit').onclick = disable;
  $('privacyPause').onclick = () => {
    paused = !paused;
    render();
  };
  $('privacyDefault').onchange = async e => {
    const value = e.target.value;
    try {
      if (!config.saveDefault) throw Error('Unlock the notebook to save this preference');
      if ((await config.saveDefault(value)) === false) throw Error('Preference was not saved');
      defaultMode = value;
      $('privacyNotice').textContent = 'Default saved for new app pages.';
    } catch (error) {
      e.target.value = defaultMode;
      $('privacyNotice').textContent = error.message;
    }
  };
  let gesture = null;
  layer.addEventListener('pointerdown', e => {
    if (e.target.closest('#privacyToolbar')) return;
    const region = e.target.closest('[data-region]');
    if (e.target.closest('.privacy-remove')) {
      regions.splice(Number(region.dataset.region), 1);
      render();
      return;
    }
    if (!selecting && !region) return;
    const index = region ? Number(region.dataset.region) : null;
    gesture = {
      x: e.clientX,
      y: e.clientY,
      index,
      start: index !== null ? geometry(regions[index]) : null,
      resize: !!e.target.closest('.privacy-resize')
    };
    layer.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  layer.addEventListener('pointermove', e => {
    if (!gesture) return;
    const dx = e.clientX - gesture.x,
      dy = e.clientY - gesture.y;
    if (gesture.index === null) {
      const r = {
        x: Math.min(e.clientX, gesture.x),
        y: Math.min(e.clientY, gesture.y),
        w: Math.abs(dx),
        h: Math.abs(dy)
      };
      $('privacySelection').hidden = false;
      $('privacySelection').style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    } else {
      const r = { ...gesture.start };
      if (gesture.resize) {
        r.w += dx;
        r.h += dy;
      } else {
        r.x += dx;
        r.y += dy;
      }
      regions[gesture.index] = anchor(clamp(r));
      render();
    }
  });
  layer.addEventListener('pointerup', e => {
    if (!gesture) return;
    if (gesture.index === null)
      addRegion({
        x: Math.min(e.clientX, gesture.x),
        y: Math.min(e.clientY, gesture.y),
        w: Math.abs(e.clientX - gesture.x),
        h: Math.abs(e.clientY - gesture.y)
      });
    gesture = null;
    $('privacySelection').hidden = true;
    layer.releasePointerCapture(e.pointerId);
  });
  layer.addEventListener('pointercancel', () => {
    gesture = null;
    selecting = false;
    $('privacySelection').hidden = true;
    render();
  });
  layer.addEventListener('keydown', e => {
    const target = e.target.closest('[data-region]');
    if (!target) return;
    const i = Number(target.dataset.region);
    if (e.key === 'Delete') {
      regions.splice(i, 1);
      render();
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const r = geometry(regions[i]),
      axis = ['ArrowLeft', 'ArrowRight'].includes(e.key) ? (e.shiftKey ? 'w' : 'x') : e.shiftKey ? 'h' : 'y';
    r[axis] += ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -10 : 10;
    regions[i] = anchor(clamp(r));
    render();
    masks.querySelector(`[data-region="${i}"]`)?.focus();
  });
  document.addEventListener('keydown', e => {
    if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      if (config.isUnlocked?.() === false) return;
      show();
      render();
    }
    if (e.key === 'Escape' && selecting) {
      selecting = false;
      gesture = null;
      $('privacySelection').hidden = true;
      render();
    }
  });
  // Re-obscure everything on scroll/resize in reverse mode rather than reveal a different item.
  const reflow = () => {
    if (mode === 'REVERSE_REVEAL') regions = [];
    if (mode !== 'OFF') render();
  };
  window.addEventListener('scroll', reflow, { passive: true, capture: true });
  window.addEventListener('resize', reflow);
  new MutationObserver(() => {
    if (mode === 'REVERSE_REVEAL' && !selecting && !gesture) {
      const disconnected = regions.some(r => r.anchor && !r.anchor.isConnected);
      if (disconnected) {
        regions = [];
        render();
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  window.pagePrivacy = {
    open: () => {
      setExpanded(true);
      if (config.isUnlocked?.() === false) return;
      show();
      render();
    },
    disable,
    setMode,
    addRegion,
    reset: () => {
      regions = [];
      render();
    },
    configure: options => (config = { ...config, ...options }),
    get mode() {
      return mode;
    },
    get regions() {
      return regions.map(geometry);
    }
  };
  window.applyPrivacyDefault = value => {
    defaultMode = ['OFF', 'SELECTIVE_BLUR', 'REVERSE_REVEAL'].includes(value) ? value : 'OFF';
    if (initialized) return;
    initialized = true;
    if (defaultMode !== 'OFF') setMode(defaultMode);
  };
})();
