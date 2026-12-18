#!/usr/bin/env bash
# Bundle an HTML file (with all its assets) and publish it as a Google Apps Script
# web app restricted to your Workspace domain. Re-running on the same file updates
# the same deployment, so the URL stays stable.
#
# Usage: share_html.sh FILE.html [--title T] [--access DOMAIN|MYSELF|ANYONE]
#                      [--allow-public] [--keep-remote] [--no-comments] [--dry-run]
#        share_html.sh --check        check prerequisites only, publish nothing
# Env:   SHARE_HTML_DOMAIN  override the domain in the /a/macros/DOMAIN/ URL
#                           (default: the domain of the clasp login)
#        SHARE_HTML_HOME    state dir (default ~/.share-html)
#
# Diagnostics go to stderr; stdout carries only the final URL.
# Exit codes: 0 ok, 1 bundle or publish failed, 2 usage error,
#             3 prerequisite missing (nothing was published),
#             4 published, but the anonymous-access check failed.
set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLASP_VERSION="3.4.1"
SETTINGS_URL="https://script.google.com/home/usersettings"
BUNDLE_ADVISORY_BYTES=$((5 * 1024 * 1024))

if [[ -t 2 ]]; then
  C_OK=$'\033[32m'; C_BAD=$'\033[31m'; C_WARN=$'\033[33m'; C_OFF=$'\033[0m'
else
  C_OK=""; C_BAD=""; C_WARN=""; C_OFF=""
fi

ACCESS="DOMAIN"
BUNDLE_BLOCKERS=0
PUBLISH_BLOCKERS=0
CLASP=()
LOGGED_IN=0
LOGIN_EMAIL=""
STALE_DEPLOYMENT=0

good() { printf '  %s✔%s %s\n' "$C_OK" "$C_OFF" "$1" >&2; }
warn() { printf '  %s!%s %s\n' "$C_WARN" "$C_OFF" "$1" >&2; }
die() { printf 'error: %s\n' "$1" >&2; exit "${2:-1}"; }

# problem SCOPE MESSAGE FIX. SCOPE is "bundle" (blocks even a dry run) or "publish".
problem() {
  printf '  %s✘%s %s\n      fix: %s\n' "$C_BAD" "$C_OFF" "$2" "$3" >&2
  case "$1" in
    bundle) BUNDLE_BLOCKERS=$((BUNDLE_BLOCKERS + 1)) ;;
    *) PUBLISH_BLOCKERS=$((PUBLISH_BLOCKERS + 1)) ;;
  esac
}

usage() {
  cat <<'EOF' >&2
Bundle an HTML file (with all its assets) and publish it as a Google Apps Script
web app restricted to your Workspace domain. Re-running on the same file updates
the same deployment, so the URL stays stable.

Usage: share_html.sh FILE.html [--title T] [--access DOMAIN|MYSELF|ANYONE]
                     [--allow-public] [--keep-remote] [--no-comments] [--dry-run]
       share_html.sh --check        check prerequisites only, publish nothing
Env:   SHARE_HTML_DOMAIN  override the domain in the /a/macros/DOMAIN/ URL
                          (default: the domain of the clasp login)
       SHARE_HTML_HOME    state dir (default ~/.share-html)

Diagnostics go to stderr; stdout carries only the final URL.
Exit codes: 0 ok, 1 bundle or publish failed, 2 usage error,
            3 prerequisite missing (nothing was published),
            4 published, but the anonymous-access check failed.
EOF
  exit "${1:-2}"
}

hash8() {
  if command -v shasum >/dev/null 2>&1; then printf '%s' "$1" | shasum | cut -c1-8
  elif command -v sha1sum >/dev/null 2>&1; then printf '%s' "$1" | sha1sum | cut -c1-8
  else printf '%s' "$1" | cksum | cut -d' ' -f1
  fi
}

# ---------- prerequisite checks ----------

check_python() {
  if ! command -v python3 >/dev/null 2>&1; then
    problem bundle "python3 not found (the bundler needs it)" "install Python 3.8 or newer, e.g. brew install python"
  elif python3 -I -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'; then
    good "python3 $(python3 -I -c 'import platform; print(platform.python_version())')"
  else
    problem bundle "python3 is older than 3.8" "install Python 3.8 or newer, e.g. brew install python"
  fi
}

