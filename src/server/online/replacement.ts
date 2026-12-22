import { RE2JS } from 're2js';
import { ONLINE_PAGE_BYTES } from '../../shared/online.js';

export interface Replacement { expression: RE2JS; replacement: string; }
// Pure JS RE2 objects can be garbage-collected; keep only a small LRU cache.
// No source pattern ever reaches the native backtracking RegExp engine.
const expressions = new Map<string, RE2JS | Error>();
export const REPLACEMENT_LIMITS = Object.freeze({ pattern: 512, replacement: 512, expressions: 64, program: 1024 });
function boundedPattern(pattern: string) {
  for (const match of pattern.matchAll(/(?<!\\)\{([^}]*)\}/g)) {
    if (!/^\d{1,2}(?:,\d{1,2})?$/.test(match[1])) throw Error('计数重复仅支持 0–99 的有限区间');
  }
  let escaped = false, depth = 0, bracket = false;
  for (const char of pattern) {
    if (escaped) { escaped = false; continue; }
    if (char === '\\') { escaped = true; continue; }
    if (char === '[') bracket = true;
    else if (char === ']') bracket = false;
    else if (!bracket) {
      // Avoid counted repetition expansion before the compiled-size check.

      if (char === '(' && ++depth > 16) throw new Error('正则分组超过 16 层');
      if (char === ')') depth--;
    }
  }
}
export function compileReplacement(value: string): Replacement {
  const parts = value.split('##');
  if (parts[0] !== '' || parts.length < 2 || parts.length > 3 || !parts[1] || parts[1].length > REPLACEMENT_LIMITS.pattern || (parts[2]?.length ?? 0) > REPLACEMENT_LIMITS.replacement) throw new Error('替换仅支持 ##正则##字面文本，模式和替换各最多 512 字符');
  const pattern = parts[1], replacement = parts[2] ?? '';
  if (/[{}]/.test(replacement) || /\$(?![0-9])/.test(replacement) || /@js:|<\/?js>|javascript:|\{\{/i.test(value)) throw new Error('不支持替换表达式、脚本、捕获组替换或请求选项');
  let expression = expressions.get(pattern);
  if (!expression) {
    try {
      boundedPattern(pattern);
      expression = RE2JS.compile(pattern);
      if (expression.programSize() > REPLACEMENT_LIMITS.program) throw new Error('正则编译大小超过 1024');
    } catch { expression = new Error('正则超限或不属于支持的 RE2 子集；不支持反向引用、环视和计数重复'); }
  }
  expressions.delete(pattern); expressions.set(pattern, expression);
  if (expressions.size > REPLACEMENT_LIMITS.expressions) expressions.delete(expressions.keys().next().value!);
  if (expression instanceof Error) throw expression;
  return { expression, replacement };
}
export function replaceText(value: string, rule: Replacement): string {
  const { expression, replacement } = rule, matcher = expression.matcher(value);
  const groups = /\$\d/.test(replacement);
  let output = '', offset = 0;
  try {
    while (matcher.find()) {
      output += value.slice(offset, matcher.start());
      output += groups ? replacement.replace(/\$(\d)/g, (_m, index: string) => matcher.group(Number(index)) ?? '') : replacement;
      offset = matcher.end();
      // Limit expansion by a source rule, not the length of the original text
      // or the number of ads, spaces or line breaks it can remove.
      if (output.length - offset > ONLINE_PAGE_BYTES) throw new Error('书源替换生成的额外文本过大');
    }
    return output + value.slice(offset);
  } finally {
    expression.reset();
  }
}
