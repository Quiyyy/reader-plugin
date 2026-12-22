import { DOMParser, Node as DomNode } from 'linkedom';
import { Parser } from 'htmlparser2';
import { compileReplacement, replaceText, type Replacement } from './replacement.js';

export class RuleError extends Error {
  constructor(public readonly status: 'blocked' | 'invalid', message: string) { super(message); }
}
type Context = any;
type Compound = { tag?: string; text?: { value: string; exact: boolean }; attributes: { name: string; value?: string; word?: boolean; suffix?: boolean; negate?: boolean }[] };
type Step = { selector: string; index?: number; exclude?: boolean; children?: boolean; range?: [number, number]; compounds: Compound[]; relations: (' ' | '>')[] };
type XPathStep = { axis: 'descendant' | 'child' | 'following-sibling'; match: Compound; last: boolean };
export type Rule = ({ kind: 'combined'; mode: 'or' | 'and'; rules: Rule[] } | { kind: 'css'; steps: Step[]; output?: string } | { kind: 'xpath'; steps: XPathStep[]; output?: string } | { kind: 'json'; path: (string | number | '*')[] }) & { replacement?: Replacement };
const deny = (message: string): never => { throw new RuleError('blocked', message); };
const invalid = (message: string): never => { throw new RuleError('invalid', message); };
const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
const maxDepth = 128;
const isDomNode = (value: unknown): boolean => value instanceof DomNode;
const outputs = new Set(['text', 'ownText', 'textNodes', 'html', 'href', 'src', 'content', 'title', 'value', 'alt', 'onclick', 'data-bid', 'data-src']);
function cssStep(selector: string, index?: number, exclude = false): Step {
  const compounds: Compound[] = [], relations: (' ' | '>')[] = [];
  let rest = selector.trim();
  if (!rest) return invalid('CSS 选择器不能为空');
  while (rest) {
    const tag = rest.match(/^(\*|[A-Za-z][\w-]*)/);
    if (tag) rest = rest.slice(tag[0].length);
    const attributes: Compound['attributes'] = [];
    while (rest && !/^[\s>]/.test(rest)) {
      const simple = rest.match(/^([.#])([A-Za-z_][\w-]*)/);
      const attribute = rest.match(/^(:(?:not)\()?\[([A-Za-z_][\w-]*)(?:(\$?=)(?:(["'])([^"'\[\]\r\n]*)\4|([A-Za-z0-9_:#/.-]+)))?\](\))?/);
      if (simple) { attributes.push({ name: simple[1] === '.' ? 'class' : 'id', value: simple[2], word: simple[1] === '.' }); rest = rest.slice(simple[0].length); }
      else if (attribute && Boolean(attribute[1]) === Boolean(attribute[7])) {
        attributes.push({ name: attribute[2], value: attribute[5] ?? attribute[6], suffix: attribute[3] === '$=', negate: !!attribute[1] }); rest = rest.slice(attribute[0].length);
      } else return deny('不支持的 CSS/经典选择器；仅支持简单属性和 :not([属性])');
    }
    if (!tag && !attributes.length) return invalid('CSS 选择器含空步骤');
    compounds.push({ tag: tag?.[1].toLowerCase(), attributes });
    if (compounds.length > 20) return invalid('CSS 选择器超过 20 层');
    if (!rest) break;
    const separator = rest.match(/^\s*>\s*|^\s+/)!;
    relations.push(separator[0].includes('>') ? '>' : ' '); rest = rest.slice(separator[0].length);
    if (!rest) return invalid('CSS 选择器含空步骤');
  }
  return { selector, index, exclude, compounds, relations };
}
function xpath(rule: string, list: boolean): Rule {
  // Whole-input grammar for the paths consumed by reading stages. last() and
  // following-sibling support chapter lists after the final volume heading;
  // no expression evaluator, arbitrary axes, extension functions or scripts.
  const attribute = rule.match(/\/@([A-Za-z_][\w-]*)$/);
  const output = attribute?.[1] ?? 'text';
  if (list && attribute || !outputs.has(output)) return deny('XPath 只支持元素路径及受支持的末尾属性');
  let rest = attribute ? rule.slice(0, attribute.index) : rule;
  if (!rest.startsWith('//')) return deny('XPath 路径须以 // 开始');
  const steps: XPathStep[] = [];
  while (rest) {
    const step = rest.match(/^(\/\/|\/following-sibling::|\/)([A-Za-z][\w-]*)(?:\[(?:@([A-Za-z_][\w-]*)|text\(\))=(["'])([^"'\[\]\r\n]*)\4\]|\[(last\(\))\])?/);
    if (!step) return deny('不支持此 XPath；仅支持路径、相等条件、last() 与 following-sibling 元素轴');
    steps.push({ axis: step[1] === '//' ? 'descendant' : step[1].includes('following-sibling') ? 'following-sibling' : 'child', last: !!step[6], match: { tag: step[2].toLowerCase(), attributes: step[3] ? [{ name: step[3], value: step[5] }] : [], text: step[5] !== undefined && !step[3] ? { value: step[5], exact: true } : undefined } });
    if (steps.length > 20) return invalid('XPath 超过 20 层');
    rest = rest.slice(step[0].length);
  }
  return { kind: 'xpath', steps, output: list ? undefined : output };
}

/** A grammar, not a JavaScript evaluator. The whole input must be recognized. */
export function compileRule(input: string, list = false): Rule {
  if (!input.trim() || input.length > 2048) return invalid('规则为空或超过 2048 字符');
  let rule = input.trim();
  if (/@js:|<\/?js>|javascript:|\{\{|@(?:get|put|json):/i.test(rule)) return deny('此字段需要脚本、模板表达式、组合或变量规则，暂不支持');
  for (const [token, mode] of [['||', 'or'], ['&&', 'and']] as const) {
    if (rule.includes(token)) {
      const parts = rule.split(token);
      if (parts.length > 10) return deny('组合规则超过 10 项');
      return { kind: 'combined', mode, rules: parts.map(part => compileRule(part, list)) };
    }
  }
  if (/^@?css:/.test(rule) && rule.includes(',')) {
    const at = rule.lastIndexOf('@'), selector = rule.slice(0, list ? undefined : at).replace(/^@?css:/, '');
    if (selector.split(',').length > 10) return deny('CSS 组合超过 10 项');
    return { kind: 'combined', mode: 'and', rules: selector.split(',').map(part => compileRule(part + (list ? '' : rule.slice(at)), list)) };
  }
  let replacement: Replacement | undefined;
  const split = rule.indexOf('##');
  if (split >= 0) {
    if (list) return deny('列表规则不支持文本替换');
    try { replacement = compileReplacement(rule.slice(split)); } catch (error) { return deny((error as Error).message); }
    rule = rule.slice(0, split);
  }
  if (rule.startsWith('$')) {
    const path: (string | number | '*')[] = [];
    let rest = rule.slice(1);
    while (rest) {
      const match = rest.match(/^(?:\.([A-Za-z_][\w-]*)|\[(\d{1,5}|\*)\]|\[['"]([A-Za-z_][\w-]*)['"]\])/);
      if (!match) return deny('仅支持 JSONPath 属性、非负数组索引和 [*]；不支持表达式、过滤、递归或切片');
      const key = match[1] ?? match[3];
      if (key && forbiddenKeys.has(key)) return deny('禁止原型属性');
      path.push(key ?? (match[2] === '*' ? '*' : Number(match[2])));
      rest = rest.slice(match[0].length);
      if (path.length > 20) return invalid('JSONPath 层级超过 20');
    }
    return { kind: 'json', path, replacement };
  }
  if (rule.startsWith('//')) return { ...xpath(rule, list), replacement };
  rule = rule.replace(/^@?css:/i, '');
  const parts = rule.split('@');
  let output: string | undefined;
  if (!list) {
    output = parts.pop();
    if (!output || !outputs.has(output)) return deny('文本规则需以 text/html/textNodes 或受支持属性结尾；HTML 仅提取纯文本');
  }
  if (parts.length > 20) return invalid('选择器链超过 20 层');
  const rootText = !list && parts.length === 1 && parts[0] === '';
  if (!rootText && parts.some(part => !part)) return invalid('选择器链含空步骤');
  const steps: Step[] = (rootText ? [] : parts).map(part => {
    const range = part.match(/^(.*)\[(-?\d{1,5}):(-?\d{1,5})\]$/);
    if (range) {
      const inner = compileRule(range[1], true);
      if (inner.kind !== 'css' || inner.steps.length !== 1) return deny('切片只支持单选择器');
      return { ...inner.steps[0], range: [Number(range[2]), Number(range[3])] as [number, number] };
    }
    const classic = part.match(/^(class|tag|id)\.([A-Za-z_][\w-]*)(?:\.(!?)(-?\d{1,5}))?$/);
    if (classic) return cssStep(`${classic[1] === 'class' ? '.' : classic[1] === 'id' ? '#' : ''}${classic[2]}`, classic[4] === undefined ? undefined : Number(classic[4]), !!classic[3]);
    const children = part.match(/^children(?:\[(-?\d{1,5})\])?$/);
    if (children) return { ...cssStep('*', children[1] === undefined ? undefined : Number(children[1])), children: true };
    const text = part.match(/^text\.([^@\[\]{}]+?)(?:\.(-?\d{1,5}))?$/);
    if (text) return { ...cssStep('*', text[2] === undefined ? undefined : Number(text[2])), compounds: [{ attributes: [], text: { value: text[1], exact: false } }] };
    if (/^(class|tag|id|text)\./.test(part)) return deny('不支持此经典选择器索引或切片');
    const indexed = part.match(/^(.*?)(?:\.(-?\d{1,5})|!(-?\d{1,5}))$/);
    return indexed ? cssStep(indexed[1], Number(indexed[2] ?? indexed[3]), indexed[3] !== undefined) : cssStep(part);
  });
  if (list && !steps.length) return invalid('列表选择器不能为空');
  return { kind: 'css', steps, output, replacement };
}

export function documentContext(body: string): Context {
  // HTTP already bounds the decompressed bytes. Re-encoding a decoded GBK
  // response as UTF-8 here would reject pages that fit on the wire.
  if (/^\s*[\[{]/.test(body)) {
    let depth = 0, quoted = false, escaped = false;
    for (const char of body) {
      if (quoted) { if (escaped) escaped = false; else if (char === '\\') escaped = true; else if (char === '"') quoted = false; continue; }
      if (char === '"') quoted = true;
      else if (char === '{' || char === '[') { if (++depth > maxDepth) throw new Error('JSON 深度超过 128 层'); }
      else if (char === '}' || char === ']') depth--;
    }
    try { return JSON.parse(body); } catch { throw new Error('响应不是有效 JSON'); }
  }

  // Guard pathological nesting before linkedom builds its tree. Wide lists,
  // entities and inert attributes do not consume a shared node allowance.
  const tags: string[] = [];
  let hasTables = false, implied = 0;
  new Parser({
    onopentagname(name) {
      if (name === 'table') hasTables = true;
      if (name === 'tr' && tags.at(-1) === 'table') implied++;
      if (tags.push(name) + implied > maxDepth) throw new Error('DOM 深度超过 128 层');
    },
    onclosetag() {
      if (tags.pop() === 'tr' && tags.at(-1) === 'table') implied--;
    },
  }, { lowerCaseAttributeNames: false, decodeEntities: false, xmlMode: false }).end(body);
  const document = new DOMParser().parseFromString(body, 'text/html');
  if (!hasTables) return document;
  // Browser selectors expect a tbody around consecutive rows even when the
  // author omitted its tags. Keep explicit sections and nested tables intact.
  for (const table of document.querySelectorAll('table')) {
    let group: ReturnType<typeof document.createElement> | undefined;
    for (let child = table.firstChild; child;) {
      const next = child.nextSibling;
      if (child.nodeType === 1 && (child as any).localName === 'tr') {
        if (!group) { group = document.createElement('tbody', {}); table.insertBefore(group, child); }
        group.appendChild(child);
      } else if (child.nodeType === 1) group = undefined;
      else if (group) group.appendChild(child);
      child = next;
    }
  }
  return document;
}
const ignored = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'noscript']);
const blocks = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'section', 'article']);

/** Pointer walk with O(depth) state, never childNodes/querySelectorAll arrays. */
function* walk(root: Context, skip: (node: Context) => boolean = () => false): Generator<{ node: Context; exit: boolean }> {
  // linkedom's DocumentType has no sibling/parent links. Start document walks
  // at the element root so an HTML doctype cannot hide the entire page.
  let node = root.nodeType === 9 ? root.documentElement ?? root.firstChild : root.firstChild, depth = 1;
  while (node) {
    if (depth > maxDepth && node.nodeType === 1) throw new Error('DOM 深度超过 128 层');
    let prune = skip(node);
    if (!prune) yield { node, exit: false };
    if (!prune && node.firstChild) { node = node.firstChild; depth++; continue; }
    while (node && node !== root) {
      if (!prune) yield { node, exit: true };
      if (node.nextSibling) { node = node.nextSibling; break; }
      node = node.parentNode; depth--; prune = false;
    }
    if (node === root) break;
  }
}
function matchesCompound(node: Context, compound: Compound): boolean {
  if (node.nodeType !== 1 || compound.tag && compound.tag !== '*' && node.localName.toLowerCase() !== compound.tag) return false;
  for (const attribute of compound.attributes) {
    const value = node.getAttribute(attribute.name);
    let matched = value !== null;
    if (matched && attribute.value !== undefined) {
      matched = attribute.word ? value === attribute.value || node.classList.contains(attribute.value) : attribute.suffix ? value.endsWith(attribute.value) : value === attribute.value;
    }
    if (attribute.negate ? matched : !matched) return false;
  }
  if (compound.text) {
    const value = plain(node, true).replace(/\s+/g, ' ');
    if (compound.text.exact ? value !== compound.text.value : !value.includes(compound.text.value)) return false;
  }
  return true;
}
function matches(node: Context, step: Step): boolean {
  if (step.compounds.length === 1) return matchesCompound(node, step.compounds[0]);
  if (!matchesCompound(node, step.compounds[step.compounds.length - 1])) return false;
  // The common ".chapters a[href]" path only needs one ancestor match.
  if (step.compounds.length === 2) {
    for (let parent = node.parentNode; parent?.nodeType === 1; parent = parent.parentNode) {
      if (matchesCompound(parent, step.compounds[0])) return true;
      if (step.relations[0] === '>') break;
    }
    return false;
  }
  // Dynamic programming over a bounded ancestry path, not recursive selector
  // backtracking. This also handles mixed descendant and child combinators.
  const ancestry = [];
  for (let current = node; current?.nodeType === 1; current = current.parentNode) {
    if (ancestry.length >= maxDepth) throw new Error('DOM 深度超过 128 层'); ancestry.push(current);
  }
  let previous = new Array<boolean>(step.compounds.length).fill(false);
  let current = new Array<boolean>(step.compounds.length).fill(false);
  const ancestor = new Array<boolean>(step.compounds.length).fill(false);
  for (let j = ancestry.length - 1; j >= 0; j--) {
    for (let i = 0; i < current.length; i++) {
      current[i] = (i === 0 || (step.relations[i - 1] === '>' ? previous[i - 1] : ancestor[i - 1])) && matchesCompound(ancestry[j], step.compounds[i]);
    }
    for (let i = 0; i < current.length; i++) ancestor[i] ||= current[i];
    [previous, current] = [current, previous];
  }
  return previous[previous.length - 1];
}
function plain(node: Context, own = false, textNodes = false): string {
  const chunks: string[] = [];
  const append = (text: string) => { chunks.push(text); };
  if (!node?.nodeType) {
    if (typeof node === 'string' || typeof node === 'number') append(String(node));
  } else if (!ignored.has(node.localName?.toLowerCase())) {
    if (own) {
      for (let child = node.firstChild; child; child = child.nextSibling) { if (child.nodeType === 3) { append(child.nodeValue ?? ''); if (textNodes) append('\n'); } }
    } else {
      for (const item of walk(node, skipIgnored)) {
        if (!item.exit && (item.node.nodeType === 3 || item.node.nodeType === 4)) append(item.node.nodeValue ?? '');
        else if ((!item.exit && item.node.localName === 'br') || item.exit && blocks.has(item.node.localName)) append('\n');
      }
    }
  }
  return chunks.join('').replace(/\r/g, '').trim();
}
function covered(root: Context, roots: Set<Context>): boolean {
  for (let parent = root.parentNode; parent; parent = parent.parentNode) if (roots.has(parent)) return true;
  return false;
}

const skipIgnored = (node: Context) => ignored.has(node.localName?.toLowerCase());
function xpathSelect(steps: XPathStep[], context: Context): Context[] {
  if (!isDomNode(context) || ![1, 9, 11].includes(context.nodeType)) throw new Error('XPath 规则需要 HTML 响应');
  let nodes = [context];
  for (const step of steps) {
    const matched: Context[] = [];
    const last = new Map<Context, Context>();
    const add = (node: Context) => {
      if (skipIgnored(node) || !matchesCompound(node, step.match)) return;
      if (step.last) last.set(node.parentNode, node);
      matched.push(node);
    };
    // Each step starts in document order. The first preceding sibling covers
    // the whole suffix. Nested descendant roots likewise share one traversal.
    const scanned = new Set<Context>();
    for (const root of nodes) {
      if (step.axis === 'descendant') {
        if (covered(root, scanned)) continue;
        scanned.add(root);
        for (const item of walk(root, skipIgnored)) if (!item.exit) add(item.node);
      } else {
        if (step.axis === 'following-sibling') {
          if (scanned.has(root.parentNode)) continue;
          scanned.add(root.parentNode);
        }
        for (let node = step.axis === 'child' ? root.firstChild : root.nextSibling; node; node = node.nextSibling) add(node);
      }
    }
    // Only child/sibling results from nested scopes can interleave. In
    // particular a field evaluated on a row never indexes the entire book.
    if (nodes.length > 1 && step.axis !== 'descendant' && matched.length > 1) {
      const wanted = new Set(matched);
      matched.length = 0;
      for (const item of walk(context, skipIgnored)) if (!item.exit && wanted.has(item.node)) matched.push(item.node);
    }
    nodes = step.last ? matched.filter(node => last.get(node.parentNode) === node) : matched;
  }
  return nodes;
}

export function select(rule: Rule, context: Context, options: { strictJson?: boolean } = {}): Context[] {
  if (rule.kind === 'combined') {
    const values = new Set<Context>();
    for (const item of rule.rules) {
      const selected = select(item, context, options);
      for (const node of selected) values.add(node);
      if (rule.mode === 'or' && selected.length) break;
    }
    return [...values];
  }
  let nodes: Context[] = [context];
  if (rule.kind === 'json') {
    if (options.strictJson && isDomNode(context)) throw new Error('JSONPath 列表规则需要 JSON 响应');
    for (const key of rule.path) {
      const next: Context[] = [];
      for (const node of nodes) {
        if (key === '*') {
          if (Array.isArray(node)) for (const value of node) next.push(value);
          else if (options.strictJson) throw new Error('JSONPath 列表通配符需要数组');
        } else if (node !== null && typeof node === 'object' && Object.hasOwn(node, key)) next.push(node[key]);
        else if (options.strictJson && !(typeof key === 'number' && Array.isArray(node))) throw new Error(`JSONPath 列表路径缺少字段或索引：${key}`);
      }
      nodes = next;
    }
    return nodes;
  }
  if (rule.kind === 'xpath') return xpathSelect(rule.steps, context);
  for (const step of rule.steps) {
    const next: Context[] = [], scanned = new Set<Context>();
    const indexed = step.index !== undefined;
    for (const root of nodes) {
      if (!isDomNode(root) || ![1, 9, 11].includes(root.nodeType)) throw new Error('CSS 规则需要 HTML 响应');
      if (!indexed && !step.range && !step.children && nodes.length > 1) {
        if (covered(root, scanned)) continue;
        scanned.add(root);
      }
      const candidates: Context[] = [];
      const add = (node: Context) => {
        if (node.nodeType !== 1 || !matches(node, step)) return false;
        if (!indexed && !step.range) next.push(node);
        else candidates.push(node);
        return indexed && !step.exclude && step.index! >= 0 && candidates.length > step.index!;
      };
      if (step.children) {
        for (let child = root.firstChild; child; child = child.nextSibling) if (!skipIgnored(child) && add(child)) break;
      } else {
        for (const item of walk(root, skipIgnored)) if (!item.exit && add(item.node)) break;
      }
      if (!candidates.length) continue;
      const offset = (index: number) => index < 0 ? candidates.length + index : index;
      const index = indexed ? offset(step.index!) : undefined;
      const start = step.range ? offset(step.range[0]) : 0;
      const end = step.range ? offset(step.range[1]) : candidates.length - 1;
      const reverse = start > end;
      const low = Math.max(0, Math.min(start, end)), high = Math.min(candidates.length - 1, Math.max(start, end));
      for (let i = reverse ? high : low; i >= low && i <= high; i += reverse ? -1 : 1) {
        if (index === undefined || (step.exclude ? i !== index : i === index)) next.push(candidates[i]);
      }
    }
    nodes = nodes.length === 1 ? next : [...new Set(next)];
  }
  return nodes;
}
export function extract(rule: Rule, context: Context): string[] {
  const values: string[] = [];
  if (rule.kind === 'combined') {
    for (const item of rule.rules) {
      const selected = extract(item, context);
      for (const value of selected) values.push(value);
      if (rule.mode === 'or' && selected.length) break;
    }
    return values;
  }
  for (const node of select(rule, context)) {
    let text: string;
    if (rule.kind === 'json') text = typeof node === 'string' || typeof node === 'number' ? String(node) : '';
    else if (['text', 'html', 'ownText', 'textNodes'].includes(rule.output!)) text = plain(node, rule.output === 'ownText' || rule.output === 'textNodes', rule.output === 'textNodes');
    else text = node.getAttribute?.(rule.output!) ?? '';
    if (rule.replacement) text = replaceText(text, rule.replacement);
    const trimmed = text.trim();
    if (trimmed) values.push(trimmed);
  }
  return values;
}

export function template(input: string, key: string, page: number): string {
  if (/[{}]/.test(input.replace(/\{\{(?:key|page)\}\}/g, ''))) throw new RuleError('blocked', '仅支持 {{key}} 和 {{page}} 模板');
  return input.replace(/\{\{key\}\}/g, encodeURIComponent(key)).replace(/\{\{page\}\}/g, String(page));
}
