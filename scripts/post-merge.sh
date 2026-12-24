#!/bin/bash
set -e
pnpm install --frozen-lockfile
# The scaffold Drizzle schema does not own Quick Pass storage.
# Merging code must never apply a database diff.
