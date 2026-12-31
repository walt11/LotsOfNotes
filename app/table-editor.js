// Editing a table is one native undo step. The menu lives outside the note.
(() => {
  'use strict';

  const backgrounds = {Red:'#ffb5af',Orange:'#ffd2a1',Yellow:'#ffe49a',Green:'#d2edb3',Blue:'#b8d9f9',
    Pink:'#f7bfd4',Purple:'#d7c6f3',Gray:'#d2d6dc',Clear:''};
  const actions = [
    ['row-above', 'Insert row above'], ['row-below', 'Insert row below'],
    ['column-left', 'Insert column left'], ['column-right', 'Insert column right'],
    ['merge','Merge cells'],['background','Cell background'],['copy-table','Copy table'],
    ['delete-row', 'Delete row'], ['delete-column', 'Delete column'], ['reset-widths', 'Reset column widths'], ['delete-table', 'Delete table']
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

  const limit = n => Math.min(2048, Math.max(54, Math.round(n)));
  function columns(table) {
    return Array.from(table.querySelectorAll(':scope > colgroup > col'));
  }
  // Pointer and bounding rect coordinates include note zoom. Stored widths
  // are logical CSS pixels and must also work on devices at a different zoom.
  function zoomOf(table) {
    const width = table.offsetWidth, rendered = table.getBoundingClientRect().width;
    // WebKit can already report rects in unzoomed coordinates.
    if (!width || !rendered || Math.abs(rendered-width) < 1) return 1;
    return table.currentCSSZoom || rendered / width;
  }
  function measure(table, grid) {
    const cols = columns(table);
    if (cols.length === grid.width && cols.every(c => c.width))
      return cols.map(c => limit(Number(c.width)));
    // Use actual boundaries across all rows. A merged header need not have
    // the same boundaries as the cells below it.
    const edges = new Map(), rtl = getComputedStyle(table).direction === 'rtl';
    for (const {cell,x,w} of grid.cells.values()) {
      if (edges.has(x) && edges.has(x+w)) continue;
      const rect = cell.getBoundingClientRect();
      edges.set(x, rtl ? -rect.right : rect.left);
      edges.set(x+w, rtl ? -rect.left : rect.right);
    }
    const widths = [], zoom = zoomOf(table);
    let start = 0;
    for (let end=1; end<=grid.width; end++) {
      if (!edges.has(end)) continue;
      const size = limit((edges.get(end)-edges.get(start))/(end-start)/zoom);
      while (start < end) { widths.push(size); start++; }
    }
    return widths;
  }
  // A block-displayed table scrolls on small screens, but its anonymous
  // inner table may shrink col widths. Constrain the cells in the view only.
  function applyWidths(table) {
    const cols = columns(table);
    if (!cols.length || !cols.every(col=>col.width)) return;
    const grid = layout(table);
    if (!grid || grid.width !== cols.length) return;
    const offsets = [0];
    for (const col of cols) offsets.push(offsets.at(-1)+Number(col.width));
    for (const {cell,x,w} of grid.cells.values()) {
      cell.style.setProperty('--lon-cell-width',(offsets[x+w]-offsets[x])+'px');
    }
  }
  function setWidths(table, widths) {
    table.querySelectorAll(':scope > colgroup').forEach(group => group.remove());
    if (!widths) {
      for (const row of table.rows) for (const cell of row.cells) cell.style.removeProperty('--lon-cell-width');
      return;
    }
    const group = document.createElement('colgroup');
    for (const width of widths) {
      const col = document.createElement('col');
      col.width = String(width);
      group.append(col);
    }
    table.insertBefore(group, table.tHead || table.tBodies[0] || table.tFoot || null);
    applyWidths(table);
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
  function mount(root, visual, {canEdit, beforeChange, changed, toolbarButton, insertHTML, copyTable}) {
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
    const mainOptions = [...menu.children];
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
    // Keep the handle and guide out of the editable HTML. Only commit on
    // release so a cancelled drag never dirties the note or its undo stack.
    const grip = document.createElement('div');
    grip.dataset.lonColumnGrip = '';
    grip.role = 'separator';
    grip.setAttribute('aria-orientation','vertical');
    grip.setAttribute('aria-label','Resize column');
    grip.setAttribute('aria-valuemin','54');
    grip.setAttribute('aria-valuemax','2048');
    grip.tabIndex = 0;
    grip.title = 'Drag to resize column, or use the arrow keys';
    grip.hidden = true;
    root.append(grip);
    let drag = null;
    const fixedOffset = () => window.LotsPopovers?.fixedOffset?.() || {x:0,y:0};
    function positionGrip(cell) {
      if (drag) return;
      grip.hidden = true;
      if (!cell?.isConnected || !canEdit() || !menu.hidden) return;
      const table = cell.closest('table');
      const box = table.getBoundingClientRect(), rect = cell.getBoundingClientRect();
      const page = (root.querySelector('.lon-page-scroll') || root).getBoundingClientRect();
      const edge = getComputedStyle(table).direction === 'rtl' ? rect.left : rect.right;
      const top = Math.max(rect.top,page.top), bottom = Math.min(rect.bottom,page.bottom);
      if (edge < Math.max(page.left,box.left)-1 || edge > Math.min(page.right,box.right)+1 || bottom-top<12) return;
      const fixed = fixedOffset();
      grip.style.left = (edge+fixed.x)+'px';
      grip.style.top = (fixed.y+(top+bottom)/2)+'px';
      grip.setAttribute('aria-valuenow', String(limit(rect.width/cell.colSpan/zoomOf(table))));
      grip.hidden = false;
    }
    function edgeCell(e) {
      const cell = cellOf(e.target);
      if (!cell || !canEdit() || e.target.closest('input,button,[data-lon-attachment-ui]')) return;
      const rect = cell.getBoundingClientRect();
      const rtl = getComputedStyle(cell.closest('table')).direction === 'rtl';
      if (Math.abs(e.clientX - (rtl ? rect.left : rect.right)) <= 5) return cell;
      if (Math.abs(e.clientX - (rtl ? rect.right : rect.left)) <= 5) {
        const grid = layout(cell.closest('table')), at = grid?.cells.get(cell);
        if (at) return grid.slots[at.y][at.x-1]?.cell;
      }
    }
    function sizing(cell) {
      if (!cell || !canEdit() || !visual.contains(cell)) return;
      const table = cell.closest('table'), grid = layout(table), at = grid?.cells.get(cell);
      if (!at || grid.width > 1000) return;
      const widths = measure(table,grid);
      const index = at.x+at.w-1;
      const sign = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
      return {cell,table,widths,index,sign,zoom:zoomOf(table),start:widths[index]};
    }
    function commit(state, width) {
      if (!canEdit() || !visual.contains(state.cell) || state.cell.closest('table') !== state.table ||
          width === state.start) return;
      state.widths[state.index] = width;
      beforeChange();
      setWidths(state.table,state.widths);
      changed();
      positionGrip(active);
    }
    function begin(e) {
      if (drag || e.button !== 0 || e.isPrimary === false && e.isTrusted) return;
      const cell = e.target === grip ? active : edgeCell(e);
      const state = sizing(cell);
      if (!state) return;
      e.preventDefault(); e.stopPropagation();
      closeMenu();
      const rect = cell.getBoundingClientRect();
      const bounds = state.table.getBoundingClientRect();
      const area = (root.querySelector('.lon-page-scroll') || root).getBoundingClientRect();
      const top = Math.max(bounds.top,area.top);
      drag = {...state,id:e.pointerId,x:e.clientX,width:state.start,
              edge:state.sign === 1 ? rect.right : rect.left};
      grip.hidden = false;
      grip.classList.add('lon-sizing');
      grip.style.top = (top+fixedOffset().y)+'px';
      grip.style.height = Math.max(1,Math.min(bounds.bottom,area.bottom)-top)+'px';
      if (e.isTrusted) grip.setPointerCapture(e.pointerId);
      move(e);
    }
    function move(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const {start,sign,x,edge} = drag;
      drag.width = limit(start + sign*(e.clientX-x)/drag.zoom);
      grip.style.left = fixedOffset().x+edge+sign*(drag.width-start)*drag.zoom+'px';
      grip.dataset.size = drag.width+' px';
      grip.setAttribute('aria-valuenow',String(drag.width));
    }
    function finish(e, save) {
      if (!drag || (e && drag.id !== e.pointerId)) return;
      if (save) move(e);
      const state = drag;
      drag = null;
      if (grip.hasPointerCapture(state.id)) grip.releasePointerCapture(state.id);
      grip.classList.remove('lon-sizing');
      grip.style.height = '';
      delete grip.dataset.size;
      if (save) commit(state,state.width);
      positionGrip(active);
    }
    grip.onpointerdown = begin;
    grip.onpointermove = move;
    grip.onpointerup = e => finish(e,true);
    grip.onpointercancel = grip.onlostpointercapture = e => finish(e,false);
    grip.onkeydown = e => {
      if (e.key === 'Escape') { finish(null,false); return; }
      if (!['ArrowRight','ArrowLeft'].includes(e.key)) return;
      e.preventDefault();
      const state = sizing(active);
      if (state) commit(state,limit(state.start+state.sign*(e.key==='ArrowRight'?1:-1)*(e.shiftKey?1:10)));
    };
    visual.addEventListener('pointerdown', begin, true);
    visual.addEventListener('pointermove', e => {
      if (!drag && !e.buttons && e.pointerType === 'mouse')
        visual.classList.toggle('lon-column-edge',!!edgeCell(e));
    });
    visual.addEventListener('pointerleave',()=>visual.classList.remove('lon-column-edge'));
    root.addEventListener('keydown', e => {
      if (drag && e.key === 'Escape') { e.preventDefault(); finish(null,false); }
    }, true);
    function closeMenu() {
      if (active && !menu.hidden) schedule();
      disposeMenu?.(); disposeMenu = null; menu.hidden = true;
      if (menu.firstElementChild!==mainOptions[0]) menu.replaceChildren(...mainOptions);
      trigger.setAttribute('aria-expanded', 'false');
      toolbarButton?.removeAttribute('aria-expanded');
    }
    const highlighted = new Set();
    function clearSelectionPaint() {
      for (const cell of highlighted) cell.removeAttribute('data-lon-selected-cell');
      highlighted.clear();
    }
    function paintSelection() {
      clearSelectionPaint();
      const sel = getSelection();
      if (!active || sel.isCollapsed || cellOf(sel.anchorNode) === cellOf(sel.focusNode)) return;
      const grid = layout(active.closest('table'));
      rememberCells(grid);
      const area = rectangle(grid,true);
      if (!area || area.cells.size < 2) return;
      for (const cell of area.cells) {
        cell.setAttribute('data-lon-selected-cell','');
        highlighted.add(cell);
      }
    }
    function reset() {
      clearSelectionPaint();
      finish(null,false); grip.hidden = true;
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
      positionGrip(active);
      const cell = active.getBoundingClientRect();
      const table = active.closest('table').getBoundingClientRect();
      const area = (root.querySelector('.lon-page-scroll') || root).getBoundingClientRect();
      const fixed = fixedOffset();
      const view = window.LotsPopovers?.viewport?.(fixed) || {left:0,top:0,right:innerWidth,bottom:innerHeight};
      const left = Math.max(area.left,view.left), top = Math.max(area.top,view.top);
      const right = Math.min(area.right,view.right), bottom = Math.min(area.bottom,view.bottom);
      if (cell.bottom <= top || cell.top >= bottom || cell.right <= left || cell.left >= right) {
        tools.hidden = true; closeMenu(); return;
      }
      tools.hidden = false;
      const width = tools.offsetWidth, height = tools.offsetHeight, gap = 3;
      // Use the space beside the table where possible. On a narrow display put
      // the button immediately above the active row so the cell's text stays clear.
      const beside = table.right + 14 + width <= right;
      const x = beside ? table.right + 14 : Math.min(cell.right, right) - width;
      const y = beside ? cell.top : cell.top - height - gap >= top ? cell.top - height - gap : cell.bottom + gap;
      tools.style.left = Math.round(fixed.x+Math.max(left, Math.min(x, right - width))) + 'px';
      tools.style.top = Math.round(fixed.y+Math.max(top, Math.min(y, bottom - height))) + 'px';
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
      if (drag || document.activeElement === grip || !menu.hidden || tools.contains(document.activeElement)) return;
      const sel = getSelection();
      const cell = cellOf(sel?.focusNode);
      activate(cell);
      paintSelection();
    }
    // Resolve endpoints against the logical grid, including existing spans.
    // Never merge part of another cell or join a header with a body row.
    // Clearing and shading may cross from the header into the body.
    let corners;
    function rectangle(grid, across = false) {
      if (!grid || !corners?.every(Boolean)) return null;
      const [a,b] = corners.map(({x,y})=>grid.slots[y]?.[x]);
      if (!a || !b) return null;
      const left = Math.min(a.x,b.x), right = Math.max(a.x+a.w,b.x+b.w);
      const top = Math.min(a.y,b.y), bottom = Math.max(a.y+a.h,b.y+b.h);
      if (right-left>999 || bottom-top>999 ||
          (!across && grid.rows[top].parentNode!==grid.rows[bottom-1].parentNode)) return null;
      const cells = new Set();
      for (let y=top;y<bottom;y++) for (let x=left;x<right;x++) {
        const item = grid.slots[y][x];
        if (!item || item.x<left || item.y<top || item.x+item.w>right || item.y+item.h>bottom) return null;
        cells.add(item.cell);
      }
      return {cells,left,top,width:right-left,height:bottom-top};
    }
    function mergeCells(area) {
      const [first,...others] = area.cells;
      for (const cell of others) {
        if (cell.textContent || cell.querySelector(':not(br)')) {
          if (first.textContent || first.querySelector(':not(br)')) first.append(document.createElement('br'));
          else first.replaceChildren();
          first.append(...cell.childNodes);
        }
        cell.remove();
      }
      first.colSpan=area.width;
      first.rowSpan=area.height;
      return {x:area.left,y:area.top};
    }
    function permitted(action, grid, at, nextBody = false) {
      if (action === 'merge') return rectangle(grid)?.cells.size>1;
      if (action === 'background') return !!rectangle(grid,true);
      if (action === 'copy-table') return !!copyTable;
      if (action === 'reset-widths') return !!active?.closest('table')?.querySelector(':scope > colgroup > col[width]');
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
    function rememberCells(grid) {
      const sel = getSelection();
      const start = cellOf(sel.anchorNode), end = cellOf(sel.focusNode);
      corners = grid && (active===start || active===end) && grid.cells.has(start) && grid.cells.has(end)
        ? [grid.cells.get(start),grid.cells.get(end)] : [grid?.cells.get(active),grid?.cells.get(active)];
    }
    function editCount(action,area) {
      if (!area || area.cells.size<2) return 1;
      if (action.includes('row')) return area.height;
      if (action.includes('column')) return area.width;
      return 1;
    }
    function batchAllowed(action,area,grid) {
      const count = editCount(action,area);
      if (count===1) return true;
      if (action==='delete-row' && count>=grid.rows.length) return false;
      if (action==='delete-column' && count>=grid.width) return false;
      // Recompute span positions on the detached copy for each edit.
      return count * grid.width * grid.rows.length <= 2000000;
    }
    function openMenu({point, anchor = point ? active : trigger, keyboard = false} = {}) {
      if (!active || !visual.contains(active) || !canEdit()) {reset(); return;}
      closeMenu();
      const table = active.closest('table'), grid = layout(table);
      rememberCells(grid);
      const area = rectangle(grid);
      for (const item of menu.children) {
        const action = item.dataset.tableAction;
        const count = editCount(action,area);
        const label = actions.find(([key])=>key===action)[1];
        item.textContent = count>1 ? label.replace(/row|column/,word=>count+' '+word+'s') : label;
        item.disabled = !permitted(action, grid, grid?.cells.get(active)) || !batchAllowed(action,area,grid);
      }
      grip.hidden = true;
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
      if (action === 'copy-table') {
        copyTable?.(table);
        return true;
      }
      if (action.startsWith('paint-')) {
        const shade = action.slice(6), area = rectangle(layout(table),true);
        if (!area || !Object.hasOwn(backgrounds,shade)) return false;
        beforeChange();
        for (const cell of area.cells) cell.style.backgroundColor=backgrounds[shade];
        changed();
        return true;
      }
      if (action === 'reset-widths') {
        if (!permitted(action)) return false;
        beforeChange();
        setWidths(table,null);
        changed(); position();
        return true;
      }
      let replacement, target;
      if (action === 'delete-table') {
        replacement = document.createElement('p'); replacement.append(document.createElement('br'));
      } else {
        replacement = table.cloneNode(true);
        for (const cell of replacement.querySelectorAll('[data-lon-selected-cell]')) cell.removeAttribute('data-lon-selected-cell');
        // Native editing history and the HTML parser need only the underlying file links.
        for (const ui of replacement.querySelectorAll('[data-lon-attachment-ui]')) {
          const chip = ui.parentElement;
          if (chip?.getAttribute('role') === 'presentation') {
            chip.setAttribute('role', chip.hasAttribute('data-lon-image') ? 'button' : 'link'); chip.tabIndex = 0;
          }
          ui.remove();
        }
        const selected = replacement.rows[rowIndex]?.cells[columnIndex];
        let grid = layout(replacement);
        const area = nextBody ? null : rectangle(grid);
        if (!batchAllowed(action,area,grid)) return false;
        const count = editCount(action,area);
        for (let index=0;index<count;index++) {
          if (index) grid = layout(replacement);
          if (!grid) return false;
          let at = grid.cells.get(selected);
          if (count>1) {
            const x = area.left + (action==='column-right' ? area.width-1 : 0);
            const y = area.top + (action==='row-below' ? area.height-1 : 0);
            at = {x,y,w:1,h:1};
          }
          if (!permitted(action, grid, at, nextBody)) return false;
          if (grid.missing) fillMissing(grid);
          const cols = columns(replacement);
          if (cols.length === grid.width && cols.every(c=>c.width) && ['column-left','column-right','delete-column'].includes(action)) {
            const widths = cols.map(col=>Number(col.width));
            if (action === 'delete-column') widths.splice(at.x,1);
            else widths.splice(at.x + (action === 'column-right' ? at.w : 0),0,100);
            setWidths(replacement,widths);
          }
          switch (action) {
            case 'merge': target = mergeCells(rectangle(grid)); break;
            case 'row-above': target = insertRow(grid, at, false); break;
            case 'row-below': target = insertRow(grid, at, true, nextBody); break;
            case 'column-left': target = insertColumn(grid, at, false); break;
            case 'column-right': target = insertColumn(grid, at, true); break;
            case 'delete-row': target = deleteRow(grid, at); break;
            case 'delete-column': target = deleteColumn(grid, at); break;
            default: return false;
          }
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
      if (target) applyWidths(inserted);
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
      if (item?.disabled || !item) return;
      if (item.dataset.tableAction==='background') {
        const palette = document.createDocumentFragment();
        for (const [name,color] of Object.entries(backgrounds)) {
          const option = button(name);
          option.dataset.tableAction = 'paint-'+name;
          option.setAttribute('role','menuitem');
          option.style.borderInlineStart='14px solid '+(color || 'transparent');
          palette.append(option);
        }
        menu.replaceChildren(palette);
        menu.firstElementChild.focus({preventScroll:true});
        return;
      }
      perform(item.dataset.tableAction);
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
      if (!highlighted.has(cell)) { placeCaret(visual, cell); activate(cell); }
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
      if (e.relatedTarget && e.relatedTarget !== grip && !visual.contains(e.relatedTarget) && !menu.contains(e.relatedTarget) && !tools.contains(e.relatedTarget)) reset();
    });
    function clearSelectedCells(event) {
      if (!event.cancelable || event.defaultPrevented || !canEdit() || event.isComposing) return;
      const sel = getSelection();
      const first = cellOf(sel.anchorNode), last = cellOf(sel.focusNode);
      if (!first || !last || first===last || first.closest('table')!==last.closest('table')) return;
      const grid = layout(first.closest('table'));
      activate(last);
      rememberCells(grid);
      const area = rectangle(grid,true);
      // A linear browser delete can erase unrelated cells at the ends of rows.
      event.preventDefault();
      if (!area || area.cells.size < 2) return;
      beforeChange();
      clearSelectionPaint();
      for (const cell of area.cells) cell.replaceChildren(document.createElement('br'));
      placeCaret(visual,first);
      changed();
    }
    visual.addEventListener('beforeinput',e=>{
      if (e.inputType==='deleteContentBackward' || e.inputType==='deleteContentForward') clearSelectedCells(e);
    });
    visual.addEventListener('keydown', e => {
      if ((e.key==='Backspace' || e.key==='Delete') && !e.metaKey && !e.ctrlKey && !e.altKey)
        clearSelectedCells(e);
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.defaultPrevented && !e.isComposing && canEdit()) {
        const selected = cellOf(getSelection()?.focusNode);
        if (!selected) return;
        e.preventDefault(); e.stopImmediatePropagation();
        activate(selected);
        rememberCells(layout(selected.closest('table')));
        perform(e.altKey ? (e.shiftKey?'column-left':'column-right') : (e.shiftKey?'row-above':'row-below'));
        return;
      }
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
      editSelection(action) {
        const cell=cellOf(getSelection()?.focusNode);
        if (!cell || !canEdit()) return false;
        activate(cell);
        return perform(action);
      },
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
  window.LotsTableEditor = Object.freeze({mount,applyWidths});
})();
