# Instalação segura — Câmera do Layout

## Distribuição

A Câmera do Layout será distribuída gratuitamente pela plataforma Blogger SEO Inteligência, sem publicação na Google Play nesta etapa. O instalador só deve ser disponibilizado depois que o pacote Android real for gerado, assinado com a chave de lançamento do projeto e verificado.

**Estado atual:** esta branch ainda não contém um APK Android de lançamento verificado. O protocolo de deep link Android está configurado, mas a captura nativa Android/MediaProjection e o pacote instalável ainda não foram concluídos. Portanto, não instale APKs de testes encontrados em outros locais.

## Navegador Android escolhido para os testes\n\nOs dois navegadores-alvo são Google Chrome no celular Android e Google Chrome no Android TV X Plus. O Chrome Android não instala a extensão Chromium Manifest V3 deste repositório. Não tente carregar a pasta `extension/` no Chrome Android nem use navegadores modificados como substituto de um teste oficial.\n\nO plano Android é: abrir o Blogger no Chrome; iniciar a sessão autorizada na plataforma; abrir o Companion por deep link; conceder a permissão MediaProjection no diálogo oficial do Android; capturar a tela do Chrome pelo Companion; e retornar à sessão. A leitura estrutural do DOM via extensão não estará disponível no Chrome Android até existir uma ponte Android específica, revisada e testada.\n\nNo X Plus, também será necessário testar foco por controle remoto, orientação da tela, resolução/escala e disponibilidade do diálogo de captura do fabricante. Compatibilidade Android genérica não garante suporte de cada firmware de TV.\n\n## Orientação que será exibida ao usuário

1. Baixe o instalador somente pelo botão oficial da plataforma.
2. Confira o nome do aplicativo: “Blogger SEO Inteligência — Câmera do Layout”.
3. Se o Android avisar que o arquivo veio de fora da Google Play, permita a instalação somente para o navegador usado no download, caso a origem e o arquivo tenham sido conferidos.
4. Não desative o Play Protect nem a proteção geral do Android.
5. Se o nome, a origem ou a assinatura não corresponderem ao esperado, cancele a instalação.
6. Depois da instalação, retorne à plataforma e abra a câmera pela sessão de Layout preparada.

## Assinatura e avisos do sistema

O APK de lançamento deverá ser assinado com uma chave de publicação própria, protegida e mantida fora do repositório. A mesma chave deverá ser usada nas atualizações para que o Android reconheça a continuidade do aplicativo.

A assinatura permite verificar integridade e continuidade; por si só, não transforma um APK distribuído fora da Google Play em aplicativo reconhecido previamente pelo Android e não remove o aviso de instalação externa. Não se deve orientar o usuário a ignorar alertas do Play Protect.

## Privacidade e permissões

O aplicativo deve solicitar apenas as permissões necessárias para a captura de tela e para a sessão iniciada pelo usuário. A autorização de captura deve ser concedida pelo diálogo oficial do Android (MediaProjection). Não solicitar acesso a contatos, SMS, chamadas, localização ou arquivos sem relação com a tarefa.

## Critérios antes de publicar o instalador

- [ ] Implementar o adaptador Android nativo de captura MediaProjection.
- [ ] Gerar o pacote APK/AAB de lançamento com identidade e assinatura estáveis.
- [ ] Guardar a chave de assinatura fora do GitHub e do pacote distribuído.
- [ ] Verificar a assinatura e o hash do arquivo publicado.
- [ ] Testar instalação limpa, atualização assinada e desinstalação no Android real.
- [ ] Testar consentimento de captura, encerramento e retorno à plataforma.
- [ ] Só então habilitar o botão de download na plataforma.
