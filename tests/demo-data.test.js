import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../demo-data');
const files = (await readdir(directory)).filter(name => /^\d{2}-.*\.md$/.test(name));
const evaluation = JSON.parse(await readFile(path.join(directory, 'evaluation.json'), 'utf8'));
assert.equal(files.length, evaluation.documents);
const contents = new Map();

for (const name of files) {
  const text = await readFile(path.join(directory, name), 'utf8');
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  assert.ok(frontmatter, `${name}: missing frontmatter`);
  const metadata = Object.fromEntries(frontmatter[1].split(/\r?\n/).map(line => {
    const match = /^(title|project|date|type):\s*(.+)$/.exec(line);
    assert.ok(match, `${name}: invalid metadata line ${line}`);
    return [match[1], match[2]];
  }));
  for (const field of ['title', 'project', 'date', 'type']) assert.ok(metadata[field], `${name}: missing ${field}`);
  assert.match(metadata.date, /^2026-\d{2}-\d{2}$/);
  assert.equal(new Date(`${metadata.date}T12:00:00Z`).toISOString().slice(0, 10), metadata.date);
  assert.ok(text.slice(frontmatter[0].length).trim().length >= 100, `${name}: document too short`);
  contents.set(name, text);
}

for (const scenario of evaluation.scenarios) {
  assert.ok(scenario.question && scenario.supporting_files.length && scenario.expected_facts.length);
  for (const name of scenario.supporting_files) assert.ok(contents.has(name), `${scenario.name}: missing ${name}`);
}

console.log(`Demo dataset passed: ${files.length} uploadable reports and ${evaluation.scenarios.length} evaluation scenarios.`);
