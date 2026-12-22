// A POSIX-like shell for the kernel: lists, pipelines, redirections,
// quoting, parameters, command substitution, if/for/while/case, functions.

import { PipeEnds, descEnd, concat } from './io.mjs';

const enc = new TextEncoder();
const dec = new TextDecoder();

const O_RDONLY = 0, O_WRONLY = 1, O_RDWR = 2, O_CREAT = 64, O_TRUNC = 512, O_APPEND = 1024;

// --- lexer ---------------------------------------------------------------

const OPS = ['&&', '||', ';;', '>>', '<<', '>&', '<&', '&>', '>|', '|', '&', ';', '<', '>', '(', ')', '\n'];
const RESERVED = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'until', 'case', 'esac', '{', '}', '!']);

// a word is a list of parts: {lit, quoted} | {param, quoted, op, arg} | {cmd, quoted}
function lex(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  const isDelim = (c) => c === undefined || ' \t\n;&|<>()'.includes(c);
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '\\' && src[i + 1] === '\n') { i += 2; continue; }
    if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
    // io number
    if (/[0-9]/.test(c)) {
      let j = i;
      while (/[0-9]/.test(src[j])) j++;
      if ((src[j] === '>' || src[j] === '<') && (toks.length === 0 || true)) {
        const op = OPS.find((o) => src.startsWith(o, j));
        toks.push({ op, fd: +src.slice(i, j) });
        i = j + op.length;
        continue;
      }
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      if (op === '<<') {
        // here-document: read the delimiter, then the body after the line
        i += 2;
        const strip = src[i] === '-';
        if (strip) i++;
        while (src[i] === ' ') i++;
        const [w, j] = lexWord(src, i);
        i = j;
        const delim = w.map((p) => p.lit ?? '').join('');
        const quoted = w.some((p) => p.quoted);
        toks.push({ op: '<<', heredoc: { delim, quoted, strip, body: null } });
        continue;
      }
      toks.push({ op });
      i += op.length;
      if (op === '\n') fillHeredocs();
      continue;
    }
    const [w, j] = lexWord(src, i);
    toks.push({ word: w });
    i = j;
  }
  fillHeredocs();
  return toks;

  function fillHeredocs() {
    for (const t of toks) {
      if (t.heredoc && t.heredoc.body === null) {
        const lines = [];
        for (;;) {
          if (i >= n) break;
          let e = src.indexOf('\n', i);
          if (e < 0) e = n;
          let line = src.slice(i, e);
          i = e + 1;
          if (t.heredoc.strip) line = line.replace(/^\t+/, '');
          if (line === t.heredoc.delim) break;
          lines.push(line);
        }
        t.heredoc.body = lines.map((l) => l + '\n').join('');
      }
    }
  }
}

function lexWord(src, i) {
  const parts = [];
  let lit = '';
  const flush = () => { if (lit) { parts.push({ lit }); lit = ''; } };
  const n = src.length;
  while (i < n && !' \t\n;&|<>()'.includes(src[i])) {
    const c = src[i];
    if (c === '\\' && src[i + 1] === '\n') { i += 2; continue; }
    if (c === '\\') { flush(); parts.push({ lit: src[i + 1] ?? '', quoted: true }); i += 2; continue; }
    if (c === "'") {
      flush();
      const e = src.indexOf("'", i + 1);
      if (e < 0) throw new Error('unterminated quote');
      parts.push({ lit: src.slice(i + 1, e), quoted: true });
      i = e + 1;
      continue;
    }
    if (c === '"') {
      flush();
      i++;
      let s = '';
      const qparts = [];
      const qflush = () => { if (s) { qparts.push({ lit: s, quoted: true }); s = ''; } };
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\' && '$`"\\\n'.includes(src[i + 1])) { if (src[i + 1] !== '\n') s += src[i + 1]; i += 2; continue; }
        if (src[i] === '$' || src[i] === '`') {
          const [p, j] = lexDollar(src, i, true);
          if (p) { qflush(); qparts.push(p); i = j; continue; }
        }
        s += src[i++];
      }
      qflush();
      if (qparts.length === 0) qparts.push({ lit: '', quoted: true });
      parts.push(...qparts);
      i++;
      continue;
    }
    if (c === '$' || c === '`') {
      const [p, j] = lexDollar(src, i, false);
      if (p) { flush(); parts.push(p); i = j; continue; }
    }
    lit += c;
    i++;
  }
  flush();
  return [parts, i];
}

function matchParen(src, i) {
  // i after '(' ; returns index of matching ')'
  let depth = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === "'") { i = src.indexOf("'", i + 1) + 1; continue; }
    if (c === '"') { i++; while (i < src.length && src[i] !== '"') { if (src[i] === '\\') i++; i++; } i++; continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '(') depth++;
    if (c === ')' && --depth === 0) return i;
    i++;
  }
  throw new Error('unterminated $(');
}

