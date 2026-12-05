import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shell = readFileSync(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');

test('closed mobile navigation is hidden from assistive technology as well as inert',()=>{
  assert.ok(shell.includes("sidebar.setAttribute('aria-hidden',String(isMobile()))"));
  assert.ok(shell.includes("sidebar.setAttribute('aria-hidden','true')"));
  assert.equal(shell.split("sidebar.setAttribute('aria-hidden',String(isMobile()))").length-1,1);
});
test('opening the mobile drawer exposes the sidebar to assistive technology',()=>{
  assert.ok(shell.includes("sidebar.setAttribute('aria-hidden','false')"));
});
test('outside clicks close the drawer without stealing focus from the clicked content',()=>{
  assert.ok(shell.includes("!sidebar.contains(event.target) && !menu.contains(event.target))closeMenu({restoreFocus:false})"));
});
test('backgrounding the page closes an open drawer and releases its scroll lock',()=>{
  assert.ok(shell.includes("document.addEventListener('visibilitychange'"));
  assert.ok(shell.includes("if(document.hidden&&shell.classList.contains('bc-menu-open'))closeMenu({restoreFocus:false})"));
});
test('tablet/mobile breakpoint is cached and has a viewport-width fallback when matchMedia is unavailable',()=>{
  assert.ok(shell.includes("typeof window.matchMedia==='function'"));
  assert.ok(shell.includes("window.innerWidth<=1024"));
});
test('legacy viewport fallback keeps the sidebar accessible when switching to desktop width',()=>{
  assert.ok(shell.includes("sidebar.setAttribute('aria-hidden','false')"));
  assert.ok(shell.includes("sidebar.setAttribute('aria-hidden','true')"));
});
test('print layout removes navigation chrome and preserves the content area',()=>{
  assert.ok(css.includes('@media print{'));
  assert.ok(css.includes('.bc-sidebar,.bc-topbar,.bc-backdrop,.bc-skip-link{display:none!important}'));
  assert.ok(css.includes('.bc-content{max-width:none!important;width:100%!important}'));
});
test('printed workspace uses a simple block layout without screen padding',()=>{
  assert.ok(css.includes('.bc-shell{display:block!important;min-height:0!important}'));
  assert.ok(css.includes('.bc-workspace{padding:0!important;margin:0!important}'));
});
test('printed cards avoid splitting across pages',()=>{
  assert.ok(css.includes('break-inside:avoid'));
});
test('printed reports omit interactive controls and use a clean monochrome background',()=>{
  assert.ok(css.includes('.bc-content button,.bc-content .btn,.bi-actions{display:none!important}'));
  assert.ok(css.includes('body{background:#fff!important;color:#000!important}'));
});


test('sidebar section captions use a WCAG AA text color on white',()=>{
  assert.ok(css.includes('.bc-caption,.bc-nav-subcaption{color:#626a73}'));
});
test('alert count badge uses a darker red that preserves white-text contrast',()=>{
  assert.ok(css.includes('.bc-alert-count{background:#b42318}'));
});
