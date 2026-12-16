"""Render the offline policy shared by the iOS and Mac apps for GitHub Pages."""
from html import escape
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
content = (root / "app/privacy-policy.txt").read_text().strip()
blocks = [block.split("\n", 1) for block in content.split("\n\n")]
title, date = blocks.pop(0)
toc, sections = [], []
for heading, body in blocks:
    anchor = heading.lower().replace(" ", "-")
    toc.append(f'<a href="#{anchor}">{escape(heading)}</a>')
    sections.append(f'<section id="{anchor}"><h2>{escape(heading)}</h2><p>{escape(body)}</p></section>')

html = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="description" content="Learn how Lots of Notes for iOS, iPadOS and Mac handles your library, optional sync, sharing and backups.">
<title>Privacy Policy · Lots of Notes</title>
<style>
:root{color-scheme:light dark;--paper:#fbfaf7;--ink:#192e39;--sub:#50616b;--accent:#086653;--line:#d8dfda}
@media(prefers-color-scheme:dark){:root{--paper:#121e23;--ink:#e3efed;--sub:#b0c3c9;--accent:#83e0c4;--line:#36484d}}
*{box-sizing:border-box}
body{max-width:1060px;margin:auto;padding:0 clamp(20px,5vw,60px);background:var(--paper);color:var(--ink);font:17px/1.65 system-ui,sans-serif}
a{color:var(--accent);text-underline-offset:4px}
a:focus-visible{outline:3px solid;outline-offset:3px}
header,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:24px 0;font-size:15px}
header{border-bottom:1px solid var(--line);font-weight:650}
header a{margin-left:auto;font-weight:500}
svg{color:var(--accent)}
h1{font:normal clamp(42px,8vw,74px)/1.12 Georgia,serif;letter-spacing:-.045em;margin:52px 0 10px}
time,footer{color:var(--sub);font-size:15px}
main{display:grid;grid-template-columns:25% 1fr;gap:6%;margin:44px 0}
nav{align-self:start;position:sticky;top:20px;display:grid;gap:10px;font-size:15px;line-height:1.4;border-left:2px solid var(--line);padding-left:18px}
nav a{text-decoration:none}
nav a:hover{text-decoration:underline}
section{scroll-margin-top:24px;border-bottom:1px solid var(--line);padding-bottom:26px;margin-bottom:26px}
h2{font-size:22px;line-height:1.28;letter-spacing:-.025em;margin:0 0 10px}
p{margin:0}
footer{border-top:1px solid var(--line);justify-content:space-between}
@media(max-width:760px){main{display:block;margin-top:28px}nav{position:static;margin-bottom:32px}h1{margin-top:32px}}
@media print{nav,header a,footer{display:none}main{display:block}section{break-inside:avoid}}
</style>
</head>
<body id="top">
<header>
<svg aria-hidden="true" width="30" height="34" viewBox="0 0 30 34" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
<rect x="5" y="2" width="23" height="30" rx="4"/><path d="M2 9h6M2 17h6M2 25h6M13 10h9M13 16h7"/></svg>
Lots of Notes <a href="https://github.com/walt11/LotsOfNotes">Project on GitHub</a>
</header>
""" + f'<h1>{escape(title)}</h1><time>{escape(date)}</time>\n' + """
<main>
<nav aria-label="On this page">
""" + "\n".join(toc) + """
</nav>
<article>
""" + "\n".join(sections) + """
<a href="https://github.com/walt11/LotsOfNotes/issues">Contact through GitHub</a>
</article>
</main>
<footer>Lots of Notes for iPhone, iPad and Mac <a href="#top">Back to top ↑</a></footer>
</body>
</html>
"""
dest = root / "docs/privacy/index.html"
if "--check" in sys.argv:
    if dest.read_text() != html:
        sys.exit("Refresh the privacy page with python3 scripts/privacy_page.py")
else:
    dest.write_text(html)
