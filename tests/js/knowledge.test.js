/**
 * The voice concepts in the OKF knowledge bundle (knowledge/voice/) each end with an
 * "# Examples" table. This test reads those tables and checks that the phone's
 * command parser understands every row exactly as the knowledge says, so the
 * documentation and the code cannot drift apart.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parseAmount, parseDate, parseMode, parseUpiApp } from '../../public/js/intent.js';

const TODAY = '2026-11-29'; // the date the dates concept says its examples are read with

function examples(concept) {
  const text = readFileSync(new URL(`../../knowledge/voice/${concept}`, import.meta.url), 'utf8');
  const section = text.split(/^# Examples\s*$/m)[1];
  assert.ok(section, `${concept} has an "# Examples" section`);
  const rows = section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .slice(2); // header row and the |---| separator
  assert.ok(rows.length >= 4, `${concept} lists its examples`);
  return rows;
}

const concepts = [
  ['amounts.md', (spoken) => parseAmount(spoken), Number],
  ['payment-modes.md', (spoken) => parseMode(spoken), String],
  ['upi-apps.md', (spoken) => parseUpiApp(spoken), String],
  ['dates.md', (spoken) => parseDate(spoken, TODAY), String],
];

describe('OKF voice knowledge matches the command parser', () => {
  for (const [concept, read, convert] of concepts) {
    describe(concept, () => {
      for (const [spoken, expected] of examples(concept)) {
        it(`"${spoken}" → ${expected}`, () => {
          assert.equal(read(spoken), convert(expected));
        });
      }
    });
  }
});
