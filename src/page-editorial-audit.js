function plainText(value) {
 return String(value||'').replace(/<script\\b[\\s\\S]*?<\\/script>/gi,' ')
  .replace(/<style\\b[\\s\\S]*?<\\/style>/gi,' ').replace(/<[^>]*>/g,' ')
  .replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&[a-z]+;/gi,' ')
  .replace(/\\s+/g,' ').trim();
}
const words=value=>(plainText(value).match(/[\\p{L}\\p{N}]+/gu)||[]).length;
function roleFor(item){
 const key=(String(item.title||'')+' '+String(item.url||'')).toLowerCase();
 if(/privacy|privacidade|prote[cç][aã]o de dados/.test(key))return 'privacy';
 if(/terms|termos|conditions|condi[cç][oõ]es/.test(key))return 'terms';
 if(/disclaimer|disclosure|aviso legal|divulga[cç][aã]o/.test(key))return 'disclaimer';
 if(/about|sobre|quem somos/.test(key))return 'about';
 if(/contact|contato|contacto/.test(key))return 'contact';
 if(/faq|frequently asked|perguntas frequentes/.test(key))return 'faq';
 if(/sitemap|mapa do site/.test(key))return 'sitemap';
 return 'general';
}
const ROLE_LABELS={privacy:'Política de privacidade',terms:'Termos e condições',disclaimer:'Aviso e transparência',about:'Página institucional',contact:'Página de contato',faq:'Perguntas frequentes',sitemap:'Mapa do site',general:'Página informativa'};
export function analyzePageEditorialQuality(items=[], profile={}){
 const profileContext={language:profile.language||'undetermined',niche:profile.niche||'undetermined',audience:profile.audience||'a confirmar',purpose:profile.purpose||'a confirmar',confirmedFields:Array.isArray(profile.confirmed_fields)?profile.confirmed_fields:[]};
 const pages=Array.isArray(items)?items:[];
 const results=[];
 const titleMap=new Map();
 for(const page of pages){const title=String(page.title||'').trim().toLowerCase();if(title)titleMap.set(title,[...(titleMap.get(title)||[]),page]);}
 for(const page of pages){
  const title=String(page.title||'').trim(),html=String(page.content_html||''),text=String(page.content_text||plainText(html)),normalized=plainText(text),role=roleFor(page),count=words(text),issues=[];
  const add=(code,priority,diagnosis,recommendation,evidence=[])=>issues.push({code,priority,diagnosis,recommendation,evidence});
  if(!title)add('page_title_missing','ALTA','Página sem título identificável','Defina um título claro que informe a função da página sem transformar uma página institucional em artigo de blog.');
  if(!normalized)add('page_content_empty','ALTA','Página sem conteúdo textual detectável','Confirme se o conteúdo foi sincronizado corretamente e se a página realmente deve conter informações para o visitante.');
  if(title && (titleMap.get(title)||[]).length>1)add('page_duplicate_title','MÉDIA','Outra página possui o mesmo título','Compare a função, o conteúdo e o destino das páginas. Diferencie apenas quando houver funções distintas; não exclua nem redirecione automaticamente.');
  if(role==='privacy'){
   if(count<120)add('privacy_page_depth_review','MÉDIA','Política de privacidade possivelmente incompleta','Revise se a página explica quais dados são coletados, finalidade, cookies, serviços de terceiros, retenção e formas de contato. Não invente práticas que o site não utiliza.');
   if(!/cookie|dados pessoais|personal data|information|informações|third.party|terceiros/i.test(normalized))add('privacy_topics_missing','ALTA','Tópicos essenciais de privacidade não foram identificados','Confira manualmente os dados coletados, cookies, ferramentas de terceiros e direitos dos visitantes. A ausência de palavras-chave não prova ausência de informação.');
  }else if(role==='terms'){
   if(count<120)add('terms_page_depth_review','MÉDIA','Termos podem precisar de maior detalhamento','Revise escopo do serviço, responsabilidades, propriedade intelectual, limitações, atualizações e contato, conforme a operação real do site.');
   if(!/responsibilit|liabilit|responsabilidade|limita[cç][aã]o|terms|termos/i.test(normalized))add('terms_scope_review','MÉDIA','Escopo e responsabilidades não ficaram claros na leitura automática','Confira se as regras de uso e responsabilidades estão descritas de forma coerente com o serviço.');
  }else if(role==='disclaimer'){
   if(!/affiliate|commission|comiss[aã]o|publicidade|sponsored|patrocinad|financial advice|aconselhamento/i.test(normalized))add('disclaimer_transparency_review','MÉDIA','Transparência comercial ou editorial não identificada','Se houver afiliados, publicidade, patrocínio ou conteúdo financeiro, explique de forma verdadeira a relação e os limites aplicáveis.');
  }else if(role==='contact'){
   if(!/(mailto:|<form\\b|@|\\+?\\d[\\d ()-]{7,})/i.test(html+' '+normalized))add('contact_method_missing','ALTA','Não foi identificado um meio de contato','Inclua um canal de contato que realmente funcione, como formulário ou endereço de e-mail público. Não invente dados de contato.');
  }else if(role==='about'){
   if(count<100)add('about_page_depth_review','MÉDIA','Página Sobre com pouca informação identificável','Explique quem mantém o site, sua finalidade, os temas abordados e como o conteúdo é produzido, sem inventar credenciais.');
   if(!/about|sobre|mission|miss[aã]o|purpose|prop[oó]sito|team|equipe/i.test(normalized))add('about_identity_review','BAIXA','Identidade e propósito não ficaram claros','Revise se a página apresenta a identidade editorial e o propósito do blog de forma transparente.');
  }else if(role==='faq'){
   const questions=(normalized.match(/\\?/g)||[]).length;
   if(questions<2)add('faq_question_structure','MÉDIA','Poucas perguntas foram identificadas','Organize dúvidas reais dos leitores como perguntas e respostas. Não crie perguntas artificiais apenas para aumentar o volume.');
  }else if(role==='sitemap'){
   const links=(html.match(/<a\\b[^>]*href\\s*=/gi)||[]).length;
   if(links<5)add('sitemap_link_coverage','MÉDIA','Mapa do site com poucos links detectáveis','Verifique se os links principais estão presentes e organizados por assunto. Considere também o sitemap XML do Blogger/Google.');
  }else{
   if(count<150)add('general_page_depth_review','MÉDIA','Página informativa com conteúdo limitado','Verifique se a página cumpre sua finalidade e responde às dúvidas do visitante; páginas de navegação podem legitimamente ser curtas.');
   if(!/<h1\\b/i.test(html))add('page_heading_structure','BAIXA','Não foi identificado um H1 no conteúdo da página','Verifique se o tema fornece o título principal antes de adicionar outro H1.');
  }
  const missingAlt=(html.match(/<img\\b(?![^>]*\\balt\\s*=)[^>]*>/gi)||[]);
  if(missingAlt.length)add('page_images_missing_alt','MÉDIA',missingAlt.length+' imagem(ns) sem atributo alt','Revise a finalidade de cada imagem e escreva texto alternativo somente quando ela transmitir informação. Alt vazio pode ser adequado para imagens decorativas.',missingAlt.slice(0,4).map(snippet=>({detail:'Imagem sem atributo alt',snippet:snippet.slice(0,450)})));
  results.push({id:page.id,contentType:'page',role,roleLabel:ROLE_LABELS[role],title,url:page.url||'',wordCount:count,issueCount:issues.length,profileContext,issues});
 }
 return {checked:results.length,articles:0,pages:results.length,issueCount:results.reduce((sum,item)=>sum+item.issueCount,0),profileContext,results,analysisType:'page_role_aware'};
}
