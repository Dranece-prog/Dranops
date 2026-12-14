// The agent CLI's agent definition files: Markdown with a YAML front matter.
// Only the fields Dranops knows are read; every other field is kept as written,
// so editing a definition never loses what the user or the agent CLI put there.

import { fail, ok, type AgentDefinition, type Result } from '@dranops/core';

/** Where Dranops records the folder of an agent for a part of a project; the agent CLI ignores it. */
const FOLDER_FIELD = 'dranopsFolder';
const KNOWN = new Set(['name', 'description', 'tools', 'model', FOLDER_FIELD]);

/** A definition, and the front matter lines of the fields Dranops does not know. */
export interface AgentFile {
  readonly definition: AgentDefinition;
  readonly kept: readonly string[];
}

interface Field {
  readonly key: string;
  /** The text after `key:` on its line. */
  readonly head: string;
  /** The lines under it, indented. */
  readonly body: readonly string[];
  readonly raw: readonly string[];
}

function fields(lines: readonly string[]): Field[] {
  const found: { key: string; head: string; body: string[]; raw: string[] }[] = [];
  for (const line of lines) {
    const top = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (top?.[1] !== undefined) {
      found.push({ key: top[1], head: (top[2] ?? '').trim(), body: [], raw: [line] });
      continue;
    }
    const last = found.at(-1);
    if (last) {
      last.body.push(line);
      last.raw.push(line);
    }
  }
  return found;
}

function unquote(text: string): string {
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text) as string;
    } catch {
      return text.slice(1, -1);
    }
  }
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replaceAll("''", "'");
  return text;
}

function scalar(field: Field): string {
  const body = field.body.map((l) => l.trim());
  if (field.head === '>' || field.head === '>-') return body.filter((l) => l !== '').join(' ');
  if (field.head === '|' || field.head === '|-') return body.join('\n').trim();
  return [unquote(field.head), ...body].filter((l) => l !== '').join(' ');
}

function list(field: Field): string[] {
  const head = field.head;
  const items =
    head === ''
      ? field.body
          .map((l) => l.trim())
          .filter((l) => l.startsWith('- '))
          .map((l) => l.slice(2))
      : (head.startsWith('[') ? head.slice(1, -1) : head).split(',');
  return items.map((i) => unquote(i.trim())).filter((i) => i !== '');
}

function nameProblem(name: string): string | undefined {
  if (name.includes(':')) return `the name "${name}" contains ":"`;
  if (name.startsWith('-')) return `the name "${name}" starts with "-"`;
  if (name.length > 256) return 'the name is longer than 256 characters';
  return undefined;
}

/** Reads a definition file, or says why the agent CLI skips it. */
export function parseAgentFile(text: string): Result<AgentFile> {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end < 0) {
    return fail('no front matter (a block between two --- lines at the top)');
  }
  const found = fields(lines.slice(1, end));
  const get = (key: string) => found.find((f) => f.key === key);
  const nameField = get('name');
  const name = nameField ? scalar(nameField) : '';
  if (name === '') return fail('no name');
  const problem = nameProblem(name);
  if (problem !== undefined) return fail(problem);
  const descriptionField = get('description');
  const description = descriptionField ? scalar(descriptionField) : '';
  if (description === '') return fail('no description');
  const tools = get('tools');
  const model = get('model');
  const folder = get(FOLDER_FIELD);
  const prompt = lines
    .slice(end + 1)
    .join('\n')
    .trim();
  return ok({
    definition: {
      name,
      description,
      ...(tools ? { tools: list(tools) } : {}),
      ...(model && scalar(model) !== '' ? { model: scalar(model) } : {}),
      ...(folder && scalar(folder) !== '' ? { folder: scalar(folder) } : {}),
      prompt,
    },
    kept: found.filter((f) => !KNOWN.has(f.key)).flatMap((f) => f.raw),
  });
}

/** Plain when YAML reads it back as written, else double-quoted. */
function yaml(value: string): string {
  const plain =
    /^[A-Za-z0-9(/.][^\n#]*$/.test(value) &&
    !value.includes(': ') &&
    !value.endsWith(':') &&
    value.trim() === value;
  return plain ? value : JSON.stringify(value);
}

/** The text of a definition file; `kept` are the lines of the fields Dranops does not know. */
export function writeAgentFile(definition: AgentDefinition, kept: readonly string[] = []): string {
  const front = [`name: ${yaml(definition.name)}`, `description: ${yaml(definition.description)}`];
  if (definition.tools !== undefined && definition.tools.length > 0) {
    front.push(`tools: ${definition.tools.join(', ')}`);
  }
  if (definition.model !== undefined) front.push(`model: ${yaml(definition.model)}`);
  if (definition.folder !== undefined) front.push(`${FOLDER_FIELD}: ${yaml(definition.folder)}`);
  return ['---', ...front, ...kept, '---', '', definition.prompt, ''].join('\n');
}

const MAX_NAME = 64;

/** Why a name cannot be given to a new agent; undefined when it can. */
export function checkAgentName(name: string): string | undefined {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    return `An agent name is lower-case letters, digits and hyphens, starting with a letter: "${name}" is not.`;
  }
  if (name.length > MAX_NAME) return `An agent name has ${String(MAX_NAME)} characters at most.`;
  return undefined;
}

/** The file of a new agent, in an agents folder. */
export const agentFileName = (name: string): string => `${name}.md`;
