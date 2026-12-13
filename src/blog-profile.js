const LANGUAGE_MARKERS = {
  en: ['the','and','with','for','from','this','that','your','how','what','when','where','guide','best','about'],
  pt: ['de','que','para','com','uma','um','como','sobre','mais','seu','sua','dos','das','não','por'],
  es: ['de','que','para','con','una','uno','como','sobre','más','su','sus','los','las','por','guía'],
  fr: ['de','le','la','les','des','pour','avec','une','un','comment','guide','votre','dans'],
  de: ['der','die','das','und','mit','für','wie','eine','ein','von','den','auf','ist']
};
const NICHE_MARKERS = {
  personal_finance: ['finance','financial','money','credit','debt','loan','mortgage','budget','invest','bank','credit score','finanças','dinheiro','crédito','dívida','empréstimo','orçamento','banco','finanzas','dinero','crédito','deuda'],
  travel: ['travel','trip','destination','hotel','flight','tourism','vacation','itinerary','viagem','viajar','destino','hotel','voo','turismo','férias','roteiro','viaje','viajar','destino','vacaciones'],
  gaming: ['game','gaming','gamer','console','playstation','xbox','nintendo','steam','jogo','jogos','videogame','games','videojuego'],
  technology: ['software','technology','tech','app','android','iphone','computer','ai','artificial intelligence','tecnologia','aplicativo','computador','inteligência artificial'],
  health_wellness: ['fitness','wellness','nutrition','exercise','sleep','health','saúde','bem-estar','nutrição','exercício','sono','salud','nutrición'],
  food: ['recipe','recipes','cooking','food','ingredient','receita','receitas','cozinha','comida','ingrediente','receta','cocina'],
  education: ['learn','learning','course','tutorial','lesson','study','aprender','curso','tutorial','aula','estudar','aprender','curso'],
  business: ['business','marketing','entrepreneur','small business','sales','negócio','marketing','empreendedor','vendas','empresa','negocio','ventas'],
  news: ['news','breaking','latest','update','report','notícias','noticia','últimas','atualização','informe']
};
const AUDIENCE_MARKERS = [
  {value:'iniciantes e pessoas que buscam orientação prática',terms:['beginner','beginners','for beginners','iniciante','iniciantes','principiante']},
  {value:'viajantes e pessoas planejando viagens',terms:['traveler','travellers','travelers','viajante','viajantes','turista','tourist']},
  {value:'consumidores comparando opções e serviços',terms:['compare','comparison','review','reviews','comparar','comparação','avaliação']},
  {value:'estudantes e pessoas em aprendizagem',terms:['student','students','estudante','estudantes','learners','alunos']},
  {value:'jogadores e comunidade gamer',terms:['gamers','players','jogadores','gaming community']}
];
const PURPOSE_MARKERS = [
  {value:'educar e explicar conceitos',terms:['what is','how to','guide','explained','o que é','como funciona','guia','explicado']},
  {value:'comparar opções e apoiar decisões',terms:['best','top','versus','vs','compare','review','melhor','comparativo','comparar','avaliação']},
  {value:'informar sobre acontecimentos e atualizações',terms:['news','latest','breaking','update','notícias','últimas','atualização']},
  {value:'oferecer instruções e tutoriais práticos',terms:['tutorial','step by step','how to','passo a passo','tutorial','como fazer']}
];
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const count = (text, terms) => terms.reduce((sum, term) => sum + (text.split(normalize(term)).length - 1), 0);

export function inferBlogProfile(documents = [], metadata = {}) {
  const docs = Array.isArray(documents) ? documents : [];
  const corpus = normalize([
    metadata.name, metadata.description, metadata.url,
    ...docs.flatMap(doc => [doc.title, doc.labels, doc.content_text || doc.content_html])
  ].join(' ')).slice(0, 1200000);
  const languageScores = Object.fromEntries(Object.entries(LANGUAGE_MARKERS).map(([lang, terms]) => [lang, count(' '+corpus+' ', terms.map(term=>' '+term+' '))]));
  const rankedLanguages = Object.entries(languageScores).sort((a,b)=>b[1]-a[1]);
  const totalLanguageHits = rankedLanguages.reduce((sum, [,score])=>sum+score,0);
  const languageGap = (rankedLanguages[0]?.[1] || 0) - (rankedLanguages[1]?.[1] || 0);
  const localeLanguage = String(metadata.locale?.language || metadata.language || '').toLowerCase().slice(0,2);
  const supportedLocale = Object.hasOwn(LANGUAGE_MARKERS, localeLanguage) ? localeLanguage : null;
  const language = supportedLocale || (totalLanguageHits >= 8 && languageGap >= 2 ? rankedLanguages[0][0] : 'undetermined');
  const languageConfidence = supportedLocale ? 0.99 : totalLanguageHits ? Math.min(0.98, (rankedLanguages[0][1] / totalLanguageHits) * Math.min(1,totalLanguageHits/20)) : 0;

  const nicheScores = Object.fromEntries(Object.entries(NICHE_MARKERS).map(([niche,terms])=>[niche,count(corpus,terms.map(normalize))]));
  const rankedNiches = Object.entries(nicheScores).sort((a,b)=>b[1]-a[1]);
  const niche = rankedNiches[0]?.[1] >= 4 ? rankedNiches[0][0] : 'undetermined';
  const nicheConfidence = niche === 'undetermined' ? 0 : Math.min(0.95, rankedNiches[0][1] / Math.max(6, rankedNiches[0][1] + (rankedNiches[1]?.[1] || 0)));

  const audienceScores = AUDIENCE_MARKERS.map(item=>({value:item.value,score:count(corpus,item.terms.map(normalize))})).sort((a,b)=>b.score-a.score);
  const audience = audienceScores[0]?.score>=2 && audienceScores[0].score>(audienceScores[1]?.score||0) ? audienceScores[0].value : 'a confirmar pelo proprietário do blog';
  const purpose = PURPOSE_MARKERS.find(item=>count(corpus,item.terms.map(normalize))>=2)?.value || 'a confirmar pelo proprietário do blog';
  const evidence = {
    documents_examined: docs.length,
    titles_sampled: docs.slice(0,80).map(doc=>String(doc.title||'').slice(0,140)),
    language_scores: languageScores,
    niche_scores: nicheScores,
    audience_signal: audience,
    audience_scores: Object.fromEntries(audienceScores.map(item=>[item.value,item.score])),
    purpose_signal: purpose,
    metadata_used: {name:metadata.name||'',url:metadata.url||'',description:metadata.description||'',locale:metadata.locale||null}
  };
  const confidence = Number((languageConfidence*0.45+nicheConfidence*0.55).toFixed(4));
  return {
    language, niche, audience, purpose, confidence,
    evidence,
    status: docs.length ? 'inferred_needs_confirmation' : 'insufficient_catalog',
    documents_examined: docs.length
  };
}
