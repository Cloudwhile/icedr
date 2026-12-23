export type EditorLanguageFamily =
  | "c-like"
  | "css"
  | "csv"
  | "diff"
  | "json"
  | "markdown"
  | "plain"
  | "python"
  | "shell"
  | "sql"
  | "xml"
  | "yaml";

export type EditorLanguageDescriptor = {
  family: EditorLanguageFamily;
  id: string;
  indentSize: number;
  label: string;
  supportsSyntaxHighlight: boolean;
};

export type CodeTokenKind =
  | "comment"
  | "diff-add"
  | "diff-del"
  | "diff-meta"
  | "heading"
  | "key"
  | "keyword"
  | "number"
  | "operator"
  | "plain"
  | "string"
  | "tag"
  | "type";

export type CodeToken = {
  kind: CodeTokenKind;
  text: string;
};

const MAX_HIGHLIGHT_CHARS = 128 * 1024;

const LANGUAGE_BY_EXTENSION: Record<string, EditorLanguageDescriptor> = {
  ts: { family: "c-like", id: "typescript", indentSize: 2, label: "TypeScript", supportsSyntaxHighlight: true },
  tsx: { family: "c-like", id: "tsx", indentSize: 2, label: "TSX", supportsSyntaxHighlight: true },
  mts: { family: "c-like", id: "typescript", indentSize: 2, label: "TypeScript", supportsSyntaxHighlight: true },
  cts: { family: "c-like", id: "typescript", indentSize: 2, label: "TypeScript", supportsSyntaxHighlight: true },
  js: { family: "c-like", id: "javascript", indentSize: 2, label: "JavaScript", supportsSyntaxHighlight: true },
  jsx: { family: "c-like", id: "jsx", indentSize: 2, label: "JSX", supportsSyntaxHighlight: true },
  mjs: { family: "c-like", id: "javascript", indentSize: 2, label: "JavaScript", supportsSyntaxHighlight: true },
  cjs: { family: "c-like", id: "javascript", indentSize: 2, label: "JavaScript", supportsSyntaxHighlight: true },
  json: { family: "json", id: "json", indentSize: 2, label: "JSON", supportsSyntaxHighlight: true },
  jsonl: { family: "json", id: "jsonl", indentSize: 2, label: "JSONL", supportsSyntaxHighlight: true },
  ndjson: { family: "json", id: "ndjson", indentSize: 2, label: "NDJSON", supportsSyntaxHighlight: true },
  py: { family: "python", id: "python", indentSize: 4, label: "Python", supportsSyntaxHighlight: true },
  go: { family: "c-like", id: "go", indentSize: 4, label: "Go", supportsSyntaxHighlight: true },
  rs: { family: "c-like", id: "rust", indentSize: 4, label: "Rust", supportsSyntaxHighlight: true },
  java: { family: "c-like", id: "java", indentSize: 4, label: "Java", supportsSyntaxHighlight: true },
  kt: { family: "c-like", id: "kotlin", indentSize: 4, label: "Kotlin", supportsSyntaxHighlight: true },
  kts: { family: "c-like", id: "kotlin", indentSize: 4, label: "Kotlin", supportsSyntaxHighlight: true },
  swift: { family: "c-like", id: "swift", indentSize: 4, label: "Swift", supportsSyntaxHighlight: true },
  dart: { family: "c-like", id: "dart", indentSize: 2, label: "Dart", supportsSyntaxHighlight: true },
  c: { family: "c-like", id: "c", indentSize: 4, label: "C", supportsSyntaxHighlight: true },
  h: { family: "c-like", id: "c", indentSize: 4, label: "C Header", supportsSyntaxHighlight: true },
  cpp: { family: "c-like", id: "cpp", indentSize: 4, label: "C++", supportsSyntaxHighlight: true },
  hpp: { family: "c-like", id: "cpp", indentSize: 4, label: "C++ Header", supportsSyntaxHighlight: true },
  cs: { family: "c-like", id: "csharp", indentSize: 4, label: "C#", supportsSyntaxHighlight: true },
  php: { family: "c-like", id: "php", indentSize: 4, label: "PHP", supportsSyntaxHighlight: true },
  rb: { family: "python", id: "ruby", indentSize: 2, label: "Ruby", supportsSyntaxHighlight: true },
  lua: { family: "python", id: "lua", indentSize: 2, label: "Lua", supportsSyntaxHighlight: true },
  r: { family: "python", id: "r", indentSize: 2, label: "R", supportsSyntaxHighlight: true },
  sql: { family: "sql", id: "sql", indentSize: 2, label: "SQL", supportsSyntaxHighlight: true },
  sh: { family: "shell", id: "shell", indentSize: 2, label: "Shell", supportsSyntaxHighlight: true },
  bash: { family: "shell", id: "bash", indentSize: 2, label: "Bash", supportsSyntaxHighlight: true },
  zsh: { family: "shell", id: "zsh", indentSize: 2, label: "Zsh", supportsSyntaxHighlight: true },
  ps1: { family: "shell", id: "powershell", indentSize: 2, label: "PowerShell", supportsSyntaxHighlight: true },
  bat: { family: "shell", id: "batch", indentSize: 2, label: "Batch", supportsSyntaxHighlight: true },
  cmd: { family: "shell", id: "batch", indentSize: 2, label: "Batch", supportsSyntaxHighlight: true },
  dockerfile: { family: "shell", id: "dockerfile", indentSize: 2, label: "Dockerfile", supportsSyntaxHighlight: true },
  makefile: { family: "shell", id: "makefile", indentSize: 4, label: "Makefile", supportsSyntaxHighlight: true },
  yaml: { family: "yaml", id: "yaml", indentSize: 2, label: "YAML", supportsSyntaxHighlight: true },
  yml: { family: "yaml", id: "yaml", indentSize: 2, label: "YAML", supportsSyntaxHighlight: true },
  toml: { family: "yaml", id: "toml", indentSize: 2, label: "TOML", supportsSyntaxHighlight: true },
  ini: { family: "yaml", id: "ini", indentSize: 2, label: "INI", supportsSyntaxHighlight: true },
  conf: { family: "yaml", id: "conf", indentSize: 2, label: "Config", supportsSyntaxHighlight: true },
  cfg: { family: "yaml", id: "conf", indentSize: 2, label: "Config", supportsSyntaxHighlight: true },
  properties: { family: "yaml", id: "properties", indentSize: 2, label: "Properties", supportsSyntaxHighlight: true },
  env: { family: "yaml", id: "dotenv", indentSize: 2, label: "Dotenv", supportsSyntaxHighlight: true },
  editorconfig: { family: "yaml", id: "editorconfig", indentSize: 2, label: "EditorConfig", supportsSyntaxHighlight: true },
  npmrc: { family: "yaml", id: "npmrc", indentSize: 2, label: "NPM Config", supportsSyntaxHighlight: true },
  yarnrc: { family: "yaml", id: "yarnrc", indentSize: 2, label: "Yarn Config", supportsSyntaxHighlight: true },
  prettierrc: { family: "json", id: "json", indentSize: 2, label: "Prettier", supportsSyntaxHighlight: true },
  eslintrc: { family: "json", id: "json", indentSize: 2, label: "ESLint", supportsSyntaxHighlight: true },
  babelrc: { family: "json", id: "json", indentSize: 2, label: "Babel", supportsSyntaxHighlight: true },
  gitignore: { family: "shell", id: "gitignore", indentSize: 2, label: "Git Ignore", supportsSyntaxHighlight: true },
  gitattributes: { family: "shell", id: "gitattributes", indentSize: 2, label: "Git Attributes", supportsSyntaxHighlight: true },
  dockerignore: { family: "shell", id: "dockerignore", indentSize: 2, label: "Docker Ignore", supportsSyntaxHighlight: true },
  css: { family: "css", id: "css", indentSize: 2, label: "CSS", supportsSyntaxHighlight: true },
  scss: { family: "css", id: "scss", indentSize: 2, label: "SCSS", supportsSyntaxHighlight: true },
  sass: { family: "css", id: "sass", indentSize: 2, label: "Sass", supportsSyntaxHighlight: true },
  less: { family: "css", id: "less", indentSize: 2, label: "Less", supportsSyntaxHighlight: true },
  xml: { family: "xml", id: "xml", indentSize: 2, label: "XML", supportsSyntaxHighlight: true },
  plist: { family: "xml", id: "plist", indentSize: 2, label: "Property List", supportsSyntaxHighlight: true },
  csproj: { family: "xml", id: "xml", indentSize: 2, label: "MSBuild XML", supportsSyntaxHighlight: true },
  fsproj: { family: "xml", id: "xml", indentSize: 2, label: "MSBuild XML", supportsSyntaxHighlight: true },
  vbproj: { family: "xml", id: "xml", indentSize: 2, label: "MSBuild XML", supportsSyntaxHighlight: true },
  props: { family: "xml", id: "xml", indentSize: 2, label: "MSBuild Props", supportsSyntaxHighlight: true },
  targets: { family: "xml", id: "xml", indentSize: 2, label: "MSBuild Targets", supportsSyntaxHighlight: true },
  pom: { family: "xml", id: "xml", indentSize: 2, label: "Maven POM", supportsSyntaxHighlight: true },
  iml: { family: "xml", id: "xml", indentSize: 2, label: "IntelliJ Module", supportsSyntaxHighlight: true },
  vue: { family: "xml", id: "vue", indentSize: 2, label: "Vue SFC", supportsSyntaxHighlight: true },
  svelte: { family: "xml", id: "svelte", indentSize: 2, label: "Svelte", supportsSyntaxHighlight: true },
  astro: { family: "xml", id: "astro", indentSize: 2, label: "Astro", supportsSyntaxHighlight: true },
  diff: { family: "diff", id: "diff", indentSize: 2, label: "Diff", supportsSyntaxHighlight: true },
  patch: { family: "diff", id: "patch", indentSize: 2, label: "Patch", supportsSyntaxHighlight: true },
  md: { family: "markdown", id: "markdown", indentSize: 2, label: "Markdown", supportsSyntaxHighlight: true },
  markdown: { family: "markdown", id: "markdown", indentSize: 2, label: "Markdown", supportsSyntaxHighlight: true },
  mkd: { family: "markdown", id: "markdown", indentSize: 2, label: "Markdown", supportsSyntaxHighlight: true },
  csv: { family: "csv", id: "csv", indentSize: 2, label: "CSV", supportsSyntaxHighlight: false },
  tsv: { family: "csv", id: "tsv", indentSize: 2, label: "TSV", supportsSyntaxHighlight: false },
  log: { family: "plain", id: "log", indentSize: 2, label: "Log", supportsSyntaxHighlight: false },
  txt: { family: "plain", id: "plaintext", indentSize: 2, label: "Plain Text", supportsSyntaxHighlight: false },
};

