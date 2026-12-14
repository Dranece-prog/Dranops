import { describe, expect, it } from 'vitest';

import { TOOL_SERVER_NAME, toolServerConfig } from './tool-server-config.js';

describe('toolServerConfig', () => {
  it("names Dranops' bridge as a stdio server, with everything it needs as arguments", () => {
    expect(
      toolServerConfig({
        node: '/mnt/c/Program Files/nodejs/node.exe',
        bridge: 'C:\\Program Files\\Dranops\\hooks\\tool-bridge.mjs',
        endpoint: '\\\\.\\pipe\\dranops-tools-0123456789ab',
        toolsFile: 'C:\\Users\\user\\.dranops\\tools.json',
        instanceId: 'inst-1',
      }),
    ).toEqual({
      mcpServers: {
        dranops: {
          type: 'stdio',
          command: '/mnt/c/Program Files/nodejs/node.exe',
          args: [
            'C:\\Program Files\\Dranops\\hooks\\tool-bridge.mjs',
            '\\\\.\\pipe\\dranops-tools-0123456789ab',
            'C:\\Users\\user\\.dranops\\tools.json',
            'inst-1',
          ],
        },
      },
    });
    expect(TOOL_SERVER_NAME).toBe('dranops');
  });
});
