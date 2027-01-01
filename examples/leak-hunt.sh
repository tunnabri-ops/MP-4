#!/bin/sh
# Snapshot, wait a minute, snapshot again, and show who grew.
set -e
cd "$(dirname "$0")/.."
node src/cli.js snapshot /tmp/mp4-before.json
sleep 60
node src/cli.js snapshot /tmp/mp4-after.json
node src/cli.js diff /tmp/mp4-before.json /tmp/mp4-after.json