const C_LIKE_KEYWORDS = new Set([
  "abstract", "as", "async", "await", "break", "case", "catch", "class", "const",
  "continue", "default", "defer", "delete", "do", "else", "enum", "export", "extends",
  "false", "final", "finally", "fn", "for", "from", "func", "function", "go", "if",
  "impl", "implements", "import", "in", "interface", "internal", "is", "let", "loop",
  "match", "mod", "mut", "namespace", "new", "nil", "null", "override", "package",
  "private", "protected", "pub", "public", "readonly", "return", "sealed", "self",
  "static", "struct", "super", "switch", "this", "throw", "throws", "trait", "true",
  "try", "type", "typeof", "undefined", "unsafe", "use", "using", "val", "var",
  "virtual", "void", "where", "while", "yield",
]);

const PYTHON_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "begin", "break",
  "class", "continue", "def", "del", "do", "elif", "else", "end", "except", "finally",
  "for", "from", "function", "global", "if", "import", "in", "is", "lambda", "local",
  "module", "nil", "nonlocal", "not", "or", "pass", "raise", "require", "return",
  "self", "then", "try", "unless", "until", "while", "with", "yield",
]);

const SQL_KEYWORDS = new Set([
  "add", "alter", "and", "as", "asc", "between", "by", "case", "coalesce", "column",
  "constraint", "count", "create", "Cross", "database", "default", "delete", "desc",
  "distinct", "drop", "else", "end", "exists", "false", "foreign", "from", "full",
  "group", "having", "if", "in", "index", "inner", "insert", "into", "is", "join",
  "key", "left", "like", "limit", "not", "null", "offset", "on", "or", "order",
  "outer", "primary", "references", "returning", "right", "select", "set", "table",
  "then", "true", "union", "unique", "update", "values", "view", "when", "where", "with",
]);

