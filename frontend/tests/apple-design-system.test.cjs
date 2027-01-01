const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const frontendRoot = path.join(__dirname, '..');

test('globals.css binds dark: to [data-theme="dark"], maps --duration-fast, and defines Apple Liquid Glass + 3 accessibility fallbacks', () => {
  const css = fs.readFileSync(path.join(frontendRoot, 'app/globals.css'), 'utf8');
  assert.match(css, /@custom-variant dark \(&:where\(\[data-theme='dark'\], \[data-theme='dark'\] \*\)\);/);
  assert.match(css, /--duration-fast:\s*var\(--dur-fast\);/);
  assert.match(css, /:where\(\.liquid-glass-thin,/);
  assert.match(css, /\.liquid-glass-thin\b/);
  assert.match(css, /\.liquid-glass-regular\b/);
  assert.match(css, /\.liquid-glass-thick\b/);
  assert.match(css, /\.liquid-surface-subtle\b/);
  // Apple 135° refraction rim + specular sheen
  assert.match(css, /--rim-1:/);
  assert.match(css, /--glass-sheen:/);
  assert.match(css, /linear-gradient\(135deg,\s*var\(--rim-1\)/);
  // Concentric radius tokens
  assert.match(css, /--radius-widget:/);
  assert.match(css, /--radius-panel:/);
  assert.match(css, /--radius-card:/);
  assert.match(css, /--radius-control:/);
  // Progressive enhancement for CSS linear() springs
  assert.match(css, /--ease-spring-snappy:\s*cubic-bezier\(/);
  assert.match(css, /@supports \(animation-timing-function: linear\(0, 1\)\)/);
  assert.match(css, /\.pressable\b/);
  assert.match(css, /\.disclosure-grid\b/);
  assert.match(css, /\.itinerary-shell\[data-collapsed='true'\]/);
  // Three Apple accessibility fallbacks
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(css, /@media \(prefers-contrast: more\)/);
});

test('workspace progress bar animates GPU scaleX instead of layout-thrashing width', () => {
  const statusSrc = fs.readFileSync(
    path.join(frontendRoot, 'components/trip/workspace-status.tsx'),
    'utf8',
  );
  assert.match(statusSrc, /scaleX\(/);
  assert.doesNotMatch(statusSrc, /style=\{\{\s*width:/);
});

test('Disclosure and ActivityCard block ghost keyboard focus when collapsed', () => {
  const disclosureSrc = fs.readFileSync(
    path.join(frontendRoot, 'components/ui/disclosure.tsx'),
    'utf8',
  );
  assert.match(disclosureSrc, /inert=\{!isOpen\}/);
  assert.match(disclosureSrc, /aria-hidden=\{!isOpen\}/);

  const activitySrc = fs.readFileSync(
    path.join(frontendRoot, 'components/timeline/activity-card.tsx'),
    'utf8',
  );
  assert.match(activitySrc, /aria-expanded=\{expanded\}/);
  assert.match(activitySrc, /inert=\{!expanded\}/);
});

test('SegmentedControl implements WAI-ARIA keyboard navigation, roving tabIndex, and semantic theme tokens', () => {
  const segSrc = fs.readFileSync(
    path.join(frontendRoot, 'components/ui/segmented-control.tsx'),
    'utf8',
  );
  assert.match(segSrc, /ArrowRight/);
  assert.match(segSrc, /ArrowLeft/);
  assert.match(segSrc, /tabIndex=\{active \? 0 : -1\}/);
  assert.match(segSrc, /var\(--thumb-bg\)/);
  assert.doesNotMatch(segSrc, /dark:bg-surface-3/);
});

test('content-layer Card widget variant stays opaque (no glass on content cards)', () => {
  const cardSrc = fs.readFileSync(path.join(frontendRoot, 'components/ui/card.tsx'), 'utf8');
  assert.match(cardSrc, /widget:\s*'rounded-\[var\(--radius-widget\)\] bg-surface/);
});
