#!/usr/bin/env node
/* eslint-disable no-console, no-await-in-loop, no-restricted-syntax, no-continue */
/**
 * Translates UI strings that are missing from a locale, via OpenRouter.
 *
 * Self-contained: reads src/intl/en.json and src/intl/compiled/<locale>.json,
 * and only writes src/intl/compiled/<locale>.json. No new dependencies; uses
 * the ICU parser that @formatjs/cli already ships (intl-messageformat-parser).
 *
 * Usage (from repo root):
 *   node scripts/translate/translate.mjs --dry-run            # counts + cost estimate, no API calls
 *   OPENROUTER_API_KEY=... node scripts/translate/translate.mjs --locales de,fr
 *   OPENROUTER_API_KEY=... node scripts/translate/translate.mjs --max-usd 8
 *
 * Every translation is validated (parses as ICU; same placeholders, types,
 * counts and select/plural keys as English; numbers and fixed terms kept;
 * not left in English). Failures are retried
 * once with the error, then skipped; skipped strings fall back to English at
 * runtime. Review the resulting diff before committing.
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
// Same parser version formatjs compile uses (dependency of @formatjs/cli).
// eslint-disable-next-line import/no-extraneous-dependencies
const { parse, TYPE } = require('intl-messageformat-parser');

// ---------------------------------------------------------------- config

const MODEL = 'google/gemini-3.1-pro-preview';
const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const BATCH_SIZE = 40;
// USD per token, used only for --dry-run estimates and as a fallback when
// the API response doesn't report cost. Actual cost comes from usage.cost.
const PRICE_IN = 2 / 1e6;
const PRICE_OUT = 12 / 1e6;
const EST_REASONING_TOKENS_PER_BATCH = 4000;

const LOCALES = {
  ar: 'Arabic',
  bg: 'Bulgarian',
  cs: 'Czech',
  de: 'German',
  el: 'Greek',
  es: 'Spanish',
  fr: 'French',
  hu: 'Hungarian',
  id: 'Indonesian',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  pl: 'Polish',
  'pt-br': 'Brazilian Portuguese',
  ro: 'Romanian',
  ru: 'Russian',
  sl: 'Slovenian',
  tr: 'Turkish',
  zh: 'Simplified Chinese',
};

const DO_NOT_TRANSLATE = [
  'Ethereum',
  'ETH',
  'Launchpad',
  'Staking Launchpad',
  'Beacon Chain',
  '0x00',
  '0x01',
  '0x02',
  'BLS',
  'BLSToExecutionChange',
  'BTEC',
  'EIP-#### (any EIP number)',
  'Hegotá',
  'Pectra',
  'Electra',
  'Capella',
  'Shanghai',
  'Hoodi',
  'Holesky',
  'Sepolia',
  'Mainnet',
  'EthStaker',
  'ethstaker-deposit-cli',
  'Wagyu Key Gen',
  'GitHub',
  'MetaMask',
  'Ledger',
  'beaconcha.in',
  'Pectrified',
  'pq.ethereum.org',
  'leanXMSS',
  'command-line flags such as --withdrawal_address',
  'file names such as deposit_data-<timestamp>.json',
];

// Form of address for languages that distinguish formal and informal "you".
// Each follows the majority in that locale's existing translations, so new
// strings match the rest of the site (counted 2026-12; de was mixed 339/231).
const ADDRESS_FORM = {
  bg: 'formal (вие)',
  cs: 'formal (vy)',
  de: 'formal (Sie)',
  el: 'formal (εσείς)',
  es: 'informal (tú)',
  fr: 'formal (vous)',
  hu: 'formal (ön)',
  it: 'informal (tu)',
  pl: 'informal (ty)',
  'pt-br': 'informal (você)',
  ro: 'formal (dumneavoastră)',
  ru: 'formal (вы)',
  sl: 'formal (vi)',
  tr: 'formal (siz)',
};

// English phrases whose existing translations are shown as full examples, so
// terms the glossary can't isolate (such as "Type 1") follow the locale's
// established convention.
const EXAMPLE_TERMS = ['Type 0', 'Type 1', 'Type 2'];
const EXAMPLES_PER_TERM = 2;

// Short English UI terms whose existing translations are shown to the model
// so new strings reuse the same terminology.
const GLOSSARY_SOURCES = [
  'Validator',
  'Validators',
  'Deposit',
  'Withdrawals',
  'Withdrawal address',
  'Withdrawal credentials',
  'withdrawal credentials',
  'Mnemonic',
  'Staking',
  'Top up',
  'Compounding',
  'Effective balance',
  'Slashed',
  'Exit validator',
  'Consensus layer',
  'Execution layer',
  'Upload deposit data',
  'Generate key pairs',
];

// ---------------------------------------------------------------- cli

const args = process.argv.slice(2);
const fail = message => {
  console.error(message);
  process.exit(1);
};
const KNOWN_OPTIONS = ['dry-run', 'prune', 'locales', 'max-usd', 'intl-dir'];
for (const arg of args) {
  const name = arg.startsWith('--') && arg.slice(2).split('=')[0];
  if (name && !KNOWN_OPTIONS.includes(name)) fail(`Unknown option ${arg}`);
}
const flag = name => args.includes(`--${name}`);
// Accepts both "--name value" and "--name=value".
const opt = (name, fallback) => {
  const eq = args.find(a => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) {
    fail(`--${name} needs a value`);
  }
  return value;
};

const ROOT = process.cwd();
const INTL_DIR = path.resolve(ROOT, opt('intl-dir', 'src/intl'));
const DRY_RUN = flag('dry-run');
const PRUNE = flag('prune');
const MAX_USD_RAW = opt('max-usd', '8');
const MAX_USD = /^\d+(\.\d+)?$/.test(MAX_USD_RAW) ? Number(MAX_USD_RAW) : NaN;
if (!(MAX_USD > 0))
  fail(`--max-usd must be a positive number, got "${MAX_USD_RAW}"`);
const selectedLocales = opt('locales', Object.keys(LOCALES).join(','))
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

for (const lc of selectedLocales) {
  if (!LOCALES[lc]) {
    console.error(
      `Unknown locale "${lc}". Known: ${Object.keys(LOCALES).join(', ')}`
    );
    process.exit(1);
  }
}

const API_KEY = process.env.OPENROUTER_API_KEY || '';
if (!DRY_RUN && !API_KEY) {
  fail('OPENROUTER_API_KEY is not set. Use --dry-run to estimate without it.');
}
// Reject whitespace or control characters before the key reaches a header:
// Node's header validation error would otherwise quote the value.
if (!DRY_RUN && !/^[\x21-\x7e]+$/.test(API_KEY)) {
  fail('OPENROUTER_API_KEY contains whitespace or invalid characters.');
}
/** Removes the key from any text before it is printed. */
const redact = text =>
  API_KEY
    ? String(text)
        .split(API_KEY)
        .join('[redacted]')
    : String(text);