check_input() {
  local file="$1"
  if [[ ! -f "$file" ]]; then
    problem bundle "'$file' is not a file" "pass the path of an .html file"
  elif [[ ! -r "$file" ]]; then
    problem bundle "'$file' is not readable" "check the file permissions"
  elif [[ ! -s "$file" ]]; then
    problem bundle "'$file' is empty" "save some content into it first"
  else
    good "input $file ($(wc -c < "$file" | tr -d ' ') bytes)"
    case "$file" in
      *.html|*.htm) ;;
      *) warn "'$file' does not end in .html or .htm" ;;
    esac
    if ! grep -qiE '<(!doctype|html|head|body|div|p|h[1-6]|table|script|svg|style)' "$file"; then
      warn "'$file' contains no HTML tags; is it the right file?"
    fi
  fi
}

check_clasp() {
  if command -v clasp >/dev/null 2>&1; then
    local version
    version="$(clasp --version 2>/dev/null | head -1)"
    if [[ "$version" =~ ^([0-9]+)\. ]]; then
      if [[ "${BASH_REMATCH[1]}" -lt 3 ]]; then
        problem publish "clasp on PATH is $version; share-html needs clasp 3.x or newer (2.x lacks the commands it uses)" "upgrade: npm install -g @google/clasp@latest"
        return 0
      fi
      CLASP=(clasp)
      good "clasp $version"
    else
      problem publish "could not read the clasp version (got: ${version:-none})" "reinstall: npm install -g @google/clasp@latest"
    fi
  elif command -v npx >/dev/null 2>&1; then
    CLASP=(npx -y "@google/clasp@$CLASP_VERSION")
    warn "clasp is not installed; using npx @google/clasp@$CLASP_VERSION (slower, needs network). Faster: npm install -g @google/clasp"
  else
    problem publish "clasp not found, and npx is not available" "install Node.js, then: npm install -g @google/clasp"
  fi
}

check_network() {
  if ! command -v curl >/dev/null 2>&1; then
    warn "curl not found; skipping the network and access checks"
  else
    local code
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 https://script.google.com 2>/dev/null || true)"
    case "$code" in
      2??|3??) good "script.google.com reachable (HTTP $code)" ;;
      000) problem publish "cannot reach script.google.com (no response)" "check your network, VPN or proxy" ;;
      *) problem publish "script.google.com responded with HTTP $code (expected a redirect or 2xx)" "check your network, VPN, proxy or captive portal" ;;
    esac
  fi
}

check_login() {
  [[ ${#CLASP[@]} -gt 0 ]] || return 0
  local out
  out="$("${CLASP[@]}" --json show-authorized-user 2>/dev/null)" || out=""
  if printf '%s' "$out" | grep -q '"loggedIn": *true'; then
    LOGGED_IN=1
    LOGIN_EMAIL="$(printf '%s' "$out" | sed -n 's/.*"email": *"\([^"]*\)".*/\1/p' | head -1)"
    good "clasp logged in as ${LOGIN_EMAIL:-an unknown account}"
    local domain="${LOGIN_EMAIL#*@}"
    case "$domain" in
      gmail.com|googlemail.com)
        if [[ "$ACCESS" == "DOMAIN" ]]; then
          warn "this is a personal Google account, so DOMAIN access does not restrict to a company; use --access MYSELF unless that is intended"
        fi ;;
    esac
    if [[ -n "${SHARE_HTML_DOMAIN:-}" && -n "$LOGIN_EMAIL" && "$SHARE_HTML_DOMAIN" != "$domain" ]]; then
      warn "SHARE_HTML_DOMAIN=$SHARE_HTML_DOMAIN differs from the logged-in account's domain ($domain)"
    fi
  else
    problem publish "clasp is not logged in" "run: clasp login   (corp Google account; inside Claude Code type: ! clasp login)"
  fi
}

check_api() {
  [[ $LOGGED_IN -eq 1 ]] || return 0
  local out first
  if out="$("${CLASP[@]}" list-scripts 2>&1)"; then
    good "Apps Script API reachable"
  else
    first="$(printf '%s' "$out" | grep -v '^[[:space:]]*$' | head -1)"
    if printf '%s' "$out" | grep -qiE 'PERMISSION_DENIED|has not been used|is disabled|Apps Script API'; then
      problem publish "the Apps Script API is not enabled for ${LOGIN_EMAIL:-your account}: ${first:-no error text}" "turn on the Apps Script API at $SETTINGS_URL, then retry"
    else
      problem publish "could not list Apps Script projects: ${first:-no error text}" "re-run with --check; if it persists, check your network, VPN or proxy"
    fi
  fi
}

# Detects partial state and a deployment that was deleted in the Apps Script UI.
check_state() {
  [[ -n "${state_dir:-}" && -f "${deployment_file:-/nonexistent}" ]] || return 0
  if [[ ! -f "$state_dir/.clasp.json" ]]; then
    problem publish "state folder $state_dir has a deployment id but no .clasp.json" "delete $state_dir and re-run; this creates a new project and a new URL"
    return 0
  fi
  [[ $LOGGED_IN -eq 1 ]] || return 0
  local id deployments first
  id="$(cat "$deployment_file")"
  if deployments="$(cd "$state_dir" && "${CLASP[@]}" list-deployments 2>&1)"; then
    if printf '%s' "$deployments" | grep -qF "$id"; then
      good "existing deployment found; the URL will stay the same"
    else
      STALE_DEPLOYMENT=1
      warn "saved deployment ${id:0:12}... no longer exists; a new deployment (new URL) will be created"
    fi
  else
    first="$(printf '%s' "$deployments" | grep -v '^[[:space:]]*$' | head -1)"
    warn "could not verify the existing deployment: ${first:-no error text}"
  fi
}

# Anonymous request: a restricted page must send the caller to a sign-in page.
verify_access() {
  local url="$1" access="$2" code
  command -v curl >/dev/null 2>&1 || { warn "curl not found; could not verify access"; return 0; }
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$url" 2>/dev/null || true)"
  code="${code:-000}"
  case "$access:$code" in
    DOMAIN:200|MYSELF:200)
      printf '%s!%s anonymous request got HTTP 200: the page may be PUBLICLY reachable.\n  Check Deploy > Manage deployments in the Apps Script project.\n' "$C_BAD" "$C_OFF" >&2
      return 1 ;;
    DOMAIN:30?|DOMAIN:401|DOMAIN:403|MYSELF:30?|MYSELF:401|MYSELF:403)
      good "access verified: an anonymous request got HTTP $code (sign-in required)" ;;
    ANYONE:*)
      warn "access is ANYONE; an anonymous request got HTTP $code" ;;
    *)
      warn "could not verify access (anonymous request got HTTP $code); open the URL in a private window to check" ;;
  esac
  return 0
}

