// The configuration that tells the agent CLI to start Dranops' tool bridge.

/** The tool server's name: the agent sees its tools as `mcp__dranops__<tool>`. */
export const TOOL_SERVER_NAME = 'dranops';

export interface ToolServerInput {
  /** Node.js, as the agent CLI starts it (a /mnt path to Windows' from inside WSL). */
  readonly node: string;
  /** The bridge script, as that Node.js reads it. */
  readonly bridge: string;
  /** The app's endpoint, as that Node.js opens it. */
  readonly endpoint: string;
  readonly toolsFile: string;
  readonly instanceId: string;
}

export function toolServerConfig(input: ToolServerInput): object {
  return {
    mcpServers: {
      [TOOL_SERVER_NAME]: {
        type: 'stdio',
        command: input.node,
        args: [input.bridge, input.endpoint, input.toolsFile, input.instanceId],
      },
    },
  };
}
