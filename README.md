<h1 align="center" style="font: 800 min(8vw, 17vh, 80px) / .81 'Archivo Black', Arial, sans-serif; letter-spacing: -.065em; color: var(--title, #237c88); text-align: center;">GLYPH<br>SELECTION</h1>

GlyphSelection draws text selection highlights behind the original letters. It helps reduce dark bands where adjacent lines overlap and extends the highlight around overhanging strokes. The browser still handles selection, keyboard navigation and copying.

One JavaScript file. No runtime dependencies or separate stylesheet.

## Quick start with HTML

Save this example as `index.html` beside `GlyphSelection.js`. Open it in a browser and drag across each pair of lines to compare the highlights.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>GlyphSelection demo</title>
  <script src="./GlyphSelection.js" defer></script>
  <style>
    p {
      font: italic 48px/0.95 Georgia, serif;
    }

    p::selection {
      background: rgba(30, 181, 156, 0.4);
      color: #153c43;
    }
  </style>
</head>
<body>
  <h2>Browser selection</h2>
  <p data-glyphselection-ignore>Bright skies<br>over the city</p>

  <h2>GlyphSelection</h2>
  <p>Bright skies<br>over the city</p>
</body>
</html>
```

## Install locally with npm

Extract the package into a folder named `glyphselection` inside your project. From the project root, run:

```sh
npm install ./glyphselection
```

In your bundler’s browser entry file, import the library once. It starts automatically and exposes its API on `window.GlyphSelection`. This build uses a side-effect import and has no default export.

```js
import 'glyphselection';

window.GlyphSelection.configure({
  background: '#98e0cc',
  color: '#153c43'
});
```

For server-rendered apps, run the import and configuration on the client. If you use the HTML script tag, run configuration in a second deferred script after the library loads.

## Choose where highlighting applies

In the default mode, add `data-glyphselection-ignore` to keep native selection in a region. For opt-in highlighting, replace the standard script tag with this one and mark the content to enhance.

```html
<script src="./GlyphSelection.js" data-glyphselection-mode="include" defer></script>

<article data-glyphselection-include>Enhanced selection</article>

<p>Browser selection</p>
```

For an npm integration, use `window.GlyphSelection.configure({ mode: 'include' })` with the same article attribute.

## API

Call these methods on `window.GlyphSelection`. Settings apply to the whole document.

| Method | Purpose |
| --- | --- |
| `configure(options)` | Change only the supplied settings. |
| `refresh()` | Redraw the current highlight on the next animation frame. |
| `disable()` | Restore native highlighting and keep your settings. |
| `enable()` | Resume with the saved settings. |
| `status()` | Inspect the latest rendering result, fallback reason, timing and configuration. |
| `destroy()` | Remove the renderer, listeners and global object. Reload the library to start again. |

Read `window.GlyphSelection.version` for the installed version.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `mode` | `'auto'` | Use `'include'` to limit highlighting to marked regions. |
| `background` | `null` | Highlight fill. Use a CSS color or leave it unset to follow selection styling. |
| `color` | `null` | Selected text color. Set both color options to `null` to clear overrides. |
| `glyphAware` | `true` | Measure letter shapes to extend browser selection rectangles. |
| `observe` | `true` | Redraw when relevant page content or attributes change. |
| `maxCharacters` | `5000` | Maximum selection length in UTF-16 code units. |
| `maxHosts` | `120` | Maximum number of separate highlight containers before merging. |
| `budgetMs` | `65` | Time budget per redraw in milliseconds. Use `0` to disable the time check. |

## Native fallback

The renderer uses DOM ranges, Canvas measurements and SVG paths. It targets horizontal, left-to-right text. Form controls and editable regions keep native selection. Forced colors, transformed layouts or selections that exceed a rendering limit can trigger native fallback.

To see why a highlight stayed native, select text and run this in the browser console.

```js
const { status, reason, renderMs } = window.GlyphSelection.status();

console.log(status, reason, renderMs);
```

## License

Licensed under the [MIT License](./LICENSE).