export type SqlParam = string | number | null | Uint8Array;

export interface SqlRunResult {
  changes: number;
  lastInsertRowId: number;
}

export interface MobileSqlDriver {
  readonly backendKind: 'expo-sqlite' | 'memory';
  execAsync: (sql: string) => Promise<void>;
  runAsync: (sql: string, params?: readonly SqlParam[]) => Promise<SqlRunResult>;
  getFirstAsync: <T>(sql: string, params?: readonly SqlParam[]) => Promise<T | null>;
  getAllAsync: <T>(sql: string, params?: readonly SqlParam[]) => Promise<T[]>;
  withTransactionAsync: <T>(fn: (tx: MobileSqlDriver) => Promise<T>) => Promise<T>;
  closeAsync: () => Promise<void>;
}

type StoredValue = string | number | null | Uint8Array;
type TableRow = Record<string, StoredValue>;

interface ColumnDef {
  name: string;
  isPrimaryKey: boolean;
  isAutoIncrement: boolean;
  notNull: boolean;
  isUnique: boolean;
  hasDefault: boolean;
  defaultValue: StoredValue;
  checkIn?: string[];
  checkBetween?: [number, number];
}

interface ForeignKeyCascadeDef {
  column: string;
  refTable: string;
  refColumn: string;
  onDeleteCascade: boolean;
}

interface IndexDef {
  name: string;
  tableName: string;
  unique: boolean;
  columns: string[];
  whereClause?: string;
}

interface TableSchema {
  name: string;
  columns: ColumnDef[];
  primaryKeyColumns: string[];
  autoIncColumn: string | null;
  nextAutoInc: number;
  foreignKeys: ForeignKeyCascadeDef[];
  rows: TableRow[];
}

export interface InMemorySqlDriver extends MobileSqlDriver {
  getTableNames: () => string[];
  getTableRows: (tableName: string) => Array<Record<string, StoredValue>>;
}

interface NativeSqliteDbLike {
  execAsync: (sql: string) => Promise<void>;
  runAsync: (
    sql: string,
    params?: SqlParam[],
  ) => Promise<{ changes: number; lastInsertRowId: number }>;
  getFirstAsync: <T>(sql: string, params?: SqlParam[]) => Promise<T | null>;
  getAllAsync: <T>(sql: string, params?: SqlParam[]) => Promise<T[]>;
  withTransactionAsync: (task: () => Promise<void>) => Promise<void>;
  closeAsync: () => Promise<void>;
}

const unquoteIdent = (raw: string): string => {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('`') && trimmed.endsWith('`')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

const cloneValue = (value: StoredValue): StoredValue => {
  if (value instanceof Uint8Array) {
    return new Uint8Array(value);
  }
  return value;
};

const cloneRow = (row: TableRow): TableRow => {
  const copy: TableRow = {};
  for (const [k, v] of Object.entries(row)) {
    copy[k] = cloneValue(v);
  }
  return copy;
};

const splitSqlStatements = (sql: string): string[] => {
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 1;
        continue;
      }
    }
    if (ch === "'" && !inDouble) {
      current += ch;
      if (inSingle && next === "'") {
        current += next;
        i += 1;
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (ch === ';' && !inSingle && !inDouble) {
      const trimmed = current.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) {
    statements.push(tail);
  }
  return statements;
};

const splitTopLevelComma = (input: string): string[] => {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (ch === "'" && !inDouble) {
      current += ch;
      if (inSingle && next === "'") {
        current += next;
        i += 1;
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '(') {
        depth += 1;
      } else if (ch === ')') {
        depth -= 1;
      } else if (ch === ',' && depth === 0) {
        const trimmed = current.trim();
        if (trimmed) parts.push(trimmed);
        current = '';
        continue;
      }
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
};

const parseLiteral = (token: string): StoredValue => {
  const trimmed = token.trim();
  if (/^NULL$/i.test(trimmed)) return null;
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
};

const parseValueToken = (
  token: string,
  params: readonly SqlParam[],
  paramState: { idx: number },
  excludedRow?: TableRow,
): StoredValue => {
  const trimmed = token.trim();
  if (trimmed === '?') {
    const val = params[paramState.idx];
    paramState.idx += 1;
    if (val === undefined) return null;
    return cloneValue(val);
  }
  const excludedMatch = /^excluded\.("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)$/i.exec(trimmed);
  if (excludedMatch && excludedRow) {
    const col = unquoteIdent(excludedMatch[1]);
    return cloneValue(excludedRow[col] ?? null);
  }
  return parseLiteral(trimmed);
};

interface WhereToken {
  type: 'word' | 'string' | 'number' | 'op' | 'paren' | 'param' | 'comma';
  value: string;
}

const tokenizeWhere = (expr: string): WhereToken[] => {
  const tokens: WhereToken[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ch });
      i += 1;
      continue;
    }
    if (ch === '?') {
      tokens.push({ type: 'param', value: ch });
      i += 1;
      continue;
    }
    if (ch === "'") {
      let s = '';
      i += 1;
      while (i < expr.length) {
        if (expr[i] === "'" && expr[i + 1] === "'") {
          s += "'";
          i += 2;
        } else if (expr[i] === "'") {
          i += 1;
          break;
        } else {
          s += expr[i];
          i += 1;
        }
      }
      tokens.push({ type: 'string', value: s });
      continue;
    }
    if (ch === '"') {
      let s = '';
      i += 1;
      while (i < expr.length && expr[i] !== '"') {
        s += expr[i];
        i += 1;
      }
      if (expr[i] === '"') i += 1;
      tokens.push({ type: 'word', value: s });
      continue;
    }
    const twoChar = expr.slice(i, i + 2);
    if (twoChar === '>=' || twoChar === '<=' || twoChar === '!=' || twoChar === '<>') {
      tokens.push({ type: 'op', value: twoChar });
      i += 2;
      continue;
    }
    if (ch === '=' || ch === '>' || ch === '<') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (/^-?\d/.test(expr.slice(i)) && (ch !== '-' || /\d/.test(expr[i + 1] ?? ''))) {
      const m = /^-?\d+(?:\.\d+)?/.exec(expr.slice(i));
      if (m) {
        tokens.push({ type: 'number', value: m[0] });
        i += m[0].length;
        continue;
      }
    }
    const wordMatch = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(expr.slice(i));
    if (wordMatch) {
      tokens.push({ type: 'word', value: wordMatch[0] });
      i += wordMatch[0].length;
      continue;
    }
    i += 1;
  }
  return tokens;
};

