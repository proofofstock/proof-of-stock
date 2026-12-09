#!/usr/bin/env bash
# Publishes server.json to the official MCP registry (registry.modelcontextprotocol.io) as com.proofofstock/proof-of-stock
# (owner, 08.12; until then xyz.proofofstock/proof-of-stock). Run by hand by the owner, on the owner's own machine
# (Linux or WSL), after a version bump: no CI holds the key.
#
# The registry proves the name by HTTP: it reads https://<domain>/.well-known/mcp-registry-auth (the public key,
# deployment/mcp-registry-auth, served the same on proofofstock.com and proofofstock.xyz) and checks a signature made
# with the private half. The private half is a file on the owner's machine (mode 600), never an environment file and
# never a repository secret: the script reads it with cat into one variable for the one login call, and nothing else.
#
#   scripts/mcp-registry-publish.sh [key-file]                   publish, proved on proofofstock.com
#   scripts/mcp-registry-publish.sh --deprecate-xyz [key-file]   once, after the first publish under com: prove
#       proofofstock.xyz and mark every version of the earlier xyz.proofofstock/proof-of-stock deprecated, with a
#       message that names the new one (the registry has no field for a successor; a deprecated entry stays listed
#       with a warning)
#   default key file: ~/.config/proofofstock/mcp-registry-key
#
# The publisher is pinned by the SHA-256 of its release archive (the value in the release's
# registry_1.8.9_checksums.txt, checked 12.11). A new version means a new hash here.
set -euo pipefail

MCP_PUBLISHER_VERSION=v1.8.9
MCP_PUBLISHER_SHA256=4d527ca8f1ced0394c962dc925c2a4a4addef441cbefd62501c875e9481823a8
OLD_NAME=xyz.proofofstock/proof-of-stock
ACTION=publish
if [ "${1:-}" = "--deprecate-xyz" ]; then ACTION=deprecate-xyz; shift; fi
case "${1:-}" in -*) echo "REFUSED: unknown option $1 (only --deprecate-xyz)"; exit 2 ;; esac
KEY_FILE="${1:-$HOME/.config/proofofstock/mcp-registry-key}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

[ -f "$KEY_FILE" ] || { echo "REFUSED: no key file at $KEY_FILE (deployment/PUBLISHING.md §2)"; exit 2; }
case "$(stat -c %a "$KEY_FILE" 2>/dev/null || echo 600)" in
  600|400) ;;
  *) echo "REFUSED: $KEY_FILE is readable by others; chmod 600 it"; exit 2 ;;
esac

server_name="$(jq -r .name "$ROOT/server.json")"
server_v="$(jq -r .version "$ROOT/server.json")"
package_v="$(jq -r .version "$ROOT/package.json")"
[ "$server_v" = "$package_v" ] || { echo "REFUSED: server.json is $server_v, package.json is $package_v"; exit 2; }
[ "$server_name" != "$OLD_NAME" ] || { echo "REFUSED: server.json still names $OLD_NAME"; exit 2; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
archive="mcp-publisher_linux_amd64.tar.gz"
curl --fail --location --silent --show-error --output "$archive" "https://github.com/modelcontextprotocol/registry/releases/download/${MCP_PUBLISHER_VERSION}/$archive"
echo "${MCP_PUBLISHER_SHA256}  $archive" | sha256sum --check --strict
tar xzf "$archive" mcp-publisher
cp "$ROOT/server.json" server.json

if [ "$ACTION" = publish ]; then
  key="$(cat "$KEY_FILE")"
  ./mcp-publisher login http --domain proofofstock.com --private-key "$key"
  unset key
  ./mcp-publisher publish
  echo "published $server_name $server_v; check https://registry.modelcontextprotocol.io/v0.1/servers?search=proofofstock"
else
  key="$(cat "$KEY_FILE")"
  ./mcp-publisher login http --domain proofofstock.xyz --private-key "$key"
  unset key
  ./mcp-publisher status --status deprecated --all-versions --yes --message "Moved to $server_name, the same server at https://proofofstock.com/mcp." "$OLD_NAME"
  echo "deprecated $OLD_NAME; check https://registry.modelcontextprotocol.io/v0.1/servers?search=proofofstock"
fi
