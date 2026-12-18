#!/usr/bin/env python3
"""Bundle an HTML file and its assets into one self-contained HTML file.

Inlines:
  - <script src="...">                      -> <script>...</script>
  - <link rel="stylesheet" href="...">      -> <style>...</style> (incl. nested @import)
  - url(...) in CSS (fonts, images, etc.)   -> data: URIs
  - src / poster / srcset on img, source, video, audio, track, input, embed
  - href / xlink:href on SVG <image> and <use> (external files only)
  - <link rel="icon"> and friends           -> data: URIs

Local paths are resolved relative to the file that references them. Remote
(http/https) assets are fetched and inlined too, unless --keep-remote is given.

Exits non-zero if any referenced asset cannot be resolved, so a broken page is
never shipped silently. Prints warnings for things that cannot be bundled
statically (fetch('...'), ES module imports, iframes, Workers).
"""

import argparse
import base64
import mimetypes
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

FETCH_TIMEOUT_SECONDS = 20
MAX_CSS_IMPORT_DEPTH = 10
SKIP_PREFIXES = ("data:", "blob:", "#", "mailto:", "tel:", "javascript:", "about:")

mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/otf", ".otf")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/javascript", ".mjs")


class Bundler:
    def __init__(self, html_path: Path, keep_remote: bool):
        self.root = html_path.parent.resolve()
        self.keep_remote = keep_remote
        self.errors = []
        self.warnings = []
        self.inlined = []
        self.cache = {}

    # ---------- resolution ----------

    def _should_skip(self, ref: str) -> bool:
        ref = ref.strip()
        return (
            not ref
            or ref.lower().startswith(SKIP_PREFIXES)
            or "{{" in ref
            or "${" in ref
        )

    def resolve(self, ref: str, base):
        """Return (bytes, mime, new_base) or None if skipped/left as-is.

        `base` is a Path (directory) for local files or a URL string for remote ones.
        """
        ref = ref.strip()
        if self._should_skip(ref):
            return None
        if ref.startswith("//"):
            ref = "https:" + ref

        if ref.startswith(("http://", "https://")):
            url = ref
        elif isinstance(base, str):
            url = urllib.parse.urljoin(base, ref)
        else:
            url = None

        if url is not None:
            if self.keep_remote:
                return None
            return self._fetch(url)

        clean = urllib.parse.unquote(ref.split("#", 1)[0].split("?", 1)[0])
        path = (self.root / clean.lstrip("/")) if clean.startswith("/") else (base / clean)
        path = path.resolve()
        if path in self.cache:
            return self.cache[path]
        if not path.is_file():
            self.errors.append(f"missing local file: {ref} (looked for {path})")
            self.cache[path] = None
            return None
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        result = (path.read_bytes(), mime, path.parent)
        self.cache[path] = result
        self.inlined.append(str(path))
        return result

    def _fetch(self, url: str):
        if url in self.cache:
            return self.cache[url]
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "share-html-bundler/1.0"})
            with urllib.request.urlopen(req, timeout=FETCH_TIMEOUT_SECONDS) as resp:
                data = resp.read()
                ctype = resp.headers.get_content_type()
        except Exception as e:  # noqa: BLE001 - report every fetch failure
            self.errors.append(f"could not fetch {url}: {e}")
            self.cache[url] = None
            return None
        guessed = mimetypes.guess_type(urllib.parse.urlparse(url).path)[0]
        mime = guessed or ctype or "application/octet-stream"
        result = (data, mime, url)
        self.cache[url] = result
        self.inlined.append(url)
        return result

    @staticmethod
    def data_uri(data: bytes, mime: str) -> str:
        return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"

    def ref_to_data_uri(self, ref: str, base) -> str:
        res = self.resolve(ref, base)
        return ref if res is None else self.data_uri(res[0], res[1])

    # ---------- CSS ----------

    _css_import = re.compile(
        r"""@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?\s*([^;]*);""", re.I
    )
    _css_url = re.compile(r"""url\(\s*(["']?)(.*?)\1\s*\)""", re.I | re.S)

    def process_css(self, css: str, base, depth: int = 0) -> str:
        def import_repl(m):
            ref, media = m.group(2), m.group(3).strip()
            if depth >= MAX_CSS_IMPORT_DEPTH:
                self.errors.append(f"@import nesting too deep at {ref}")
                return m.group(0)
            res = self.resolve(ref, base)
            if res is None:
                return m.group(0)
            inner = self.process_css(res[0].decode("utf-8", "replace"), res[2], depth + 1)
            return f"@media {media} {{\n{inner}\n}}" if media else inner

        css = self._css_import.sub(import_repl, css)

        def url_repl(m):
            ref = m.group(2)
            return f'url("{self.ref_to_data_uri(ref, base)}")' if not self._should_skip(ref) else m.group(0)

        return self._css_url.sub(url_repl, css)

    # ---------- HTML ----------

    @staticmethod
    def get_attr(attrs: str, name: str):
        m = re.search(rf"""(?:^|\s){re.escape(name)}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))""", attrs, re.I)
        if not m:
            return None
        return next(g for g in m.groups() if g is not None)

    @staticmethod
    def drop_attrs(attrs: str, *names: str) -> str:
        for name in names:
            attrs = re.sub(
                rf"""\s{re.escape(name)}(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?""", "", attrs, flags=re.I
            )
        return attrs

    def set_attr(self, attrs: str, name: str, value: str) -> str:
        pattern = rf"""((?:^|\s){re.escape(name)}\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s"'>]+)"""
        return re.sub(pattern, lambda m: f'{m.group(1)}"{value}"', attrs, count=1, flags=re.I)

    def bundle(self, html: str) -> str:
        protected = []

        def protect(text: str) -> str:
            protected.append(text)
            return f"\x00P{len(protected) - 1}\x00"

        # 1. <script> blocks (external -> inline); protect so later passes don't touch JS.
        def script_repl(m):
            attrs, body = m.group(1), m.group(2)
            src = self.get_attr(attrs, "src")
            is_module = (self.get_attr(attrs, "type") or "").lower() == "module"
            if src is not None and not self._should_skip(src):
                res = self.resolve(src, self.root)
                if res is not None:
                    body = res[0].decode("utf-8", "replace")
                    attrs = self.drop_attrs(attrs, "src", "integrity", "crossorigin", "defer", "async")
            self._warn_runtime_loads(body, is_module, src or "inline script")
            body = re.sub(r"</(script)", r"<\\/\1", body, flags=re.I)
            return protect(f"<script{attrs}>{body}</script>")

        html = re.sub(r"<script\b([^>]*)>(.*?)</script\s*>", script_repl, html, flags=re.I | re.S)

        # 2. <link> tags: stylesheets -> <style>; icons -> data URIs.
        def link_repl(m):
            attrs = m.group(1)
            rel = (self.get_attr(attrs, "rel") or "").lower().split()
            href = self.get_attr(attrs, "href")
            if href is None or self._should_skip(href):
                return m.group(0)
            if "stylesheet" in rel:
                res = self.resolve(href, self.root)
                if res is None:
                    return m.group(0)
                css = self.process_css(res[0].decode("utf-8", "replace"), res[2])
                media = self.get_attr(attrs, "media")
                media_attr = f' media="{media}"' if media else ""
                return protect(f"<style{media_attr}>\n{css}\n</style>")
            if {"icon", "apple-touch-icon", "shortcut"} & set(rel):
                return f"<link{self.set_attr(attrs, 'href', self.ref_to_data_uri(href, self.root))}>"
            if {"preload", "modulepreload", "prefetch"} & set(rel):
                return ""  # assets are inlined; preload hints would 404
            return m.group(0)

        html = re.sub(r"<link\b([^>]*?)/?>", link_repl, html, flags=re.I)

        # 3. Existing inline <style> blocks.
        html = re.sub(
            r"<style\b([^>]*)>(.*?)</style\s*>",
            lambda m: protect(f"<style{m.group(1)}>{self.process_css(m.group(2), self.root)}</style>"),
            html,
            flags=re.I | re.S,
        )

        # 4. Media/embed attributes.
        def media_repl(m):
            tag, attrs = m.group(1), m.group(2)
            for name in ("src", "poster"):
                val = self.get_attr(attrs, name)
                if val is not None and not self._should_skip(val):
                    attrs = self.set_attr(attrs, name, self.ref_to_data_uri(val, self.root))
            srcset = self.get_attr(attrs, "srcset")
            if srcset:
                parts = []
                for candidate in srcset.split(","):
                    bits = candidate.strip().split(None, 1)
                    if bits:
                        bits[0] = self.ref_to_data_uri(bits[0], self.root)
                        parts.append(" ".join(bits))
                attrs = self.set_attr(attrs, "srcset", ", ".join(parts))
            return f"<{tag}{attrs}>"

        html = re.sub(r"<(img|source|video|audio|track|input|embed)\b([^>]*)>", media_repl, html, flags=re.I)

        # 5. SVG <image>/<use> pointing at external files (not #fragment refs).
        def svg_repl(m):
            tag, attrs = m.group(1), m.group(2)
            for name in ("href", "xlink:href"):
                val = self.get_attr(attrs, name)
                if val is not None and not self._should_skip(val):
                    if tag.lower() == "use":
                        self.warnings.append(f"<use {name}=\"{val}\"> references an external file; not inlined")
                    else:
                        attrs = self.set_attr(attrs, name, self.ref_to_data_uri(val, self.root))
            return f"<{tag}{attrs}>"

        html = re.sub(r"<(image|use)\b([^>]*)>", svg_repl, html, flags=re.I)

        # 6. style="...url(...)..." attributes.
        html = re.sub(
            r"""(\sstyle\s*=\s*)(["'])(.*?)\2""",
            lambda m: f"{m.group(1)}{m.group(2)}{self.process_css(m.group(3), self.root)}{m.group(2)}",
            html,
            flags=re.I | re.S,
        )

        # 7. Things we cannot bundle.
        for src in re.findall(r"""<iframe\b[^>]*\ssrc\s*=\s*["']([^"']+)["']""", html, re.I):
            if not src.startswith(("http://", "https://", "//", "data:", "about:")):
                self.warnings.append(f"<iframe src=\"{src}\"> points at a local page; not bundled")

        return re.sub(r"\x00P(\d+)\x00", lambda m: protected[int(m.group(1))], html)

    def _warn_runtime_loads(self, js: str, is_module: bool, where: str):
        local = r"""["'](?!https?:|//|data:|blob:)([^"']+\.[A-Za-z0-9]{1,6})["']"""
        for ref in re.findall(rf"""\bfetch\(\s*{local}""", js):
            self.warnings.append(f"{where}: fetch('{ref}') loads at runtime; inline the data into the page")
        for ref in re.findall(rf"""\bnew\s+(?:Shared)?Worker\(\s*{local}""", js):
            self.warnings.append(f"{where}: Worker('{ref}') loads at runtime; not bundled")
        if is_module:
            for ref in re.findall(r"""\bimport\s*(?:[^'"]*?\sfrom\s*)?\(?\s*["'](\.{1,2}/[^"']+)["']""", js):
                self.warnings.append(f"{where}: ES module import '{ref}' not bundled; pre-bundle with esbuild/vite")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("input", type=Path, help="HTML file to bundle")
    parser.add_argument("-o", "--output", type=Path, required=True, help="where to write the bundled HTML")
    parser.add_argument("--keep-remote", action="store_true", help="leave http(s) assets as external links")
    parser.add_argument("--allow-missing", action="store_true", help="write output even if assets are missing")
    args = parser.parse_args()

    if not args.input.is_file():
        print(f"error: {args.input} is not a file", file=sys.stderr)
        return 2

    bundler = Bundler(args.input, keep_remote=args.keep_remote)
    out = bundler.bundle(args.input.read_text(encoding="utf-8"))

    for w in bundler.warnings:
        print(f"warning: {w}", file=sys.stderr)
    if bundler.errors:
        for e in bundler.errors:
            print(f"error: {e}", file=sys.stderr)
        if not args.allow_missing:
            print(f"bundle failed: {len(bundler.errors)} unresolved asset(s); nothing written", file=sys.stderr)
            return 1

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(out, encoding="utf-8")
    print(
        f"bundled {args.input} -> {args.output} "
        f"({len(bundler.inlined)} asset(s) inlined, {len(out.encode('utf-8')) / 1024:.1f} KiB)",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
