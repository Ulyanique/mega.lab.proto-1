export const MAX_SOURCE_FILES_PER_REPO = 12;
export const MAX_SOURCE_FILES_TO_READ_PER_REPO = 4;
export const MAX_SOURCE_FILE_BYTES = 32 * 1024;

export interface SourceTreeEntry {
  path: string;
  type: string;
  size?: number;
}

interface Token {
  kind: "word" | "string" | "punct";
  value: string;
  line: number;
}

/** Choose a small deterministic set of application source files from an untrusted tree listing. */
export function selectSourcePaths(entries: readonly SourceTreeEntry[]): string[] {
  const excluded = /(^|\/)(?:node_modules|vendor|dist|build|coverage|\.next|\.git|__tests__|tests?|fixtures?|examples?)(\/|$)/i;
  const extensions = /\.(?:[cm]?[jt]sx?)$/i;
  const candidates = entries
    .filter((entry) => {
      if (!entry || typeof entry !== "object") return false;
      const path = entry.path;
      return typeof path === "string" &&
        !path.startsWith("/") &&
        !path.split("/").some((segment) => segment === ".." || segment === ".") &&
        /^[A-Za-z0-9._/@+-]+$/.test(path) &&
        entry.type === "blob" &&
        extensions.test(path) &&
        !/\.d\.ts$/i.test(path) &&
        !/\.(?:test|spec)\.[^.]+$/i.test(path) &&
        !/(^|\/)\.[^/]+\.(?:[cm]?[jt]sx?)$/i.test(path) &&
        !excluded.test(path) &&
        typeof entry.size === "number" && Number.isFinite(entry.size) && entry.size >= 0 && entry.size <= MAX_SOURCE_FILE_BYTES;
    })
    .sort((a, b) => {
      const priority = (path: string) =>
        /^(?:src|lib|engine)\//i.test(path) ? 0 :
          /^(?:app|packages|modules)\//i.test(path) ? 1 : 2;
      return priority(a.path) - priority(b.path) || a.path.localeCompare(b.path);
    });
  return [...new Set(candidates.map((entry) => entry.path))].slice(0, MAX_SOURCE_FILES_PER_REPO);
}

/**
 * Read only static import and re-export module specifiers. This small lexer skips
 * comments and string/template contents so text that merely looks like code is inert.
 */
export function extractStaticImports(source: string): string[] {
  const tokens = tokenize(source);
  const imports = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind !== "word" || (token.value !== "import" && token.value !== "export")) continue;
    const next = tokens[i + 1];
    if (token.value === "import" && (next?.value === "(" || next?.value === ".")) continue;

    if (token.value === "import" && next?.kind === "string") {
      imports.add(next.value);
      continue;
    }

    const end = Math.min(tokens.length, i + 128);
    for (let j = i + 1; j < end && tokens[j].line <= token.line + 16; j++) {
      if (tokens[j].value === ";") break;
      if (tokens[j].kind === "string" && tokens[j - 1]?.value === "from") {
        imports.add(tokens[j].value);
        break;
      }
      // A fresh declaration before a module specifier ends this malformed/incomplete clause.
      if (j > i + 1 && tokens[j].line > tokens[j - 1].line &&
        (tokens[j].value === "const" || tokens[j].value === "let" || tokens[j].value === "var" || tokens[j].value === "function")) break;
    }
  }
  return [...imports].slice(0, 64);
}

function tokenize(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let line = 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\n") { line++; i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "/" && source[i + 1] === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      i = Math.min(source.length, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const startLine = line;
      let value = "";
      i++;
      while (i < source.length) {
        const current = source[i++];
        if (current === quote) break;
        if (current === "\\" && i < source.length) {
          const escaped = source[i++];
          if (escaped === "\n") { line++; continue; }
          value += escaped;
          continue;
        }
        if (current === "\n") line++;
        value += current;
      }
      out.push({ kind: "string", value, line: startLine });
      continue;
    }
    if (ch === "`") {
      i++;
      while (i < source.length) {
        const current = source[i++];
        if (current === "\\" && i < source.length) { i++; continue; }
        if (current === "`") break;
        if (current === "\n") line++;
      }
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i++;
      while (i < source.length && /[A-Za-z0-9_$]/.test(source[i])) i++;
      out.push({ kind: "word", value: source.slice(start, i), line });
      continue;
    }
    out.push({ kind: "punct", value: ch, line });
    i++;
  }
  return out;
}
