/* SPDX-License-Identifier: MIT | Copyright (c) 2026 GlyphSelection contributors */
/* GLYPH SELECTION —  v1.0.0 */
(() => {
  "use strict";
  if (typeof window === "undefined" || !window.document) return;
  const W = window,
    D = document,
    SLOT = Symbol.for("glyphselect.instance");
  if (W[SLOT]) {
    W.GlyphSelection = W.GlyphSelect = W[SLOT];
    return;
  }
  const NS = "http://www.w3.org/2000/svg";
  const MARK = "data-gs-render",
    TEXT = "data-gs-render-text";
  const IGNORE =
    '[data-glyphselection-ignore],[data-glyphselect-ignore],input,textarea,select,button,svg,script,style,[contenteditable]:not([contenteditable="false"])';
  const INCLUDE = "[data-glyphselection-include],[data-glyphselect-include]";
  const defaults = {
    mode: "auto",
    background: null,
    color: null,
    glyphAware: true,
    maxCharacters: 5000,
    maxHosts: 120,
    budgetMs: 65,
    observe: true,
  };
  const config = { ...defaults };
  const script = D.currentScript;
  const canvas = D.createElement("canvas"),
    ctx = canvas.getContext("2d");
  const segmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
      : null;
  const forced = W.matchMedia("(forced-colors: active)");
  const sheet = D.createElement("style");
  sheet.setAttribute("data-glyphselect-internal", "");
  if (script?.nonce) sheet.nonce = script.nonce;
  let enabled = true,
    destroyed = false,
    frame = 0,
    undo = [],
    layers = [],
    state = "Ready",
    reason = null,
    lastMs = 0,
    generation = 0;
  let observer = null,
    resizeObserver = null;
  const transparent = (c) =>
    !c || c === "transparent" || /^rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(c);
  const fail = (message) => {
    throw new Error(message);
  };
  function attr(el, key, value) {
    const old = el.getAttribute(key);
    el.setAttribute(key, value);
    undo.push(() => {
      if (el.getAttribute(key) !== value) return;
      old === null ? el.removeAttribute(key) : el.setAttribute(key, old);
    });
  }
  function style(el, key, value) {
    const old = el.style.getPropertyValue(key),
      priority = el.style.getPropertyPriority(key),
      had = el.hasAttribute("style");
    el.style.setProperty(key, value, "important");
    const applied = el.style.getPropertyValue(key);
    undo.push(() => {
      if (
        el.style.getPropertyValue(key) !== applied ||
        el.style.getPropertyPriority(key) !== "important"
      )
        return;
      if (old) el.style.setProperty(key, old, priority);
      else el.style.removeProperty(key);
      if (!had && !el.style.length) el.removeAttribute("style");
    });
  }
  function clear() {
    sheet.textContent = "";
    for (const svg of layers) svg.remove();
    layers = [];
    for (let i = undo.length - 1; i >= 0; i--) undo[i]();
    undo = [];
  }
  function selected(range, node) {
    const r = D.createRange();
    r.selectNodeContents(node);
    return (
      range.compareBoundaryPoints(Range.START_TO_START, r) <= 0 &&
      range.compareBoundaryPoints(Range.END_TO_END, r) >= 0
    );
  }
  function intersects(range, node) {
    try {
      return range.intersectsNode(node);
    } catch {
      return false;
    }
  }
  function selectedBreak(range, el) {
    const r = D.createRange();
    r.selectNode(el);
    return (
      range.compareBoundaryPoints(Range.START_TO_START, r) <= 0 &&
      range.compareBoundaryPoints(Range.END_TO_END, r) >= 0
    );
  }
  function common(a, b) {
    while (a && !a.contains(b)) a = a.parentElement;
    return a;
  }
  function hostFor(el, css) {
    const heading = el.closest("h1,h2,h3,h4,h5,h6");
    if (heading) return heading;
    while (el && ["inline", "contents"].includes(css(el).display))
      el = el.parentElement;
    return el;
  }
  function bounds(rects) {
    return rects.reduce(
      (a, b) =>
        a
          ? {
              left: Math.min(a.left, b.left),
              top: Math.min(a.top, b.top),
              right: Math.max(a.right, b.right),
              bottom: Math.max(a.bottom, b.bottom),
            }
          : { ...b },
      null,
    );
  }
  const overlap = (a, b) =>
    a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top;
  function getColors(el, css) {
    const p = W.getComputedStyle(el, "::selection"),
      t = transparent(p.backgroundColor);
    return {
      background: config.background ?? (t ? "Highlight" : p.backgroundColor),
      color: config.color ?? (t ? "HighlightText" : p.color || css(el).color),
    };
  }
  function parts(s) {
    if (segmenter) return segmenter.segment(s);
    let i = 0;
    return Array.from(s, (segment) => {
      const p = { segment, index: i };
      i += segment.length;
      return p;
    });
  }
  // Range coordinates are viewport coordinates. Use only ordinary horizontal,
  // axis-aligned layouts; reject cases we cannot map reliably rather than hide native selection.
  function checkChain(el, css, checked) {
    for (let p = el; p && !checked.has(p); p = p.parentElement) {
      const s = css(p);
      checked.add(p);
      if (s.writingMode !== "horizontal-tb" || s.direction === "rtl")
        fail("Unsupported writing direction");
      if (
        s.transform !== "none" ||
        (s.rotate && s.rotate !== "none") ||
        (s.scale && s.scale !== "none") ||
        (s.translate && s.translate !== "none") ||
        s.perspective !== "none" ||
        (s.zoom && s.zoom !== "1" && s.zoom !== "normal")
      )
        fail("Transformed or CSS-zoomed text");
      if (
        s.display === "none" ||
        s.visibility !== "visible" ||
        Number(s.opacity) === 0
      )
        fail("Hidden text");
    }
  }
  function geometry(entry, css, metricsCache, checkTime) {
    const { node, start, end, el } = entry,
      s = css(el),
      r = D.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    const valid = (b) => b.width > 0 && b.height > 0;
    const plain = () =>
      [...r.getClientRects()].filter(valid).map((b) => ({
        left: b.left,
        top: b.top,
        right: b.right,
        bottom: b.bottom,
      }));
    if (!config.glyphAware || !ctx) return plain();
    // Keep the complete range rectangles as a floor, including selected spaces.
    const out = plain();
    const font = [s.fontStyle, s.fontWeight, s.fontSize, s.fontFamily].join(
      " ",
    );
    ctx.font = font;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.direction = "ltr";
    const settings = {
      letterSpacing: s.letterSpacing === "normal" ? "0px" : s.letterSpacing,
      wordSpacing: s.wordSpacing === "normal" ? "0px" : s.wordSpacing,
      fontKerning: s.fontKerning,
      fontStretch: s.fontStretch,
      fontVariantCaps: s.fontVariantCaps,
      textRendering: s.textRendering,
    };
    for (const [k, v] of Object.entries(settings))
      if (k in ctx && v) {
        try {
          ctx[k] = v;
        } catch {}
      }
    const prefix = JSON.stringify([
      ctx.font,
      ...Object.keys(settings).map((k) => ctx[k]),
    ]);
    const size = parseFloat(s.fontSize);
    let n = 0;
    for (const p of parts(node.data.slice(start, end))) {
      if ((++n & 31) === 0) checkTime();
      if (!p.segment.trim()) continue;
      const key = prefix + "\0" + p.segment;
      let m = metricsCache.get(key);
      if (!m) {
        m = ctx.measureText(p.segment);
        metricsCache.set(key, m);
      }
      r.setStart(node, start + p.index);
      r.setEnd(node, start + p.index + p.segment.length);
      for (const b of r.getClientRects()) {
        if (!valid(b)) continue;
        const a = m.fontBoundingBoxAscent ?? size * 0.8,
          d = m.fontBoundingBoxDescent ?? size * 0.2;
        const baseline = b.top + (b.height - a - d) / 2 + a;
        const q = {
          left: Math.min(b.left, b.left - (m.actualBoundingBoxLeft || 0)),
          right: Math.max(b.right, b.left + (m.actualBoundingBoxRight || 0)),
          top: Math.min(b.top, baseline - (m.actualBoundingBoxAscent || 0)),
          bottom: Math.max(
            b.bottom,
            baseline + (m.actualBoundingBoxDescent || 0),
          ),
        };
        // Add only expansions; ordinary glyphs are already covered by the range.
        if (
          q.left < b.left ||
          q.right > b.right ||
          q.top < b.top ||
          q.bottom > b.bottom
        )
          out.push(q);
      }
    }
    return out;
  }
  function safeHost(group, css) {
    const h = group.host;
    if (
      !h ||
      h === D.documentElement ||
      [
        "contents",
        "inline",
        "table-row",
        "table-row-group",
        "table-column",
        "table-column-group",
      ].includes(css(h).display)
    )
      fail("No safe shared background container");
    const checked = new Set();
    for (const e of group.entries)
      for (let p = e.el; p && p !== h; p = p.parentElement) {
        if (checked.has(p)) continue;
        checked.add(p);
        const s = css(p);
        if (
          !transparent(s.backgroundColor) ||
          s.backgroundImage !== "none" ||
          s.boxShadow !== "none" ||
          s.filter !== "none" ||
          (s.backdropFilter && s.backdropFilter !== "none") ||
          s.mixBlendMode !== "normal" ||
          Number(s.opacity) !== 1 ||
          s.isolation === "isolate" ||
          s.zIndex !== "auto" ||
          s.position === "fixed" ||
          s.position === "sticky" ||
          s.overflowX !== "visible" ||
          s.overflowY !== "visible" ||
          s.clipPath !== "none" ||
          (s.contain && s.contain !== "none")
        )
          fail("Independent paint or clipping boundary");
      }
    // A host's own background is behind its isolated negative-z SVG.
    if (css(h).display === "table" || css(h).display === "inline-table")
      fail("Table paint boundary");
    const colors = new Set(group.entries.map((e) => e.colors.background));
    if (colors.size > 1) {
      for (let i = 0; i < group.entries.length; i++)
        for (let j = i + 1; j < group.entries.length; j++) {
          const a = group.entries[i],
            b = group.entries[j];
          if (
            a.colors.background !== b.colors.background &&
            overlap(a.bounds, b.bounds)
          )
            fail("Overlapping different selection colors");
        }
    }
  }
  function createSVG() {
    const svg = D.createElementNS(NS, "svg");
    svg.classList.add("gs-background");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.style.cssText =
      "position:absolute!important;left:0!important;top:0!important;width:1px!important;height:1px!important;display:block!important;overflow:visible!important;pointer-events:none!important;user-select:none!important;z-index:-1!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;max-width:none!important;max-height:none!important;";
    return svg;
  }
  function render() {
    const started = performance.now();
    const checkTime = () => {
      if (config.budgetMs && performance.now() - started > config.budgetMs)
        fail("Rendering budget exceeded");
    };
    observer?.disconnect();
    try {
      clear();
      reason = null;
      if (!enabled) {
        state = "Disabled";
        return;
      }
      if (forced.matches) fail("Forced colors");
      const sel = W.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount !== 1) {
        state = "Waiting for selection";
        return;
      }
      const range = sel.getRangeAt(0).cloneRange();
      if (range.toString().length > config.maxCharacters)
        fail("Selection exceeds maxCharacters");
      const root = range.commonAncestorContainer;
      if (root.getRootNode() !== D) fail("Shadow DOM selection");
      const cache = new Map(),
        metrics = new Map(),
        checked = new Set(),
        entries = [],
        breaks = [];
      const css = (el) => {
        if (!cache.has(el)) cache.set(el, W.getComputedStyle(el));
        return cache.get(el);
      };
      const allowed = (el) =>
        !el.closest(IGNORE) &&
        !el.isContentEditable &&
        (config.mode !== "include" || !!el.closest(INCLUDE));
      const add = (node) => {
        const el = node.parentElement;
        if (!el) return;
        const start = node === range.startContainer ? range.startOffset : 0,
          end = node === range.endContainer ? range.endOffset : node.length;
        if (start >= end || !node.data.slice(start, end).length) return;
        // A native range can extend past the demo. Only paint eligible fragments.
        if (!allowed(el) || css(el).userSelect === "none") return;
        checkChain(el, css, checked);
        const host = hostFor(el, css);
        if (!host) fail("No background host");
        const e = { node, el, start, end, host, colors: getColors(el, css) };
        e.rects = geometry(e, css, metrics, checkTime);
        e.bounds = bounds(e.rects);
        if (e.bounds) entries.push(e);
      };
      if (root.nodeType === Node.TEXT_NODE) add(root);
      else {
        const walker = D.createTreeWalker(
          root,
          NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
          {
            acceptNode(n) {
              if (!intersects(range, n)) return NodeFilter.FILTER_REJECT;
              return n.nodeType === Node.TEXT_NODE || n.tagName === "BR"
                ? NodeFilter.FILTER_ACCEPT
                : NodeFilter.FILTER_SKIP;
            },
          },
        );
        while (walker.nextNode()) {
          const n = walker.currentNode;
          if (n.nodeType === Node.TEXT_NODE) add(n);
          else if (selectedBreak(range, n)) {
            if (allowed(n)) breaks.push(n);
          }
          checkTime();
        }
      }
      if (!entries.length) fail("No visible text geometry");
      const byHost = new Map();
      for (const e of entries) {
        if (!byHost.has(e.host))
          byHost.set(e.host, { host: e.host, entries: [], bounds: null });
        byHost.get(e.host).entries.push(e);
      }
      let groups = [...byHost.values()];
      if (groups.length > config.maxHosts) fail("Selection exceeds maxHosts");
      for (const g of groups) g.bounds = bounds(g.entries.map((e) => e.bounds));
      // Automatically merge overlapping paint regions, including nested hosts.
      // Repeat because the shared ancestor may also contain other candidate hosts.
      let changed = true;
      while (changed) {
        changed = false;
        outer: for (let i = 0; i < groups.length; i++)
          for (let j = i + 1; j < groups.length; j++) {
            const a = groups[i],
              b = groups[j];
            if (
              a.host.contains(b.host) ||
              b.host.contains(a.host) ||
              overlap(a.bounds, b.bounds)
            ) {
              const host = common(a.host, b.host);
              if (!host) fail("No common host");
              groups[i] = {
                host,
                entries: a.entries.concat(b.entries),
                bounds: bounds([a.bounds, b.bounds]),
              };
              groups.splice(j, 1);
              changed = true;
              break outer;
            }
          }
        checkTime();
      }
      for (const g of groups) safeHost(g, css);
      // Attach breaks to the nearest group. A break outside all groups requires a shared host.
      for (const br of breaks) {
        if (groups.some((g) => g.host.contains(br))) continue;
        fail("Selected break outside rendering container");
      }
      // All DOM reads above; batch writes, then read origins together.
      const rules = [],
        records = [],
        id = ++generation;
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i],
          h = g.host,
          key = `${id}-${i}`,
          svg = createSVG();
        const full = new Map();
        for (const e of g.entries)
          if (!full.has(e.el)) full.set(e.el, selected(range, e.el));
        attr(h, MARK, key);
        if (css(h).position === "static") style(h, "position", "relative");
        style(h, "isolation", "isolate");
        h.appendChild(svg);
        layers.push(svg);
        const hs = `[${MARK}="${key}"]`;
        rules.push(
          `${hs}${hs}::selection,${hs}${hs} *::selection{background-color:transparent!important;text-shadow:none!important}`,
        );
        let j = 0;
        const done = new Set();
        for (const e of g.entries) {
          if (done.has(e.el)) continue;
          done.add(e.el);
          const k = `${key}-${++j}`,
            ts = `[${TEXT}="${k}"]`;
          attr(e.el, TEXT, k);
          // Recolor the actual text for complete elements; for partial ranges use native foreground.
          if (full.get(e.el)) {
            style(e.el, "color", e.colors.color);
            style(e.el, "-webkit-text-fill-color", e.colors.color);
          }
          rules.push(
            `${ts}${ts}${ts}::selection{background-color:transparent!important;color:${full.get(e.el) ? "inherit" : e.colors.color}!important;-webkit-text-fill-color:${full.get(e.el) ? "inherit" : e.colors.color}!important;text-shadow:none!important}`,
          );
        }
        records.push({ g, svg });
      }
      const origins = records.map(({ svg }) => svg.getBoundingClientRect());
      for (let i = 0; i < records.length; i++) {
        const { g, svg } = records[i],
          origin = origins[i],
          paths = new Map();
        if (!origin.width || !origin.height)
          fail("Invalid SVG coordinate origin");
        for (const e of g.entries)
          for (const b of e.rects) {
            const x = (b.left - origin.left) / origin.width,
              y = (b.top - origin.top) / origin.height,
              X = (b.right - origin.left) / origin.width,
              Y = (b.bottom - origin.top) / origin.height;
            const d = `M${x} ${y}H${X}V${Y}H${x}Z`;
            const color = e.colors.background;
            if (!paths.has(color)) paths.set(color, []);
            paths.get(color).push(d);
          }
        for (const [color, ds] of paths) {
          const p = D.createElementNS(NS, "path");
          p.setAttribute("d", ds.join(""));
          p.setAttribute("fill", color);
          p.setAttribute("fill-rule", "nonzero");
          svg.appendChild(p);
        }
      }
      sheet.textContent = rules.join("\n");
      if (!sheet.sheet) fail("Stylesheet blocked (possibly CSP)");
      checkTime();
      state = "Rendering successful";
    } catch (e) {
      clear();
      state = "Native fallback";
      reason = e.message;
    } finally {
      lastMs = performance.now() - started;
      startObserver();
    }
  }
  function update() {
    if (destroyed || !enabled || !D.body) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  }
  function startObserver() {
    if (observer && enabled && !destroyed && config.observe && D.body)
      observer.observe(D.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "style",
          "class",
          "hidden",
          "dir",
          "data-glyphselection-ignore",
          "data-glyphselection-include",
          "data-glyphselect-ignore",
          "data-glyphselect-include",
          "contenteditable",
        ],
      });
  }
  function onMutation() {
    if (!W.getSelection()?.isCollapsed) update();
  }
  function configure(options = {}) {
    if (destroyed) return api;
    const next = { ...config };
    for (const k of Object.keys(defaults))
      if (Object.hasOwn(options, k)) next[k] = options[k];
    if (!["auto", "include"].includes(next.mode))
      throw new TypeError("mode must be auto or include");
    for (const k of ["background", "color"])
      if (
        next[k] !== null &&
        (typeof next[k] !== "string" ||
          !CSS.supports("color", next[k]) ||
          /[;{}]/.test(next[k]) ||
          /^(inherit|initial|unset|revert|revert-layer|currentcolor)$/i.test(
            next[k].trim(),
          ) ||
          /\bvar\s*\(/i.test(next[k]))
      )
        throw new TypeError("Expected a concrete CSS color for " + k);
    for (const k of ["maxCharacters", "maxHosts"])
      if (!Number.isSafeInteger(next[k]) || next[k] < 1)
        throw new TypeError(k + " must be a positive integer");
    if (!Number.isFinite(next.budgetMs) || next.budgetMs < 0)
      throw new TypeError("budgetMs must be nonnegative");
    for (const k of ["glyphAware", "observe"])
      if (typeof next[k] !== "boolean")
        throw new TypeError(k + " must be boolean");
    Object.assign(config, next);
    observer?.disconnect();
    startObserver();
    update();
    return api;
  }
  const api = {
    version: "1.0.0",
    configure,
    refresh: update,
    enable() {
      if (!destroyed) {
        enabled = true;
        startObserver();
        update();
      }
      return api;
    },
    disable() {
      enabled = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      clear();
      state = "Disabled";
      reason = null;
      return api;
    },
    destroy() {
      if (destroyed) return;
      api.disable();
      destroyed = true;
      D.removeEventListener("DOMContentLoaded", boot);
      D.removeEventListener("selectionchange", update);
      W.removeEventListener("resize", update);
      W.removeEventListener("scroll", update, true);
      D.fonts?.removeEventListener?.("loadingdone", update);
      forced.removeEventListener?.("change", update);
      resizeObserver?.disconnect();
      sheet.remove();
      delete W[SLOT];
      if (W.GlyphSelection === api) delete W.GlyphSelection;
      if (W.GlyphSelect === api) delete W.GlyphSelect;
    },
    status() {
      return {
        version: "1.0.0",
        enabled,
        status: state,
        reason,
        svgLayers: layers.length,
        paths: layers.reduce((n, s) => n + s.childElementCount, 0),
        duplicateText: layers.reduce(
          (n, s) => n + s.querySelectorAll("text").length,
          0,
        ),
        selectedText: W.getSelection()?.toString() || "",
        renderMs: Math.round(lastMs * 100) / 100,
        config: { ...config },
      };
    },
  };
  function boot() {
    if (destroyed || !D.body) return;
    (D.head || D.documentElement).appendChild(sheet);
    observer = new MutationObserver(onMutation);
    startObserver();
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(update);
      resizeObserver.observe(D.documentElement);
    }
    update();
  }
  W[SLOT] = W.GlyphSelection = W.GlyphSelect = api;
  try {
    const mode =
      script?.dataset.glyphselectionMode || script?.dataset.glyphselectMode;
    if (mode) configure({ mode });
  } catch (e) {
    console.warn("[GLYPH SELECTION]", e.message);
  }
  D.addEventListener("selectionchange", update);
  W.addEventListener("resize", update);
  W.addEventListener("scroll", update, { capture: true, passive: true });
  D.fonts?.ready.then(update);
  D.fonts?.addEventListener?.("loadingdone", update);
  forced.addEventListener?.("change", update);
  if (D.body) boot();
  else D.addEventListener("DOMContentLoaded", boot, { once: true });
})();
