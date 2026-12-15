# UI string translation

`translate.mjs` fills in UI strings that are missing from each locale. It sends them to an LLM through [OpenRouter](https://openrouter.ai) and writes the results into `src/intl/compiled/<locale>.json`.

It doesn't touch any other file, adds no dependencies, and never runs in CI or at build time. Run it by hand, then review the diff.

## Before running

1. Make sure the English copy is final. Message IDs are hashes of the English text, so any later edit creates a new ID, and that string has to be translated again.
2. Run `yarn extract && yarn compile` so that `src/intl/en.json` is current.
3. Use an OpenRouter key with a **credit limit** set in the OpenRouter dashboard. Keep it in your shell session only (see below). Don't put it in any `.env*` file: `.env.hoodi` and `.env.mainnet` are tracked by git, and the script doesn't read `.env` files anyway.

## Usage

```sh
# Counts and cost estimate; no API calls, no key needed
node scripts/translate/translate.mjs --dry-run

# Load the key for this shell session without echoing it or saving it to history
read -rs OPENROUTER_API_KEY && export OPENROUTER_API_KEY

# Translate everything missing
node scripts/translate/translate.mjs

# Clear the key when done
unset OPENROUTER_API_KEY

# Some locales only, or a lower spending stop
node scripts/translate/translate.mjs --locales de,fr --max-usd 2
```

| Option | Default | Effect |
|---|---|---|
| `--dry-run` | off | Print missing and stale counts per locale and an estimated cost. Makes no API calls. |
| `--locales a,b` | all 19 | Translate only these locales. |
| `--max-usd N` | `8` | Spending limit in USD. Checked before each batch: the run stops if the next batch is estimated to cross N, or if OpenRouter reports no usage data. Must be a positive number (`--max-usd 2` or `--max-usd=2`). |
| `--prune` | off | Also delete stale IDs: translations whose English source no longer exists. |
| `--intl-dir DIR` | `src/intl` | Read and write a different intl directory. |

## What it does

- Finds the IDs in `en.json` that are missing from each `compiled/<locale>.json`.
- Sends them in batches of 40 to `google/gemini-3.1-pro-preview`. Each batch includes:
  - the message's `description` as context
  - a do-not-translate list (0x00, EIP numbers, fork names, tool names and so on). Generic terms that a locale's existing translations already translate ("Beacon Chain", "Mainnet", "Launchpad", and "Ethereum" in some scripts) follow that locale's existing form instead, so new strings match old ones
  - the locale's existing translations of core terms, plus existing examples of how it writes "Type 0/1/2" (German uses "Typ 1", for example)
  - the form of "you" (formal or informal) for languages that have both, matching the majority of that locale's existing translations
- Validates every translation:
  - It must parse as ICU with the same parser `formatjs compile` uses.
  - It must keep exactly the same `{placeholders}`, with the same types and number of occurrences, and the same select/plural keys in every branch. Plural messages may add the extra plural categories a language needs (such as `few` and `many`).
  - Every number in the English (amounts, EIP numbers, `0x01`) and every fixed term from the do-not-translate list must appear unchanged.
  - It must not be left in English. Identical text is allowed only for names and codes, such as "EIP-7251".
- Re-asks once for any string that fails, including the error in the prompt. Strings that still fail are skipped. A skipped string falls back to English at runtime, which is safe.
- Writes the AST into `compiled/<locale>.json` in the format `formatjs compile` produces: keys sorted at every level, 2-space indent.
- Refuses to read or write through symbolic links or outside the intl directory. Never prints the API key; it is removed from any error text before printing.

## Review

- Check the diff in `src/intl/compiled/`. Translations are machine output.
- Spot-check safety-critical strings in particular: lost funds, irreversibility, withdrawal addresses.
- Check that Arabic (`ar`) renders well right to left on the affected pages.
