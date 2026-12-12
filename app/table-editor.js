// Editing a table is one native undo step. The menu lives outside the note.
(() => {
  'use strict';

  const actions = [
    ['row-above', 'Insert row above'], ['row-below', 'Insert row below'],
    ['column-left', 'Insert column left'], ['column-right', 'Insert column right'],
    ['delete-row', 'Delete row'], ['delete-column', 'Delete column'], ['delete-table', 'Delete table']
  ];

  // Map physical cells to logical positions, including the slots covered by merged cells.
  function layout(table) {
    const rows = Array.from(table.rows), slots = rows.map(() => []), cells = new Map();
    let width = 0, area = 0;
    for (const [y, row] of rows.entries()) {
      let x = 0;
      for (const cell of row.cells) {
        while (slots[y][x]) x++;
        const w = cell.colSpan, h = cell.rowSpan || row.parentElement.rows.length - row.sectionRowIndex;
        area += w * h;
        if (area > 1000000 || y + h > rows.length || rows[y + h - 1].parentElement !== row.parentElement) return null;
        const item = {cell, x, y, w, h};
        for (let r = y; r < y + h; r++) {
          for (let c = x; c < x + w; c++) {
            if (slots[r][c]) return null;
            slots[r][c] = item;
          }
        }
        cells.set(cell, item);
        x += w;
      }
      width = Math.max(width, slots[y].length);
    }
    if (!width || width * rows.length > 1000000) return null;
    return {rows, slots, cells, width, missing:width * rows.length - area};
  }
  // Imported HTML can omit trailing cells. Fill those slots only on the
  // working copy for a structural edit, leaving the original HTML untouched on open.
  function fillMissing(grid) {
    const {rows, slots, cells, width} = grid;
    for (const [y, row] of rows.entries()) {
      const tag = row.parentElement.tagName === 'THEAD' ||
        (row.cells.length && Array.from(row.cells).every(cell => cell.tagName === 'TH')) ? 'th' : 'td';
      for (let x = 0; x < width; x++) {
        if (slots[y][x]) continue;
        const cell = blank(tag), item = {cell, x, y, w:1, h:1};
        if (x >= slots[y].length) row.append(cell);
        else insertAt(row, cell, x, grid);
        cells.set(cell, item); slots[y][x] = item;
      }
    }
  }

  function changeSpan(cell, name, size) {
    if (size === 1) cell.removeAttribute(name);
    else cell.setAttribute(name, String(size));
  }
  function blank(tag) {
    const cell = document.createElement(tag);
    cell.append(document.createElement('br'));
    return cell;
  }
  function insertAt(row, cell, x, grid) {
    const next = Array.from(row.cells).find(other => grid.cells.get(other)?.x >= x);
    row.insertBefore(cell, next || null);
  }
  function insertRow(grid, at, below, nextBody = false) {
    const currentY = nextBody ? grid.rows.length - 1 : at.y;
    const y = currentY + (below ? 1 : 0), current = grid.rows[currentY];
    let group = current.parentElement;
    if (nextBody && group.tagName === 'THEAD') {
      const table = current.closest('table');
      group = table.tBodies[0] || table.createTBody();
    }
    const row = document.createElement('tr');
    group.insertBefore(row, grid.rows[y]?.parentElement === group ? grid.rows[y] : null);
    const crossing = new Set(), ending = new Set();
    for (let x = 0; x < grid.width; x++) {
      const above = grid.slots[y - 1]?.[x];
      if (above && above.y + above.h > y && above.cell.parentElement.parentElement === group) {
        crossing.add(above);
      } else {
        // rowspan=0 covers the rest of its row group. When appending, freeze
        // the previous extent so the new row gets its own editable cells.
        if (above?.cell.rowSpan === 0 && above.cell.parentElement.parentElement === group)
          ending.add(above);
        const type = nextBody && current.parentElement !== group ? 'td' : grid.slots[currentY][x].cell.localName;
        row.append(blank(type));
      }
    }
    for (const item of ending) changeSpan(item.cell, 'rowspan', item.h);
    for (const item of crossing) if (item.cell.rowSpan) changeSpan(item.cell, 'rowspan', item.h + 1);
    return {y, x:nextBody ? 0 : at.x};
  }
  function deleteRow(grid, at) {
    const row = grid.rows[at.y];
    for (const item of new Set(grid.slots[at.y])) {
      if (item.h === 1) continue;
      if (item.cell.rowSpan) changeSpan(item.cell, 'rowspan', item.h - 1);
      if (item.y === at.y) insertAt(grid.rows[at.y + 1], item.cell, item.x, grid);
    }
    row.remove();
    return {y:Math.min(at.y, grid.rows.length - 2), x:at.x};
  }
  function insertColumn(grid, at, right) {
    const x = at.x + (right ? at.w : 0);
    const crossing = new Set();
    for (const [y, row] of grid.rows.entries()) {
      const left = grid.slots[y][x - 1];
      if (left && left.x + left.w > x) crossing.add(left);
      else insertAt(row, blank(grid.slots[y][at.x].cell.localName), x, grid);
    }
    for (const item of crossing) changeSpan(item.cell, 'colspan', item.w + 1);
    return {x, y:at.y};
  }
  function deleteColumn(grid, at) {
    for (const item of new Set(grid.slots.map(row => row[at.x]))) {
      if (item.w > 1) changeSpan(item.cell, 'colspan', item.w - 1);
      else item.cell.remove();
    }
    return {x:Math.min(at.x, grid.width - 2), y:at.y};
  }

  function placeCaret(visual, el) {
    const range = document.createRange(), selection = window.getSelection();
    range.selectNodeContents(el);
    range.collapse(true);
    visual.focus({preventScroll:true});
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function button(label) {
    const node = document.createElement('button');
    node.type = 'button'; node.textContent = label;
    return node;
  }
  let editSequence = 0;
  function mount(root, visual, {canEdit, changed, toolbarButton, insertHTML}) {
    const tools = document.createElement('div'), trigger = button('Table');
    tools.dataset.lonTableTools = ''; tools.hidden = true;
    trigger.dataset.tableTool = 'menu'; trigger.setAttribute('aria-label', 'Table options');
    trigger.setAttribute('aria-haspopup', 'menu'); trigger.setAttribute('aria-expanded', 'false');
    tools.append(trigger);
    const menu = document.createElement('div');
    menu.dataset.lonTableMenu = ''; menu.hidden = true;
    menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Table options');
    for (const [name, label] of actions) {
      const item = button(label);
      item.dataset.tableAction = name; item.setAttribute('role', 'menuitem');
      menu.append(item);
    }
    root.append(tools, menu);

    let active = null, disposeMenu = null, frame = 0;
    function toolbarState(cell) {
      if (!toolbarButton) return;
      const label = cell ? 'Table options' : 'Insert table';
      toolbarButton.title = label;
      toolbarButton.setAttribute('aria-label', label);
      if (cell) toolbarButton.setAttribute('aria-haspopup', 'menu');
      else toolbarButton.removeAttribute('aria-haspopup');
    }
    const cellOf = node => {
      const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      const cell = el?.closest('td,th');
      return cell && visual.contains(cell) && !cell.closest('[contenteditable=false]') ? cell : null;
    };
    function closeMenu() {
      disposeMenu?.(); disposeMenu = null; menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      toolbarButton?.removeAttribute('aria-expanded');
    }
    function reset() {
      closeMenu(); active = null; tools.hidden = true;
      toolbarState(null);
      root.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
    function position() {
      // A synchronous selection change can overtake a scheduled scroll.
      // Keep a single position update so a later reset cancels it reliably.
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!active?.isConnected || !canEdit()) {reset(); return;}
      const cell = active.getBoundingClientRect();
      const table = active.closest('table').getBoundingClientRect();
      const area = (root.querySelector('.lon-page-scroll') || root).getBoundingClientRect();
      const v = window.visualViewport, left = Math.max(area.left, v?.offsetLeft || 0);
      const top = Math.max(area.top, v?.offsetTop || 0);
      const right = Math.min(area.right, (v?.offsetLeft || 0) + (v?.width || innerWidth));
      const bottom = Math.min(area.bottom, (v?.offsetTop || 0) + (v?.height || innerHeight));
      if (cell.bottom <= top || cell.top >= bottom || cell.right <= left || cell.left >= right) {
        tools.hidden = true; closeMenu(); return;
      }
      tools.hidden = false;
      const width = tools.offsetWidth, height = tools.offsetHeight, gap = 3;
      // Use the space beside the table where possible. On a narrow display put
      // the button immediately above the active row so the cell's text stays clear.
      const beside = table.right + gap + width <= right;
      const x = beside ? table.right + gap : Math.min(cell.right, right) - width;
      const y = beside ? cell.top : cell.top - height - gap >= top ? cell.top - height - gap : cell.bottom + gap;
      tools.style.left = Math.round(Math.max(left, Math.min(x, right - width))) + 'px';
      tools.style.top = Math.round(Math.max(top, Math.min(y, bottom - height))) + 'px';
    }
    function schedule() {if (!frame) frame = requestAnimationFrame(position);}
    function activate(cell) {
      if (!canEdit() || !cell) {if (active) reset(); return;}
      if (active !== cell) closeMenu();
      active = cell;
      toolbarState(cell);
      root.addEventListener('scroll', schedule, true);
      window.addEventListener('resize', schedule);
      window.visualViewport?.addEventListener('scroll', schedule);
      window.visualViewport?.addEventListener('resize', schedule);
      position();
    }
    function refresh() {
      if (!canEdit()) {reset(); return;}
      if (!menu.hidden || tools.contains(document.activeElement)) return;
      const sel = getSelection();
      const cell = cellOf(sel?.focusNode);
      activate(cell);
    }
    function permitted(action, grid, at, nextBody = false) {
      if (action === 'delete-table') return true;
      if (!grid || !at) return false;
      // A few cells with very large spans can describe a million blank slots.
      // Avoid manufacturing that many DOM nodes during a single ordinary edit.
      if (grid.missing > 10000) return false;
      if (action === 'delete-row') return grid.rows.length > 1;
      if (action === 'delete-column') return grid.width > 1;
      // The note serializer accepts spans up to 999. Do not create a larger
      // span that would silently become an ordinary cell the next time it opens.
      if (action === 'row-above' || action === 'row-below') {
        if (grid.width + grid.missing > 10000 || grid.width * (grid.rows.length + 1) > 1000000) return false;
        const y = nextBody ? grid.rows.length : at.y + Number(action === 'row-below');
        if (nextBody && grid.rows.at(-1).parentElement.tagName === 'THEAD') return true;
        return !grid.slots[y - 1]?.some(item => item.cell.rowSpan
          ? item.h >= 999 && item.y + item.h > y
          : item.h > 999 && item.y + item.h === y && action === 'row-below');
      }
      if (grid.rows.length + grid.missing > 10000 || (grid.width + 1) * grid.rows.length > 1000000) return false;
      const x = at.x + (action === 'column-right' ? at.w : 0);
      return !grid.slots.some(row => row[x - 1]?.w >= 999 && row[x - 1].x + row[x - 1].w > x);
    }
    function openMenu({point, anchor = point ? active : trigger, keyboard = false} = {}) {
      if (!active || !visual.contains(active) || !canEdit()) {reset(); return;}
      closeMenu();
      const table = active.closest('table'), grid = layout(table);
      for (const item of menu.children) item.disabled = !permitted(item.dataset.tableAction, grid, grid?.cells.get(active));
      menu.hidden = false; trigger.setAttribute('aria-expanded', 'true');
      if (anchor === toolbarButton) toolbarButton.setAttribute('aria-expanded', 'true');
      if (window.LotsPopovers) {
        disposeMenu = window.LotsPopovers.attach(menu, anchor, {point, boundary:root, dismiss:closeMenu});
      } else {
        const rect = anchor.getBoundingClientRect();
        menu.style.left = (point?.x ?? rect.left) + 'px';
        menu.style.top = (point?.y ?? rect.bottom) + 'px';
      }
      if (keyboard) menu.querySelector('button:enabled')?.focus({preventScroll:true});
    }
    function perform(action, nextBody = false) {
      if (!active || !canEdit() || !visual.contains(active)) {reset(); return false;}
      closeMenu();
      const table = active.closest('table'), oldRows = Array.from(table.rows);
      const rowIndex = oldRows.indexOf(active.parentElement), columnIndex = active.cellIndex;
      let replacement, target;
      if (action === 'delete-table') {
        replacement = document.createElement('p'); replacement.append(document.createElement('br'));
      } else {
        replacement = table.cloneNode(true);
        // Native editing history and the HTML parser need only the underlying file links.
        for (const ui of replacement.querySelectorAll('[data-lon-attachment-ui]')) {
          const chip = ui.parentElement;
          if (chip?.getAttribute('role') === 'presentation') {
            chip.setAttribute('role', chip.hasAttribute('data-lon-image') ? 'button' : 'link'); chip.tabIndex = 0;
          }
          ui.remove();
        }
        const selected = replacement.rows[rowIndex]?.cells[columnIndex];
        const grid = layout(replacement);
        const at = grid?.cells.get(selected);
        if (!permitted(action, grid, at, nextBody)) return false;
        if (grid.missing) fillMissing(grid);
        switch (action) {
          case 'row-above': target = insertRow(grid, at, false); break;
          case 'row-below': target = insertRow(grid, at, true, nextBody); break;
          case 'column-left': target = insertColumn(grid, at, false); break;
          case 'column-right': target = insertColumn(grid, at, true); break;
          case 'delete-row': target = deleteRow(grid, at); break;
          case 'delete-column': target = deleteColumn(grid, at); break;
          default: return false;
        }
      }
      const token = String(++editSequence);
      replacement.dataset.lonEditedTable = token;
      const range = document.createRange(), selection = getSelection();
      visual.focus({preventScroll:true});
      // WebKit treats a block-displayed scrolling table as a range of
      // ordinary paragraphs, inserting the replacement into the first cell.
      // Restore native table layout for the single editing transaction.
      visual.classList.add('lon-replacing-table');
      try {
        range.selectNode(table);
        selection.removeAllRanges(); selection.addRange(range);
        const container = document.createElement('div');
        container.append(replacement);
        if (!insertHTML(container)) {placeCaret(visual, active); return false;}
      } finally {
        visual.classList.remove('lon-replacing-table');
      }
      const inserted = visual.querySelector('[data-lon-edited-table="' + token + '"]');
      if (!inserted) {reset(); return false;}
      inserted.removeAttribute('data-lon-edited-table');
      const next = target && layout(inserted)?.slots[target.y]?.[target.x]?.cell;
      placeCaret(visual, next || inserted);
      activate(next); changed();
      return true;
    }
    // Keep the live selection while using a pointing device. Keyboard menu focus is
    // independent of the bookmarked active cell, including in a right-click menu.
    tools.addEventListener('pointerdown', e => e.preventDefault());
    menu.addEventListener('pointerdown', e => e.preventDefault());
    // A touch handled by WebKit or a programmatic click also has detail 0.
    // Taking focus here dismisses the phone keyboard and moves the anchor
    // during layout. Transfer focus only from a focused keyboard control.
    trigger.onclick = e => menu.hidden ? openMenu({keyboard:e.detail === 0 && document.activeElement === trigger}) : closeMenu();
    menu.onclick = e => {
      const item = e.target.closest('button[data-table-action]');
      if (item && !item.disabled) perform(item.dataset.tableAction);
    };
    menu.onkeydown = e => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        closeMenu();
        if (active) placeCaret(visual, active);
        if (e.key === 'Escape') e.preventDefault();
        return;
      }
      const items = Array.from(menu.querySelectorAll('button:enabled'));
      if (!items.length || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      let index = items.indexOf(document.activeElement);
      if (e.key === 'Home') index = 0;
      else if (e.key === 'End') index = items.length - 1;
      else index = (index + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      items[index].focus({preventScroll:true});
    };
    visual.addEventListener('contextmenu', e => {
      const cell = cellOf(e.target);
      if (!canEdit() || !cell || e.target.closest('button,input,select,[data-lon-attachment-ui]')) return;
      e.preventDefault();
      placeCaret(visual, cell); activate(cell);
      openMenu({point:{x:e.clientX, y:e.clientY}});
    });
    visual.addEventListener('click', e => activate(cellOf(e.target)));
    visual.addEventListener('keyup', refresh);
    // The editor root can outlive a note. Scope the global selection listener
    // to focus within this editor, including its menu.
    const selectionChange = () => {
      if (!root.isConnected) {reset(); document.removeEventListener('selectionchange', selectionChange); return;}
      if (active || visual.contains(document.activeElement) || visual.contains(getSelection()?.anchorNode)) refresh();
    };
    document.addEventListener('selectionchange', selectionChange);
    root.addEventListener('focusout', e => {
      if (e.relatedTarget && !visual.contains(e.relatedTarget) && !menu.contains(e.relatedTarget) && !tools.contains(e.relatedTarget)) reset();
    });
    visual.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !canEdit() ||
          e.target.closest('button,input,select,[contenteditable=false]')) return;
      const cell = cellOf(getSelection()?.focusNode);
      if (e.key === 'Escape' && !menu.hidden) {
        e.preventDefault();
        closeMenu();
        if (!cell && active?.isConnected) placeCaret(visual, active);
        return;
      }
      if (!cell) return;
      if (e.key === 'F10' && e.shiftKey) {e.preventDefault(); activate(cell); openMenu({keyboard:true}); return;}
      if (e.key !== 'Tab') return;
      const cells = Array.from(cell.closest('table').rows).flatMap(row => Array.from(row.cells));
      const i = cells.indexOf(cell), next = cells[i + (e.shiftKey ? -1 : 1)];
      if (next) {
        e.preventDefault(); placeCaret(visual, next); activate(next);
        next.scrollIntoView({block:'nearest', inline:'nearest'});
      } else if (!e.shiftKey) {
        activate(cell);
        if (perform('row-below', true)) {e.preventDefault(); active?.scrollIntoView({block:'nearest', inline:'nearest'});}
      }
    });
    return {
      reset, refresh,
      focusCell(cell) {
        placeCaret(visual, cell);
        activate(cell);
      },
      showSelectionOptions(anchor) {
        const cell = cellOf(getSelection()?.focusNode);
        if (!cell || !canEdit()) return false;
        activate(cell);
        openMenu({anchor, keyboard:!visual.contains(document.activeElement)});
        return true;
      }
    };
  }
  window.LotsTableEditor = Object.freeze({mount});
})();
