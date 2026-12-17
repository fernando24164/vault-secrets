import pathlib

panel = pathlib.Path("panel/index.html").read_text()

MOCK = """
<script>
(function () {
  var HANDOFF_PATH = '/home/demo/.local/share/orca/vault-secrets-handoffs/GITHUB_TOKEN-9f2c41ab07e3.txt';
  var handoffs = [];
  var base = [
    { key: 'GITHUB_TOKEN', source: 'value', inject: true, scope: 'global', note: 'GitHub CLI and API access', createdAt: 1796902000000, updatedAt: 1796902000000 },
    { key: 'OPENAI_API_KEY', source: 'reference', ref: '${env:OPENAI_API_KEY}', inject: false, scope: 'global', note: 'Resolved from your shell env', createdAt: 1796902000000, updatedAt: 1796902000000 }
  ];
  var scoped = { key: 'WP_DEPLOY_TOKEN', source: 'value', inject: false, scope: 'workspace', workspaceId: 'ws-vault-secrets', note: 'Scoped to this workspace only', createdAt: 1796902000000, updatedAt: 1796902000000 };
  var entries = window.__SCENARIO_ENTRIES__ || base;
  function handle(name, input) {
    input = input || {};
    if (name === 'vault.list') return { entries: entries, handoffs: handoffs, protection: 'os-keyring', defaults: { injectByDefault: false } };
    if (name === 'vault.verify') return { ok: true, length: 51 };
    if (name === 'vault.handoff') {
      var now = Date.now();
      handoffs.push({ key: input.key, path: HANDOFF_PATH, expiresAt: now + 86400000, createdAt: now });
      return { key: input.key, path: HANDOFF_PATH, expiresAt: now + 86400000, message: 'The ' + input.key + ' secret was written to a private file. Read it without printing it:\\n  cat "' + HANDOFF_PATH + '"\\nIt expires in about 24 hours. Never paste its contents into the conversation.' };
    }
    if (name === 'vault.reveal') return { key: input.key, value: 'demo-value-not-a-real-secret' };
    if (name === 'vault.purgeHandoffs') return { removed: 0 };
    return { ok: true };
  }
  window.orca = {
    plugin: {
      request: function (name, input) { return Promise.resolve(handle(name, input)); },
      on: function () {}
    },
    host: {
      call: function (name) {
        if (name === 'workspace.readContext') return Promise.resolve({ workspaceId: 'ws-vault-secrets', displayName: 'vault-secrets' });
        return Promise.resolve({ status: 'os-keyring' });
      }
    }
  };
})();
</script>
"""

SCENARIOS = {
    "panel": {
        "entries": None,
        "boot": "",
        "height": 1250,
    },
    "inject-form": {
        "entries": None,
        "boot": "document.getElementById('f-key').value = 'GITHUB_TOKEN'; document.getElementById('f-note').value = 'GitHub CLI and API access'; document.getElementById('f-inject').checked = true;",
        "height": 1250,
    },
    "handoff": {
        "entries": None,
        "boot": "setTimeout(function () { var b = Array.prototype.filter.call(document.querySelectorAll('button'), function (x) { return x.textContent === 'Hand off'; }); if (b[0]) b[0].click(); }, 400);",
        "height": 1750,
    },
    "reference": {
        "entries": None,
        "boot": "document.querySelector('input[name=\"source\"][value=\"reference\"]').click(); document.getElementById('f-ref').value = '${env:OPENAI_API_KEY}'; setTimeout(function () { document.getElementById('verify').click(); }, 400);",
        "height": 1250,
    },
    "scoped": {
        "entries": "base.concat([scoped])",
        "boot": "document.getElementById('form-wrap').removeAttribute('open');",
        "height": 1150,
    },
}

outdir = pathlib.Path(".demo-tmp/harness")
outdir.mkdir(parents=True, exist_ok=True)

for name, cfg in SCENARIOS.items():
    mock = MOCK
    if cfg["entries"]:
        mock = mock.replace("var entries = window.__SCENARIO_ENTRIES__ || base;", "var entries = " + cfg["entries"] + ";")
    else:
        mock = mock.replace("var entries = window.__SCENARIO_ENTRIES__ || base;", "var entries = base;")
    boot = ""
    if cfg["boot"]:
        boot = "<script>setTimeout(function () {" + cfg["boot"] + "}, 600);</script>"
    html = panel.replace("<script>\n      'use strict'", mock + "<script>\n      'use strict'", 1)
    html = html.replace("</body>", boot + "</body>", 1)
    (outdir / f"{name}.html").write_text(html)
    print(name, cfg["height"])
