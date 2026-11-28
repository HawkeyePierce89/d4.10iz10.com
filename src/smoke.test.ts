import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './ui/App.tsx';

describe('App smoke test', () => {
  it('renders to static markup without throwing', () => {
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain('<main');
    expect(html).toContain('Diablo IV Cube Planner');
  });
});
