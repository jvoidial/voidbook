#!/usr/bin/env python3
"""Check that every table, column and function the client uses really exists.

The client talks to PostgREST, which answers a query for a missing column or
table with `{ data: null, error }` rather than throwing. A typo therefore shows up
as an empty screen, not as a crash — this script turns that class of bug into a
failure at test time.

It reads the schema back out of a database that already has every migration
applied and compares it with the literals in `mobile/src`:

  psql -d sqawk -c '...' via the connection string below, then
  ./supabase/tests/client_schema_audit.py

Usage:
    ./supabase/tests/client_schema_audit.py --dsn postgres://user:pass@host/db
    ./supabase/tests/client_schema_audit.py --psql-prefix "docker exec -i sqawk-psql psql -U postgres -d sqawk"
    ./supabase/tests/client_schema_audit.py            # uses PGRST_DB_URI/LOCAL_DSN

Exit status is the number of problems found (0 = clean).
"""
import argparse
import glob
import os
import re
import subprocess
import sys

TABLES_AND_COLUMNS = """
select table_name || '.' || column_name
from information_schema.columns
where table_schema = 'public'
"""

FUNCTIONS = """
select distinct p.proname
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
"""

# Chain methods whose first argument is a column name.
COLUMN_METHODS = ('eq', 'neq', 'is', 'ilike', 'in', 'order', 'gte', 'lte')

# Selected columns that are not columns of the table itself.
SELECT_ALLOW = {'*', 'count'}


def psql_lines(command, sql):
    out = subprocess.run(
        command + ['-qtA', '-v', 'ON_ERROR_STOP=1', '-c', sql],
        capture_output=True, text=True,
    )
    if out.returncode != 0:
        sys.exit(f'psql failed: {out.stderr.strip()}')
    return [line.strip() for line in out.stdout.splitlines() if line.strip()]


def load_schema(command):
    columns = {}
    for line in psql_lines(command, TABLES_AND_COLUMNS):
        table, column = line.split('.', 1)
        columns.setdefault(table, set()).add(column)
    return columns, set(psql_lines(command, FUNCTIONS))


def segment_after(source, start, stop):
    """The text of one chained call, from `start` up to the next `.from(`."""
    chunk = source[start:min(stop, start + 800)]
    return chunk.split(';\n')[0]


def audit(columns, functions, root='mobile/src'):
    problems = []
    files = sorted(glob.glob(os.path.join(root, '**', '*.js'), recursive=True))
    for path in files:
        src = open(path).read()
        calls = list(re.finditer(r"\.from\('([a-z_]+)'\)", src))
        for i, call in enumerate(calls):
            table = call.group(1)
            stop = calls[i + 1].start() if i + 1 < len(calls) else len(src)
            if table not in columns:
                problems.append(f'{path}: table {table!r} does not exist')
                continue
            seg = segment_after(src, call.end(), stop)

            for method in COLUMN_METHODS:
                for col in re.findall(r'\.' + method + r"\(\s*'([A-Za-z_]+)'", seg):
                    if col not in columns[table]:
                        problems.append(f'{path}: .{method}({col!r}) on {table} — no such column')

            for select in re.findall(r"\.select\(\s*'([^']*)'", seg):
                if any(ch in select for ch in ':!('):
                    continue  # embed / alias / count options
                for col in (c.strip() for c in select.split(',')):
                    if col and col not in SELECT_ALLOW and col not in columns[table]:
                        problems.append(f'{path}: selects {col!r} from {table} — no such column')

            for body in re.findall(r'\.(?:insert|update|upsert)\(\s*\{([^}]*)\}', seg):
                for key in re.findall(r'([A-Za-z_]+)\s*:', body):
                    if key not in columns[table]:
                        problems.append(f'{path}: writes {key!r} to {table} — no such column')

        for rpc in re.findall(r"\.rpc\('([a-z_]+)'", src):
            if rpc not in functions:
                problems.append(f'{path}: rpc {rpc!r} does not exist')

    print(f'checked {len(files)} client files against {len(columns)} tables '
          f'and {len(functions)} functions')
    for problem in sorted(set(problems)):
        print(f'  {problem}')
    return len(set(problems))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dsn', default=os.environ.get('LOCAL_DSN') or os.environ.get('PGRST_DB_URI'),
                        help='postgres connection string for a migrated database')
    parser.add_argument('--psql-prefix',
                        help='command that runs psql against the migrated database '
                             '(use this when psql is only available inside a container)')
    parser.add_argument('--root', default='mobile/src')
    args = parser.parse_args()

    if args.psql_prefix:
        command = args.psql_prefix.split()
    elif args.dsn:
        command = ['psql', '-d', args.dsn]
    else:
        sys.exit('no --psql-prefix, no --dsn and neither LOCAL_DSN nor PGRST_DB_URI is set')

    columns, functions = load_schema(command)
    return audit(columns, functions, args.root)


if __name__ == '__main__':
    sys.exit(main())
