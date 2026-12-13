blic/analysis.html'),
    read('../public/proposals.html')
  ]);
  for (const [name, html] of [['analysis', analysis], ['proposals', proposals]]) {
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
      .map(match => match[1].trim())
      .filter(Boolean);
    assert.ok(scripts.length, name + ' should contain an inline script');
    for (const source of scripts) assert.doesNotThrow(() => new vm.Script(source), name + ' inline script must parse');
  }
});


test('Blogger-native settings inventory is restricted to the persisted active blog', async () => {
  const [script, html] = await Promise.all([
    read('../public/blogger-settings.js'),
    read('../public/blogger-settings.html')
  ]);
  assert.ok(script.includes("request('/api/integrations/corrections/blogs')"));
  assert.ok(script.includes('data.selectedBlogId'));
  assert.ok(script.includes('select.disabled=true'));
  assert.ok(!script.includes("request('/api/blogs')"), 'native settings must not load the full blog catalog');
  assert.ok(html.includes('Blog ativo'));
});


test('article proposals can be manually revised in-platform before individual approval', async () => {
  const proposals = await read('../public/proposals.html');
  assert.ok(proposals.includes('id="corrected" spellcheck="false"'));
  assert.ok(proposals.includes('id="saveEditedProposal"'));
  assert.ok(proposals.includes("fetch('/api/posts/' + encodeURIComponent(currentProposal.post_id) + '/proposals'"));
  assert.ok(proposals.includes('await openProposal(result.proposal.id)'));
  assert.ok(proposals.includes('currentProposal.status !== \'pending\''));
});

test('original Blogger panel offers one centralized sign-in and explains return to the native menu', async () => {
  const shell = await read('../public/blogger-shell.js');
  const css = await read('../public/blogger-shell.css');
  assert.ok(shell.includes('data-bc-blogger-login'));
  assert.ok(shell.includes('Entrar no Blogger'));
  assert.ok(shell.includes("window.open('https://www.blogger.com/','bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes')"));
  assert.ok(shell.includes('volte'));
  assert.ok(shell.includes('bloggerLoginStatus'));
  assert.ok(shell.includes('Permita pop-ups'));
  assert.ok(shell.includes("window.open(link.href,'bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes')"), 'all native sections must reuse the same Blogger tab');
  assert.match(css, /\.bc-blogger-login-button/);
  assert.match(css, /\.bc-blogger-login-help/);
});
