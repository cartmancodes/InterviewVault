#!/usr/bin/env python3
"""Fail if any ```python block in the vault is not valid Python, or if any block is
JavaScript or TypeScript: explanation code under LLD/ and DSA/ is Python (C++ under
DSA/), and a client example is written as a Python client of the same endpoint.

    python3 tools/check-python.py
"""
import ast
import glob
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOTS = ('LLD', 'DSA')
BLOCK = re.compile(r'^```python[^\n]*\n(.*?)^```[ \t]*$', re.M | re.S)
# An opening fence tagged as JavaScript or TypeScript, indented or not, whatever follows the tag.
FOREIGN = re.compile(r'^[ \t]*```+[ \t]*(javascript|js|jsx|typescript|ts|tsx|node|mjs)\b', re.M | re.I)


def main() -> int:
    ok = failed = foreign = 0
    for root in ROOTS:
        for path in sorted(glob.glob(os.path.join(REPO, root, '**', '*.md'), recursive=True)):
            src = open(path, encoding='utf-8').read()
            for match in FOREIGN.finditer(src):
                foreign += 1
                line_no = src[:match.start()].count('\n') + 1
                print(f'{os.path.relpath(path, REPO)}:{line_no}: {match.group(1)} block: '
                      'explanation code under LLD/ and DSA/ is Python')
            for match in BLOCK.finditer(src):
                body = match.group(1)
                line_no = src[:match.start()].count('\n') + 1
                try:
                    ast.parse(body)
                    ok += 1
                except SyntaxError as err:
                    failed += 1
                    rel = os.path.relpath(path, REPO)
                    print(f'{rel}:{line_no}: block does not parse — {err.msg} (block line {err.lineno})')
                    offending = body.split('\n')[(err.lineno or 1) - 1] if err.lineno else ''
                    if offending.strip():
                        print(f'    {offending.strip()[:100]}')
    print(f'python blocks: {ok} valid, {failed} invalid, {foreign} JavaScript')
    return 1 if failed or foreign else 0


if __name__ == '__main__':
    sys.exit(main())
