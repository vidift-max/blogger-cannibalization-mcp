# Arquitetura de armazenamento da imagem Hero

## Decisão técnica proposta

Usar Cloudflare R2 Standard como armazenamento de objetos persistente, acessado pelo backend do Blogger SEO Intelligence via API S3 compatível. Não gravar uploads no disco local do Render: o disco efêmero pode ser perdido em reinicializações/deploys. Não armazenar binários no Neon como caminho principal, para não consumir a quota do banco com mídia.

O upload deve permanecer desativado até que todas as variáveis e o domínio público HTTPS estejam configurados e verificados. Não usar URLs temporárias do navegador como URL final.

## Regras de custo — manter no Free

A camada R2 Standard possui franquia mensal publicada de 10 GB-mês, 1 milhão de operações Class A e 10 milhões Class B; a saída de dados (egress) é gratuita. A franquia não cobre a classe Infrequent Access. O uso acima da franquia pode gerar cobrança, portanto a aplicação deve falhar de forma fechada ao atingir seus próprios limites, sem ativar Infrequent Access nem recursos pagos.

Fontes oficiais:
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/r2/get-started/s3/
- https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- https://developers.cloudflare.com/r2/buckets/public-buckets/

## Domínio público

Usar domínio personalizado HTTPS de uma zona gerenciada na mesma conta Cloudflare do bucket. Não usar o endpoint r2.dev para imagens de produção: a própria Cloudflare o classifica para desenvolvimento e aplica rate limiting. O domínio customizado permite cache na borda.

O domínio final ainda precisa ser confirmado/configurado na conta Cloudflare antes de habilitar o upload. Não presumir que o domínio de um blog individual seja o domínio público do SaaS.

## Estado do código

O módulo `src/editorial-media-storage.js` já valida a configuração, rejeita domínios r2.dev, monta URLs de objetos e assina operações PUT com AWS Signature Version 4. Há testes sem chamadas de rede. Ele ainda não está conectado a uma rota HTTP, tabela de metadados, upload da interface ou renderizador; portanto, nenhum upload real está disponível.

## Fluxo seguro

1. Backend autentica usuário, verifica CSRF e confirma que blog_id pertence ao usuário.
2. Backend valida limites de conta e cria uma chave opaca em namespace por tenant/blog, sem nome de arquivo fornecido pelo usuário.
3. Backend gera URL PUT pré-assinada curta ou faz o upload server-side; o navegador nunca recebe R2 secret/access key.
4. Content-Type é incluído na assinatura e validado com a assinatura real do arquivo.
5. Após upload, backend verifica HEAD do objeto, tamanho, MIME e metadados; registra asset, owner, blog, dimensões, hash e chave.
6. URL pública só é devolvida depois da confirmação de armazenamento.
7. O renderizador associa a URL ao slot Hero e aplica ALT, width/height, srcset/sizes quando disponíveis, loading eager/fetchpriority apenas para Hero acima da dobra.
8. O rascunho fixa o asset e sua associação. Não há chamada ao Blogger nem publicação automática.

## Limites iniciais conservadores

- Apenas R2 Standard.
- Máximo de 5 MB por imagem.
- Formatos inicialmente aceitos: JPEG, PNG e WebP, após validação de assinatura e decodificação.
- Máximo de 8.000 px por dimensão e 40 megapixels.
- Namespace opaco separado por usuário e blog.
- Limite global da aplicação de 8 GB de objetos para preservar margem em relação à franquia de 10 GB.
- Limite por usuário e rate limit de upload no servidor; valores finais devem ser aplicados no banco e no backend, não somente na interface.
- Cache-Control immutable em objetos com chave imutável.
- Nunca listar o bucket publicamente; bloquear upload overwrite usando chaves aleatórias e condição de não sobrescrita.

## Variáveis de ambiente (segredos no Render, nunca no Git)

- EDITORIAL_MEDIA_R2_ACCOUNT_ID
- EDITORIAL_MEDIA_R2_BUCKET
- EDITORIAL_MEDIA_R2_ACCESS_KEY_ID
- EDITORIAL_MEDIA_R2_SECRET_ACCESS_KEY
- EDITORIAL_MEDIA_PUBLIC_BASE_URL

O backend deve reportar armazenamento indisponível e manter o botão de upload desativado se qualquer variável estiver ausente ou inválida. Nenhuma tentativa de upload deve ser feita com configuração parcial.

## Critério de ativação

Só habilitar depois de:
- bucket Standard criado e domínio customizado HTTPS ativo;
- credencial R2 com permissões mínimas de objeto no bucket específico;
- variáveis inseridas como secrets no Render;
- teste de upload/GET/HEAD e isolamento entre dois usuários;
- teste de limites e comportamento quando o armazenamento estiver indisponível;
- verificação do uso R2 e confirmação de que os limites da aplicação impedem consumo acima da franquia escolhida.

Nenhuma configuração Cloudflare/Render, criação de bucket, alteração de DNS ou cobrança é executada por esta especificação.
