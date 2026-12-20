import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { toolEndpoint } from './tool-endpoint.js';

describe('toolEndpoint', () => {
  it('is a named pipe on Windows, one per data folder whatever its letter case', () => {
    const a = toolEndpoint('C:\\Users\\user\\.dranops', 'win32');
    expect(a).toMatch(/^\\\\\.\\pipe\\dranops-tools-[0-9a-f]{12}$/);
    expect(toolEndpoint('c:\\users\\USER\\.dranops\\', 'win32')).toBe(a);
    expect(toolEndpoint('C:\\Temp\\dranops-test', 'win32')).not.toBe(a);
  });

  it('is a socket in the data folder elsewhere', () => {
    expect(toolEndpoint('/home/user/.dranops', 'linux')).toBe(
      path.join('/home/user/.dranops', 'tools.sock'),
    );
  });

  it('is a socket in a short folder of its own when the data folder is too deep for one', () => {
    const deep = `/Users/user/${'a-long-folder-name/'.repeat(5)}.dranops`;
    const endpoint = toolEndpoint(deep, 'darwin', '/tmp');
    expect(endpoint).toMatch(/^\/tmp\/dranops-tools-[0-9a-f]{12}\.sock$/);
    expect(Buffer.byteLength(endpoint)).toBeLessThanOrEqual(103);
    expect(toolEndpoint(`${deep}-2`, 'darwin', '/tmp')).not.toBe(endpoint);
  });
});