# ---------- main ----------

main() {
  local input="" title="" keep_remote="" dry_run=0 check_only=0 allow_public=0 comments=1
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --title) [[ $# -ge 2 ]] || die "--title needs a value" 2; title="$2"; shift 2 ;;
      --access) [[ $# -ge 2 ]] || die "--access needs a value" 2; ACCESS="$2"; shift 2 ;;
      --allow-public) allow_public=1; shift ;;
      --keep-remote) keep_remote="--keep-remote"; shift ;;
      --no-comments) comments=0; shift ;;
      --dry-run) dry_run=1; shift ;;
      --check) check_only=1; shift ;;
      -h|--help) usage 0 ;;
      -*) printf 'unknown option: %s\n' "$1" >&2; usage ;;
      *) [[ -z "$input" ]] || die "only one file at a time (got '$input' and '$1')" 2; input="$1"; shift ;;
    esac
  done

  case "$ACCESS" in DOMAIN|MYSELF|ANYONE) ;; *) die "--access must be DOMAIN, MYSELF or ANYONE" 2 ;; esac
  if [[ "$ACCESS" == "ANYONE" && $allow_public -eq 0 ]]; then
    die "--access ANYONE makes the page public. Add --allow-public if that is intended." 2
  fi
  # Comments need a signed-in viewer identity, which public pages don't have
  # (mirrors Anthropic's "comments aren't available on public-link artifacts").
  if [[ "$ACCESS" == "ANYONE" && $comments -eq 1 ]]; then
    comments=0
    warn "access is ANYONE (public); inline comments are disabled (pass --access DOMAIN or MYSELF to enable them)"
  fi
  if [[ $check_only -eq 0 && -z "$input" ]]; then usage; fi

  local abs_input="" name="" slug=""
  state_dir=""; deployment_file=""
  if [[ -n "$input" && -f "$input" ]]; then
    abs_input="$(cd "$(dirname "$input")" && pwd)/$(basename "$input")"
    name="$(basename "${input%.*}")"
    [[ -n "$title" ]] || title="$name"
    slug="$(printf '%s' "$name" | tr -cs 'A-Za-z0-9' '-' | sed 's/^-//;s/-$//')-$(hash8 "$abs_input")"
    state_dir="${SHARE_HTML_HOME:-$HOME/.share-html}/$slug"
    deployment_file="$state_dir/deployment_id"
  fi

  printf 'share-html prerequisites\n' >&2
  check_python
  [[ -z "$input" ]] || check_input "$input"
  check_clasp
  check_network
  check_login
  check_api
  check_state

  if [[ $check_only -eq 1 ]]; then
    if [[ $((BUNDLE_BLOCKERS + PUBLISH_BLOCKERS)) -eq 0 ]]; then
      printf 'ready to publish\n' >&2; exit 0
    fi
    printf 'not ready: %d problem(s) above\n' "$((BUNDLE_BLOCKERS + PUBLISH_BLOCKERS))" >&2; exit 3
  fi
  [[ $BUNDLE_BLOCKERS -eq 0 ]] || die "cannot bundle; fix the problem(s) above" 3

  # Bundle into a temp dir first, so a failed bundle never touches the deployed project.
  local tmp bundled
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  bundled="$tmp/index.html"
  python3 -I "$SKILL_DIR/inline_html.py" "$abs_input" -o "$bundled" $keep_remote
  local size
  size="$(wc -c < "$bundled" | tr -d ' ')"
  if [[ $size -gt $BUNDLE_ADVISORY_BYTES ]]; then
    warn "bundle is $((size / 1024)) KiB; large pages load slowly. --keep-remote leaves CDN assets and web fonts out of the bundle."
  fi

  # Inject the inline-comments client as an inline <script> before </body>, so it
  # ships inside the same single file Apps Script serves. Only for
  # domain-restricted pages (see the gate above); it no-ops outside HtmlService.
  if [[ $comments -eq 1 ]]; then
    if python3 -I - "$bundled" "$SKILL_DIR/comments.js" <<'PYEOF'