const compareSqlValues = (left: StoredValue, right: StoredValue): number => {
  if (left === null && right === null) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  if (typeof left === 'number' && typeof right === 'number') {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  const ls = left instanceof Uint8Array ? '' : String(left);
  const rs = right instanceof Uint8Array ? '' : String(right);
  return ls < rs ? -1 : ls > rs ? 1 : 0;
};

const sqlLikeMatch = (value: StoredValue, pattern: StoredValue): boolean => {
  if (value === null || pattern === null) return false;
  const text = String(value);
  const pat = String(pattern);
  let regexStr = '^';
  for (let i = 0; i < pat.length; i += 1) {
    const ch = pat[i];
    if (ch === '%') {
      regexStr += '[\\s\\S]*';
    } else if (ch === '_') {
      regexStr += '[\\s\\S]';
    } else {
      regexStr += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i').test(text);
};

interface WhereBindResult {
  evaluate: (row: TableRow) => boolean;
}

const compileWhereClause = (
  whereClause: string | undefined,
  params: readonly SqlParam[],
  paramState: { idx: number },
): WhereBindResult => {
  if (!whereClause || !whereClause.trim()) {
    return { evaluate: () => true };
  }

  const tokens = tokenizeWhere(whereClause);
  let cursor = 0;

  const peek = (): WhereToken | undefined => tokens[cursor];
  const consume = (): WhereToken => tokens[cursor++];

  type Operand = (row: TableRow) => StoredValue;
  type Predicate = (row: TableRow) => boolean;

  const parseOperand = (): Operand => {
    const tok = consume();
    if (!tok) return () => null;
    if (tok.type === 'param') {
      const bound = cloneValue(params[paramState.idx] ?? null);
      paramState.idx += 1;
      return () => bound;
    }
    if (tok.type === 'string') {
      const v = tok.value;
      return () => v;
    }
    if (tok.type === 'number') {
      const v = Number(tok.value);
      return () => v;
    }
    if (tok.type === 'word') {
      const upper = tok.value.toUpperCase();
      if (upper === 'NULL') return () => null;
      if (peek()?.type === 'paren' && peek()?.value === '(') {
        consume(); // '('
        const argOp = parseOperand();
        if (peek()?.type === 'paren' && peek()?.value === ')') {
          consume();
        }
        if (upper === 'LOWER') {
          return (row) => {
            const val = argOp(row);
            return val === null ? null : String(val).toLowerCase();
          };
        }
        if (upper === 'UPPER') {
          return (row) => {
            const val = argOp(row);
            return val === null ? null : String(val).toUpperCase();
          };
        }
        return argOp;
      }
      const colName = tok.value;
      return (row) => (colName in row ? row[colName] : null);
    }
    return () => null;
  };

  const parseComparison = (): Predicate => {
    const nextTok = peek();
    if (nextTok?.type === 'paren' && nextTok.value === '(') {
      consume();
      const inner = parseOr();
      if (peek()?.type === 'paren' && peek()?.value === ')') {
        consume();
      }
      return inner;
    }
    if (nextTok?.type === 'word' && nextTok.value.toUpperCase() === 'NOT') {
      consume();
      const inner = parseComparison();
      return (row) => !inner(row);
    }

    const leftOp = parseOperand();
    const opTok = peek();
    if (!opTok) {
      return (row) => Boolean(leftOp(row));
    }

    if (opTok.type === 'word') {
      const upper = opTok.value.toUpperCase();
      if (upper === 'IS') {
        consume();
        let negate = false;
        if (peek()?.type === 'word' && peek()?.value.toUpperCase() === 'NOT') {
          consume();
          negate = true;
        }
        if (peek()?.type === 'word' && peek()?.value.toUpperCase() === 'NULL') {
          consume();
        }
        return (row) => {
          const isNull = leftOp(row) === null;
          return negate ? !isNull : isNull;
        };
      }
      if (upper === 'NOT' || upper === 'IN' || upper === 'LIKE') {
        let negate = false;
        if (upper === 'NOT') {
          consume();
          negate = true;
        }
        const kwTok = peek();
        const kw = kwTok?.type === 'word' ? kwTok.value.toUpperCase() : '';
        if (kw === 'IN') {
          consume();
          const list: Operand[] = [];
          if (peek()?.type === 'paren' && peek()?.value === '(') {
            consume();
            while (peek() && !(peek()?.type === 'paren' && peek()?.value === ')')) {
              if (peek()?.type === 'comma') {
                consume();
                continue;
              }
              list.push(parseOperand());
            }
            if (peek()?.type === 'paren' && peek()?.value === ')') {
              consume();
            }
          }
          return (row) => {
            const lv = leftOp(row);
            if (lv === null) return false;
            const found = list.some((itemOp) => {
              const rv = itemOp(row);
              return rv !== null && compareSqlValues(lv, rv) === 0;
            });
            return negate ? !found : found;
          };
        }
        if (kw === 'LIKE') {
          consume();
          const patOp = parseOperand();
          return (row) => {
            const matched = sqlLikeMatch(leftOp(row), patOp(row));
            return negate ? !matched : matched;
          };
        }
      }
    }

    if (opTok.type === 'op') {
      const op = consume().value;
      const rightOp = parseOperand();
      return (row) => {
        const lv = leftOp(row);
        const rv = rightOp(row);
        if (lv === null || rv === null) {
          return false;
        }
        const cmp = compareSqlValues(lv, rv);
        switch (op) {
          case '=':
            return cmp === 0;
          case '!=':
          case '<>':
            return cmp !== 0;
          case '>':
            return cmp > 0;
          case '>=':
            return cmp >= 0;
          case '<':
            return cmp < 0;
          case '<=':
            return cmp <= 0;
          default:
            return false;
        }
      };
    }

    return (row) => Boolean(leftOp(row));
  };

  const parseAnd = (): Predicate => {
    let left = parseComparison();
    while (peek()?.type === 'word' && peek()?.value.toUpperCase() === 'AND') {
      consume();
      const right = parseComparison();
      const prev = left;
      left = (row) => prev(row) && right(row);
    }
    return left;
  };

  const parseOr = (): Predicate => {
    let left = parseAnd();
    while (peek()?.type === 'word' && peek()?.value.toUpperCase() === 'OR') {
      consume();
      const right = parseAnd();
      const prev = left;
      left = (row) => prev(row) || right(row);
    }
    return left;
  };

  const root = parseOr();
  return { evaluate: root };
};

const parseCreateTable = (sql: string): TableSchema | null => {
  const match =
    /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/i.exec(
      sql.trim(),
    );
  if (!match) return null;

  const tableName = unquoteIdent(match[1]);
  const defs = splitTopLevelComma(match[2]);
  const columns: ColumnDef[] = [];
  const primaryKeyColumns: string[] = [];
  const foreignKeys: ForeignKeyCascadeDef[] = [];
  let autoIncColumn: string | null = null;

  for (const def of defs) {
    const trimmed = def.trim();
    const tablePkMatch = /^PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(trimmed);
    if (tablePkMatch) {
      const cols = tablePkMatch[1].split(',').map((c) => unquoteIdent(c));
      primaryKeyColumns.push(...cols);
      continue;
    }
    if (/^(?:CONSTRAINT|UNIQUE|FOREIGN\s+KEY|CHECK)\b/i.test(trimmed)) {
      continue;
    }

    const colNameMatch = /^("[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_]*)\s+([\s\S]*)$/.exec(
      trimmed,
    );
    if (!colNameMatch) continue;
    const colName = unquoteIdent(colNameMatch[1]);
    const spec = colNameMatch[2];

    const isPrimaryKey = /\bPRIMARY\s+KEY\b/i.test(spec);
    const isAutoIncrement = /\bAUTOINCREMENT\b/i.test(spec);
    const notNull = /\bNOT\s+NULL\b/i.test(spec);
    const isUnique = /\bUNIQUE\b/i.test(spec);

    let hasDefault = false;
    let defaultValue: StoredValue = null;
    const defaultMatch = /\bDEFAULT\s+('(?:[^']|'')*'|-?\d+(?:\.\d+)?|NULL)/i.exec(spec);
    if (defaultMatch) {
      hasDefault = true;
      defaultValue = parseLiteral(defaultMatch[1]);
    }

    let checkIn: string[] | undefined;
    const checkInMatch = /\bCHECK\s*\(\s*[A-Za-z_][A-Za-z0-9_]*\s+IN\s*\(([^)]+)\)\s*\)/i.exec(
      spec,
    );
    if (checkInMatch) {
      checkIn = checkInMatch[1]
        .split(',')
        .map((v) => String(parseLiteral(v) ?? ''));
    }

    let checkBetween: [number, number] | undefined;
    const betweenMatch =
      /\bCHECK\s*\(\s*[A-Za-z_][A-Za-z0-9_]*\s+BETWEEN\s+(-?\d+(?:\.\d+)?)\s+AND\s+(-?\d+(?:\.\d+)?)\s*\)/i.exec(
        spec,
      );
    if (betweenMatch) {
      checkBetween = [Number(betweenMatch[1]), Number(betweenMatch[2])];
    }

    const fkMatch =
      /\bREFERENCES\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)(?:\s+ON\s+DELETE\s+(CASCADE))?/i.exec(
        spec,
      );
    if (fkMatch && fkMatch[3]?.toUpperCase() === 'CASCADE') {
      foreignKeys.push({
        column: colName,
        refTable: unquoteIdent(fkMatch[1]),
        refColumn: unquoteIdent(fkMatch[2]),
        onDeleteCascade: true,
      });
    }

    if (isPrimaryKey) {
      primaryKeyColumns.push(colName);
      if (isAutoIncrement) {
        autoIncColumn = colName;
      }
    }

    columns.push({
      name: colName,
      isPrimaryKey,
      isAutoIncrement,
      notNull,
      isUnique,
      hasDefault,
      defaultValue,
      checkIn,
      checkBetween,
    });
  }

  return {
    name: tableName,
    columns,
    primaryKeyColumns,
    autoIncColumn,
    nextAutoInc: 1,
    foreignKeys,
    rows: [],
  };
};

