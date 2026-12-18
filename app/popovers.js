// Place menus in CSS viewport coordinates. An open menu follows its trigger,
// including buttons inside a horizontally scrolling formatting toolbar.
(() => {
  'use strict';
  const padding = 6, gap = 4;
  const clamp = (n, low, high) => Math.max(low, Math.min(n, high));
  // WKWebView reports client rects relative to the visible area when the
  // keyboard pans the page. Fixed CSS positions still use layout coordinates.
  let origin;
  function fixedOffset() {
    const view = window.visualViewport;
    if (!view?.offsetTop && !view?.offsetLeft) return {x:0,y:0};
    if (!origin?.isConnected) {
      origin = document.createElement('div');
      origin.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none';
      document.body.append(origin);
    }
    const rect = origin.getBoundingClientRect();
    return {x:-rect.left,y:-rect.top};
  }
  function viewport(offset = fixedOffset()) {
    const view = window.visualViewport;
    const left = (view?.offsetLeft || 0)-offset.x, top = (view?.offsetTop || 0)-offset.y;
    return {left, top, right:left + (view?.width || document.documentElement.clientWidth),
      bottom:top + (view?.height || document.documentElement.clientHeight)};
  }
  function intersect(a, b, horizontal = true, vertical = true) {
    return {left:horizontal ? Math.max(a.left,b.left) : a.left, right:horizontal ? Math.min(a.right,b.right) : a.right,
      top:vertical ? Math.max(a.top,b.top) : a.top, bottom:vertical ? Math.min(a.bottom,b.bottom) : a.bottom};
  }
  const clips = value => ['auto','scroll','hidden','clip','overlay'].includes(value);
  function visibleRect(trigger, bounds) {
    let rect = intersect(trigger.getBoundingClientRect(), bounds);
    for (let node = trigger.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const css = getComputedStyle(node);
      if (clips(css.overflowX) || clips(css.overflowY)) {
        rect = intersect(rect, node.getBoundingClientRect(), clips(css.overflowX), clips(css.overflowY));
      }
    }
    return rect.right > rect.left && rect.bottom > rect.top ? rect : null;
  }
  function attach(panel, trigger, {point, above = false, boundary, dismiss}) {
    const initial = trigger.getBoundingClientRect();
    const offset = point && {x:point.x - initial.left, y:point.y - initial.top};
    let frame = 0, closed = false;
    const events = new AbortController(), options = {capture:true, signal:events.signal};
    // ResizeObserver runs after layout. Reposition in that delivery so that
    // the first frame at the new size already shows the menu by its button.
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      place();
    });
    function dispose() {
      if (closed) return;
      closed = true;
      events.abort(); observer.disconnect(); cancelAnimationFrame(frame);
    }
    function hide() { dispose(); dismiss(); }
    function place() {
      frame = 0;
      if (closed) return;
      if (!panel.isConnected || !trigger.isConnected) { hide(); return; }
      const fixed = fixedOffset(), bounds = viewport(fixed);
      const edges = boundary ? intersect(bounds,boundary.getBoundingClientRect()) : bounds;
      const rect = visibleRect(trigger,edges);
      if (!rect) { hide(); return; }
      const left = edges.left + padding, right = edges.right - padding;
      const top = edges.top + padding, bottom = edges.bottom - padding;
      if (right <= left || bottom <= top) { hide(); return; }
      panel.style.setProperty('--lots-popover-width', (right - left) + 'px');
      const original = trigger.getBoundingClientRect();
      const x1 = offset ? clamp(original.left + offset.x, rect.left, rect.right) : rect.left;
      const x2 = offset ? x1 : rect.right;
      const y1 = offset ? clamp(original.top + offset.y, rect.top, rect.bottom) : rect.top;
      const y2 = offset ? y1 : rect.bottom;
      const aboveSpace = Math.max(0,y1 - gap - top), belowSpace = Math.max(0,bottom - y2 - gap);
      const fullHeight = Math.max(panel.offsetHeight, panel.scrollHeight + panel.offsetHeight - panel.clientHeight);
      const upward = above ? aboveSpace >= fullHeight || aboveSpace >= belowSpace
        : belowSpace < fullHeight && aboveSpace > belowSpace;
      const room = upward ? aboveSpace : belowSpace;
      panel.style.maxHeight = Math.max(1, room) + 'px';
      const width = panel.offsetWidth, height = panel.offsetHeight;
      // Flip to the trailing edge when the menu would run past the window edge.
      const x = x1 + width <= right ? x1 : x2 - width;
      panel.style.left = Math.round(fixed.x + clamp(x,left,right - width)) + 'px';
      panel.style.top = Math.round(fixed.y + clamp(upward ? y1 - gap - height : y2 + gap,top,bottom - height)) + 'px';
    }
    function schedule() { if (!closed && !frame) frame = requestAnimationFrame(place); }
    document.addEventListener('scroll', event => {
      if (!panel.contains(event.target)) schedule();
    }, options);
    document.addEventListener('pointerdown', event => {
      if (!panel.contains(event.target) && !trigger.contains(event.target)) hide();
    }, options);
    if (panel.getAttribute('role') === 'menu') window.addEventListener('blur', hide, {signal:events.signal});
    window.addEventListener('resize', schedule, {signal:events.signal});
    window.visualViewport?.addEventListener('resize', schedule, {signal:events.signal});
    window.visualViewport?.addEventListener('scroll', schedule, {signal:events.signal});
    observer.observe(trigger); observer.observe(panel);
    if (boundary) observer.observe(boundary);
    place();
    return dispose;
  }
  function visible(trigger, boundary) {
    return !!trigger?.isConnected && !!visibleRect(trigger,
      boundary ? intersect(viewport(),boundary.getBoundingClientRect()) : viewport());
  }
  window.LotsPopovers = Object.freeze({attach, visible, fixedOffset, viewport});
})();