import sys
page, client = sys.argv[1], sys.argv[2]
body = open(page, encoding="utf-8").read()
js = open(client, encoding="utf-8").read().replace("</script", "<\\/script")
tag = "\n<script>\n" + js + "\n</script>\n"
body = body.replace("</body>", tag + "</body>", 1) if "</body>" in body else body + tag
open(page, "w", encoding="utf-8").write(body)
PYEOF
    then
      good "inline comments enabled (select text to comment; replies and resolve in a side panel)"
    else
      warn "could not inject comments.js; publishing without inline comments"
      comments=0
    fi
  fi

  local action="create a new Apps Script project and deployment"
  if [[ -f "$deployment_file" && $STALE_DEPLOYMENT -eq 0 ]]; then
    action="update deployment $(cat "$deployment_file")"
  elif [[ -f "$state_dir/.clasp.json" ]]; then
    action="create a new deployment on the existing project"
  fi

  if [[ $dry_run -eq 1 ]]; then
    local preview="${TMPDIR:-/tmp}/share-html-preview-$slug.html"
    cp "$bundled" "$preview"
    printf 'dry run: bundle OK (%s bytes)\n' "$size" >&2
    printf 'dry run: would %s\n' "$action" >&2
    printf 'dry run: project dir %s, title %q, access %s\n' "$state_dir" "$title" "$ACCESS" >&2
    printf 'dry run: bundled preview at %s\n' "$preview" >&2
    if [[ $PUBLISH_BLOCKERS -eq 0 ]]; then
      printf 'dry run: ready to publish\n' >&2
    else
      printf 'dry run: NOT ready to publish: %d prerequisite problem(s) above\n' "$PUBLISH_BLOCKERS" >&2
    fi
    exit 0
  fi

  [[ $PUBLISH_BLOCKERS -eq 0 ]] || die "prerequisites missing; nothing was published" 3

  mkdir -p "$state_dir/src"
  cd "$state_dir"

  # clasp pulls a default appsscript.json on create; we overwrite it below.
  if [[ ! -f "$state_dir/.clasp.json" ]]; then
    "${CLASP[@]}" create-script --type webapp --title "$title" --rootDir src \
      || die "clasp create-script failed; see the message above" 1
  fi

  cp "$bundled" "$state_dir/src/index.html"
  local title_js
  title_js="$(python3 -I -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$title")"

  # When comments are on, the app must run as the viewer so
  # Session.getActiveUser().getEmail() identifies the commenter.
  local execute_as="USER_DEPLOYING"
  [[ $comments -eq 1 ]] && execute_as="USER_ACCESSING"

  cat > "$state_dir/src/Code.js" <<EOF
/** Serves the bundled page. Generated by share-html; edits are overwritten. */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
      .setTitle($title_js)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
EOF

  if [[ $comments -eq 1 ]]; then
    cat >> "$state_dir/src/Code.js" <<'EOF'

/* ---- share-html inline comments backend (Sheet store) ---- */
var SHC_HEADERS = ["comment_id","anchor_id","exact","prefix","suffix","selector",
                   "author_email","body","parent_id","resolved","created_at"];

function shcSheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("SHC_SHEET_ID");
  var ss;
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create("share-html comments");
    id = ss.getId();
    props.setProperty("SHC_SHEET_ID", id);
    try {
      var domain = String(Session.getActiveUser().getEmail() || "").split("@")[1];
      if (domain) DriveApp.getFileById(id).addEditor(domain);
    } catch (e) { /* domain share best-effort */ }
  }
  var sheet = ss.getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(SHC_HEADERS);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function shcAuthor_() {
  var email = String(Session.getActiveUser().getEmail() || "");
  if (!email) throw new Error("could not determine your Google identity; reload and authorize the app");
  return email;
}

function getComments() {
  var sheet = shcSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return { comments: [] };
  var values = sheet.getRange(2, 1, last - 1, SHC_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var v = values[i];
    if (!v[0]) continue;
    out.push({ comment_id: v[0], anchor_id: v[1], exact: v[2], prefix: v[3],
               suffix: v[4], selector: v[5], author_email: v[6], body: v[7],
               parent_id: v[8], resolved: v[9] === true || v[9] === "TRUE",
               created_at: v[10] });
  }
  return { comments: out };
}

function postComment(c) {
  var author = shcAuthor_();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = shcSheet_();
    var id = "c" + new Date().getTime().toString(36) + Math.random().toString(36).slice(2, 8);
    var created = new Date().toISOString();
    sheet.appendRow([id, String(c.anchor_id || ""), String(c.exact || ""),
      String(c.prefix || ""), String(c.suffix || ""), String(c.selector || ""),
      author, String(c.body || ""), String(c.parent_id || ""), false, created]);
    return { comment: { comment_id: id, anchor_id: c.anchor_id, exact: c.exact,
      prefix: c.prefix, suffix: c.suffix, selector: c.selector,
      author_email: author, body: c.body, parent_id: c.parent_id || "",
      resolved: false, created_at: created } };
  } finally {
    lock.releaseLock();
  }
}

function resolveComment(req) {
  shcAuthor_();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = shcSheet_();
    var last = sheet.getLastRow();
    if (last < 2) return { ok: false };
    var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (ids[i][0] === req.comment_id) {
        sheet.getRange(i + 2, 10).setValue(req.resolved === true);
        return { ok: true };
      }
    }
    return { ok: false };
  } finally {
    lock.releaseLock();
  }
}
EOF
  fi
  rm -f "$state_dir/src/Code.gs"

  # Comment mode needs explicit scopes (Sheets + Drive) for the consent screen;
  # without comments the app needs no special scopes.
  local scopes=""
  if [[ $comments -eq 1 ]]; then
    scopes=',
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/userinfo.email"
  ]'
  fi
  cat > "$state_dir/src/appsscript.json" <<EOF
{
  "timeZone": "Etc/UTC",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "webapp": { "access": "$ACCESS", "executeAs": "$execute_as" }$scopes
}
EOF

  "${CLASP[@]}" push --force || die "clasp push failed; see the message above" 1

  local description deployment_id out
  description="share-html $(date -u +%FT%TZ)"
  [[ $STALE_DEPLOYMENT -eq 0 ]] || rm -f "$deployment_file"
  if [[ -f "$deployment_file" ]]; then
    deployment_id="$(cat "$deployment_file")"
    "${CLASP[@]}" create-deployment -i "$deployment_id" -d "$description" \
      || die "clasp create-deployment failed; see the message above" 1
  else
    out="$("${CLASP[@]}" --json create-deployment -d "$description")" \
      || die "clasp create-deployment failed" 1
    deployment_id="$(printf '%s' "$out" | sed -n 's/.*"deploymentId": *"\([^"]*\)".*/\1/p' | head -1)"
    [[ -n "$deployment_id" ]] || die "could not read the deployment id from clasp output: $out" 1
    printf '%s\n' "$deployment_id" > "$deployment_file"
  fi

  local domain="${SHARE_HTML_DOMAIN:-${LOGIN_EMAIL#*@}}" url
  case "$domain" in gmail.com|googlemail.com) domain="" ;; esac
  if [[ "$ACCESS" == "DOMAIN" && -n "$domain" ]]; then
    url="https://script.google.com/a/macros/$domain/s/$deployment_id/exec"
  else
    url="https://script.google.com/macros/s/$deployment_id/exec"
  fi

  printf '\n' >&2
  local status=0
  verify_access "$url" "$ACCESS" || status=4
  printf '%s\n' "$url"
  exit "$status"
}

# Run only when executed, so the functions can be sourced for testing.
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then main "$@"; fi
