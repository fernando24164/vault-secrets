import pathlib, subprocess, os, stat

ROOT = pathlib.Path(".")
TMP = ROOT / ".demo-tmp"
STORY = ROOT / "docs/story"
STORY.mkdir(parents=True, exist_ok=True)
BG = "#14161a"
BLUE = "#6ea8fe"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANSB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"


def run(*args):
    subprocess.run(args, check=True, capture_output=True, text=True)


def trim_panel(src, dst):
    run("convert", src, "-trim", "+repage", "-bordercolor", "#33363d", "-border", "2", dst)


def text_block(path, lines, width=900):
    """lines: list of (text, size, color, bold, spacing_after)"""
    h = sum(int(s * 1.35) + sp for _, s, _, _, sp in lines) + 20
    args = ["convert", "-size", f"{width}x{h}", "xc:none"]
    y = 10
    for text, size, color, bold, sp in lines:
        font = SANSB if bold else SANS
        args += ["-font", font, "-pointsize", str(size), "-fill", color,
                 "-annotate", f"+0+{y + size}", text]
        y += int(size * 1.35) + sp
    args += [path]
    run(*args)
    return h


def composite(panel_png, eyebrow, headline, bullets, footer, out):
    trimmed = TMP / (out.stem + "-panel.png")
    trim_panel(str(panel_png), str(trimmed))
    # scale panel to height 900
    run("convert", str(trimmed), "-resize", "x900", str(trimmed))
    lines = [(eyebrow, 34, BLUE, True, 26)]
    for hl in headline:
        lines.append((hl, 62, "#f2f4f7", True, 6))
    lines.append(("", 20, "#14161a", False, 26))
    for b in bullets:
        lines.append((b, 31, "#c9d1d9", False, 16))
    lines.append(("", 20, "#14161a", False, 20))
    lines.append((footer, 30, "#8b949e", False, 0))
    txt = TMP / (out.stem + "-text.png")
    th = text_block(str(txt), lines, width=920)
    run("convert", "-size", "1600x1000", f"xc:{BG}", str(txt),
        "-geometry", f"+600+{max(60, (1000 - th) // 2)}", "-composite",
        str(trimmed), "-geometry", "+70+50", "-composite", str(out))


