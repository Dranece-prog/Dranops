import type { AgentHome } from '@dranops/agent-claude';
import { toWslUnc, wsl, type ProcessTable } from '@dranops/core';

/** What discovery needs from WSL; real implementations come from @dranops/node. */
export interface WslAccess {
  running(): Promise<readonly string[]>;
  home(distro: string): Promise<string | undefined>;
  processes(distro: string): ProcessTable;
}

/**
 * The agent data folders to scan: the host's, plus one per running distribution,
 * read through its UNC path. A stopped distribution is never started.
 */
export function agentHomes(
  host: AgentHome,
  access: WslAccess | undefined,
): () => Promise<AgentHome[]> {
  const known = new Map<string, AgentHome>();
  return async () => {
    if (!access) return [host];
    const homes = [host];
    for (const distro of await access.running()) {
      let home = known.get(distro);
      if (!home) {
        const linuxHome = await access.home(distro);
        if (linuxHome === undefined) continue;
        home = {
          environment: wsl(distro),
          dir: toWslUnc({ distro, linuxPath: `${linuxHome}/.claude` }),
          processes: access.processes(distro),
        };
        known.set(distro, home);
      }
      homes.push(home);
    }
    return homes;
  };
}