const SHELL_KEYWORDS = new Set([
  "arg", "case", "cd", "cmd", "copy", "do", "done", "echo", "elif", "else", "entrypoint",
  "env", "esac", "exec", "exit", "export", "expose", "false", "fi", "for", "from",
  "function", "if", "in", "label", "local", "readonly", "return", "run", "set",
  "shift", "source", "then", "true", "unset", "user", "volume", "while", "workdir",
]);

export function detectEditorLanguage(
  fileName?: string,
  mimeType?: string,
): EditorLanguageDescriptor {
  const normalized = (fileName ?? "").trim().toLowerCase();
  if (normalized === "dockerfile" || normalized.startsWith("dockerfile.")) {
    return LANGUAGE_BY_EXTENSION.dockerfile!;
  }
  if (normalized === "makefile" || normalized === "gnumakefile") {
    return LANGUAGE_BY_EXTENSION.makefile!;
  }
  if (normalized.startsWith(".env.")) {
    return LANGUAGE_BY_EXTENSION.env!;
  }
  const dotIdx = normalized.lastIndexOf(".");
  if (dotIdx === 0) {
    const bare = normalized.slice(1);
    if (LANGUAGE_BY_EXTENSION[bare]) return LANGUAGE_BY_EXTENSION[bare]!;
  } else if (dotIdx > 0 && dotIdx < normalized.length - 1) {
    const ext = normalized.slice(dotIdx + 1);
    if (LANGUAGE_BY_EXTENSION[ext]) return LANGUAGE_BY_EXTENSION[ext]!;
  }

  const normalizedMime = (mimeType ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime === "application/json") return LANGUAGE_BY_EXTENSION.json!;
  if (normalizedMime === "text/markdown") return LANGUAGE_BY_EXTENSION.md!;
  if (normalizedMime === "text/csv") return LANGUAGE_BY_EXTENSION.csv!;
  if (normalizedMime.includes("javascript")) return LANGUAGE_BY_EXTENSION.js!;
  if (normalizedMime.includes("typescript")) return LANGUAGE_BY_EXTENSION.ts!;
  if (normalizedMime.includes("xml")) return LANGUAGE_BY_EXTENSION.xml!;
  if (normalizedMime.includes("yaml")) return LANGUAGE_BY_EXTENSION.yaml!;

  return LANGUAGE_BY_EXTENSION.txt!;
}

