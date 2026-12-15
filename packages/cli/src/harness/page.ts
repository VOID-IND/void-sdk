/** The page `void dev` serves at `/`. Monochrome, matching VOID's design rules. */
export const HARNESS_HTML = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>VOID dev</title>
<style>
body{margin:0;height:100vh;display:flex;flex-direction:column;overflow:hidden}
.bar{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--void-border);background:var(--void-panel)}
.brand{font-weight:600;letter-spacing:-.01em;margin-right:8px}.brand span{color:var(--void-muted);font-weight:400}
.bar select,.bar button{background:var(--void-elevated);border:1px solid var(--void-border);border-radius:var(--void-radius);padding:4px 8px;cursor:pointer;transition:border-color 120ms}
.bar select:hover,.bar button:hover{border-color:var(--void-muted)}
.spacer{flex:1}
.body{flex:1;display:flex;min-height:0}
.stage{flex:1;display:flex;justify-content:center;background:var(--void-bg);padding:12px;min-width:0}
#frame-wrap{max-width:100%;height:100%;border:1px solid var(--void-border);border-radius:var(--void-radius);overflow:hidden;background:var(--void-bg);transition:width 160ms}
#frame{width:100%;height:100%;border:0;display:block}
aside{width:360px;border-left:1px solid var(--void-border);background:var(--void-panel);display:flex;flex-direction:column;min-height:0}
.tabs{display:flex;border-bottom:1px solid var(--void-border)}
.tabs button{flex:1;background:none;border:0;border-bottom:2px solid transparent;padding:8px;color:var(--void-muted);cursor:pointer}
.tabs button.active{color:var(--void-text);border-bottom-color:var(--void-text)}
[data-panel]{display:none;flex:1;overflow:auto;padding:12px;margin:0;font:12px/1.5 var(--void-mono)}
[data-panel].active{display:block}
pre{margin:0;white-space:pre-wrap;word-break:break-word}
h3{font:600 12px var(--void-font);margin:12px 0 6px;display:flex;justify-content:space-between;align-items:center}
h3:first-child{margin-top:0}
button.small{background:none;border:1px solid var(--void-border);border-radius:var(--void-radius);color:var(--void-muted);padding:2px 8px;cursor:pointer}
.issue{padding:6px 0;border-bottom:1px solid var(--void-border)}.issue.error{color:var(--void-danger)}.issue.warning{color:var(--void-warn)}
#overlay{position:absolute;inset:44px 360px 0 0;background:var(--void-bg);padding:24px;overflow:auto;border-right:1px solid var(--void-border)}
#overlay h2{margin:0 0 12px;font-size:14px;color:var(--void-danger)}#overlay pre{font:12px/1.6 var(--void-mono)}
#toasts{position:fixed;bottom:16px;left:16px;display:flex;flex-direction:column;gap:8px}
.toast{background:var(--void-elevated);border:1px solid var(--void-border);border-radius:var(--void-radius);padding:8px 12px}.toast.error{border-color:var(--void-danger)}.toast.success{border-color:var(--void-ok)}
@media (max-width:900px){aside{display:none}#overlay{inset:44px 0 0 0}}
</style>
</head>
<body>
<header class="bar">
  <div class="brand">VOID dev <span id="app-name">Loading</span></div>
  <select id="module" aria-label="Module"></select>
  <select id="viewport" aria-label="Viewport"><option value="100%">Full width</option><option value="768px">Tablet 768</option><option value="375px">Mobile 375</option></select>
  <div class="spacer"></div>
  <button id="theme" type="button">Dark</button>
  <button id="write" type="button">Can edit</button>
  <button id="reset" type="button">Reset data</button>
</header>
<div class="body">
  <div class="stage"><div id="frame-wrap"><iframe id="frame" sandbox="allow-scripts allow-forms" title="App preview"></iframe></div></div>
  <aside>
    <div class="tabs"><button data-tab="data" class="active">Data</button><button data-tab="requests">Requests</button><button data-tab="checks">Checks</button></div>
    <div data-panel="data" id="data" class="active"></div>
    <pre data-panel="requests" id="requests">No requests yet.</pre>
    <div data-panel="checks" id="checks"></div>
  </aside>
</div>
<div id="overlay" hidden><h2>Build failed</h2><pre id="overlay-text"></pre></div>
<div id="toasts"></div>
<script src="/__void/harness.js"></script>
</body>
</html>`;
