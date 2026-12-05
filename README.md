# Blogger Cannibalization AI — v2.0 alpha.2

Esta é uma reconstrução alpha corrigida, não a versão original que a ferramenta Kimi informou ter criado. Ainda não é um produto pronto para clientes.

## Recursos presentes

- Login Google OAuth com escopo Blogger.
- Armazenamento criptografado de tokens (AES-256-GCM).
- Sessões por usuário, hash de sessão e token CSRF.
- Banco PostgreSQL com dados vinculados ao usuário.
- Listagem e sincronização paginada de blogs, artigos e páginas.
- Análise heurística de similaridade textual.
- Interface de trabalho inspirada na navegação do Blogger, com áreas de Painel, Artigos, Páginas, Tema e Configurações.
- Editor de HTML para artigos e páginas, com prévia em iframe sandbox.
- Criação de propostas sem publicação automática, preservando o HTML anterior como backup.
- Revisão comparativa de propostas e ações separadas de aprovar/publicar, rejeitar e restaurar.
- Verificação da versão do conteúdo no Blogger antes de aprovar; restauração bloqueada quando a versão publicada mudou ou não pode ser confirmada.
- Inventário de blogs, consulta de perfil, paginação, estados de sincronização e registros básicos de auditoria.
- Demonstração estática isolada com dados fictícios.

## Instalação local

1. Requer Node.js 20+ e PostgreSQL.
2. Copie `.env.example` para `.env`.
3. Gere `TOKEN_ENCRYPTION_KEY` com 32 bytes aleatórios em hexadecimal (64 caracteres).
4. Configure credenciais OAuth no Google Cloud e a URI exata de callback.
5. Execute `npm install`, `npm test`, `npm run check` e `npm start`.

## Callback OAuth

`https://SEU-DOMINIO/api/oauth/google/callback`

## Limitações conhecidas — não usar com clientes reais ainda

- A aprovação/restauração não é uma transação distribuída com o Blogger. Se ocorrer uma falha de rede após uma escrita remota, o estado pode exigir reconciliação manual.
- A comparação de data/versão fornecida pela API Blogger é uma proteção contra alterações concorrentes, mas não substitui um mecanismo de versionamento transacional.
- O limite de requisições é em memória e por instância; substituir por Redis ou gateway antes de escalar.
- O algoritmo de similaridade é heurístico e não comprova canibalização. Integrar Search Console e análise de intenção de busca antes de decisões editoriais.
- A integração visual com tema, gadgets e layout é limitada pelo que a API oficial do Blogger expõe; itens não acessíveis devem permanecer como verificação manual, sem simular controle automático.
- A interface atual não deve ser confundida com um PWA ou APK Android: a experiência instalável ainda precisa ser projetada e validada separadamente.
- Falta revisão de segurança independente, testes de integração com Blogger real, testes multi-tenant completos, monitoramento, política de privacidade, termos, LGPD e cobrança.

## Segurança e publicação

Nunca publique alterações automaticamente. A criação e a prévia de uma proposta não alteram o Blogger. A publicação ou restauração só pode ocorrer por ação explícita do usuário autenticado, com proteção CSRF e verificações de versão.

Nunca coloque `.env`, tokens, client secret ou chave de criptografia no GitHub.

## Demonstração visual isolada

O arquivo `public/demo.html` é uma prévia estática e independente da interface. Ele usa somente dados fictícios no próprio HTML, não autentica contas, não consulta a API do Blogger, não envia dados e mantém as ações de backup/publicação desativadas. Pode ser aberto localmente em um navegador compatível.

O endereço do arquivo no GitHub exibe o código-fonte, não a página renderizada. Foi preparado um workflow manual para publicar **somente** essa página no GitHub Pages, sem backend ou dados reais. A primeira publicação ainda depende de integrar a alteração à branch padrão, habilitar GitHub Actions em Settings → Pages e executar o workflow manualmente. Consulte [o guia de publicação](docs/demo-pages-deployment.md). Até a conclusão dessas etapas, ainda não existe URL pública confirmada.
