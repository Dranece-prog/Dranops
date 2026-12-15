import { describe, expect, it } from 'vitest';

import { checkToolArguments, findTool, TOOLS } from './catalog.js';

describe('the tool catalog', () => {
  // A contract with the agents: this snapshot fails when a tool's name, kind,
  // properties or required fields change.
  it('keeps its names, kinds, properties and required fields', () => {
    const contract = TOOLS.map((tool) => ({
      name: tool.name,
      kind: tool.kind,
      properties: Object.fromEntries(
        Object.entries(tool.inputSchema.properties).map(([name, p]) => [
          name,
          p.type === 'array' ? 'string[]' : (p.enum?.join('|') ?? p.type),
        ]),
      ),
      required: tool.inputSchema.required ?? [],
    }));
    expect(contract).toMatchInlineSnapshot(`
      [
        {
          "kind": "read",
          "name": "list_instances",
          "properties": {
            "project": "string",
          },
          "required": [],
        },
        {
          "kind": "read",
          "name": "pending_items",
          "properties": {},
          "required": [],
        },
        {
          "kind": "read",
          "name": "list_projects",
          "properties": {},
          "required": [],
        },
        {
          "kind": "read",
          "name": "list_tickets",
          "properties": {
            "filter": "string",
            "project": "string",
          },
          "required": [],
        },
        {
          "kind": "read",
          "name": "ticket_detail",
          "properties": {
            "ticket": "string",
          },
          "required": [
            "ticket",
          ],
        },
        {
          "kind": "propose",
          "name": "propose_ticket_sync",
          "properties": {
            "project": "string",
            "reason": "string",
          },
          "required": [
            "reason",
          ],
        },
        {
          "kind": "read",
          "name": "preview_start",
          "properties": {
            "add_projects": "string[]",
            "branch": "string",
            "project": "string",
            "scope": "full|analyse|implement|test|review",
            "ticket": "string",
          },
          "required": [],
        },
        {
          "kind": "propose",
          "name": "propose_dispatch",
          "properties": {
            "add_projects": "string[]",
            "agent": "string",
            "branch": "string",
            "effort": "string",
            "model": "string",
            "project": "string",
            "prompt": "string",
            "reason": "string",
            "scope": "full|analyse|implement|test|review",
            "ticket": "string",
          },
          "required": [
            "reason",
          ],
        },
        {
          "kind": "read",
          "name": "list_agents",
          "properties": {
            "project": "string",
          },
          "required": [],
        },
        {
          "kind": "read",
          "name": "read_agent",
          "properties": {
            "name": "string",
            "project": "string",
          },
          "required": [
            "name",
          ],
        },
        {
          "kind": "read",
          "name": "list_services",
          "properties": {
            "project": "string",
          },
          "required": [],
        },
        {
          "kind": "propose",
          "name": "propose_service",
          "properties": {
            "check": "string",
            "command": "string",
            "cwd": "string",
            "health": "process|port|output|command",
            "name": "string",
            "pattern": "string",
            "port": "string",
            "project": "string",
            "reason": "string",
            "secret_variables": "string[]",
            "start": "manual|startup",
            "variables": "string[]",
            "wait_port": "string",
          },
          "required": [
            "name",
            "command",
            "reason",
          ],
        },
        {
          "kind": "propose",
          "name": "propose_agent",
          "properties": {
            "description": "string",
            "folder": "string",
            "model": "string",
            "name": "string",
            "project": "string",
            "prompt": "string",
            "reason": "string",
            "tools": "string[]",
          },
          "required": [
            "name",
            "description",
            "prompt",
            "reason",
          ],
        },
        {
          "kind": "notify",
          "name": "notify_user",
          "properties": {
            "message": "string",
          },
          "required": [
            "message",
          ],
        },
        {
          "kind": "note",
          "name": "add_note",
          "properties": {
            "text": "string",
            "ticket": "string",
          },
          "required": [
            "text",
          ],
        },
        {
          "kind": "read",
          "name": "list_notes",
          "properties": {
            "ticket": "string",
          },
          "required": [],
        },
        {
          "kind": "workflow",
          "name": "step_report",
          "properties": {
            "outcome": "done|failed|blocked|rework|needs-input",
            "summary": "string",
          },
          "required": [
            "outcome",
            "summary",
          ],
        },
        {
          "kind": "workflow",
          "name": "workflow_recommend",
          "properties": {
            "add": "string[]",
            "complexity": "trivial|standard|critical",
            "models": "string[]",
            "modes": "string[]",
            "reason": "string",
            "skip": "string[]",
          },
          "required": [
            "reason",
          ],
        },
        {
          "kind": "workflow",
          "name": "step_require_human",
          "properties": {
            "reason": "string",
            "step": "string",
          },
          "required": [
            "step",
            "reason",
          ],
        },
        {
          "kind": "read",
          "name": "card_status",
          "properties": {
            "card": "string",
          },
          "required": [
            "card",
          ],
        },
        {
          "kind": "read",
          "name": "list_children",
          "properties": {},
          "required": [],
        },
        {
          "kind": "read",
          "name": "child_detail",
          "properties": {
            "child": "string",
          },
          "required": [
            "child",
          ],
        },
        {
          "kind": "note",
          "name": "send_child_note",
          "properties": {
            "child": "string",
            "text": "string",
          },
          "required": [
            "child",
            "text",
          ],
        },
        {
          "kind": "propose",
          "name": "propose_remote_command",
          "properties": {
            "command": "string",
            "reason": "string",
            "server": "string",
          },
          "required": [
            "server",
            "command",
            "reason",
          ],
        },
        {
          "kind": "propose",
          "name": "propose_local_command",
          "properties": {
            "command": "string",
            "reason": "string",
          },
          "required": [
            "command",
            "reason",
          ],
        },
        {
          "kind": "read",
          "name": "read_result",
          "properties": {
            "result": "string",
          },
          "required": [
            "result",
          ],
        },
      ]
    `);
  });

  it('says in every description what happens when Dranops is not running', () => {
    for (const tool of TOOLS) {
      expect(tool.description.length, tool.name).toBeGreaterThan(40);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
    expect(
      TOOLS.filter((t) => t.kind === 'propose').every((t) => t.description.includes('card')),
    ).toBe(true);
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });
});

describe('the workflow tools', () => {
  it('let a step report its end, and an agent make a step human, never automatic', () => {
    expect(findTool('step_report')?.inputSchema).toMatchObject({
      properties: { outcome: { enum: ['done', 'failed', 'blocked', 'rework', 'needs-input'] } },
      required: ['outcome', 'summary'],
    });
    expect(findTool('step_require_human')?.inputSchema).toMatchObject({
      required: ['step', 'reason'],
    });
    expect(TOOLS.some((t) => t.name.includes('automatic'))).toBe(false);
  });
});

describe('the master tools', () => {
  it('read the children through their summaries, and send a note that waits until they are free', () => {
    expect(findTool('list_children')?.description).toContain('never their transcripts');
    expect(findTool('child_detail')?.description).toContain('step reports');
    expect(findTool('send_child_note')?.description).toContain('when it is not working');
    // A master proposes a dispatch like any session: no tool of its own starts anything.
    expect(TOOLS.filter((t) => t.name.includes('child')).map((t) => t.kind)).toEqual([
      'read',
      'read',
      'note',
    ]);
  });
});

describe('checkToolArguments', () => {
  const dispatch = findTool('propose_dispatch');
  if (!dispatch) throw new Error('no propose_dispatch');

  it('accepts what the schema allows', () => {
    expect(
      checkToolArguments(dispatch, {
        ticket: 'API-1',
        scope: 'review',
        add_projects: ['DOC'],
        reason: 'The branch is ready for a review.',
      }),
    ).toBeUndefined();
  });

  it('says what is wrong, field by field', () => {
    expect(checkToolArguments(dispatch, { ticket: 'API-1' })).toBe('"reason" is required.');
    expect(checkToolArguments(dispatch, { reason: 'r', scope: 'deploy' })).toBe(
      '"scope" must be one of: full, analyse, implement, test, review.',
    );
    expect(checkToolArguments(dispatch, { reason: 'r', add_projects: 'DOC' })).toBe(
      '"add_projects" must be a list of texts.',
    );
    expect(checkToolArguments(dispatch, { reason: 3 })).toBe('"reason" must be a text.');
    expect(checkToolArguments(dispatch, { reason: 'r', launch_now: true })).toBe(
      '"launch_now" is not an argument of propose_dispatch.',
    );
    expect(checkToolArguments(dispatch, 'all')).toBe('The arguments must be an object.');
  });
});

describe('the service tools', () => {
  it('propose a service on a card, and list the services, never a secret', () => {
    const propose = findTool('propose_service');
    expect(propose?.kind).toBe('propose');
    expect(propose?.inputSchema.required).toEqual(['name', 'command', 'reason']);
    expect(propose?.inputSchema.properties.health?.enum).toEqual([
      'process',
      'port',
      'output',
      'command',
    ]);
    expect(propose?.inputSchema.properties.start?.enum).toEqual(['manual', 'startup']);
    expect(propose?.inputSchema.properties.secret_variables?.description).toContain('names only');
    expect(findTool('list_services')?.kind).toBe('read');
  });
});

describe('the support tools', () => {
  it('propose a command on a card, shown in full, for a server of the request or the local shell', () => {
    const remote = findTool('propose_remote_command');
    const local = findTool('propose_local_command');
    expect([remote?.kind, local?.kind]).toEqual(['propose', 'propose']);
    expect(remote?.inputSchema.required).toEqual(['server', 'command', 'reason']);
    expect(local?.inputSchema.required).toEqual(['command', 'reason']);
    expect(remote?.description).toContain('with a click');
    expect(remote?.description).toContain('output and exit code');
    expect(local?.description).toContain('own machine');
  });

  it('read what the user sent, by the id Dranops gives in the session', () => {
    const read = findTool('read_result');
    expect(read?.kind).toBe('read');
    expect(read?.inputSchema.required).toEqual(['result']);
    expect(read?.description).toContain('secrets masked');
  });
});