// Only read and write regular files inside the intl directory.
const safeFile = file => {
  const real = fs.realpathSync(path.dirname(file));
  const root = fs.realpathSync(INTL_DIR);
  if (real !== root && !real.startsWith(root + path.sep)) {
    fail(`Refusing ${file}: outside ${INTL_DIR}`);
  }
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
    fail(`Refusing ${file}: symbolic link`);
  }
  return file;
};

// ---------------------------------------------------------------- icu helpers

const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

/**
 * Compares the placeholder structure of two ASTs: every argument with its
 * type and style, how often it occurs, and for select/plural the option keys
 * and each branch's structure. Literal text and plural "#" are ignored.
 * Plural messages may add CLDR categories the locale needs (few, many, ...).
 * Returns an error string or null.
 */
const compareStructure = (want, got, where = 'message') => {
  const placeholders = ast =>
    ast
      .filter(el => el.type !== TYPE.literal && el.type !== TYPE.pound)
      .map(el => ({
        key: `${el.type}:${el.value}:${JSON.stringify(
          el.style ?? null
        )}:${el.pluralType ?? ''}:${el.offset ?? 0}`,
        el,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  const w = placeholders(want);
  const g = placeholders(got);
  const describe = list => list.map(x => `{${x.el.value}}`).join(', ');
  if (w.length !== g.length || w.some((x, i) => x.key !== g[i].key)) {
    return `placeholders in ${where} must be exactly ${describe(w) ||
      'none'} with the same types and counts; got ${describe(g) || 'none'}`;
  }
  for (let i = 0; i < w.length; i += 1) {
    const a = w[i].el;
    const b = g[i].el;
    if (a.children) {
      const err = compareStructure(a.children, b.children, `<${a.value}>`);
      if (err) return err;
    }
    if (a.options) {
      const wantKeys = Object.keys(a.options);
      const gotKeys = Object.keys(b.options);
      const ok =
        a.type === TYPE.plural
          ? wantKeys.every(k => gotKeys.includes(k)) &&
            gotKeys.every(
              k => wantKeys.includes(k) || PLURAL_CATEGORIES.includes(k)
            )
          : wantKeys.length === gotKeys.length &&
            wantKeys.every(k => gotKeys.includes(k));
      if (!ok) return `option keys of {${a.value}} must stay ${wantKeys}`;
      for (const k of gotKeys) {
        const ref = a.options[k] || a.options.other;
        const err = compareStructure(
          ref.value,
          b.options[k].value,
          `{${a.value}} branch "${k}"`
        );
        if (err) return err;
      }
    }
  }
  return null;
};

/** Literal text of an AST, including nested branches and tags. */
const literalText = ast =>
  ast
    .map(el => {
      if (el.type === TYPE.literal) return el.value;
      if (el.children) return literalText(el.children);
      if (el.options) {
        return Object.values(el.options)
          .map(o => literalText(o.value))
          .join(' ');
      }
      return ' ';
    })
    .join('');

// Literal terms from DO_NOT_TRANSLATE (descriptive entries such as
// "EIP-#### (any EIP number)" are prompt-only).
const LITERAL_TERMS = DO_NOT_TRANSLATE.filter(t => !/[(<]|\bsuch as\b/.test(t));

// A term counts as kept in a locale when its existing translations keep it
// verbatim at least this often. Terms a locale already translates (such as
// "Beacon Chain" or "Mainnet" in most locales, or "Ethereum" in zh/ja/ko)
// follow that locale's existing convention instead, so new strings don't
// clash with old ones. Terms with no existing translations are kept.
// Only generic terms are eligible: product, tool, fork and network names, codes
// and URLs are always kept, since older translations of those are mistakes.
const KEEP_THRESHOLD = 0.8;
const CONVENTIONAL_TERMS = [
  'Ethereum',
  'ETH',
  'Launchpad',
  'Staking Launchpad',
  'Beacon Chain',
  'Mainnet',
];
const MIN_SAMPLES = 3;

const multiset = list =>
  list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());

/** Plain-text rendering of literal/argument ASTs, for terminology examples. */
const astToText = ast =>
  ast.every(el => el.type === TYPE.literal || el.type === TYPE.argument)
    ? ast
        .map(el => (el.type === TYPE.literal ? el.value : `{${el.value}}`))
        .join('')
    : null;

const LETTERS = /\p{L}/u;

/** Returns an error string, or null if the translation is acceptable. */
const validate = (english, translated, keptTerms = LITERAL_TERMS) => {
  if (typeof translated !== 'string' || !translated.trim())
    return 'empty translation';
  let ast;
  try {
    ast = parse(translated);
  } catch (e) {
    return `invalid ICU syntax (${e.message}). Do not put an ASCII apostrophe (') directly before "{"; use ’ instead.`;
  }
  const englishAst = parse(english);
  const structureError = compareStructure(englishAst, ast);
  if (structureError) return structureError;

  const enText = literalText(englishAst);
  const trText = literalText(ast);

  // Numbers (amounts, EIP numbers, 0x prefixes, dates) must all survive.
  const numbers = text => multiset(text.match(/\d+(?:[.,]\d+)*/g) || []);
  const enNums = numbers(enText);
  const trNums = numbers(trText);
  for (const [n, count] of enNums) {
    const alt = n.replace(/[.,]/g, m => (m === '.' ? ',' : '.'));
    if ((trNums.get(n) || 0) + (alt !== n ? trNums.get(alt) || 0 : 0) < count) {
      return `the number ${n} from the English must appear unchanged`;
    }
  }

  for (const term of keptTerms) {
    if (enText.includes(term) && !trText.includes(term)) {
      return `keep the term "${term}" exactly as written`;
    }
  }

  // Unchanged English is only acceptable for names and codes: no ordinary
  // lowercase words such as "Testing on Hoodi" or "Learn more".
  const norm = t => t.replace(/\s+/g, ' ').trim();
  if (
    LETTERS.test(enText) &&
    norm(trText) === norm(enText) &&
    /\b[a-z]{3,}\b/.test(enText)
  ) {
    return 'text was left in English';
  }
  return null;
};

// ---------------------------------------------------------------- io

const readJson = file => JSON.parse(fs.readFileSync(safeFile(file), 'utf8'));

// `formatjs compile` sorts object keys at every level (arrays keep order).
const sortKeysDeep = value => {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortKeysDeep(value[key]);
    }
    return sorted;
  }
  return value;
};

const writeCompiled = (file, data) => {
  // Matches `formatjs compile` output: sorted keys, 2-space indent, no
  // trailing newline.
  fs.writeFileSync(safeFile(file), JSON.stringify(sortKeysDeep(data), null, 2));
};

// ---------------------------------------------------------------- llm

const systemPrompt = (
  lc,
  glossary,
  examples,
  keptTerms,
  localTerms
) => `You are a professional software localizer translating the user interface of the Ethereum Staking Launchpad (launchpad.ethereum.org), a web app where people deposit ETH to run Ethereum validators. Mistakes can cause users to lose funds, so accuracy matters more than style.

Translate each English UI string into ${LOCALES[lc]} (${lc}).

Rules:
1. Respond with ONLY a JSON object that maps every input id to its translated string. No other text.
2. Text in curly braces, like {TICKER_NAME} or {link}, is a placeholder that the app replaces at runtime. Copy every placeholder exactly as written, never translate or rename it, and keep all of them. You may move a placeholder to fit ${
  LOCALES[lc]
} grammar. Placeholders often stand for links or formatted code; the optional "context" field describes them.
3. If a string contains ICU select or plural syntax such as {x, select, a {...} other {...}}, keep the keyword, the variable name and every option key unchanged; translate only the text inside the option bodies.
4. Never put an ASCII apostrophe (') directly before "{"; use the typographic apostrophe (’) there instead.
5. Do not translate these terms; keep them exactly as written: ${[
  ...keptTerms,
  ...DO_NOT_TRANSLATE.filter(t => !LITERAL_TERMS.includes(t)),
].join('; ')}.${
  localTerms.length
    ? ` These terms already have an established ${
        LOCALES[lc]
      } form in the existing translations; write them the way the example translations below do: ${localTerms.join(
        '; '
      )}.`
    : ''
}
6. Keep the meaning exact. Do not add, remove or soften information, especially warnings about lost funds, irreversibility and security. Keep the tone clear and direct.
7. Plain text only: no Markdown, no HTML, no added quotation marks around the whole string.
8. Reuse the terminology of the existing ${
  LOCALES[lc]
} translations below wherever the same English term appears. Write "Type 0", "Type 1" and "Type 2" the way the example translations do, keeping the digit.
9. A string's "context" may say it is a fragment inserted into another string through a placeholder. Translate fragments so the combined sentence is grammatical, as the context describes.${
  ADDRESS_FORM[lc]
    ? `\n10. Address the reader with the ${ADDRESS_FORM[lc]} form of "you" in every string, consistently.`
    : ''
}${
  glossary.length
    ? `\n\nExisting terminology (English => ${LOCALES[lc]}):\n${glossary
        .map(([en, tr]) => `- ${en} => ${tr}`)
        .join('\n')}`
    : ''
}${
  examples.length
    ? `\n\nExample existing translations:\n${examples
        .map(([en, tr]) => `- EN: ${en}\n  ${lc}: ${tr}`)
        .join('\n')}`
    : ''
}`;

let spentUsd = 0;
let costUnknown = false;

const callModel = async (system, payload) => {
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'Staking Launchpad translations',
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        reasoning: { effort: 'low' },
        response_format: { type: 'json_object' },
        usage: { include: true },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: JSON.stringify(payload, null, 2) },
        ],
      }),
    });
  } catch (e) {
    // Network-level errors can quote request headers; print only the kind.
    throw new Error(
      `request failed (${e?.name || 'Error'}${
        e?.cause?.code ? `, ${e.cause.code}` : ''
      })`
    );
  }
  if (!res.ok) {
    // The body is the API's error message; strip the key in case it echoes it.
    const text = await res.text();
    throw new Error(
      `OpenRouter HTTP ${res.status}: ${redact(text.slice(0, 300))}`
    );
  }
  const body = await res.json();
  const usage = body.usage || {};
  if (typeof usage.cost === 'number') {
    spentUsd += usage.cost;
  } else if (
    typeof usage.prompt_tokens === 'number' &&
    typeof usage.completion_tokens === 'number'
  ) {
    spentUsd +=
      usage.prompt_tokens * PRICE_IN + usage.completion_tokens * PRICE_OUT;
  } else {
    // Without usage data the spending limit can't be enforced.
    costUnknown = true;
    throw new Error(
      'response has no usage data; stopping to protect the spending limit'
    );
  }
  const content = body.choices?.[0]?.message?.content || '';
  const json = content.replace(/^```(?:json)?\s*|\s*```$/g, '');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(
      `Model returned non-JSON content: ${redact(content.slice(0, 200))}`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Model returned JSON that is not an object');
  }
  return parsed;
};