export function formatJsonDocument(
  raw: string,
  minify = false,
): { error?: string; formatted?: string; ok: boolean } {
  try {
    const parsed: unknown = JSON.parse(raw);
    return {
      formatted: minify ? JSON.stringify(parsed) : `${JSON.stringify(parsed, null, 2)}\n`,
      ok: true,
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Invalid JSON",
      ok: false,
    };
  }
}

export function tokenizeCodeContent(
  content: string,
  language: EditorLanguageDescriptor,
): CodeToken[] {
  if (
    !content ||
    !language.supportsSyntaxHighlight ||
    content.length > MAX_HIGHLIGHT_CHARS
  ) {
    return content ? [{ kind: "plain", text: content }] : [];
  }

  if (language.family === "diff") {
    return tokenizeLineOriented(content, (line) => {
      if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) {
        return "diff-meta";
      }
      if (line.startsWith("+")) return "diff-add";
      if (line.startsWith("-")) return "diff-del";
      return "plain";
    });
  }

  if (language.family === "markdown") {
    return tokenizeMarkdownSource(content);
  }

  const tokens: CodeToken[] = [];
  const push = (kind: CodeTokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      tokens.push({ kind, text });
    }
  };

  const len = content.length;
  let i = 0;
  let atLineStart = true;

  while (i < len) {
    const ch = content[i]!;
    const next = content[i + 1];

    if (ch === "\n") {
      push("plain", "\n");
      i += 1;
      atLineStart = true;
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r") {
      let end = i + 1;
      while (
        end < len &&
        (content[end] === " " || content[end] === "\t" || content[end] === "\r")
      ) {
        end += 1;
      }
      push("plain", content.slice(i, end));
      i = end;
      continue;
    }

    // Comments
    if (
      (language.family === "c-like" || language.family === "css" || language.family === "json") &&
      ch === "/" &&
      next === "/"
    ) {
      const nl = content.indexOf("\n", i);
      const end = nl === -1 ? len : nl;
      push("comment", content.slice(i, end));
      i = end;
      atLineStart = false;
      continue;
    }
    if (
      (language.family === "c-like" || language.family === "css" || language.family === "sql") &&
      ch === "/" &&
      next === "*"
    ) {
      const closeIdx = content.indexOf("*/", i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 2;
      push("comment", content.slice(i, end));
      i = end;
      atLineStart = false;
      continue;
    }
    if (language.family === "sql" && ch === "-" && next === "-") {
      const nl = content.indexOf("\n", i);
      const end = nl === -1 ? len : nl;
      push("comment", content.slice(i, end));
      i = end;
      atLineStart = false;
      continue;
    }
    if (
      (language.family === "python" ||
        language.family === "shell" ||
        language.family === "yaml") &&
      ch === "#"
    ) {
      const nl = content.indexOf("\n", i);
      const end = nl === -1 ? len : nl;
      push("comment", content.slice(i, end));
      i = end;
      atLineStart = false;
      continue;
    }
    if (language.family === "xml" && content.startsWith("<!--", i)) {
      const closeIdx = content.indexOf("-->", i + 4);
      const end = closeIdx === -1 ? len : closeIdx + 3;
      push("comment", content.slice(i, end));
      i = end;
      atLineStart = false;
      continue;
    }

    // XML/HTML tags
    if (language.family === "xml" && ch === "<" && /[A-Za-z/!?]/.test(next ?? "")) {
      let end = i + 1;
      if (content[end] === "/" || content[end] === "!" || content[end] === "?") end += 1;
      while (end < len && /[A-Za-z0-9_:-]/.test(content[end]!)) end += 1;
      push("tag", content.slice(i, end));
      i = end;
      atLineStart = false;
      continue;
    }

    // YAML/INI keys at line start
    if (language.family === "yaml" && atLineStart) {
      if (ch === "[") {
        const closeBracket = content.indexOf("]", i);
        const nl = content.indexOf("\n", i);
        if (closeBracket !== -1 && (nl === -1 || closeBracket < nl)) {
          push("heading", content.slice(i, closeBracket + 1));
          i = closeBracket + 1;
          atLineStart = false;
          continue;
        }
      }
      let end = i;
      while (end < len && /[A-Za-z0-9_.-]/.test(content[end]!)) end += 1;
      if (end > i) {
        let lookahead = end;
        while (lookahead < len && (content[lookahead] === " " || content[lookahead] === "\t")) {
          lookahead += 1;
        }
        if (content[lookahead] === ":" || content[lookahead] === "=") {
          push("key", content.slice(i, end));
          i = end;
          atLineStart = false;
          continue;
        }
      }
    }

    // Strings
    if (ch === '"' || ch === "'" || (language.family === "c-like" && ch === "`")) {
      const quote = ch;
      let end = i + 1;
      while (end < len) {
        const cur = content[end]!;
        if (cur === "\\") {
          end += 2;
          continue;
        }
        if (cur === quote) {
          end += 1;
          break;
        }
        if (cur === "\n" && quote !== "`") {
          break;
        }
        end += 1;
      }
      const literal = content.slice(i, end);
      let isJsonKey = false;
      if (language.family === "json" && quote === '"') {
        let lookahead = end;
        while (lookahead < len && (content[lookahead] === " " || content[lookahead] === "\t")) {
          lookahead += 1;
        }
        if (content[lookahead] === ":") isJsonKey = true;
      }
      push(isJsonKey ? "key" : "string", literal);
      i = end;
      atLineStart = false;
      continue;
    }

    // Numbers
    if (
      /[0-9]/.test(ch) ||
      (ch === "." && next !== undefined && /[0-9]/.test(next))
    ) {
      let end = i + 1;
      while (end < len && /[0-9A-Fa-fxXoObBeE._+-]/.test(content[end]!)) {
        end += 1;
      }
      push("number", content.slice(i, end));
      i = end;
      atLineStart = false;
      continue;
    }

    // Identifiers & Keywords
    if (/[A-Za-z_$@]/.test(ch)) {
      let end = i + 1;
      while (end < len && /[A-Za-z0-9_$-]/.test(content[end]!)) {
        end += 1;
      }
      const word = content.slice(i, end);
      const kind = classifyWordToken(word, ch, language.family);
      push(kind, word);
      i = end;
      atLineStart = false;
      continue;
    }

    // Operators / punctuation
    if ("=+-*/%<>!&|^~?:;,.()[]{}".includes(ch)) {
      push("operator", ch);
      i += 1;
      atLineStart = false;
      continue;
    }

    push("plain", ch);
    i += 1;
    atLineStart = false;
  }

  return tokens;
}

