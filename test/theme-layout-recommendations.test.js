import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyLayoutSection,
  sectionCanAcceptGadget,
  findCompatibleGadgetSection,
  gadgetPlanForCategory
} from '../public/theme-audit.js';

test('classifies Blogger Layout sections from their IDs, names and classes', () => {
  assert.equal(classifyLayoutSection({id:'header',name:'Header',className:'top'}), 'header');
  assert.equal(classifyLayoutSection({id:'main-wrapper',name:'Main content',className:'blog'}), 'main');
  assert.equal(classifyLayoutSection({id:'sidebar-right',name:'Right sidebar',className:'sidebar'}), 'sidebar');
  assert.equal(classifyLayoutSection({id:'footer-1',name:'Footer',className:'bottom'}), 'footer');
  assert.equal(classifyLayoutSection({id:'custom-area',name:'Extra zone',className:''}), 'other');
});

test('only recommends Gadget placement in sections that explicitly allow additions and have apparent capacity', () => {
  assert.equal(sectionCanAcceptGadget({showAddElement:'yes',maxWidgets:'3',widgets:[{},{}]}), true);
  assert.equal(sectionCanAcceptGadget({showAddElement:'yes',maxWidgets:'2',widgets:[{},{}]}), false);
  assert.equal(sectionCanAcceptGadget({showAddElement:'no',maxWidgets:'5',widgets:[]}), false);
  assert.equal(sectionCanAcceptGadget({showAddElement:'padrão do tema',maxWidgets:'5',widgets:[]}), false);
});

test('provides category-specific Gadget plans without installing or moving anything', () => {
  assert.ok(gadgetPlanForCategory('Finanças').some(item => item[1] === 'PopularPosts'));
  assert.ok(gadgetPlanForCategory('Games').some(item => item[1] === 'FeaturedPost'));
  assert.ok(gadgetPlanForCategory('Viagens').some(item => item[1] === 'Label'));
  assert.ok(gadgetPlanForCategory('Marketing').some(item => item[1] === 'HTML'));
  assert.ok(gadgetPlanForCategory('Saúde e bem-estar').some(item => item[1] === 'PopularPosts'));
  assert.ok(gadgetPlanForCategory('Educação').some(item => item[1] === 'FeaturedPost'));
  assert.ok(gadgetPlanForCategory('Tecnologia').some(item => item[1] === 'HTML'));
  assert.ok(gadgetPlanForCategory('Outro').some(item => item[1] === 'BlogSearch'));
});

test('never falls back to an incompatible section when the preferred Gadget area is unavailable', () => {
  const sections = [
    {id:'header',name:'Header',className:'',showAddElement:'yes',maxWidgets:'5',widgets:[]},
    {id:'footer',name:'Footer',className:'',showAddElement:'yes',maxWidgets:'5',widgets:[]}
  ];
  assert.equal(findCompatibleGadgetSection(sections, 'sidebar'), null);
  assert.equal(findCompatibleGadgetSection(sections, 'header')?.id, 'header');
  assert.equal(findCompatibleGadgetSection(sections, 'footer')?.id, 'footer');
});
