(() => {
 const $=id=>document.getElementById(id);
 let blogId=null;
 const csrf=()=>{const item=document.cookie.split('; ').find(v=>v.startsWith('csrf='));return item?decodeURIComponent(item.slice(5)):''};
 async function api(url,options={}) {
  const headers={...(options.headers||{})};
  if(options.method&&options.method!=='GET')headers['x-csrf-token']=csrf();
  if(options.body)headers['content-type']='application/json';
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...options,headers});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.message||data.error||'Não foi possível concluir esta etapa.');
  return data;
 }
 function fill(profile){
  if(!profile)return;
  for(const key of ['language','niche','audience','purpose'])$(key).value=profile[key]||'';
 }
 function showEvidence(evidence){
  const root=$('evidence');root.replaceChildren();
  if(!evidence){root.textContent='Ainda não há evidências salvas.';return;}
  const summary=document.createElement('p');
  summary.textContent='Documentos examinados: '+(evidence.documents_examined||0)+'. Os títulos abaixo são amostras usadas para reconhecer o tema e o idioma.';
  root.append(summary);
  const list=document.createElement('ul');
  (evidence.titles_sampled||[]).slice(0,30).forEach(title=>{const li=document.createElement('li');li.textContent=title;list.append(li)});
  root.append(list);
 }
 function showScan(scan){
  $('scanMetrics').replaceChildren();
  if(!scan)return;
  for(const [label,value] of [['Estado',scan.status||'—'],['Documentos',scan.documents??0],['Confiança',Math.round((scan.confidence||0)*100)+'%']]){
   const item=document.createElement('span');item.className='metric';item.textContent=label+': '+value;$('scanMetrics').append(item);
  }
 }
 async function load(){
  $('status').textContent='Consultando o Blogger ativo…';
  try{
   const active=await api('/api/integrations/corrections/blogs');
   const blog=(active.blogs||[]).find(item=>String(item.id)===String(active.selectedBlogId||''));
   if(!blog)throw new Error('Selecione um único Blogger na Visão geral antes de criar o perfil.');
   blogId=String(blog.id);$('blogName').textContent=blog.name;$('blogUrl').textContent=blog.url||'';
   const data=await api('/api/blogs/'+encodeURIComponent(blogId)+'/profile');
   if(data.profile)fill(data.profile);
   showEvidence(data.evidence);showScan(data.scan);
   $('status').textContent=data.profile?'Perfil salvo carregado. '+(data.needsConfirmation?'Revise e confirme os campos.':'Os campos confirmados estão protegidos contra substituição por novas inferências.'):'Nenhum perfil foi criado ainda. Execute a leitura do catálogo.';
  }catch(error){$('status').textContent=error.message;blogId=null;}
 }
 $('scan').addEventListener('click',async()=>{
  if(!blogId)return;
  const button=$('scan');button.disabled=true;$('status').textContent='Lendo artigos e páginas do Blogger ativo. Catálogos grandes podem levar alguns instantes…';
  try{
   const data=await api('/api/blogs/'+encodeURIComponent(blogId)+'/profile/scan',{method:'POST',body:'{}'});
   fill(data.profile);showEvidence(data.evidence);showScan(data.scan);
   $('status').textContent=data.message||'Leitura concluída. Confirme os campos para consolidar o perfil.';
  }catch(error){$('status').textContent=error.message;}finally{button.disabled=false;}
 });
 $('save').addEventListener('click',async()=>{
  if(!blogId)return;
  const profile={};for(const key of ['language','niche','audience','purpose'])profile[key]=$(key).value.trim();
  const button=$('save');button.disabled=true;$('saveStatus').textContent='Salvando perfil confirmado…';
  try{const data=await api('/api/blogs/'+encodeURIComponent(blogId)+'/profile',{method:'PUT',body:JSON.stringify({profile})});fill(data.profile);$('saveStatus').textContent=data.message||'Perfil confirmado.';}
  catch(error){$('saveStatus').textContent=error.message;}finally{button.disabled=false;}
 });
 $('reload').addEventListener('click',load);
 load();
})();