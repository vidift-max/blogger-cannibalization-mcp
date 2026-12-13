(() => {
 const $=id=>document.getElementById(id);
 $('prepare').addEventListener('click',()=>{
  const domain=$('domain').value.trim().replace(/^https?:\\/\\//i,'').replace(/\\/$/,'');
  const ownership=$('ownership').value.trim();
  if(!domain){$('domainStatus').textContent='Informe o domínio para continuar.';return;}
  if(!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$/i.test(domain)){
   $('domainStatus').textContent='Confira o endereço. Digite somente o domínio, sem caminho ou protocolo.';return;
  }
  $('domainStatus').textContent=(ownership||'Situação não informada')+'. Para conectar '+domain+', use o endereço com www no campo Domínio personalizado do Blogger e copie os CNAMEs exclusivos que o Blogger apresentar. Nenhum registro foi alterado.';
 });
})();