function classifyWordToken(
  word: string,
  firstChar: string,
  family: EditorLanguageFamily,
): CodeTokenKind {
  if (firstChar === "@") return "type";
  if (family === "json") {
    if (word === "true" || word === "false" || word === "null") return "keyword";
    return "plain";
  }
  if (family === "c-like") {
    if (C_LIKE_KEYWORDS.has(word)) return "keyword";
    if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) return "type";
    return "plain";
  }
  if (family === "python") {
    if (PYTHON_KEYWORDS.has(word)) return "keyword";
    if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) return "type";
    return "plain";
  }
  if (family === "sql") {
    if (SQL_KEYWORDS.has(word.toLowerCase())) return "keyword";
    return "plain";
  }
  if (family === "shell") {
    if (firstChar === "$") return "key";
    if (SHELL_KEYWORDS.has(word.toLowerCase())) return "keyword";
    return "plain";
  }
  if (family === "yaml") {
    const lower = word.toLowerCase();
    if (lower === "true" || lower === "false" || lower === "null" || lower === "yes" || lower === "no") {
      return "keyword";
    }
    return "plain";
  }
  if (family === "css") {
    return "key";
  }
  return "plain";
}

function tokenizeLineOriented(
  content: string,
  classify: (line: string) => CodeTokenKind,
): CodeToken[] {
  const lines = content.split("\n");
  const tokens: CodeToken[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]!;
    const suffix = idx < lines.length - 1 ? "\n" : "";
    tokens.push({ kind: classify(line), text: `${line}${suffix}` });
  }
  return tokens;
}

function tokenizeMarkdownSource(content: string): CodeToken[] {
  return tokenizeLineOriented(content, (line) => {
    const trimmed = line.trimStart();
    if (/^#{1,6}\s/.test(trimmed)) return "heading";
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) return "keyword";
    if (trimmed.startsWith(">")) return "comment";
    if (/^([-*+]|\d+\.)\s/.test(trimmed)) return "key";
    return "plain";
  });
}