const parseCreateIndex = (sql: string): IndexDef | null => {
  const match =
    /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)\s+ON\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)(?:\s+WHERE\s+([\s\S]+))?$/i.exec(
      sql.trim(),
    );
  if (!match) return null;

  const unique = Boolean(match[1]);
  const name = unquoteIdent(match[2]);
  const tableName = unquoteIdent(match[3]);
  const columns = match[4]
    .split(',')
    .map((c) => c.trim().replace(/\s+(ASC|DESC)$/i, ''))
    .map(unquoteIdent);
  const whereClause = match[5]?.trim();
  return { name, tableName, unique, columns, whereClause };
};

const validateRowConstraints = (table: TableSchema, row: TableRow): void => {
  for (const col of table.columns) {
    const val = row[col.name] ?? null;
    if (col.notNull && !col.isAutoIncrement && val === null) {
      throw new Error(`NOT NULL constraint failed: ${table.name}.${col.name}`);
    }
    if (val !== null && col.checkIn && !col.checkIn.includes(String(val))) {
      throw new Error(`CHECK constraint failed: ${table.name}.${col.name} = ${String(val)}`);
    }
    if (val !== null && col.checkBetween) {
      const num = Number(val);
      if (!Number.isFinite(num) || num < col.checkBetween[0] || num > col.checkBetween[1]) {
        throw new Error(`CHECK constraint failed: ${table.name}.${col.name} = ${String(val)}`);
      }
    }
  }
};

const doesRowConflict = (
  table: TableSchema,
  existing: TableRow,
  candidate: TableRow,
  indexes: readonly IndexDef[],
  conflictColumns?: readonly string[],
): boolean => {
  const matchesCols = (cols: readonly string[]): boolean => {
    for (const c of cols) {
      const lv = existing[c] ?? null;
      const rv = candidate[c] ?? null;
      if (lv === null || rv === null) return false;
      if (compareSqlValues(lv, rv) !== 0) return false;
    }
    return true;
  };

  if (conflictColumns && conflictColumns.length > 0) {
    return matchesCols(conflictColumns);
  }

  if (table.primaryKeyColumns.length > 0 && matchesCols(table.primaryKeyColumns)) {
    return true;
  }
  for (const col of table.columns) {
    if (col.isUnique && matchesCols([col.name])) {
      return true;
    }
  }
  for (const idx of indexes) {
    if (!idx.unique || idx.tableName !== table.name) continue;
    if (idx.whereClause) {
      const pred = compileWhereClause(idx.whereClause, [], { idx: 0 });
      if (!pred.evaluate(candidate) || !pred.evaluate(existing)) continue;
    }
    if (matchesCols(idx.columns)) {
      return true;
    }
  }
  return false;
};