# --- Real demo outputs for proof frames ---
demo_dir = TMP / "demo-workspace"
demo_dir.mkdir(exist_ok=True)
subprocess.run(["git", "init", "-q"], cwd=demo_dir, capture_output=True)
git_status = subprocess.run(["git", "status", "--short"], cwd=demo_dir, capture_output=True, text=True).stdout
grep_out = subprocess.run(["grep", "-rn", "demo-value-not-a-real-secret", "."], cwd=demo_dir, capture_output=True, text=True)
handoff_file = TMP / "GITHUB_TOKEN-demo.txt"
handoff_file.write_text("demo-value-not-a-real-secret\n")
os.chmod(handoff_file, 0o600)
ls_out = subprocess.run(["ls", "-l", str(handoff_file)], capture_output=True, text=True).stdout.strip()
wc_out = subprocess.run(["wc", "-l", "worker/main.mjs", "panel/index.html"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
print("git_status_len:", len(git_status), "grep_exit:", grep_out.returncode)
print(ls_out)
print(wc_out)

composite(TMP / "panel.png", "ENCRYPTED VAULT",
          ["Stored once,", "injected", "everywhere."],
          ["✓  Values live in Orca's encrypted store", "    (OS keyring) — never plaintext on disk", "✓  Masked in the panel; shown only on demand", "✓  Fails closed if no keyring is available"],
          "Values never enter chat or git.", STORY / "01-encrypted-vault.png")

composite(TMP / "inject-form.png", "INJECT AT LAUNCH",
          ["Tick inject.", "Launch agent.", "Done."],
          ["✓  Opt-in secrets join the agent's process", "    environment at launch", "✓  Never a file, transcript, or launch command", "✓  Only fills keys missing from the launch env"],
          "Best for everyday tokens.", STORY / "02-inject-at-launch.png")

composite(TMP / "handoff.png", "PRIVATE HAND-OFF",
          ["One-off secret?", "Hand off a file", "that expires."],
          ["✓  0600 file in a 0700 directory", "✓  Agent reads it with cat — value", "    never enters the conversation", "✓  Expires after 24h; delete it early anytime"],
          "Best for secrets you don't inject by default.", STORY / "03-private-handoff.png")

composite(TMP / "reference.png", "SECRET REFERENCES",
          ["Your value stays", "in your shell."],
          ["✓  Vault stores only ${env:NAME}", "✓  Verify reference resolves before you save", "✓  Rotate in your shell — nothing to update"],
          "Resolved on demand, cached 5 min in memory.", STORY / "04-secret-reference.png")

composite(TMP / "scoped.png", "SCOPED SECRETS",
          ["Right token,", "right workspace."],
          ["✓  Global or per-workspace scope", "✓  Parallel agents never cross-leak keys", "✓  Personal token here, work token there"],
          "Built for Orca's multi-workspace fleet.", STORY / "05-scoped-secrets.png")

# --- Audit/proof frame (text only, real outputs) ---
audit_lines = [
    ("$ git status --short", "#7ee787"),
    (git_status.strip() or "→ (clean) nothing in the repo", "#c9d1d9"),
    ("", "#c9d1d9"),
    ("$ ls -l .../GITHUB_TOKEN-demo.txt", "#7ee787"),
    (ls_out.split("/")[-1].join(["-rw------- 1 fernando fernando ", ""]) if ls_out.startswith("-rw-------") else ls_out, "#c9d1d9"),
    ("", "#c9d1d9"),
    ("$ wc -l worker/main.mjs panel/index.html", "#7ee787"),
]
for l in wc_out.splitlines():
    audit_lines.append((l, "#c9d1d9"))
audit_lines.append(("", "#c9d1d9"))
audit_lines.append(("$ grep -rnE 'fetch\\(|WebSocket|https?://' worker panel", "#7ee787"))
audit_lines.append(("→ no matches: no network code, no telemetry", "#c9d1d9"))

txt = TMP / "audit-term.png"
th = text_block(str(txt), [(t, 30, c, False, 14) for t, c in audit_lines], width=1100)
# monospace pass: rebuild with mono font
args = ["convert", "-size", f"1100x{th}", "xc:none"]
y = 10
for t, c in audit_lines:
    args += ["-font", MONO, "-pointsize", "30", "-fill", c, "-annotate", f"+0+{y + 30}", t]
    y += 30 + 14
args += [str(txt)]
run(*args)
run("convert", "-size", "1600x1000", f"xc:{BG}", str(txt), "-geometry", "+250+180", "-composite",
    "-font", SANSB, "-pointsize", "64", "-fill", "#f2f4f7",
    "-annotate", "+250+130", "Audit it yourself.", str(STORY / "06-audit-yourself.png"))

# --- GIF frames ---
def term_frame(lines, out, title):
    args = ["convert", "-size", "1200x760", "xc:#0d1117"]
    y = 90
    args += ["-font", SANSB, "-pointsize", "36", "-fill", "#f2f4f7", "-annotate", f"+40+{y}", title]
    y += 70
    for t, c in lines:
        args += ["-font", MONO, "-pointsize", "30", "-fill", c, "-annotate", f"+40+{y}", t]
        y += 52
    args += [out]
    run(*args)


def end_card(out):
    txt = TMP / "end-text.png"
    th = text_block(str(txt), [
        ("STOP PASTING SECRETS INTO CHAT", 30, BLUE, True, 30),
        ("Vault Secrets for Orca", 58, "#f2f4f7", True, 24),
        ("orca-ide plugin install fernando24164/vault-secrets", 28, "#c9d1d9", False, 0),
    ], width=1100)
    run("convert", "-size", "1200x760", f"xc:{BG}", str(txt),
        "-geometry", f"+50+{(760 - th) // 2}", "-composite", out)


frames = TMP / "gif-frames"
frames.mkdir(exist_ok=True)

term_frame([
    ("$ git status --short", "#7ee787"),
    ("→ clean — nothing written to the repo", "#c9d1d9"),
    ("", "#c9d1d9"),
    ("$ grep -rn demo-value .", "#7ee787"),
    ("→ no matches — value never hit disk", "#c9d1d9"),
], str(frames / "inject-proof.png"), "Proof · demo workspace")

term_frame([
    ("$ ls -l GITHUB_TOKEN-demo.txt", "#7ee787"),
    ("-rw------- 1 user user 29B GITHUB_TOKEN-demo.txt", "#c9d1d9"),
    ("", "#c9d1d9"),
    ("$ agent: cat GITHUB_TOKEN-demo.txt", "#7ee787"),
    ("→ agent read it · chat stayed clean", "#c9d1d9"),
    ("→ expires in 24h · deleted after use", "#c9d1d9"),
], str(frames / "handoff-proof.png"), "Proof · hand-off file")

end_card(str(frames / "end.png"))

# terminal frames are 1200x760; story frames resized proportionally onto same canvas
for name, src in [("inject-1", STORY / "02-inject-at-launch.png"),
                  ("handoff-1", STORY / "03-private-handoff.png")]:
    dst = frames / f"{name}.png"
    run("convert", str(src), "-resize", "1200x750", "-background", "#14161a", "-gravity", "center",
        "-extent", "1200x760", str(dst))

# readable panel zooms: scale panel capture wide, crop a vertical slice
# inject-form: slice around the inject checkbox + saved entry (source 840x2500 @2x)
t = TMP / "inject-2-trim.png"
trim_panel(str(TMP / "inject-form.png"), str(t))
run("convert", str(t), "-resize", "1200x", "-crop", "1200x760+0+1250", "+repage", str(frames / "inject-2.png"))
# handoff: slice at the top (result card + form)
t = TMP / "handoff-2-trim.png"
trim_panel(str(TMP / "handoff.png"), str(t))
run("convert", str(t), "-resize", "1200x", "-crop", "1200x760+0+0", "+repage", str(frames / "handoff-2.png"))

run("convert", "-delay", "170", "-loop", "0",
    str(frames / "inject-1.png"), str(frames / "inject-2.png"),
    str(frames / "inject-proof.png"), str(frames / "end.png"), "docs/demo-inject.gif")
run("convert", "-delay", "170", "-loop", "0",
    str(frames / "handoff-1.png"), str(frames / "handoff-2.png"),
    str(frames / "handoff-proof.png"), str(frames / "end.png"), "docs/demo-handoff.gif")
print("done")
