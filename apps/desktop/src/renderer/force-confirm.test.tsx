import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { translator } from '../shared/i18n.js';
import { ForceConfirm } from './workspace-pane.js';

describe('ForceConfirm', () => {
  it('lists what would be lost, keeps it by default, and names the action that loses it', () => {
    const markup = renderToStaticMarkup(
      <ForceConfirm
        question={{ key: 'a', action: 'archive', changes: '/w/API/1\n  ?? notes.txt' }}
        t={translator('en')}
        onForce={() => undefined}
        onKeep={() => undefined}
      />,
    );
    expect(markup).toContain('role="alertdialog"');
    expect(markup).toContain('/w/API/1\n  ?? notes.txt');
    const buttons = [...markup.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(buttons).toEqual(['Keep them', 'Archive and lose them']);
  });
});