const findConflictingRowIndex = (
  table: TableSchema,
  candidate: TableRow,
  indexes: readonly IndexDef[],
  ignoreIndex = -1,
  conflictColumns?: readonly string[],
): number => {
  for (let i = 0; i < table.rows.length; i += 1) {
    if (i === ignoreIndex) continue;
    if (doesRowConflict(table, table.rows[i], candidate, indexes, conflictColumns)) {
      return i;
    }
  }
  return -1;
};

const findAllConflictingRowIndices = (
  table: TableSchema,
  candidate: TableRow,
  indexes: readonly IndexDef[],
): number[] => {
  const out: number[] = [];
  for (let i = 0; i < table.rows.length; i += 1) {
    if (doesRowConflict(table, table.rows[i], candidate, indexes)) {
      out.push(i);
    }
  }
  return out;
};

interface DbSnapshot {
  tables: Map<string, TableSchema>;
  indexes: Map<string, IndexDef>;
}

const cloneTableSchema = (table: TableSchema): TableSchema => ({
  name: table.name,
  columns: table.columns.map((c) => ({ ...c, checkIn: c.checkIn ? [...c.checkIn] : undefined })),
  primaryKeyColumns: [...table.primaryKeyColumns],
  autoIncColumn: table.autoIncColumn,
  nextAutoInc: table.nextAutoInc,
  foreignKeys: table.foreignKeys.map((fk) => ({ ...fk })),
  rows: table.rows.map(cloneRow),
});

/**
 * 纯 TypeScript 事务级内存 SQL 引擎（用于 Vitest/jsdom/Web/Node 无原生 SQLite 时无缝运行）。
 */
