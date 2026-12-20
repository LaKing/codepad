#!/bin/bash

## Framework repository linter — runs the module-owned ESLint with its flat config.
## Usage: bash @boilerplate/tooling/lint.sh [paths or eslint args...]
##        (no args = lint the whole repo)

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

## The package entry point, not node_modules/.bin/eslint: a copied (non-symlink)
## .bin wrapper resolves its relative requires from .bin/ and cannot start.
ESLINT="@system-modules/eslint/node_modules/eslint/bin/eslint.js"
CONFIG="@boilerplate/tooling/eslint.config.mjs"

if [[ ! -f "$ESLINT" ]]
then
	echo "eslint is not installed — run: cd @system-modules/eslint && bash npm.sh"
	exit 1
fi

if [[ $# -eq 0 ]]
then
	exec node "$ESLINT" --config "$CONFIG" .
else
	exec node "$ESLINT" --config "$CONFIG" "$@"
fi
