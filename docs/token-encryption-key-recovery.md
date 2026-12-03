# Preservação e recuperação de TOKEN_ENCRYPTION_KEY

## Por que esta chave é crítica

O aplicativo usa AES-256-GCM para criptografar os tokens OAuth do Blogger armazenados na tabela `oauth_tokens`. A variável `TOKEN_ENCRYPTION_KEY` precisa conter exatamente 64 caracteres hexadecimais (32 bytes).

O ZIP lógico contém os tokens criptografados, mas **não contém a chave**. Sem a mesma chave usada na criptografia original, os tokens arquivados não podem ser descriptografados. Criar uma chave nova não recupera os tokens antigos.

## Antes de qualquer alteração

1. Não altere, regenere, remova ou substitua `TOKEN_ENCRYPTION_KEY` no serviço que contém os dados atuais.
2. Não faça deploy apenas para testar a chave.
3. Abra o painel do provedor de hospedagem e confirme que a variável existe no serviço correto.
4. Confirme visualmente que o valor tem 64 caracteres hexadecimais. Não copie o valor para este repositório, issue, PR, log, e-mail ou conversa.
5. Guarde uma cópia exata em um gerenciador de senhas confiável, como uma nota segura protegida por autenticação forte. Se possível, mantenha uma segunda cópia criptografada e offline, em local físico seguro.
6. Registre apenas metadados não secretos: nome da variável, serviço/projeto ao qual pertence, data da conferência e local seguro onde a cópia foi guardada. Nunca registre o valor.

## Recuperação de tokens em ambiente isolado

1. Crie um serviço/banco descartável e separado da produção.
2. Configure nesse ambiente a mesma `TOKEN_ENCRYPTION_KEY` preservada, sem mostrá-la em logs ou comandos.
3. Valide primeiro o ZIP e execute o dry-run padrão.
4. Só depois de revisar o destino isolado, execute a restauração de teste com as confirmações exigidas pelo script.
5. Confirme que a descriptografia dos tokens foi aceita. Isso valida a compatibilidade criptográfica, mas não prova que os tokens Google ainda estejam válidos ou que a autorização Blogger possa ser renovada.
6. Não copie a chave para o ZIP, para o banco, para o GitHub ou para relatórios.

## Se a chave atual estiver perdida

- Não gere uma chave substituta esperando recuperar os tokens antigos.
- Preserve o ZIP original e interrompa qualquer rotação de segredo.
- Os dados PostgreSQL que não dependem de descriptografia ainda podem ser recuperáveis em ambiente isolado, mas os tokens OAuth antigos permanecerão ilegíveis sem a chave correspondente.
- Será necessário reconectar a conta Google Blogger e emitir novos tokens por um fluxo de autorização apropriado. Isso é uma operação separada e não deve ser simulada como recuperação dos tokens antigos.

## Limites

Este procedimento documenta a preservação do segredo; ele não copia, lê, valida ou altera o valor da variável no provedor. Não é um procedimento de rotação. Uma rotação futura exige um plano separado para descriptografar e recriptografar todos os tokens de forma controlada, com backup e teste isolado.
