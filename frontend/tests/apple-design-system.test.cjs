const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const frontendRoot = path.join(__dirname, '..');

test('globals.css defines 3-tier Liquid Glass materials, concentric radii, spring curves and reduced-motion guards', () => {
  const css = fs.readFileSync(path.join(frontendRoot, 'app/globals.css'), 'utf8');
  assert.match(css, /\.liquid-glass-thin\b/);
  assert.match(css, /\.liquid-glass-regular\b/);
  assert.match(css, /\.liquid-glass-thick\b/);
  assert.match(css, /\.liquid-surface-subtle\b/);
  assert.match(css, /--glass-rim:/);
  assert.match(css, /--radius-widget:/);
  assert.match(css, /--radius-panel:/);
  assert.match(css, /--radius-card:/);
  assert.match(css, /--radius-control:/);
  assert.match(css, /--ease-spring-snappy:\s*linear\(/);
  assert.match(css, /--ease-spring-gentle:\s*linear\(/);
  assert.match(css, /\.pressable\b/);
  assert.match(css, /\.disclosure-grid\b/);
  assert.match(css, /\.itinerary-shell\[data-collapsed='true'\]/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('workspace progress bar animates GPU scaleX instead of layout-thrashing width', () => {
  const statusSrc = fs.readFileSync(
    path.join(frontendRoot, 'components/trip/workspace-status.tsx'),
    'utf8',
  );
  assert.match(statusSrc, /scaleX\(/);
  assert.doesNotMatch(statusSrc, /style=\{\{\s*width:/);
});

test('ui barrel exports SegmentedControl and Disclosure Apple interaction primitives', () => {
  const uiIndex = fs.readFileSync(path.join(frontendRoot, 'components/ui/index.ts'), 'utf8');
  assert.match(uiIndex, /export \{ SegmentedControl \} from '\.\/segmented-control'/);
  assert.match(uiIndex, /export \{ Disclosure \} from '\.\/disclosure'/);
});