export function createInMemorySqlDriver(): InMemorySqlDriver {
  let tables = new Map<string, TableSchema>();
  let indexes = new Map<string, IndexDef>();
  let txQueue: Promise<unknown> = Promise.resolve();

  const runSerialized = async <T>(op: () => Promise<T>): Promise<T> => {
    const prev = txQueue;
    let release!: () => void;
    txQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await op();
    } finally {
      release();
    }
  };

  const takeSnapshot = (): DbSnapshot => {
    const tablesCopy = new Map<string, TableSchema>();
    for (const [k, v] of tables.entries()) {
      tablesCopy.set(k, cloneTableSchema(v));
    }
    const indexesCopy = new Map<string, IndexDef>();
    for (const [k, v] of indexes.entries()) {
      indexesCopy.set(k, { ...v, columns: [...v.columns] });
    }
    return { tables: tablesCopy, indexes: indexesCopy };
  };

  const restoreSnapshot = (snapshot: DbSnapshot): void => {
    tables = snapshot.tables;
    indexes = snapshot.indexes;
  };

  const getTableOrThrow = (name: string): TableSchema => {
    const table = tables.get(name);
    if (!table) {
      throw new Error(`no such table: ${name}`);
    }
    return table;
  };

  const deleteCascade = (tableName: string, deletedRow: TableRow): void => {
    for (const table of tables.values()) {
      for (const fk of table.foreignKeys) {
        if (!fk.onDeleteCascade || fk.refTable !== tableName) continue;
        const refVal = deletedRow[fk.refColumn] ?? null;
        if (refVal === null) continue;
        const remaining: TableRow[] = [];
        const removed: TableRow[] = [];
        for (const child of table.rows) {
          if (compareSqlValues(child[fk.column] ?? null, refVal) === 0) {
            removed.push(child);
          } else {
            remaining.push(child);
          }
        }
        table.rows = remaining;
        for (const r of removed) {
          deleteCascade(table.name, r);
        }
      }
    }
  };

  const execInsert = (sql: string, params: readonly SqlParam[]): SqlRunResult => {
    const match =
      /^INSERT\s+(?:OR\s+(REPLACE|IGNORE)\s+)?INTO\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)\s*VALUES\s*\(([\s\S]*?)\)(?:\s+ON\s+CONFLICT\s*\(([^)]+)\)\s*DO\s+UPDATE\s+SET\s+([\s\S]+))?$/i.exec(
        sql.trim(),
      );
    if (!match) {
      throw new Error(`Unsupported INSERT SQL: ${sql}`);
    }

    const mode = match[1]?.toUpperCase() ?? null;
    const table = getTableOrThrow(unquoteIdent(match[2]));
    const colNames = match[3].split(',').map((c) => unquoteIdent(c));
    const valTokens = splitTopLevelComma(match[4]);
    const conflictCols = match[5]
      ? match[5].split(',').map((c) => unquoteIdent(c))
      : undefined;
    const doUpdateSet = match[6]?.trim();

    if (colNames.length !== valTokens.length) {
      throw new Error(`INSERT column/value count mismatch on ${table.name}`);
    }

    const paramState = { idx: 0 };
    const row: TableRow = {};
    for (const col of table.columns) {
      row[col.name] = col.hasDefault ? cloneValue(col.defaultValue) : null;
    }
    for (let i = 0; i < colNames.length; i += 1) {
      row[colNames[i]] = parseValueToken(valTokens[i], params, paramState);
    }

    let tentativeNextAutoInc = table.nextAutoInc;
    if (table.autoIncColumn) {
      const explicit = row[table.autoIncColumn];
      if (explicit === null || explicit === undefined) {
        row[table.autoIncColumn] = tentativeNextAutoInc;
        tentativeNextAutoInc += 1;
      } else if (typeof explicit === 'number' && explicit >= tentativeNextAutoInc) {
        tentativeNextAutoInc = explicit + 1;
      }
    }

    const allIndexes = Array.from(indexes.values());
    const conflictIdx = findConflictingRowIndex(
      table,
      row,
      allIndexes,
      -1,
      conflictCols ?? undefined,
    );

    if (conflictIdx >= 0) {
      if (mode === 'IGNORE') {
        return { changes: 0, lastInsertRowId: 0 };
      }
      if (doUpdateSet) {
        const existing = cloneRow(table.rows[conflictIdx]);
        const assignments = splitTopLevelComma(doUpdateSet);
        for (const assign of assignments) {
          const eqIdx = assign.indexOf('=');
          if (eqIdx < 0) continue;
          const targetCol = unquoteIdent(assign.slice(0, eqIdx));
          const rhs = assign.slice(eqIdx + 1);
          existing[targetCol] = parseValueToken(rhs, params, paramState, row);
        }
        validateRowConstraints(table, existing);
        const otherConflict = findConflictingRowIndex(table, existing, allIndexes, conflictIdx);
        if (otherConflict >= 0) {
          throw new Error(`UNIQUE constraint failed on ${table.name}`);
        }
        table.rows[conflictIdx] = existing;
        const rowId =
          table.autoIncColumn && typeof existing[table.autoIncColumn] === 'number'
            ? (existing[table.autoIncColumn] as number)
            : 0;
        return { changes: 1, lastInsertRowId: rowId };
      }
      if (mode === 'REPLACE') {
        validateRowConstraints(table, row);
        const replaceIndices = findAllConflictingRowIndices(table, row, allIndexes);
        const removedRows: TableRow[] = [];
        for (let i = replaceIndices.length - 1; i >= 0; i -= 1) {
          const [removed] = table.rows.splice(replaceIndices[i], 1);
          if (removed) {
            removedRows.push(removed);
          }
        }
        for (const removed of removedRows) {
          deleteCascade(table.name, removed);
        }
        table.nextAutoInc = tentativeNextAutoInc;
        table.rows.push(row);
        const lastId =
          table.autoIncColumn && typeof row[table.autoIncColumn] === 'number'
            ? (row[table.autoIncColumn] as number)
            : table.rows.length;
        return { changes: 1, lastInsertRowId: lastId };
      }
      throw new Error(`UNIQUE constraint failed on ${table.name}`);
    }

    validateRowConstraints(table, row);
    if (conflictCols && findConflictingRowIndex(table, row, allIndexes, -1) >= 0) {
      throw new Error(`UNIQUE constraint failed on ${table.name}`);
    }
    table.nextAutoInc = tentativeNextAutoInc;
    table.rows.push(row);

    const lastId =
      table.autoIncColumn && typeof row[table.autoIncColumn] === 'number'
        ? (row[table.autoIncColumn] as number)
        : table.rows.length;
    return { changes: 1, lastInsertRowId: lastId };
  };

  const execUpdate = (sql: string, params: readonly SqlParam[]): SqlRunResult => {
    const match =
      /^UPDATE\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)\s+SET\s+([\s\S]+?)(?:\s+WHERE\s+([\s\S]+))?$/i.exec(
        sql.trim(),
      );
    if (!match) {
      throw new Error(`Unsupported UPDATE SQL: ${sql}`);
    }

    const table = getTableOrThrow(unquoteIdent(match[1]));
    const assignments = splitTopLevelComma(match[2]);
    const paramState = { idx: 0 };

    const parsedAssignments = assignments.map((assign) => {
      const eqIdx = assign.indexOf('=');
      if (eqIdx < 0) {
        throw new Error(`Invalid SET clause in UPDATE: ${assign}`);
      }
      const col = unquoteIdent(assign.slice(0, eqIdx));
      const val = parseValueToken(assign.slice(eqIdx + 1), params, paramState);
      return { col, val };
    });

    const where = compileWhereClause(match[3], params, paramState);
    const allIndexes = Array.from(indexes.values());
    const staged: Array<{ index: number; updated: TableRow }> = [];

    for (let i = 0; i < table.rows.length; i += 1) {
      if (!where.evaluate(table.rows[i])) continue;
      const updated = cloneRow(table.rows[i]);
      for (const { col, val } of parsedAssignments) {
        updated[col] = cloneValue(val);
      }
      validateRowConstraints(table, updated);
      const untouchedConflict = findConflictingRowIndex(table, updated, allIndexes, i);
      if (untouchedConflict >= 0) {
        throw new Error(`UNIQUE constraint failed on ${table.name}`);
      }
      if (staged.length > 0) {
        const stagedTable: TableSchema = {
          ...table,
          rows: staged.map((entry) => entry.updated),
        };
        const stagedConflict = findConflictingRowIndex(stagedTable, updated, allIndexes, -1);
        if (stagedConflict >= 0) {
          throw new Error(`UNIQUE constraint failed on ${table.name}`);
        }
      }
      staged.push({ index: i, updated });
    }

    for (const { index, updated } of staged) {
      table.rows[index] = updated;
    }

    return { changes: staged.length, lastInsertRowId: 0 };
  };

  const execDelete = (sql: string, params: readonly SqlParam[]): SqlRunResult => {
    const match =
      /^DELETE\s+FROM\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\s+WHERE\s+([\s\S]+))?$/i.exec(
        sql.trim(),
      );
    if (!match) {
      throw new Error(`Unsupported DELETE SQL: ${sql}`);
    }
    const table = getTableOrThrow(unquoteIdent(match[1]));
    const where = compileWhereClause(match[2], params, { idx: 0 });
    const kept: TableRow[] = [];
    const removed: TableRow[] = [];

    for (const row of table.rows) {
      if (where.evaluate(row)) {
        removed.push(row);
      } else {
        kept.push(row);
      }
    }
    table.rows = kept;
    for (const del of removed) {
      deleteCascade(table.name, del);
    }
    return { changes: removed.length, lastInsertRowId: 0 };
  };

  const execSelect = (sql: string, params: readonly SqlParam[]): TableRow[] => {
    const match =
      /^SELECT\s+(DISTINCT\s+)?([\s\S]+?)\s+FROM\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\s+WHERE\s+([\s\S]+?))?(?:\s+ORDER\s+BY\s+([\s\S]+?))?(?:\s+LIMIT\s+(\?|\d+)(?:\s+OFFSET\s+(\?|\d+))?)?$/i.exec(
        sql.trim(),
      );
    if (!match) {
      throw new Error(`Unsupported SELECT SQL: ${sql}`);
    }

    const isDistinct = Boolean(match[1]);
    const selectListRaw = match[2].trim();
    const tableName = unquoteIdent(match[3]);
    const whereClause = match[4];
    const orderByClause = match[5];
    const limitToken = match[6];
    const offsetToken = match[7];

    const sourceRows: TableRow[] =
      tableName.toLowerCase() === 'sqlite_master'
        ? [
            ...Array.from(tables.values()).map((t) => ({
              type: 'table',
              name: t.name,
              tbl_name: t.name,
              sql: `CREATE TABLE "${t.name}"`,
            })),
            ...Array.from(indexes.values()).map((idx) => ({
              type: 'index',
              name: idx.name,
              tbl_name: idx.tableName,
              sql: `CREATE INDEX "${idx.name}"`,
            })),
          ]
        : getTableOrThrow(tableName).rows;

    const paramState = { idx: 0 };
    const where = compileWhereClause(whereClause, params, paramState);
    let filtered = sourceRows.filter((row) => where.evaluate(row));

    const countMatch = /^COUNT\s*\(\s*\*\s*\)(?:\s+AS\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*))?$/i.exec(
      selectListRaw,
    );
    if (countMatch) {
      const alias = countMatch[1] ? unquoteIdent(countMatch[1]) : 'COUNT(*)';
      return [{ [alias]: filtered.length }];
    }

    if (orderByClause) {
      const orderItems = splitTopLevelComma(orderByClause).map((item) => {
        const om = /^("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\s+(ASC|DESC))?$/i.exec(item.trim());
        if (!om) {
          throw new Error(`Unsupported ORDER BY item: ${item}`);
        }
        return {
          col: unquoteIdent(om[1]),
          desc: om[2]?.toUpperCase() === 'DESC',
        };
      });
      filtered = [...filtered].sort((a, b) => {
        for (const { col, desc } of orderItems) {
          const cmp = compareSqlValues(a[col] ?? null, b[col] ?? null);
          if (cmp !== 0) {
            return desc ? -cmp : cmp;
          }
        }
        return 0;
      });
    }

    let limitValue: number | undefined;
    let offsetValue = 0;
    if (limitToken) {
      limitValue =
        limitToken === '?' ? Number(params[paramState.idx++] ?? 0) : Number(limitToken);
    }
    if (offsetToken) {
      offsetValue =
        offsetToken === '?' ? Number(params[paramState.idx++] ?? 0) : Number(offsetToken);
    }

    if (offsetValue > 0) {
      filtered = filtered.slice(offsetValue);
    }
    if (limitValue !== undefined) {
      filtered = filtered.slice(0, Math.max(0, limitValue));
    }

    const selectItems = splitTopLevelComma(selectListRaw);
    const projected = filtered.map((row) => {
      const out: TableRow = {};
      for (const item of selectItems) {
        const trimmed = item.trim();
        if (trimmed === '*') {
          for (const [k, v] of Object.entries(row)) {
            out[k] = cloneValue(v);
          }
          continue;
        }
        const constMatch = /^(\d+|'[^']*')\s+AS\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)$/i.exec(trimmed);
        if (constMatch) {
          out[unquoteIdent(constMatch[2])] = parseLiteral(constMatch[1]);
          continue;
        }
        const aliasMatch =
          /^("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\s+AS\s+("[^"]+"|[A-Za-z_][A-Za-z0-9_]*))?$/i.exec(
            trimmed,
          );
        if (aliasMatch) {
          const col = unquoteIdent(aliasMatch[1]);
          const alias = aliasMatch[2] ? unquoteIdent(aliasMatch[2]) : col;
          out[alias] = cloneValue(row[col] ?? null);
        }
      }
      return out;
    });

    if (!isDistinct) {
      return projected;
    }
    const seen = new Set<string>();
    return projected.filter((row) => {
      const key = JSON.stringify(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const executeSingle = (rawSql: string, params: readonly SqlParam[]): SqlRunResult => {
    const sql = rawSql.trim();
    if (!sql) return { changes: 0, lastInsertRowId: 0 };

    if (/^CREATE\s+TABLE\b/i.test(sql)) {
      const parsed = parseCreateTable(sql);
      if (!parsed) throw new Error(`Unsupported CREATE TABLE SQL: ${sql}`);
      if (!tables.has(parsed.name)) {
        tables.set(parsed.name, parsed);
      }
      return { changes: 0, lastInsertRowId: 0 };
    }
    if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(sql)) {
      const idx = parseCreateIndex(sql);
      if (!idx) throw new Error(`Unsupported CREATE INDEX SQL: ${sql}`);
      if (!indexes.has(idx.name)) {
        indexes.set(idx.name, idx);
      }
      return { changes: 0, lastInsertRowId: 0 };
    }
    if (/^DROP\s+TABLE\b/i.test(sql)) {
      const dm = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)$/i.exec(sql);
      if (dm) {
        const name = unquoteIdent(dm[1]);
        tables.delete(name);
        for (const [k, v] of indexes.entries()) {
          if (v.tableName === name) indexes.delete(k);
        }
      }
      return { changes: 0, lastInsertRowId: 0 };
    }
    if (/^ALTER\s+TABLE\b/i.test(sql)) {
      const am =
        /^ALTER\s+TABLE\s+("[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_]*)\s+ADD\s+(?:COLUMN\s+)?("[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_]*)(?:\s+([\s\S]*))?$/i.exec(
          sql,
        );
      if (!am) throw new Error(`Unsupported ALTER TABLE SQL: ${sql}`);
      const table = getTableOrThrow(unquoteIdent(am[1]));
      const colName = unquoteIdent(am[2]);
      const spec = am[3] ?? '';
      if (!table.columns.some((c) => c.name === colName)) {
        const defaultMatch = /\bDEFAULT\s+('(?:[^']|'')*'|-?\d+(?:\.\d+)?|NULL)/i.exec(spec);
        const hasDefault = Boolean(defaultMatch);
        const defaultValue = defaultMatch ? parseLiteral(defaultMatch[1]) : null;
        table.columns.push({
          name: colName,
          isPrimaryKey: false,
          isAutoIncrement: false,
          notNull: /\bNOT\s+NULL\b/i.test(spec),
          isUnique: /\bUNIQUE\b/i.test(spec),
          hasDefault,
          defaultValue,
        });
        for (const row of table.rows) {
          row[colName] = hasDefault ? cloneValue(defaultValue) : null;
        }
      }
      return { changes: 0, lastInsertRowId: 0 };
    }
    if (/^INSERT\b/i.test(sql)) {
      return execInsert(sql, params);
    }
    if (/^UPDATE\b/i.test(sql)) {
      return execUpdate(sql, params);
    }
    if (/^DELETE\b/i.test(sql)) {
      return execDelete(sql, params);
    }
    if (/^PRAGMA\b/i.test(sql)) {
      return { changes: 0, lastInsertRowId: 0 };
    }
    throw new Error(`Unsupported SQL statement: ${sql}`);
  };

  const execAsyncRaw = async (sql: string): Promise<void> => {
    for (const stmt of splitSqlStatements(sql)) {
      if (/^SELECT\b/i.test(stmt)) {
        execSelect(stmt, []);
      } else {
        executeSingle(stmt, []);
      }
    }
  };

  const runAsyncRaw = async (
    sql: string,
    params: readonly SqlParam[] = [],
  ): Promise<SqlRunResult> => {
    const statements = splitSqlStatements(sql);
    if (statements.length === 0) {
      return { changes: 0, lastInsertRowId: 0 };
    }
    let result: SqlRunResult = { changes: 0, lastInsertRowId: 0 };
    for (const stmt of statements) {
      result = executeSingle(stmt, params);
    }
    return result;
  };

  const getFirstAsyncRaw = async <T>(
    sql: string,
    params: readonly SqlParam[] = [],
  ): Promise<T | null> => {
    const pragmaMatch = /^PRAGMA\s+table_info\s*\(([^)]+)\)\s*;?$/i.exec(sql.trim());
    if (pragmaMatch) {
      const table = tables.get(unquoteIdent(pragmaMatch[1]));
      if (!table || table.columns.length === 0) return null;
      const firstCol = table.columns[0];
      return {
        cid: 0,
        name: firstCol.name,
        type: 'TEXT',
        notnull: firstCol.notNull ? 1 : 0,
        dflt_value: firstCol.defaultValue,
        pk: firstCol.isPrimaryKey ? 1 : 0,
      } as unknown as T;
    }
    const rows = execSelect(sql, params);
    return rows.length > 0 ? (rows[0] as unknown as T) : null;
  };

  const getAllAsyncRaw = async <T>(
    sql: string,
    params: readonly SqlParam[] = [],
  ): Promise<T[]> => {
    const pragmaMatch = /^PRAGMA\s+table_info\s*\(([^)]+)\)\s*;?$/i.exec(sql.trim());
    if (pragmaMatch) {
      const table = tables.get(unquoteIdent(pragmaMatch[1]));
      if (!table) return [];
      return table.columns.map((col, idx) => ({
        cid: idx,
        name: col.name,
        type: 'TEXT',
        notnull: col.notNull ? 1 : 0,
        dflt_value: col.defaultValue,
        pk: col.isPrimaryKey ? 1 : 0,
      })) as unknown as T[];
    }
    return execSelect(sql, params) as unknown as T[];
  };

  const createTxHandle = (): MobileSqlDriver => ({
    backendKind: 'memory',
    execAsync: execAsyncRaw,
    runAsync: runAsyncRaw,
    getFirstAsync: getFirstAsyncRaw,
    getAllAsync: getAllAsyncRaw,
    async withTransactionAsync<T>(fn: (tx: MobileSqlDriver) => Promise<T>): Promise<T> {
      const snapshot = takeSnapshot();
      try {
        return await fn(createTxHandle());
      } catch (error) {
        restoreSnapshot(snapshot);
        throw error;
      }
    },
    async closeAsync() {
      throw new Error('Cannot close database inside an active transaction');
    },
  });

  return {
    backendKind: 'memory',

    execAsync: (sql) => runSerialized(() => execAsyncRaw(sql)),
    runAsync: (sql, params) => runSerialized(() => runAsyncRaw(sql, params)),
    getFirstAsync: <T>(sql: string, params?: readonly SqlParam[]) =>
      runSerialized(() => getFirstAsyncRaw<T>(sql, params)),
    getAllAsync: <T>(sql: string, params?: readonly SqlParam[]) =>
      runSerialized(() => getAllAsyncRaw<T>(sql, params)),

    withTransactionAsync<T>(fn: (tx: MobileSqlDriver) => Promise<T>): Promise<T> {
      return runSerialized(async () => {
        const snapshot = takeSnapshot();
        try {
          return await fn(createTxHandle());
        } catch (error) {
          restoreSnapshot(snapshot);
          throw error;
        }
      });
    },

    closeAsync() {
      return runSerialized(async () => {
        tables.clear();
        indexes.clear();
      });
    },

    getTableNames() {
      return Array.from(tables.keys()).sort();
    },

    getTableRows(tableName: string) {
      const table = tables.get(tableName);
      return table ? table.rows.map(cloneRow) : [];
    },
  };
}

