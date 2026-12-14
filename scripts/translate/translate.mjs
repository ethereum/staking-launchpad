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
 * Every translation is validated (parses as ICU, same placeholders and
 * select/plural keys as English, not left in English). Failures are retried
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
const flag = name => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const ROOT = process.cwd();
const INTL_DIR = path.resolve(ROOT, opt('intl-dir', 'src/intl'));
const DRY_RUN = flag('dry-run');
const PRUNE = flag('prune');
const MAX_USD = Number(opt('max-usd', '8'));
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
  console.error(
    'OPENROUTER_API_KEY is not set. Use --dry-run to estimate without it.'
  );
  process.exit(1);
}

// ---------------------------------------------------------------- icu helpers

/** Collects placeholder names and select/plural option keys from an AST. */
const signature = (ast, acc = { args: new Set(), options: new Set() }) => {
  for (const el of ast) {
    if (el.type !== TYPE.literal && el.type !== TYPE.pound && el.value) {
      acc.args.add(el.value);
    }
    if (el.options) {
      for (const [key, option] of Object.entries(el.options)) {
        acc.options.add(`${el.value}:${key}`);
        signature(option.value, acc);
      }
    }
    if (el.children) signature(el.children, acc);
  }
  return acc;
};

const sameSet = (a, b) => a.size === b.size && [...a].every(x => b.has(x));

/** Plain-text rendering of literal/argument ASTs, for terminology examples. */
const astToText = ast =>
  ast.every(el => el.type === TYPE.literal || el.type === TYPE.argument)
    ? ast
        .map(el => (el.type === TYPE.literal ? el.value : `{${el.value}}`))
        .join('')
    : null;

const LETTERS = /\p{L}/u;

/** Returns an error string, or null if the translation is acceptable. */
const validate = (english, translated) => {
  if (typeof translated !== 'string' || !translated.trim())
    return 'empty translation';
  let ast;
  try {
    ast = parse(translated);
  } catch (e) {
    return `invalid ICU syntax (${e.message}). Do not put an ASCII apostrophe (') directly before "{"; use ’ instead.`;
  }
  const want = signature(parse(english));
  const got = signature(ast);
  if (!sameSet(want.args, got.args)) {
    return `placeholders must be exactly {${[...want.args].join(
      '}, {'
    )}}; got {${[...got.args].join('}, {')}}`;
  }
  if (!sameSet(want.options, got.options)) {
    return 'select/plural option keys must stay unchanged';
  }
  const stripped = s => s.replace(/\{[^}]*\}/g, '').trim();
  if (
    stripped(english).length > 25 &&
    LETTERS.test(stripped(english)) &&
    stripped(translated) === stripped(english)
  ) {
    return 'text was left in English';
  }
  return null;
};

// ---------------------------------------------------------------- io

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

const writeCompiled = (file, data) => {
  const sorted = {};
  for (const key of Object.keys(data).sort()) sorted[key] = data[key];
  // Matches `formatjs compile` output: 2-space indent, no trailing newline.
  fs.writeFileSync(file, JSON.stringify(sorted, null, 2));
};

// ---------------------------------------------------------------- llm

const systemPrompt = (
  lc,
  glossary,
  examples
) => `You are a professional software localizer translating the user interface of the Ethereum Staking Launchpad (launchpad.ethereum.org), a web app where people deposit ETH to run Ethereum validators. Mistakes can cause users to lose funds, so accuracy matters more than style.

Translate each English UI string into ${LOCALES[lc]} (${lc}).

Rules:
1. Respond with ONLY a JSON object that maps every input id to its translated string. No other text.
2. Text in curly braces, like {TICKER_NAME} or {link}, is a placeholder that the app replaces at runtime. Copy every placeholder exactly as written, never translate or rename it, and keep all of them. You may move a placeholder to fit ${
  LOCALES[lc]
} grammar. Placeholders often stand for links or formatted code; the optional "context" field describes them.
3. If a string contains ICU select or plural syntax such as {x, select, a {...} other {...}}, keep the keyword, the variable name and every option key unchanged; translate only the text inside the option bodies.
4. Never put an ASCII apostrophe (') directly before "{"; use the typographic apostrophe (’) there instead.
5. Do not translate these terms; keep them exactly as written: ${DO_NOT_TRANSLATE.join(
  '; '
)}.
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

const callModel = async (system, payload) => {
  const res = await fetch(API_URL, {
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
  if (!res.ok) {
    // Never print request headers or the key; the body is the API's error.
    const text = await res.text();
    throw new Error(`OpenRouter HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const body = await res.json();
  const usage = body.usage || {};
  spentUsd +=
    typeof usage.cost === 'number'
      ? usage.cost
      : (usage.prompt_tokens || 0) * PRICE_IN +
        (usage.completion_tokens || 0) * PRICE_OUT;
  const content = body.choices?.[0]?.message?.content || '';
  const json = content.replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(json);
  } catch {
    throw new Error(
      `Model returned non-JSON content: ${content.slice(0, 200)}`
    );
  }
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
  const examples = [];
  for (const term of EXAMPLE_TERMS) {
    enIds
      .filter(k => en[k].message.includes(term) && compiled[k])
      .sort(
        (a, b) =>
          en[a].message.length - en[b].message.length || (a < b ? -1 : 1)
      )
      .slice(0, EXAMPLES_PER_TERM)
      .forEach(k => examples.push([en[k].message, astToText(compiled[k])]));
  }

  if (DRY_RUN) {
    const chars = missing.reduce((n, id) => n + en[id].message.length, 0);
    const batches = Math.ceil(missing.length / BATCH_SIZE);
    const system = systemPrompt(lc, glossary, examples).length;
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
  let pending = missing;

  for (let attempt = 0; attempt < 2 && pending.length; attempt += 1) {
    const retry = [];
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      if (spentUsd >= MAX_USD) {
        console.error(
          `Stopping: spent $${spentUsd.toFixed(2)} (limit $${MAX_USD}).`
        );
        break;
      }
      const batch = pending.slice(i, i + BATCH_SIZE);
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
        result = await callModel(systemPrompt(lc, glossary, examples), payload);
      } catch (e) {
        console.error(`[${lc}] batch failed: ${e.message}`);
      }
      for (const id of batch) {
        const error = validate(en[id].message, result[id]);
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
  }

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
    pruned: PRUNE ? stale.length : 0,
    spentUsd: spentUsd.toFixed(3),
  });
  for (const [id, error] of Object.entries(failures)) {
    console.error(`[${lc}] skipped ${id}: ${error}`);
  }
  if (spentUsd >= MAX_USD) break;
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