// Rough cost of one batch, from the same model as --dry-run.
const estimateBatchUsd = (messages, systemLength) => {
  const chars = messages.reduce((n, m) => n + m.length, 0);
  const tokensIn = (chars * 1.6 + systemLength) / 4;
  const tokensOut = (chars * 2.2) / 4 + EST_REASONING_TOKENS_PER_BATCH;
  return tokensIn * PRICE_IN + tokensOut * PRICE_OUT;
};

// ---------------------------------------------------------------- main

const en = readJson(path.join(INTL_DIR, 'en.json'));
const enIds = Object.keys(en);

const report = [];
let estimateUsd = 0;

for (const lc of selectedLocales) {
  const file = path.join(INTL_DIR, 'compiled', `${lc}.json`);
  const compiled = readJson(file);
  const missing = enIds.filter(id => !compiled[id]);
  const stale = Object.keys(compiled).filter(id => !en[id]);

  const glossary = [];
  for (const term of GLOSSARY_SOURCES) {
    const id = enIds.find(k => en[k].message === term);
    const text = id && compiled[id] && astToText(compiled[id]);
    if (text) glossary.push([term, text]);
  }
  // Split fixed terms into ones this locale keeps verbatim and ones it has
  // already translated (see KEEP_THRESHOLD).
  const keptTerms = [];
  const localTerms = [];
  for (const term of LITERAL_TERMS) {
    const re = new RegExp(
      `(^|[^\\p{L}])${term.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&'
      )}([^\\p{L}]|$)`,
      'u'
    );
    const ids = enIds.filter(k => re.test(en[k].message) && compiled[k]);
    const kept = ids.filter(k => literalText(compiled[k]).includes(term))
      .length;
    if (
      !CONVENTIONAL_TERMS.includes(term) ||
      ids.length < MIN_SAMPLES ||
      kept / ids.length >= KEEP_THRESHOLD
    ) {
      keptTerms.push(term);
    } else {
      localTerms.push(term);
    }
  }

  const examples = [];
  const exampleIds = new Set();
  for (const term of [...EXAMPLE_TERMS, ...localTerms]) {
    enIds
      .filter(
        k =>
          en[k].message.includes(term) &&
          compiled[k] &&
          astToText(compiled[k]) &&
          !exampleIds.has(k)
      )
      .sort(
        (a, b) =>
          en[a].message.length - en[b].message.length || (a < b ? -1 : 1)
      )
      .slice(0, EXAMPLES_PER_TERM)
      .forEach(k => {
        exampleIds.add(k);
        examples.push([en[k].message, astToText(compiled[k])]);
      });
  }

  if (DRY_RUN) {
    const chars = missing.reduce((n, id) => n + en[id].message.length, 0);
    const batches = Math.ceil(missing.length / BATCH_SIZE);
    const system = systemPrompt(lc, glossary, examples, keptTerms, localTerms)
      .length;
    const tokensIn = (chars * 1.6 + batches * system) / 4;
    const tokensOut =
      (chars * 2.2) / 4 + batches * EST_REASONING_TOKENS_PER_BATCH;
    const usd = tokensIn * PRICE_IN + tokensOut * PRICE_OUT;
    estimateUsd += usd;
    report.push({
      lc,
      missing: missing.length,
      stale: stale.length,
      chars,
      batches,
      estUsd: usd.toFixed(3),
    });
    continue;
  }

  const translated = {};
  const failures = {};
  const notSent = new Set();
  let pending = missing;
  let stopped = false;
  const system = systemPrompt(lc, glossary, examples, keptTerms, localTerms);

  for (let attempt = 0; attempt < 2 && pending.length; attempt += 1) {
    const retry = [];
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      const batch = pending.slice(i, i + BATCH_SIZE);
      // Stop before a batch that would likely cross the limit.
      if (
        costUnknown ||
        spentUsd +
          estimateBatchUsd(
            batch.map(id => en[id].message),
            system.length
          ) >
          MAX_USD
      ) {
        if (!stopped) {
          console.error(
            `[${lc}] stopping: spent $${spentUsd.toFixed(
              3
            )}; next batch would exceed the $${MAX_USD} limit${
              costUnknown ? ' or cost is unknown' : ''
            }.`
          );
        }
        stopped = true;
        pending.slice(i).forEach(id => notSent.add(id));
        break;
      }
      const payload = {};
      for (const id of batch) {
        payload[id] = {
          text: en[id].message,
          ...(en[id].description && { context: en[id].description }),
          ...(failures[id] && { previous_error: failures[id] }),
        };
      }
      let result = {};
      try {
        result = await callModel(system, payload);
      } catch (e) {
        console.error(`[${lc}] batch failed: ${redact(e.message)}`);
      }
      for (const id of batch) {
        const error = validate(en[id].message, result[id], keptTerms);
        if (error) {
          failures[id] = error;
          retry.push(id);
        } else {
          translated[id] = result[id];
          delete failures[id];
        }
      }
    }
    pending = retry;
    if (stopped) break;
  }
  for (const id of notSent) delete failures[id];

  for (const [id, text] of Object.entries(translated)) {
    compiled[id] = parse(text);
  }
  if (PRUNE) for (const id of stale) delete compiled[id];
  if (Object.keys(translated).length || (PRUNE && stale.length)) {
    writeCompiled(file, compiled);
  }

  report.push({
    lc,
    missing: missing.length,
    translated: Object.keys(translated).length,
    skipped: Object.keys(failures).length,
    notSent: notSent.size,
    pruned: PRUNE ? stale.length : 0,
    spentUsd: spentUsd.toFixed(3),
  });
  for (const [id, error] of Object.entries(failures)) {
    console.error(`[${lc}] skipped ${id}: ${error}`);
  }
  if (stopped) break;
}

console.table(report);
if (DRY_RUN) {
  console.log(
    `Estimated total: $${estimateUsd.toFixed(2)} for ${
      selectedLocales.length
    } locale(s) with ${MODEL} (rough; includes ~${EST_REASONING_TOKENS_PER_BATCH} reasoning tokens per batch).`
  );
} else {
  console.log(
    `Spent: $${spentUsd.toFixed(
      3
    )}. Review the diff in src/intl/compiled/ before committing.`
  );
}
