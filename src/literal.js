/**
 * Reads a JavaScript object literal as plain data: objects, arrays, strings, numbers, booleans and null.
 * Nothing is evaluated. Returns null for anything else, such as function calls or template strings.
 */
export function readLiteral(text) {
  const tokens = text.match(/\/\*[^]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[A-Za-z_$][\w$]*|[^\s]/gi)?.filter((t) => !/^\/[/*]/.test(t)) || [];
  let i = 0;
  const fail = () => { throw new SyntaxError('not plain data'); };
  const string = (t) => t.slice(1, -1).replace(/\\(?:u([\da-f]{4})|x([\da-f]{2})|(.))/gi, (_, u, x, c) => u || x ? String.fromCharCode(parseInt(u || x, 16)) : { n: '\n', t: '\t', r: '\r' }[c] ?? c);
  const list = (close, item) => { while (tokens[i] !== close) { item(); if (tokens[i] === ',') i++; else if (tokens[i] !== close) fail(); } i++; };
  const value = () => {
    const t = tokens[i++];
    if (t === undefined) fail();
    if (t === '[') { const out = []; list(']', () => out.push(value())); return out; }
    if (t === '{') {
      const out = Object.create(null);
      list('}', () => { const k = tokens[i++]; if (!k || !/^["'\w$]/.test(k) || tokens[i++] !== ':') fail(); out[/^["']/.test(k) ? string(k) : k] = value(); });
      return out;
    }
    if (/^["']./.test(t)) return string(t);
    if (/^-?[.\d]/.test(t)) return Number(t);
    if (t === 'true' || t === 'false') return t === 'true';
    if (t === 'null') return null;
    return fail();
  };
  try { const out = value(); if (tokens[i] === ';') i++; return i === tokens.length ? out : null; } catch { return null; }
}