/**
 * 创建移动端 SQLite 驱动：优先懒加载 `expo-sqlite`（`openDatabaseAsync`），
 * 仅在 `expo-sqlite` 模块不可用（Vitest / jsdom / Web / Node）时回退至纯 TS 事务内存引擎。
 * 若原生模块已加载且 `openDatabaseAsync` 抛出异常，将重置状态并向上抛出，避免静默丢数据。
 */
export function createExpoSqliteDriver(dbName = 'qingzhu_mobile.db'): MobileSqlDriver {
  let resolvedPromise: Promise<MobileSqlDriver> | null = null;
  let closingPromise: Promise<void> | null = null;
  let activeKind: 'expo-sqlite' | 'memory' = 'memory';
  let txQueue: Promise<unknown> = Promise.resolve();

  const runSerialized = async <T>(op: () => Promise<T>): Promise<T> => {
    const prev = txQueue;
    let release!: () => void;
    txQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await op();
    } finally {
      release();
    }
  };

  const createNativeTxHandle = (
    nativeDb: NativeSqliteDbLike,
    depth: number,
  ): MobileSqlDriver => ({
    backendKind: 'expo-sqlite',
    execAsync: (sql: string) => nativeDb.execAsync(sql),
    runAsync: (sql: string, params: readonly SqlParam[] = []) =>
      nativeDb.runAsync(sql, [...params]),
    getFirstAsync: <T>(sql: string, params: readonly SqlParam[] = []) =>
      nativeDb.getFirstAsync<T>(sql, [...params]),
    getAllAsync: <T>(sql: string, params: readonly SqlParam[] = []) =>
      nativeDb.getAllAsync<T>(sql, [...params]),
    withTransactionAsync: async <T>(fn: (tx: MobileSqlDriver) => Promise<T>): Promise<T> => {
      const spName = `sp_${depth}`;
      let savepointCreated = false;
      try {
        await nativeDb.execAsync(`SAVEPOINT "${spName}"`);
        savepointCreated = true;
        const result = await fn(createNativeTxHandle(nativeDb, depth + 1));
        await nativeDb.execAsync(`RELEASE SAVEPOINT "${spName}"`);
        return result;
      } catch (error) {
        if (savepointCreated) {
          try {
            await nativeDb.execAsync(`ROLLBACK TO SAVEPOINT "${spName}"`);
            await nativeDb.execAsync(`RELEASE SAVEPOINT "${spName}"`);
          } catch {
            // 保留原始业务错误，不被保存点清理异常掩盖。
          }
        }
        throw error;
      }
    },
    async closeAsync() {
      throw new Error('Cannot close database inside an active transaction');
    },
  });

  const wrapNativeDb = (nativeDb: NativeSqliteDbLike): MobileSqlDriver => ({
    backendKind: 'expo-sqlite',
    // 根连接上所有独立查询与事务一律经 txQueue 严格串行，彻底杜绝并发调用交错回滚；
    // 事务回调内部须使用传入的 scoped tx 句柄执行查询或嵌套 SAVEPOINT。
    execAsync: (sql: string) => runSerialized(() => nativeDb.execAsync(sql)),
    runAsync: (sql: string, params: readonly SqlParam[] = []) =>
      runSerialized(() => nativeDb.runAsync(sql, [...params])),
    getFirstAsync: <T>(sql: string, params: readonly SqlParam[] = []) =>
      runSerialized(() => nativeDb.getFirstAsync<T>(sql, [...params])),
    getAllAsync: <T>(sql: string, params: readonly SqlParam[] = []) =>
      runSerialized(() => nativeDb.getAllAsync<T>(sql, [...params])),
    withTransactionAsync: <T>(fn: (tx: MobileSqlDriver) => Promise<T>): Promise<T> =>
      runSerialized(async () => {
        await nativeDb.execAsync('BEGIN IMMEDIATE');
        try {
          const result = await fn(createNativeTxHandle(nativeDb, 1));
          await nativeDb.execAsync('COMMIT');
          return result;
        } catch (error) {
          try {
            await nativeDb.execAsync('ROLLBACK');
          } catch {
            // 保留原始业务错误，不被回滚异常掩盖。
          }
          throw error;
        }
      }),
    closeAsync: () => runSerialized(() => nativeDb.closeAsync()),
  });

  const resolveDriver = (): Promise<MobileSqlDriver> => {
    if (resolvedPromise) return resolvedPromise;
    const openingRef: { current: Promise<MobileSqlDriver> | null } = { current: null };
    const isCurrentOpening = (): boolean =>
      openingRef.current !== null && resolvedPromise === openingRef.current;
    const opening: Promise<MobileSqlDriver> = (async () => {
      if (closingPromise) {
        await closingPromise.catch(() => {});
      }
      let loaded: {
        openDatabaseAsync?: (name: string) => Promise<NativeSqliteDbLike>;
      } | null = null;
      try {
        loaded = (await import('expo-sqlite')) as unknown as {
          openDatabaseAsync?: (name: string) => Promise<NativeSqliteDbLike>;
        };
      } catch {
        // 无原生 expo-sqlite 环境（如 Vitest / jsdom / Web / Node），回退纯 TS 内存引擎。
        if (isCurrentOpening()) {
          activeKind = 'memory';
        }
        return createInMemorySqlDriver();
      }
      if (typeof loaded?.openDatabaseAsync !== 'function') {
        if (isCurrentOpening()) {
          activeKind = 'memory';
        }
        return createInMemorySqlDriver();
      }
      let nativeDb: NativeSqliteDbLike | null = null;
      try {
        nativeDb = await loaded.openDatabaseAsync(dbName);
        if (!nativeDb || typeof nativeDb.execAsync !== 'function') {
          throw new Error('expo-sqlite openDatabaseAsync returned an invalid database handle');
        }
        await nativeDb.execAsync('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
        try {
          await nativeDb.execAsync('PRAGMA journal_mode = WAL;');
        } catch {
          // 部分环境不支持 WAL 日志模式时忽略该项，不阻断数据库打开。
        }
        if (isCurrentOpening()) {
          activeKind = 'expo-sqlite';
        }
        return wrapNativeDb(nativeDb);
      } catch (error) {
        if (nativeDb && typeof nativeDb.closeAsync === 'function') {
          await nativeDb.closeAsync().catch(() => {});
        }
        if (isCurrentOpening()) {
          resolvedPromise = null;
          activeKind = 'memory';
        }
        throw error;
      }
    })();
    openingRef.current = opening;
    resolvedPromise = opening;
    return opening;
  };

  return {
    get backendKind() {
      return activeKind;
    },
    async execAsync(sql) {
      return (await resolveDriver()).execAsync(sql);
    },
    async runAsync(sql, params) {
      return (await resolveDriver()).runAsync(sql, params);
    },
    async getFirstAsync<T>(sql: string, params?: readonly SqlParam[]) {
      return (await resolveDriver()).getFirstAsync<T>(sql, params);
    },
    async getAllAsync<T>(sql: string, params?: readonly SqlParam[]) {
      return (await resolveDriver()).getAllAsync<T>(sql, params);
    },
    async withTransactionAsync<T>(fn: (tx: MobileSqlDriver) => Promise<T>) {
      return (await resolveDriver()).withTransactionAsync(fn);
    },
    closeAsync() {
      if (!resolvedPromise && closingPromise) {
        return closingPromise;
      }
      const pending = resolvedPromise;
      resolvedPromise = null;
      const previousClose = closingPromise;
      const currentClose: Promise<void> = (async () => {
        if (previousClose) {
          await previousClose.catch(() => {});
        }
        if (pending) {
          let driver: MobileSqlDriver | null = null;
          try {
            driver = await pending;
          } catch {
            driver = null;
          }
          if (driver) {
            await driver.closeAsync();
          }
        }
      })().finally(() => {
        if (resolvedPromise === null) {
          activeKind = 'memory';
        }
        if (closingPromise === currentClose) {
          closingPromise = null;
        }
      });
      closingPromise = currentClose;
      return currentClose;
    },
  };
}
