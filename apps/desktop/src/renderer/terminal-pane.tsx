// The place a terminal is shown in. The terminal itself lives outside React
// (terminal-views.ts): this only lends it a container while on screen.

import { useEffect, useRef } from 'react';

import type { TerminalViews } from './terminal-views.js';

export function TerminalPane({
  id,
  views,
}: {
  readonly id: string;
  readonly views: TerminalViews;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = ref.current;
    if (!container) return undefined;
    views.mount(id, container);
    return () => {
      views.unmount(id, container);
    };
  }, [id, views]);
  // What a terminal shows is the program's output: data, never translated.
  return <div className="terminal-pane" data-data="" ref={ref} />;
}