function lexDollar(src, i, quoted) {
  if (src[i] === '`') {
    let j = i + 1, body = '';
    while (j < src.length && src[j] !== '`') { if (src[j] === '\\' && '$`\\'.includes(src[j + 1])) j++; body += src[j++]; }
    return [{ cmd: body, quoted }, j + 1];
  }
  const c = src[i + 1];
  if (c === '(' && src[i + 2] === '(') {
    const e = matchParen(src, i + 3);
    return [{ arith: src.slice(i + 3, e), quoted }, e + 2];
  }
  if (c === '(') {
    const e = matchParen(src, i + 2);
    return [{ cmd: src.slice(i + 2, e), quoted }, e + 1];
  }
  if (c === '{') {
    const e = src.indexOf('}', i + 2);
    const body = src.slice(i + 2, e);
    if (body.startsWith('#')) return [{ param: body.slice(1), op: '#len', quoted }, e + 1];
    const m = /^([A-Za-z_][A-Za-z_0-9]*|[0-9]+|[@*#?$!-])(:?[-=+?]|%%?|##?)?(.*)$/s.exec(body);
    if (!m) return [{ lit: '${' + body + '}', quoted }, e + 1];
    return [{ param: m[1], op: m[2], arg: m[3] ? lexWord(m[3], 0)[0] : [], quoted }, e + 1];
  }
  const m = /^([A-Za-z_][A-Za-z_0-9]*|[0-9]|[@*#?$!-])/.exec(src.slice(i + 1));
  if (!m) return [null, i];
  return [{ param: m[1], quoted }, i + 1 + m[1].length];
}

// --- parser --------------------------------------------------------------

class Parser {
  constructor(toks) { this.t = toks; this.i = 0; }
  peek() { return this.t[this.i]; }
  isWord(w) { const t = this.peek(); return t && t.word && t.word.length === 1 && !t.word[0].quoted && t.word[0].lit === w; }
  isOp(o) { const t = this.peek(); return t && t.op === o && t.fd === undefined; }
  skipNl() { while (this.isOp('\n')) this.i++; }
  expectWord(w) { if (!this.isWord(w)) throw new Error(`syntax error: expected '${w}'`); this.i++; }

  program() {
    const l = this.list(() => false);
    if (this.i < this.t.length) throw new Error(`syntax error near '${this.peek().op ?? 'word'}'`);
    return l;
  }

  // a list until a closing keyword
  list(stop) {
    const items = [];
    this.skipNl();
    while (this.i < this.t.length && !stop()) {
      if (this.isOp(')') || this.isOp(';;')) break;
      const start = this.i;
      const ao = this.andOr();
      if (this.i === start) throw new Error(`syntax error near '${this.peek().op ?? this.peek().word?.map((p) => p.lit).join('') ?? ''}'`);
      let bg = false;
      if (this.isOp('&')) { bg = true; this.i++; }
      else if (this.isOp(';') || this.isOp('\n')) this.i++;
      items.push({ ao, bg });
      this.skipNl();
    }
    return { type: 'list', items };
  }

  andOr() {
    const first = this.pipeline();
    const rest = [];
    while (this.isOp('&&') || this.isOp('||')) {
      const op = this.peek().op;
      this.i++;
      this.skipNl();
      rest.push([op, this.pipeline()]);
    }
    return { first, rest };
  }

  pipeline() {
    let neg = false;
    if (this.isWord('!')) { neg = true; this.i++; }
    const cmds = [this.command()];
    while (this.isOp('|')) { this.i++; this.skipNl(); cmds.push(this.command()); }
    return { neg, cmds };
  }

  command() {
    let c;
    if (this.isOp('(')) {
      this.i++;
      const body = this.list(() => this.isOp(')'));
      if (!this.isOp(')')) throw new Error("syntax error: expected ')'");
      this.i++;
      c = { type: 'subshell', body };
    } else if (this.isWord('{')) {
      this.i++;
      const body = this.list(() => this.isWord('}'));
      this.expectWord('}');
      c = { type: 'group', body };
    } else if (this.isWord('if')) c = this.ifClause();
    else if (this.isWord('for')) c = this.forClause();
    else if (this.isWord('while') || this.isWord('until')) c = this.whileClause();
    else if (this.isWord('case')) c = this.caseClause();
    else {
      const t0 = this.peek(), t1 = this.t[this.i + 1], t2 = this.t[this.i + 2];
      if (t0 && t0.word && t1 && t1.op === '(' && t2 && t2.op === ')' && t0.word.length === 1 && /^[A-Za-z_][A-Za-z_0-9]*$/.test(t0.word[0].lit || '')) {
        this.i += 3;
        this.skipNl();
        return { type: 'funcdef', name: t0.word[0].lit, body: this.command() };
      }
      return this.simple();
    }
    c.redirs = this.redirs([]);
    return c;
  }

  redirs(acc) {
    for (;;) {
      const t = this.peek();
      if (!t || !t.op || !['<', '>', '>>', '>&', '<&', '&>', '>|', '<<'].includes(t.op)) return acc;
      this.i++;
      if (t.op === '<<') { acc.push({ op: '<<', fd: t.fd ?? 0, heredoc: t.heredoc }); continue; }
      const w = this.peek();
      if (!w || !w.word) throw new Error('syntax error: redirection without target');
      this.i++;
      acc.push({ op: t.op, fd: t.fd, target: w.word });
    }
  }

  simple() {
    const assigns = [], words = [], redirs = [];
    for (;;) {
      const t = this.peek();
      if (!t) break;
      if (t.op && ['<', '>', '>>', '>&', '<&', '&>', '>|', '<<'].includes(t.op)) { this.redirs(redirs); continue; }
      if (!t.word) break;
      if (words.length === 0 && t.word.length >= 1 && !t.word[0].quoted && t.word[0].lit !== undefined) {
        const m = /^([A-Za-z_][A-Za-z_0-9]*)=/.exec(t.word[0].lit);
        if (m) {
          const value = [{ lit: t.word[0].lit.slice(m[0].length) }, ...t.word.slice(1)];
          assigns.push({ name: m[1], value });
          this.i++;
          continue;
        }
      }
      if (words.length === 0 && t.word.length === 1 && !t.word[0].quoted && RESERVED.has(t.word[0].lit) && t.word[0].lit !== '{' && t.word[0].lit !== '!') break;
      words.push(t.word);
      this.i++;
    }
    return { type: 'simple', assigns, words, redirs };
  }

  ifClause() {
    this.expectWord('if');
    const branches = [];
    let cond = this.list(() => this.isWord('then'));
    this.expectWord('then');
    let body = this.list(() => this.isWord('elif') || this.isWord('else') || this.isWord('fi'));
    branches.push([cond, body]);
    let otherwise = null;
    for (;;) {
      if (this.isWord('elif')) {
        this.i++;
        cond = this.list(() => this.isWord('then'));
        this.expectWord('then');
        body = this.list(() => this.isWord('elif') || this.isWord('else') || this.isWord('fi'));
        branches.push([cond, body]);
      } else if (this.isWord('else')) {
        this.i++;
        otherwise = this.list(() => this.isWord('fi'));
      } else break;
    }
    this.expectWord('fi');
    return { type: 'if', branches, otherwise };
  }

  forClause() {
    this.expectWord('for');
    const name = this.peek().word[0].lit;
    this.i++;
    let items = null;
    this.skipNl();
    if (this.isWord('in')) {
      this.i++;
      items = [];
      while (this.peek() && this.peek().word) { items.push(this.peek().word); this.i++; }
    }
    if (this.isOp(';') || this.isOp('\n')) this.i++;
    this.skipNl();
    this.expectWord('do');
    const body = this.list(() => this.isWord('done'));
    this.expectWord('done');
    return { type: 'for', name, items, body };
  }

  whileClause() {
    const until = this.isWord('until');
    this.i++;
    const cond = this.list(() => this.isWord('do'));
    this.expectWord('do');
    const body = this.list(() => this.isWord('done'));
    this.expectWord('done');
    return { type: 'while', until, cond, body };
  }

  caseClause() {
    this.expectWord('case');
    const word = this.peek().word;
    this.i++;
    this.skipNl();
    this.expectWord('in');
    this.skipNl();
    const arms = [];
    while (!this.isWord('esac')) {
      if (this.isOp('(')) this.i++;
      const pats = [this.peek().word];
      this.i++;
      while (this.isOp('|')) { this.i++; pats.push(this.peek().word); this.i++; }
      if (!this.isOp(')')) throw new Error("syntax error in case: expected ')'");
      this.i++;
      const body = this.list(() => this.isWord('esac') || this.isOp(';;'));
      if (this.isOp(';;')) this.i++;
      this.skipNl();
      arms.push({ pats, body });
    }
    this.expectWord('esac');
    return { type: 'case', word, arms };
  }
}

export function parse(src) {
  return new Parser(lex(src)).program();
}

// --- glob ----------------------------------------------------------------

function globToRegex(p) {
  let r = '^';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') r += '.*';
    else if (c === '?') r += '.';
    else if (c === '[') {
      const e = p.indexOf(']', i + 2);
      if (e < 0) { r += '\\['; continue; }
      let cls = p.slice(i + 1, e);
      if (cls[0] === '!') cls = '^' + cls.slice(1);
      r += '[' + cls.replace(/\\/g, '\\\\') + ']';
      i = e;
    } else r += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(r + '$', 's');
}

// --- interpreter ---------------------------------------------------------

class ExitSignal { constructor(code) { this.code = code; } }
class ReturnSignal { constructor(code) { this.code = code; } }
class LoopSignal { constructor(kind, n) { this.kind = kind; this.n = n; } }

export class Shell {
  constructor(ctx, { vars, args, stdio, cwd, funcs } = {}) {
    this.ctx = ctx;
    this.kernel = ctx.kernel;
    this.fs = ctx.fs;
    this.vars = vars ?? { ...ctx.env };
    this.exported = new Set(Object.keys(ctx.env));
    this.args = args ?? [];
    this.name = 'sh';
    this.stdio = stdio ?? ctx.proc.stdio;
    this.cwd = cwd ?? ctx.cwd;
    this.status = 0;
    this.funcs = funcs ?? new Map();
    this.opts = { e: false, x: false };
    this.inCondition = 0;
  }

  clone() {
    const s = new Shell(this.ctx, { vars: { ...this.vars }, args: [...this.args], stdio: [...this.stdio], cwd: this.cwd, funcs: new Map(this.funcs) });
    s.exported = new Set(this.exported);
    s.name = this.name;
    s.status = this.status;
    s.opts = { ...this.opts };
    s.inCondition = this.inCondition;
    return s;
  }

  env() {
    const e = {};
    for (const k of this.exported) if (this.vars[k] !== undefined) e[k] = this.vars[k];
    e.PWD = this.cwd;
    return e;
  }

  abs(p) {
    if (p.startsWith('/')) return p;
    return (this.cwd === '/' ? '' : this.cwd) + '/' + p;
  }

  write(fd, s) {
    const d = this.stdio[fd];
    if (!d) return;
    const e = descEnd(this.fs, d);
    try { e.write(typeof s === 'string' ? enc.encode(s) : s); } catch (_) {} finally { e.done(); }
  }

  async runSource(src) {
    let ast;
    try { ast = parse(src); } catch (e) { this.write(2, `sh: ${e.message}\n`); return 2; }
    try {
      return await this.execList(ast);
    } catch (e) {
      if (e instanceof ExitSignal) return e.code;
      if (e instanceof ReturnSignal) return e.code;
      throw e;
    }
  }

  async execList(l) {
    let st = 0;
    for (const { ao, bg } of l.items) {
      st = await this.execAndOr(ao);
      this.status = st;
      if (this.opts.e && !this.inCondition && st !== 0 && !ao.rest.length && !ao.first.neg) throw new ExitSignal(st);
    }
    return st;
  }

  async inConditionDo(f) {
    this.inCondition++;
    try { return await f(); } finally { this.inCondition--; }
  }

  condition(l) { return this.inConditionDo(() => this.execList(l)); }

  async execAndOr(ao) {
    const pipelines = [ao.first, ...ao.rest.map(([, p]) => p)];
    const run = (p, i) => (i < pipelines.length - 1 || p.neg ? this.inConditionDo(() => this.execPipeline(p)) : this.execPipeline(p));
    let st = await run(ao.first, 0);
    for (let i = 0; i < ao.rest.length; i++) {
      const [op, p] = ao.rest[i];
      this.status = st;
      if ((op === '&&' && st === 0) || (op === '||' && st !== 0)) st = await run(p, i + 1);
    }
    return st;
  }

  async execPipeline(p) {
    let st;
    if (p.cmds.length === 1) st = await this.execCommand(p.cmds[0], this.stdio);
    else {
      const runs = [];
      let input = this.stdio[0];
      const pipes = [];
      for (let i = 0; i < p.cmds.length; i++) {
        let out = this.stdio[1];
        let pipe = null;
        if (i < p.cmds.length - 1) { pipe = new PipeEnds(this.kernel); pipes.push(pipe); out = { end: pipe.w }; }
        const io = [input, out, this.stdio[2]];
        const sub = this.clone();
        runs.push(sub.execCommand(p.cmds[i], io).catch((e) => (e instanceof ExitSignal ? e.code : Promise.reject(e))).finally(() => {
          if (pipe) pipe.dropWriter();
          if (i > 0) pipes[i - 1].dropReader();
        }));
        if (pipe) input = { end: pipe.r };
      }
      const sts = await Promise.all(runs);
      st = sts[sts.length - 1];
    }
    return p.neg ? (st === 0 ? 1 : 0) : st;
  }

  // the stdio of a command after its redirections; returns [stdio, cleanup]
  async redirect(redirs, stdio) {
    const io = [...stdio];
    for (const r of redirs) {
      const fd = r.fd ?? (r.op.startsWith('<') ? 0 : 1);
      if (r.op === '<<') {
        const body = r.heredoc.quoted ? r.heredoc.body : await this.expandHeredoc(r.heredoc.body);
        const p = new PipeEnds(this.kernel);
        p.w.write(enc.encode(body));
        p.dropWriter();
        io[fd] = { end: p.r, release: () => p.dropReader() };
        continue;
      }
      const target = (await this.expandWord(r.target, false)).join(' ');
      if (r.op === '>&' || r.op === '<&') {
        if (target === '-') { io[fd] = { path: '/dev/null', flags: O_RDWR, position: 0 }; continue; }
        if (/^[0-9]+$/.test(target)) { io[fd] = io[+target]; continue; }
      }
      const path = this.abs(target);
      if (r.op === '<') { io[fd] = { path, flags: O_RDONLY, position: 0 }; continue; }
      if (path !== '/dev/null' && !path.startsWith('/dev/')) {
        try {
          if (r.op === '>>') { try { this.fs.stat(path); } catch (e) { this.fs.writeFile(path, ''); } }
          else this.fs.writeFile(path, '');
        } catch (e) {
          throw new Error(`${target}: cannot create`);
        }
      }
      const desc = { path, flags: O_WRONLY | O_APPEND, position: 0 };
      if (r.op === '&>' || r.op === '>&') { io[1] = desc; io[2] = desc; } else io[fd] = desc;
    }
    return io;
  }

  async execCommand(c, stdio) {
    let io;
    try {
      io = await this.redirect(c.type === 'simple' ? [] : c.redirs || [], stdio);
    } catch (e) {
      this.write(2, `sh: ${e.message}\n`);
      return 1;
    }
    const saved = this.stdio;
    this.stdio = io;
    try {
      switch (c.type) {
        case 'simple': return await this.execSimple(c);
        case 'subshell': {
          const sub = this.clone();
          try { return await sub.execList(c.body); } catch (e) { if (e instanceof ExitSignal) return e.code; throw e; }
        }
        case 'group': return await this.execList(c.body);
        case 'funcdef': this.funcs.set(c.name, c.body); return 0;
        case 'if': {
          for (const [cond, body] of c.branches) if ((await this.condition(cond)) === 0) return await this.execList(body);
          return c.otherwise ? await this.execList(c.otherwise) : 0;
        }
        case 'for': {
          const items = c.items === null ? [...this.args] : (await Promise.all(c.items.map((w) => this.expandWord(w, true)))).flat();
          let st = 0;
          for (const it of items) {
            this.vars[c.name] = it;
            try { st = await this.execList(c.body); } catch (e) {
              if (e instanceof LoopSignal) { if (e.n > 1) { e.n--; throw e; } if (e.kind === 'break') break; continue; }
              throw e;
            }
          }
          return st;
        }
        case 'while': {
          let st = 0;
          for (;;) {
            const cond = await this.condition(c.cond);
            if ((cond === 0) === c.until) break;
            try { st = await this.execList(c.body); } catch (e) {
              if (e instanceof LoopSignal) { if (e.n > 1) { e.n--; throw e; } if (e.kind === 'break') break; continue; }
              throw e;
            }
          }
          return st;
        }
        case 'case': {
          const w = (await this.expandWord(c.word, false)).join(' ');
          for (const arm of c.arms) {
            for (const p of arm.pats) {
              const pat = await this.expandPattern(p);
              if (globToRegex(pat).test(w)) return await this.execList(arm.body);
            }
          }
          return 0;
        }
      }
    } finally {
      for (const d of io) if (d && d.release && !stdio.includes(d)) d.release();
      this.stdio = saved;
    }
    return 0;
  }

  async execSimple(c) {
    this.substStatus = 0;
    const argv = [];
    for (const w of c.words) argv.push(...(await this.expandWord(w, true)));
    const assigns = [];
    for (const a of c.assigns) assigns.push([a.name, (await this.expandWord(a.value, false)).join('')]);
    if (argv.length === 0) {
      for (const [k, v] of assigns) this.vars[k] = v;
      if (c.redirs.length) { const io = await this.redirect(c.redirs, this.stdio); for (const d of io) if (d && d.release) d.release(); }
      return this.substStatus;
    }
    let io;
    try { io = await this.redirect(c.redirs, this.stdio); } catch (e) { this.write(2, `sh: ${e.message}\n`); return 1; }
    if (this.opts.x) this.write(2, '+ ' + argv.join(' ') + '\n');
    const saved = this.stdio;
    this.stdio = io;
    try {
      const name = argv[0];
      if (this.funcs.has(name)) {
        const savedArgs = this.args;
        this.args = argv.slice(1);
        try { return await this.execCommand(this.funcs.get(name), io); } catch (e) {
          if (e instanceof ReturnSignal) return e.code;
          throw e;
        } finally { this.args = savedArgs; }
      }
      const b = BUILTINS[name];
      if (b) {
        const savedVars = assigns.length ? { ...this.vars } : null;
        for (const [k, v] of assigns) this.vars[k] = v;
        try { return await b(this, argv); } finally {
          if (savedVars && !['export', 'readonly', ':', 'eval', '.'].includes(name)) this.vars = savedVars;
        }
      }
      const env = this.env();
      for (const [k, v] of assigns) env[k] = v;
      return await this.spawnWait(argv, env, io);
    } finally {
      for (const d of io) if (d && d.release && !saved.includes(d)) d.release();
      this.stdio = saved;
    }
  }

  async spawnWait(argv, env, io) {
    const pid = await this.kernel.spawn(this.ctx.proc, { path: argv[0], usepath: true, argv, env, cwd: this.cwd, stdio: io.map((d) => ({ end: d.end, path: d.path, flags: d.flags, position: d.position })) });
    if (typeof pid === 'string') {
      this.write(2, `sh: ${argv[0]}: ${pid === 'ENOENT' ? 'not found' : pid}\n`);
      return pid === 'ENOENT' ? 127 : 126;
    }
    return await this.ctx.wait(pid);
  }

  async expandHeredoc(body) {
    const [w] = lexWord('"' + body.replace(/"/g, '\\"') + '"', 0);
    return (await this.expandWord(w, false)).join('');
  }

  async expandPattern(word) {
    let s = '';
    for (const p of word) {
      const v = await this.expandPart(p);
      s += p.quoted ? v.replace(/[*?[\]\\]/g, '\\$&') : v;
    }
    return s;
  }

  param(name) {
    if (name === '?') return String(this.status);
    if (name === '#') return String(this.args.length);
    if (name === '$') return String(this.ctx.proc.pid);
    if (name === '!') return '';
    if (name === '-') return '';
    if (name === '0') return this.name;
    if (/^[0-9]+$/.test(name)) return this.args[+name - 1];
    if (name === '@' || name === '*') return this.args.join(' ');
    return this.vars[name];
  }

  async expandPart(p) {
    if (p.lit !== undefined) return p.lit;
    if (p.cmd !== undefined) {
      const out = await this.capture(p.cmd);
      return out.replace(/\n+$/, '');
    }
    if (p.arith !== undefined) {
      const src = await this.expandPattern(lexWord(p.arith.replace(/\s+/g, ''), 0)[0]);
      const expr = src.replace(/[A-Za-z_][A-Za-z_0-9]*/g, (v) => String(+(this.vars[v] ?? 0)));
      if (!/^[-+*/%()0-9<>=!&|? :]*$/.test(expr)) return '0';
      return String(Math.trunc(Function(`return (${expr})`)()) | 0);
    }
    let v = this.param(p.param);
    const arg = async () => (await this.expandWord(p.arg, false)).join(' ');
    switch (p.op) {
      case '#len': return String((v ?? '').length);
      case ':-': return v === undefined || v === '' ? arg() : v;
      case '-': return v === undefined ? arg() : v;
      case ':=': case '=': if (v === undefined || (p.op === ':=' && v === '')) { v = await arg(); this.vars[p.param] = v; } return v;
      case ':+': return v === undefined || v === '' ? '' : arg();
      case '+': return v === undefined ? '' : arg();
      case ':?': case '?': if (v === undefined || (p.op === ':?' && v === '')) { this.write(2, `sh: ${p.param}: ${await arg() || 'parameter not set'}\n`); throw new ExitSignal(1); } return v;
      case '%': case '%%': case '#': case '##': {
        const s = v ?? '';
        const re = globToRegex(await this.expandPattern(p.arg));
        const greedy = p.op.length === 2;
        if (p.op[0] === '%') {
          const idx = greedy ? [...Array(s.length + 1).keys()] : [...Array(s.length + 1).keys()].reverse();
          for (const i of idx) if (re.test(s.slice(i))) return s.slice(0, i);
        } else {
          const idx = greedy ? [...Array(s.length + 1).keys()].reverse() : [...Array(s.length + 1).keys()];
          for (const i of idx) if (re.test(s.slice(0, i))) return s.slice(i);
        }
        return s;
      }
    }
    return v ?? '';
  }

  // fields of a word: split on IFS outside quotes, globbing when split
  async expandWord(word, split) {
    if (word.length === 1 && word[0].param === '@' && word[0].quoted && !word[0].op) return [...this.args];
    if (word.length === 1 && word[0].lit === '~') return [this.vars.HOME || '/'];
    const fields = [];
    let cur = '';
    let any = false;
    let glob = false;
    let quotedAny = false;
    for (const p of word) {
      let v = await this.expandPart(p);
      if (p === word[0] && p.lit !== undefined && !p.quoted && v.startsWith('~/')) v = (this.vars.HOME || '') + v.slice(1);
      if (p.quoted) { cur += v; any = true; quotedAny = true; continue; }
      if (p.lit !== undefined) {
        if (/[*?[]/.test(v)) glob = true;
        cur += v;
        any = any || v.length > 0;
        continue;
      }
      if (!split) { cur += v; any = true; continue; }
      const pieces = this.splitFields(v);
      if (pieces.length === 0) continue;
      for (let i = 0; i < pieces.length; i++) {
        if (i > 0) { if (cur.length || any) fields.push(cur); cur = ''; any = false; }
        cur += pieces[i];
        if (pieces[i].length) any = true;
      }
    }
    if (any || cur.length || quotedAny) fields.push(cur);
    if (split && glob) {
      const out = [];
      for (const f of fields) out.push(...this.glob(f));
      return out;
    }
    return fields;
  }

  splitFields(v) {
    const ifs = this.vars.IFS ?? ' \t\n';
    if (ifs === '') return [v];
    const esc = (cs) => cs.replace(/[\]\\^-]/g, '\\$&');
    const ws = esc([...ifs].filter((c) => ' \t\n'.includes(c)).join(''));
    const other = esc([...ifs].filter((c) => !' \t\n'.includes(c)).join(''));
    const parts = [];
    if (ws) parts.push(`[${ws}]*[${other || '\\x00'}][${ws}]*`, `[${ws}]+`);
    else parts.push(`[${other}]`);
    const t = ws ? v.replace(new RegExp(`^[${ws}]+|[${ws}]+$`, 'g'), '') : v;
    if (t === '') return v === '' ? [''] : [];
    return t.split(new RegExp(parts.join('|')));
  }

  glob(pattern) {
    if (!/[*?[]/.test(pattern)) return [pattern];
    const absolute = pattern.startsWith('/');
    const segs = pattern.split('/').filter((s, i) => s !== '' || i === 0);
    let paths = [absolute ? '/' : ''];
    for (const seg of segs) {
      if (seg === '') continue;
      const next = [];
      for (const base of paths) {
        const dir = this.abs(base || '.');
        if (!/[*?[]/.test(seg)) { next.push(base + (base && !base.endsWith('/') ? '/' : '') + seg); continue; }
        let names = [];
        try { names = this.fs.readdir(dir).filter((n) => n !== '.' && n !== '..'); } catch (e) {}
        const re = globToRegex(seg);
        for (const n of names.sort()) if (re.test(n) && (seg.startsWith('.') || !n.startsWith('.'))) next.push(base + (base && !base.endsWith('/') ? '/' : '') + n);
      }
      paths = next;
    }
    const exists = paths.filter((p) => { try { this.fs.stat(this.abs(p)); return true; } catch (e) { return false; } });
    return exists.length ? exists : [pattern];
  }

  async capture(src) {
    const p = new PipeEnds(this.kernel);
    const sub = this.clone();
    sub.stdio = [this.stdio[0], { end: p.w }, this.stdio[2]];
    const chunks = [];
    const reading = (async () => {
      for (;;) {
        const b = p.r.read(65536);
        if (b === null) { await this.kernel.waitChange(this.ctx.proc, -1); continue; }
        if (b.length === 0) break;
        chunks.push(b);
      }
    })();
    let st;
    try { st = await sub.runSource(src); } finally { p.dropWriter(); }
    await reading;
    p.dropReader();
    this.status = st;
    this.substStatus = st;
    return dec.decode(concat(chunks));
  }
}

// --- builtins ------------------------------------------------------------

function testExpr(sh, a) {
  const st = (p) => { try { return sh.fs.stat(sh.abs(p)); } catch (e) { return null; } };
  const unary = {
    '-e': (x) => !!st(x), '-f': (x) => { const s = st(x); return !!s && sh.fs.isFile(s.mode); },
    '-d': (x) => { const s = st(x); return !!s && sh.fs.isDir(s.mode); }, '-s': (x) => { const s = st(x); return !!s && s.size > 0; },
    '-r': (x) => !!st(x), '-w': (x) => !!st(x), '-x': (x) => { const s = st(x); return !!s && (s.mode & 0o111) !== 0; },
    '-L': (x) => { try { return sh.fs.isLink(sh.fs.lstat(sh.abs(x)).mode); } catch (e) { return false; } },
    '-h': (x) => { try { return sh.fs.isLink(sh.fs.lstat(sh.abs(x)).mode); } catch (e) { return false; } },
    '-z': (x) => x.length === 0, '-n': (x) => x.length > 0, '-t': () => false,
  };
  const binary = {
    '=': (x, y) => x === y, '==': (x, y) => x === y, '!=': (x, y) => x !== y,
    '-eq': (x, y) => +x === +y, '-ne': (x, y) => +x !== +y, '-lt': (x, y) => +x < +y,
    '-le': (x, y) => +x <= +y, '-gt': (x, y) => +x > +y, '-ge': (x, y) => +x >= +y,
  };
  const ev = (args) => {
    let i = args.indexOf('-o');
    if (i > 0) return ev(args.slice(0, i)) || ev(args.slice(i + 1));
    i = args.indexOf('-a');
    if (i > 0) return ev(args.slice(0, i)) && ev(args.slice(i + 1));
    if (args[0] === '!') return !ev(args.slice(1));
    if (args[0] === '(' && args[args.length - 1] === ')') return ev(args.slice(1, -1));
    if (args.length === 0) return false;
    if (args.length === 1) return args[0].length > 0;
    if (args.length === 2 && unary[args[0]]) return unary[args[0]](args[1]);
    if (args.length === 3 && binary[args[1]]) return binary[args[1]](args[0], args[2]);
    return false;
  };
  return ev(a) ? 0 : 1;
}

function printf(fmt, args) {
  let out = '';
  let ai = 0;
  const unesc = (s) => s.replace(/\\([nt\\'"abfrv0]|0[0-7]{1,3})/g, (m, c) => ({ n: '\n', t: '\t', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', r: '\r', v: '\v', 0: '\0' }[c] ?? String.fromCharCode(parseInt(c, 8))));
  do {
    out += unesc(fmt).replace(/%([-0 +#]*)(\d*)(?:\.(\d+))?([sdiuxXoc%b])/g, (m, flags, width, prec, conv) => {
      if (conv === '%') return '%';
      const a = args[ai++] ?? '';
      let s;
      if (conv === 's') s = prec !== undefined ? a.slice(0, +prec) : a;
      else if (conv === 'b') s = unesc(a);
      else if (conv === 'c') s = a[0] ?? '';
      else if (conv === 'x') s = (parseInt(a) || 0).toString(16);
      else if (conv === 'X') s = (parseInt(a) || 0).toString(16).toUpperCase();
      else if (conv === 'o') s = (parseInt(a) || 0).toString(8);
      else s = String(parseInt(a) || 0);
      if (width) s = flags.includes('-') ? s.padEnd(+width) : s.padStart(+width, flags.includes('0') && conv !== 's' ? '0' : ' ');
      return s;
    });
  } while (ai > 0 && ai < args.length && /%[^%]/.test(fmt));
  return out;
}

const BUILTINS = {
  ':': () => 0,
  true: () => 0,
  false: () => 1,
  echo(sh, argv) {
    let args = argv.slice(1);
    let nl = true;
    let esc = false;
    while (args.length && /^-[neE]+$/.test(args[0])) { if (args[0].includes('n')) nl = false; if (args[0].includes('e')) esc = true; args = args.slice(1); }
    let s = args.join(' ');
    if (esc) s = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    sh.write(1, s + (nl ? '\n' : ''));
    return 0;
  },
  printf(sh, argv) { sh.write(1, printf(argv[1] ?? '', argv.slice(2))); return 0; },
  cd(sh, argv) {
    const d = sh.abs(argv[1] ?? sh.vars.HOME ?? '/');
    try {
      if (!sh.fs.isDir(sh.fs.stat(d).mode)) throw new Error();
    } catch (e) { sh.write(2, `cd: ${argv[1]}: No such directory\n`); return 1; }
    sh.cwd = normalizePath(d);
    sh.vars.PWD = sh.cwd;
    return 0;
  },
  pwd(sh) { sh.write(1, sh.cwd + '\n'); return 0; },
  exit(sh, argv) { throw new ExitSignal(argv[1] !== undefined ? +argv[1] : sh.status); },
  return(sh, argv) { throw new ReturnSignal(argv[1] !== undefined ? +argv[1] : sh.status); },
  break(sh, argv) { throw new LoopSignal('break', +(argv[1] ?? 1)); },
  continue(sh, argv) { throw new LoopSignal('continue', +(argv[1] ?? 1)); },
  export(sh, argv) {
    for (const a of argv.slice(1)) {
      if (a === '-p') continue;
      const i = a.indexOf('=');
      if (i > 0) { sh.vars[a.slice(0, i)] = a.slice(i + 1); sh.exported.add(a.slice(0, i)); } else sh.exported.add(a);
    }
    return 0;
  },
  readonly(sh, argv) { return BUILTINS.export(sh, argv); },
  unset(sh, argv) { for (const a of argv.slice(1)) if (a !== '-v' && a !== '-f') { delete sh.vars[a]; sh.exported.delete(a); sh.funcs.delete(a); } return 0; },
  set(sh, argv) {
    const args = argv.slice(1);
    let i = 0;
    while (i < args.length && /^[-+][a-z]+$/.test(args[i])) {
      for (const c of args[i].slice(1)) if (c in sh.opts) sh.opts[c] = args[i][0] === '-';
      i++;
    }
    if (args[i] === '--') i++;
    if (i < args.length || args[i - 1] === '--') sh.args = args.slice(i);
    return 0;
  },
  shift(sh, argv) { sh.args = sh.args.slice(+(argv[1] ?? 1)); return 0; },
  test(sh, argv) { return testExpr(sh, argv.slice(1)); },
  '['(sh, argv) { return testExpr(sh, argv.slice(1, argv[argv.length - 1] === ']' ? -1 : undefined)); },
  async eval(sh, argv) { return await sh.runSource(argv.slice(1).join(' ')); },
  async '.'(sh, argv) {
    const src = sh.fs.readFile(sh.abs(argv[1]), { encoding: 'utf8' });
    return await sh.runSource(src);
  },
  async exec(sh, argv) {
    if (argv.length === 1) return 0;
    throw new ExitSignal(await sh.spawnWait(argv.slice(1), sh.env(), sh.stdio));
  },
  command(sh, argv) {
    let args = argv.slice(1);
    if (args[0] === '-p') args = args.slice(1);
    if (args[0] === '-v' || args[0] === '-V') {
      const n = args[1];
      if (BUILTINS[n] || sh.funcs.has(n)) { sh.write(1, n + '\n'); return 0; }
      const r = sh.kernel.resolve(n, true, sh.env(), sh.cwd, [n]);
      if (Array.isArray(r)) { sh.write(1, r[2] + '\n'); return 0; }
      return 1;
    }
    return sh.spawnWait(args, sh.env(), sh.stdio);
  },
  type(sh, argv) { return BUILTINS.command(sh, ['command', '-v', ...argv.slice(1)]); },
  umask() { return 0; },
  trap() { return 0; },
  wait() { return 0; },
  ulimit() { return 0; },
  async read(sh, argv) {
    const names = argv.slice(1).filter((a) => !a.startsWith('-'));
    const d = sh.stdio[0];
    const e = descEnd(sh.fs, d);
    let line = '';
    try {
      for (;;) {
        const b = e.read(1);
        if (b === null) { await sh.kernel.waitChange(sh.ctx.proc, -1); continue; }
        if (b.length === 0) { if (!line) return 1; break; }
        const c = String.fromCharCode(b[0]);
        if (c === '\n') break;
        line += c;
      }
    } finally { e.done(); }
    const parts = line.trim().split(/[ \t]+/);
    names.forEach((n, i) => { sh.vars[n] = i === names.length - 1 ? parts.slice(i).join(' ') : parts[i] ?? ''; });
    return 0;
  },
};

function normalizePath(p) {
  const out = [];
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue;
    if (s === '..') out.pop(); else out.push(s);
  }
  return '/' + out.join('/');
}

const incomplete = (e) => /unterminated|expected '(fi|then|done|do|esac|\}|\))'/.test(e.message);

async function interactive(sh, ctx) {
  const dec = new TextDecoder();
  let buf = '';
  let pending = '';
  const prompt = (more) => sh.write(2, more ? '> ' : `${sh.cwd} $ `);
  prompt(false);
  for (;;) {
    const chunk = await ctx.read();
    if (chunk === null) return sh.status;
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      pending += buf.slice(0, nl + 1);
      buf = buf.slice(nl + 1);
      let ast;
      try {
        ast = parse(pending);
      } catch (e) {
        if (incomplete(e)) { prompt(true); continue; }
        sh.write(2, `sh: ${e.message}\n`);
        sh.status = 2;
        pending = '';
        prompt(false);
        continue;
      }
      pending = '';
      try {
        sh.status = await sh.execList(ast);
      } catch (e) {
        if (e instanceof ExitSignal) return e.code;
        if (!(e instanceof ReturnSignal || e instanceof LoopSignal)) sh.write(2, `sh: ${e.message}\n`);
      }
      sh.kernel.onCommand?.(sh.cwd);
      prompt(false);
    }
  }
}

export async function shMain(ctx) {
  const argv = ctx.argv;
  const sh = new Shell(ctx);
  if (argv[1] === '-i') return interactive(sh, ctx);
  let i = 1;
  while (i < argv.length && /^[-+][ex]+$/.test(argv[i])) { for (const c of argv[i].slice(1)) sh.opts[c] = argv[i][0] === '-'; i++; }
  if (argv[i] === '-c') {
    sh.name = argv[i + 2] ?? 'sh';
    sh.args = argv.slice(i + 3);
    return await sh.runSource(argv[i + 1] ?? '');
  }
  if (i < argv.length) {
    sh.name = argv[i];
    sh.args = argv.slice(i + 1);
    let src;
    try { src = ctx.fs.readFile(sh.abs(argv[i]), { encoding: 'utf8' }); } catch (e) { sh.write(2, `sh: ${argv[i]}: not found\n`); return 127; }
    return await sh.runSource(src);
  }
  const src = new TextDecoder().decode(await ctx.readAll());
  return await sh.runSource(src);
}
