# Guia técnico

Detalhes de configuração e operação da API. O passo a passo para rodar o projeto está no [README](../README.md); o contrato dos endpoints, em [`API.md`](API.md).

## Sumário
1. [Variáveis de ambiente](#1-variáveis-de-ambiente)
2. [Banco de dados e migrations](#2-banco-de-dados-e-migrations)
3. [Dados de teste (seeds)](#3-dados-de-teste-seeds)
4. [Servidor](#4-servidor)
5. [Testes automatizados](#5-testes-automatizados)
6. [CORS](#6-cors)
7. [Importação de catálogo (planilhas .xlsx e CSV)](#7-importação-de-catálogo-planilhas-xlsx-e-csv)
8. [Jobs agendados](#8-jobs-agendados)
9. [Saúde](#9-saúde)
10. [Primeiro acesso em produção](#10-primeiro-acesso-em-produção)
11. [Serviços externos (CEP e CNPJ)](#11-serviços-externos-cep-e-cnpj)
12. [Riscos aceitos](#12-riscos-aceitos)
13. [Regras de negócio](#13-regras-de-negócio)
14. [Fotos enviadas (uploads)](#14-fotos-enviadas-uploads)
15. [Cópia de imagem a partir de um link](#15-cópia-de-imagem-a-partir-de-um-link)
16. [Envio em massa de fotos por ZIP](#16-envio-em-massa-de-fotos-por-zip)
17. [Dados pessoais e privacidade (LGPD)](#17-dados-pessoais-e-privacidade-lgpd)
18. [Redefinição de senha](#18-redefinição-de-senha)
19. [Avisos ao cliente: notificações e WhatsApp](#19-avisos-ao-cliente-notificações-e-whatsapp)
20. [Decisões do projeto](#20-decisões-do-projeto)
21. [Importação completa (planilha + fotos, em etapas)](#21-importação-completa-planilha--fotos-em-etapas)
22. [Mapas do ERP (categorias, fabricantes e abreviações)](#22-mapas-do-erp-categorias-fabricantes-e-abreviações)

---

## 1. Variáveis de ambiente

Copie o `.env.example` para `.env`. A API **valida as variáveis ao iniciar** e não sobe se algo estiver errado (por exemplo, `JWT_SECRET` com menos de 32 caracteres ou ainda com o valor de exemplo).

### Obrigatórias
| Variável | Regra |
|---|---|
| `JWT_SECRET` | Sempre. Pelo menos 32 caracteres, diferente do valor de exemplo e de cada ambiente. |
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Obrigatórias em produção. Em desenvolvimento, o padrão é `localhost`, `root`, senha vazia e `mantiqueira_db`. |

Para gerar um `JWT_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

### Opcionais
| Variável | Padrão | Para que serve |
|---|---|---|
| `NODE_ENV` | `development` | `production` na nuvem; `test` é definido pelos testes |
| `PORT` | `3000` | Porta da API (1 a 65535) |
| `DB_PORT` | `3306` | Porta do MySQL |
| `DB_NAME_TEST` | `mantiqueira_test` | Banco do `npm test` (precisa terminar com `_test`) |
| `DB_POOL_MAX` | `10` | Conexões simultâneas no pool (1 a 100) |
| `JWT_EXPIRES_IN` | `8h` | Duração do token: número + `s`, `m`, `h` ou `d` (ex.: `30m`, `1d`) |
| `LIMITE_GLOBAL` | `600` | Requisições por minuto por IP em `/api/v1` |
| `LOGIN_LIMITE` | `10` | Tentativas de login com falha a cada 15 min, por **par IP + CNPJ/e-mail** (clientes diferentes atrás do mesmo IP não se bloqueiam) |
| `LOGIN_LIMITE_IP` | `100` | Trava larga: falhas de login a cada 15 min do mesmo IP, somando todos os identificadores |
| `LOGIN_LIMITE_IDENTIFICADOR` | `10` | Tentativas de login com falha a cada 15 min para o mesmo CNPJ ou e-mail, de qualquer IP (login certo zera; veja [Riscos aceitos](#login-travado-por-terceiros)) |
| `WHATSAPP_PROVIDER` | `nenhum` | Provedor de envio automático de WhatsApp. Hoje só `nenhum` (o envio é semiautomático, pela equipe); outro valor impede a API de subir ([avisos ao cliente](#19-avisos-ao-cliente-notificações-e-whatsapp)) |
| `CADASTRO_LIMITE` | `10` | Cadastros por hora, por IP |
| `CORS_ORIGINS` | — | Origens do front liberadas além das padrão ([CORS](#6-cors)) |
| `TRUST_PROXY` | — | `1` quando a API fica atrás de proxy (ex.: Nginx na EC2), para os limites verem o IP real (sem isso, todos os visitantes contam como um IP só) |
| `JOBS_ATIVOS` | `true` (exceto nos testes) | `false` desliga os [jobs agendados](#8-jobs-agendados) |
| `JOB_CATALOGO_CRON`, `JOB_CARGA_COMPLETA_CRON`, `JOB_ESTOQUE_CRON` | `0 * * * *`, `0 0 * * *`, `*/30 * * * *` | Horários dos jobs (cron de 5 campos); validados ao iniciar |
| `IMPORTACAO_DIR` | `./importacao` | Pasta com `entrada/`, `processados/` e `rejeitados/` usada pelos jobs |
| `MAPA_CATEGORIAS` | `./seeds/mapa_categorias.csv` | CSV da **carga inicial** do mapa de categorias do ERP, lido só por `npm run preparar` / `npm run mapas:carregar` (depois o mapa fica no banco; ver [seção 22](#22-mapas-do-erp-categorias-fabricantes-e-abreviações)) |
| `UPLOADS_DIR` | `./publico/uploads` | Pasta das fotos enviadas; em produção, fora do projeto ([uploads](#14-fotos-enviadas-uploads)) |
| `BACKUP_DIR` | `../backups-fotos` | Pasta dos ZIPs gerados por `npm run backup:fotos` |
| `BACKUP_FOTOS_MANTER` | `7` | Quantas cópias de fotos manter (1 a 365) |
| `REDEFINICAO_SENHA_MINUTOS` | `60` | Validade do link de [redefinição de senha](#18-redefinição-de-senha), de 5 a 1440 minutos |
| `LOG_LEVEL` | `info` (`silent` nos testes) | `debug`, `info`, `warn`, `error` ou `silent` |
| `LOG_FORMAT` | `texto` em dev, `json` em produção | Formato dos logs |
| `JSON_LIMIT` | `200kb` | Tamanho máximo do corpo JSON |
| `VALIDAR_CNPJ_RECEITA` | `true` em produção, `false` em dev e testes | O cadastro consulta o CNPJ na Receita: precisa existir e estar `ATIVA`, e a razão social vem de lá ([serviços externos](#11-serviços-externos-cep-e-cnpj)) |
| `SEED_SENHA` | — (gera uma aleatória) | Senha dos usuários criados pelo `seed:dev` (8 a 72 caracteres). Sem ela, o seed gera uma senha aleatória e a mostra **uma vez** no terminal |
| `SEED_DEV_PERMITIR_REMOTO` | — | `1` permite os seeds de teste num `DB_HOST` do RDS que seja um banco de testes |

A equipe (funcionário, gerente, admin) não é criada por variável: o gestor cria em `POST /api/v1/admin/usuarios`.

### Na nuvem
Configure `NODE_ENV=production`, `DB_HOST` com o endpoint do AWS RDS e `CORS_ORIGINS` com o endereço do front-end (várias origens separadas por vírgula). Defina `TRUST_PROXY=1` quando a API estiver atrás de um proxy, como Nginx, e `SITE_URL` (ex.: `https://www.mantiqueira.com.br`) para o link de redefinição de senha.

**Por que `TRUST_PROXY` importa:** sem ele, a API enxerga o IP do Nginx em toda requisição, então todos os visitantes contam como **um único IP** nos limites (login: 10 falhas/15 min; pedido de nova senha: 5/15 min; global: 600/min) e o site inteiro pode ser bloqueado por poucas tentativas. `GET /saude/detalhado` (bloco `rede`) avisa quando vê `X-Forwarded-For` sem `TRUST_PROXY`.

**Trecho mínimo do Nginx** para o proxy da API (ajuste a porta ao `PORT` do `.env`):
```nginx
location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```
O mesmo vale para `/arquivos/` e `/saude` se passarem pelo Nginx.

**Tamanho dos envios no Nginx:** o padrão do Nginx (`client_max_body_size 1m`) recusa a importação completa, que recebe planilha (até 10 MB) + ZIP de fotos (até 200 MB) numa só requisição. Libere só na rota da importação e aumente o tempo de leitura do corpo:
```nginx
location /api/v1/importacoes/previa {
    client_max_body_size 215m;
    client_body_timeout 300s;
    proxy_request_buffering off;
    proxy_read_timeout 300s;
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```
As demais rotas de envio ficam bem com `client_max_body_size 25m` (planilha de 5 MB do `/produtos/importar`, ZIP de 20 MB do `/produtos/imagens/lote`, imagem de 5 MB). Sem isso o Nginx devolve `413 Request Entity Too Large` antes de chegar à API.

**Migrations 025 e 026 (pedido de nova senha):** a 026 **evolui a tabela criada pela 025** (`RENAME TABLE solicitacoes_redefinicao TO pedidos_redefinicao_senha` + `ALTER TABLE`), então as **duas** precisam ser aplicadas, **em ordem**, com `npm run migrar` (o runner já segue a ordem). Confira com `npm run migrar:status`: a lista de pendentes deve ficar vazia. Antes de migrar, faça **backup/snapshot do RDS**. O DDL do MySQL **não é transacional**: se a 026 falhar no meio, o banco pode ficar pela metade; nesse caso **restaure o snapshot e avise a equipe de desenvolvimento** em vez de tentar rodar de novo.

> O `.env` tem dados sensíveis e é ignorado pelo Git (`.gitignore`). Para compartilhar a estrutura das variáveis com a equipe, use o `.env.example`.

---

## 2. Banco de dados e migrations

A estrutura do banco é versionada em `migrations/` (`001` a `035`: `001_*.sql`, `002_*.js`, ...). A API **não altera o banco sozinha** (o `sequelize.sync()` foi removido).

```bash
npm run preparar        # O COMANDO A RODAR: migrations pendentes + carga dos mapas do ERP e das abreviações
npm run migrar:status   # só lista o que está pendente
```

`npm run preparar` roda, em ordem, as migrations pendentes (`npm run migrar`) e a carga dos mapas (`npm run mapas:carregar`). É **idempotente**: pode rodar quantas vezes quiser; migrations já aplicadas são puladas e a carga dos mapas só insere o que falta, sem duplicar nem mudar o que a equipe já mapeou. Os dois comandos continuam existindo separados, mas não é preciso usá-los.

- **Banco novo**: rode `npm run preparar`.
- **Restaurou o `BancoMantiqueira.sql`** no MySQL Workbench (ele é gerado a partir das migrations e só tem a estrutura): rode `npm run preparar` em seguida, para carregar os mapas.
- **Atualizando a nuvem** (EC2 + RDS): faça um **snapshot do RDS antes** (DDL no MySQL não é transacional: uma migration interrompida não volta sozinha) e rode `npm run preparar`.
- **Banco existente** (criado pelo `BancoMantiqueira.sql` antigo ou pelo `sync()`): rode `npm run preparar`. A `002_normalizar_estrutura` converte status antigos de pedido, remove índices duplicados criados pelo `sync()` e corrige a FK que apagava pedidos junto com o cliente. Os scripts de `migrations/legado/` não precisam mais ser executados.
- Ao subir, a API avisa no log se houver migrations pendentes ("rode npm run preparar").
- `GET /saude/detalhado` (equipe) mostra `banco.migracoes_pendentes`, `banco.tabelas_ausentes` (tabelas dos mapas e das importações que deveriam existir) e `banco.aviso: "migrations pendentes: rode npm run preparar"`, com `status: "degradado"`. Se uma tela consultar uma tabela ou coluna que ainda não existe, a API responde `503 MIGRATIONS_PENDENTES` ("O banco de dados está desatualizado (migrations pendentes): rode npm run preparar.") em vez de `500`.

A `013_cnpj_alfanumerico` passa a aceitar o CNPJ alfanumérico da Receita: a restrição `ck_usuarios_cnpj` exige 12 caracteres `[0-9A-Z]` (maiúsculos) seguidos de 2 dígitos, em `VARCHAR(14)`. Os CNPJs numéricos já gravados continuam válidos.

**Migration 027 (selo de pedidos não vistos):** adiciona `pedidos.visto_em` (DATETIME, NULL = ninguém da equipe abriu), `pedidos.visto_por` (id do usuário da equipe, com FK `ON DELETE SET NULL`, então excluir o usuário não é barrado) e o índice `idx_pedidos_visto_em`. **Na mesma migration, todos os pedidos que já existem são marcados como vistos** (`visto_em = NOW()`, `visto_por` nulo), para o selo não nascer enorme no primeiro dia; ela só faz isso na primeira vez (se a coluna já existir, não remarca nada). Rode `npm run migrar` e faça snapshot antes, como nas demais.

**Migration 028 (notificações e aviso por WhatsApp):** cria `notificacoes_cliente` (`id_notificacao`, `id_usuario` e `id_pedido` com FK `ON DELETE CASCADE`, `tipo` ENUM `status_pedido`, `titulo`, `mensagem`, `lida_em` NULL = não lida, `criado_em`; índices por usuário/data, usuário/lida e pedido) e adiciona em `pedidos` as colunas `cliente_avisado_em` (DATETIME NULL) e `ultimo_status_avisado` (ENUM dos status, NULL). Não mexe em dados existentes: pedidos antigos ficam `cliente_avisado: false` e sem notificações.

**Migration 029 (índice para "Mais pedidos"):** cria `idx_itens_pedido_produto (id_produto, id_pedido, quantidade)` em `itens_pedido`, para somar as unidades por produto (`ordenar=mais_pedidos`, `meus_mais_pedidos`, `ja_comprei` e métrica de produtos parados) sem ler a tabela inteira. Só índice; em tabelas grandes, rode fora do horário de pico.

**Migration 030 (código de barras e origem do ERP):** adiciona em `produtos` as colunas `codigo_barras` (VARCHAR(14), NULL, índice **único** `uk_produtos_codigo_barras`), `categoria_erp` e `fabricante_erp` (VARCHAR(255), NULL, com índice; o texto original do portfólio, chave dos mapas). Produtos existentes ficam com as três nulas.

**Migration 031 (mapas do ERP no banco):** cria `mapa_categorias_erp` (`nome_erp`, `nome_normalizado` único, `id_categoria`/`id_subcategoria` com FK `ON DELETE SET NULL`), `mapa_fabricantes` (`nome_erp`, `nome_normalizado` único, `id_marca` com FK `ON DELETE SET NULL`) e `abreviacoes` (`palavra` única, `expansao`, `tipo` `expandir`|`ambigua`|`minuscula`). Na mesma migration: **carga inicial** das abreviações a partir de `config/abreviacoes.json` e das linhas de `seeds/mapa_categorias.csv` cujas categoria e subcategoria **já existem** no banco (ela não cria categorias). O `npm run preparar` faz em seguida a carga completa (`mapas:carregar`): cria as categorias do site que faltarem e completa o mapa e o dicionário, sem mudar o que a equipe já mapeou. Depois disso, **os arquivos não são mais lidos**: a equipe edita os mapas pela tela (`/mapas`).

**Migration 032 (importação completa):** cria `importacoes_lote` (status `previa` | `processando` | `concluida` | `falha` | `cancelada` | `desfeita`, nomes dos arquivos, opções, resumo, pendências, erros, avisos, progresso e a análise linha a linha em JSON, datas de criação, confirmação, conclusão e desfazer) e `importacoes_itens` (produto criado ou alterado por um lote, com o estado anterior do catálogo em `antes` e as fotos aplicadas). Só tabelas novas.

**Migration 035 (permissão de excluir):** `usuarios.pode_excluir` (BOOLEAN, padrão FALSE, com a restrição `ck_usuarios_pode_excluir_equipe`: só equipe). Quem já tem `pode_gerenciar_equipe` recebe TRUE (a migration informa quantos); `npm run criar-admin` e o `seed:dev` criam o administrador já com a permissão. As exclusões passam pelo middleware `middlewares/confirmacaoExclusao.js` (permissão + senha de login, com o limitador `limitadorSenhaConfirmacao` de `middlewares/seguranca.js`, mesmo limite do login).

**Migration 034 (nome editado à mão):** `produtos.nome_manual` (BOOLEAN, padrão FALSE). A importação e o "aplicar aos produtos" das abreviações só trocam o nome de quem tem `nome_manual = FALSE`; a edição do nome na tela, o cadastro manual, a coluna `nome` da planilha e o nome definido na prévia ligam o campo. Nos produtos que já existem, a migration marca TRUE quem não tem `nome_erp`, quem tem edição de nome na auditoria (`produto.editar` com `alteracoes.nome`) ou quem tem nome diferente do que o gerador antigo daria do `nome_erp` (o resto foi gerado e pode ser corrigido pelo dicionário novo). Ao rodar, ela informa quantos marcou e por quê: "nome_manual: N de T produto(s) marcados como nome editado à mão (X sem nome do ERP, Y com edição do nome na auditoria, Z com nome diferente do gerado)".

**Regerar os nomes que não foram editados à mão (`npm run nomes:regerar`, `scripts/regerar-nomes.js`):** o grupo "Z com nome diferente do gerado" mistura nomes escolhidos pela equipe com nomes gerados por um dicionário que mudou depois (ex.: a equipe trocou a expansão de uma abreviação). O comando, **sem opções, só simula** e lista:
- os que ficam como estão, por prova de edição à mão: sem nome do ERP; nome gravado pela tela (auditoria `produto.criar` ou `produto.editar` com o nome); nome definido na prévia ou coluna "nome" de uma importação concluída (não desfeita); SKUs em `--manter`;
- os automáticos (`nome_manual = FALSE`) com o nome desatualizado;
- os marcados como manuais **sem prova** de edição à mão.

`--csv=arquivo.csv` grava a lista completa (grupo, SKU, nome atual, nome novo) para a equipe conferir; `--manter=SKU1,SKU2` protege os nomes que ela confirmar; `--aplicar` grava: gera o nome dos dois últimos grupos com o gerador e o dicionário atuais, volta `nome_manual` para FALSE e registra cada produto na auditoria (`produto.nome_regerado`, com antes e depois). Rodar de novo não muda nada. **Limite:** a rota antiga `POST /produtos/importar` com a coluna "nome" e edições feitas direto no banco não deixam registro; esses nomes aparecem como "sem prova" e só ficam protegidos com `--manter`. Na nuvem: snapshot do RDS, simulação com `--csv`, conferência da equipe e então `--aplicar`. Não há rota nova (o contrato da API não muda); para uma palavra só, a tela já tem `aplicar_aos_produtos` nas abreviações.

**Migration 033 (regras de marca por nome):** cria `mapa_marcas_nome` (`palavra`, `nome_normalizado` único, `id_marca` com FK para `marcas` em cascata, `prioridade`, `ativo`). Só a tabela: as regras iniciais, as marcas que faltam e o mapa dos fabricantes COLGATE, KIMBERLY-CLARK, OTC - HYPERA PHARMA e OTC - RECKITT entram pela carga de `npm run preparar` (`seeds/marcas_por_nome.json`), idempotente e sem sobrescrever edições da equipe.

Para alterar o banco, **crie uma migration nova** com o próximo número (nunca edite uma já aplicada; o runner detecta pelo checksum) e depois rode `npm run schema:gerar` para atualizar o `BancoMantiqueira.sql`.

---

## 3. Dados de teste (seeds)

```bash
npm run seed:catalogo                         # importa seeds/catalogo_inicial.csv (upsert por SKU)
npm run seed:catalogo -- --simular            # mostra o que mudaria, sem gravar
npm run seed:catalogo -- --desativar-ausentes # desativa TODO produto que não está no CSV (não só os antigos SKU-1xx)
npm run seed:catalogo -- --arquivo=caminho.csv # usa outro arquivo
npm run seed:dev                              # usuários de teste (recusa produção e RDS); a senha aparece no terminal
npm run seed:dev -- --redefinir-senhas        # volta a senha dos usuários de teste já existentes
npm run seed:demo                             # dados de demonstração (recusa produção e RDS)
```

**`seed:catalogo`** pode rodar quantas vezes quiser (é idempotente): só altera o que mudou e registra mudanças de estoque em `movimentacoes_estoque`. As imagens ficam no front; o CSV guarda só o caminho (`/img/...`).

Colunas de `seeds/catalogo_inicial.csv` (o catálogo real): `sku` (código do portfólio), `nome`, `nome_erp`, `categoria`, `subcategoria`, `marca`, `estoque`, `estoque_minimo`, `multiplo_venda`, `ativo`, `imagem_url` e `sku_antigo`. Os valores de `estoque` são definidos para a demonstração (com alguns produtos de estoque baixo e zerado).
- **`sku_antigo`** (ex.: `SKU-101`): se já existe um produto com esse SKU, o **produto existente** troca o SKU para o novo, mantendo o id, o estoque, as movimentações e os pedidos; a linha segue como atualização. Se o SKU novo já existe, o produto antigo não é tocado. SKU antigo repetido no arquivo ou fora do padrão é erro da linha.
- **Produtos antigos sem correspondência** (SKU `SKU-123` que nem o arquivo nem um `sku_antigo` aproveitou) ficam **desativados**, nunca apagados; produtos com outros SKUs (cadastrados à mão) não são tocados. Como em toda carga que desativa, nada é desativado se o arquivo tiver erro.
- O relatório mostra `skus_trocados`, `criados`, `atualizados`, `desativados` e as pendências da importação (`abreviacoes_pendentes`, `categorias_sem_mapa`). Use `--simular` antes.

**`seed:dev`** cria os usuários abaixo. **A senha aparece no terminal ao rodar o seed:** com `SEED_SENHA` no `.env` (8 a 72 caracteres), todos usam essa senha e o terminal só diz que é "a definida em SEED_SENHA"; sem ela, o seed gera uma senha aleatória forte e a imprime **uma única vez** (anote: ela não fica gravada em lugar nenhum além do hash no banco). A senha só vale para os usuários criados naquela execução; `-- --redefinir-senhas` aplica a senha (a de `SEED_SENHA` ou uma nova gerada) aos que já existiam. Se ninguém foi criado nem redefinido, nenhuma senha é mostrada. O `seed:demo` não cria usuários, então não tem senha. Nenhuma senha fixa fica no código nem na documentação.

| Perfil | Login | Observação |
|---|---|---|
| equipe | `admin@mantiqueira.com` | cargo "Administrador", **pode gerenciar a equipe** |
| equipe | `gerente@mantiqueira.com` | cargo "Gerente" |
| equipe | `funcionario@mantiqueira.com` | cargo "Estoquista" |
| cliente | CNPJ `11.222.333/0001-81` | e-mail `compras@mercadinho-exemplo.com.br`, com endereço principal |

**`seed:demo`** prepara o site para uma demonstração. Rode depois do `seed:catalogo` e do `seed:dev`; pode rodar quantas vezes quiser:
- **Configurações**: WhatsApp, telefone, e-mail, horário de atendimento e aviso do topo (regravados a cada execução).
- **3 banners** com imagens da pasta `/img/` do front (criados uma vez, pelo título).
- **1 campanha ativa** ("Semana Granado", com selo e 5 produtos Granado). A cada execução o período volta a cobrir hoje.
- **5 pedidos do cliente de teste**, um em cada status: Aguardando Separação, Em Separação, Saiu para Entrega, Entregue e Cancelado. São criados pelo fluxo real (baixa de estoque, histórico, devolução no cancelamento), com uma `Idempotency-Key` fixa: uma nova execução não cria outros pedidos nem mexe no estoque.
- Sem os usuários do `seed:dev` ou sem o catálogo, avisa e pula os pedidos.

`seed:dev` e `seed:demo` recusam `NODE_ENV=production` e `DB_HOST` do RDS (a menos que `SEED_DEV_PERMITIR_REMOTO=1`).

---

## 4. Servidor

```bash
npm start      # produção (node server.js)
npm run dev    # desenvolvimento (nodemon)
```

- Se o banco estiver fora do ar, a API sobe mesmo assim, responde `503` e tenta reconectar com espera crescente (1s, 2s, 4s... até 30s).
- Ao receber `SIGTERM`/`SIGINT`, ela termina as requisições em andamento e fecha as conexões antes de sair.
- Os logs saem estruturados (JSON em produção, texto legível em desenvolvimento). Cada requisição recebe um `X-Request-Id`, devolvido no cabeçalho da resposta e incluído em todos os logs dela.

---

## 5. Testes automatizados

```bash
npm test
```

Os testes usam o banco `DB_NAME_TEST` (padrão `mantiqueira_test`), que é **apagado e recriado** a cada execução. Por segurança, o nome precisa terminar com `_test`. O banco de desenvolvimento não é tocado.

---

## 6. CORS

O navegador só deixa o front chamar a API se a origem dele (protocolo + endereço + porta) estiver liberada. Por padrão, com credenciais, ficam liberadas as origens locais de desenvolvimento:

- `http://localhost:5173` e `http://127.0.0.1:5173` (Vite em `npm run dev`)
- `http://localhost:4173` (Vite em `npm run preview`)
- `http://localhost:3000` e `http://localhost:3001`

Para liberar outras (por exemplo, o endereço do front publicado), use `CORS_ORIGINS` no `.env`, separadas por vírgula, sem barra no final e sem caminho:

```bash
CORS_ORIGINS=https://mantiqueira.exemplo.com.br,http://192.168.0.10:5173
```

- Elas são **somadas** às origens padrão.
- A API não sobe se alguma origem for inválida (ex.: `mantiqueira.com.br` sem `http(s)://`, ou com caminho).
- Requisições sem cabeçalho `Origin` (Postman, `curl`, outro servidor) não passam pelo CORS.
- Cabeçalhos liberados: `Authorization`, `Content-Type`, `X-Request-Id` e `Idempotency-Key`; o front consegue ler o `X-Request-Id` da resposta.

---

## 7. Importação de catálogo (planilhas .xlsx e CSV)

O mesmo formato serve para o upload (`POST /produtos/importar`, ver [API.md](API.md#5-importação-de-catálogo)), para os [jobs](#8-jobs-agendados) e para o `seed:catalogo`.

**Arquivos aceitos: `.xlsx` ou CSV.** O Excel é lido pela biblioteca `read-excel-file` (nunca o pacote `xlsx` do npm, que tem vulnerabilidades altas sem correção) e **só a primeira aba** é usada. `.xls`, `.xlsm` e `.xlsb` são recusados: "Salve o arquivo como .xlsx ou CSV." O upload confere a extensão **e** a assinatura do arquivo (um `.xlsx` começa com `PK`); arquivo corrompido ou que não é planilha dá `422 PLANILHA_INVALIDA` e fica registrado como falha em `sincronizacoes_log`. Limites: 5 MB e 20.000 linhas.

**Leitura da planilha:** o cabeçalho é a primeira linha não vazia e as linhas totalmente vazias são ignoradas. Cada célula do Excel vira o mesmo texto aparado do CSV, para reaproveitar a validação linha a linha, a simulação e o relatório: número inteiro vira texto sem `.0` nem notação científica (o código `1391` vira `"1391"`); datas viram `AAAA-MM-DD HH:MM:SS` no horário de São Paulo; fórmulas usam o valor já calculado pelo Excel; célula com erro (`#N/D`, `#REF!`...) faz a linha ir para `relatorio.erros` sem derrubar a importação.

**Formato**: o do `seeds/catalogo_inicial.csv` ou o do portfólio. CSV com separador `;` (ou `,`), cabeçalho na primeira linha, UTF-8 ou Windows-1252 (o padrão do Excel). Só `sku` é obrigatória; **colunas ausentes não são alteradas**.

**Cabeçalhos do portfólio** (sem diferenciar maiúsculas nem acentos; o formato atual continua valendo):

| Cabeçalho | Vira |
|---|---|
| `CÓDIGO`, `codigo`, `COD`, `sku` | `sku` |
| `PRODUTO`, `nome_erp` | `nome_erp` (nome original do portfólio; dele sai o `nome` de exibição) |
| `FABRICANTE` | marca do site pelo **mapa de fabricantes**; o texto original fica em `fabricante_erp` |
| `marca` | `marca` direta (criada se não existir; tem prioridade sobre `FABRICANTE`) |
| `CATEGORIA - Cad. ERP`, `categoria_erp` | `categoria_erp` (passa pelo **mapa de categorias do ERP**) |
| `CATEGORIA` | categoria do site **ou** do ERP: ver "Coluna CATEGORIA ambígua" abaixo |
| `SUBCATEGORIA` | `subcategoria` do site (vence o mapa) |
| `CÓDIGO DE BARRAS`, `EAN`, `GTIN`, `COD BARRAS`, `codigo_barras` | `codigo_barras` |
| `DESCRIÇÃO`, `descricao` | `descricao` |
| `estoque`, `QUANTIDADE`, `SALDO` | `estoque` |

Os cabeçalhos são comparados **sem maiúsculas, sem acentos e sem espaços nas pontas** (`FABRICANTE ` com espaço no fim é `FABRICANTE`). Qualquer outra coluna é **ignorada, sem erro**, e listada em `relatorio.colunas_ignoradas`; coluna repetida vale a primeira.

**Célula vazia nunca apaga.** Só o que está preenchido é gravado: um valor preenchido substitui o do site ("a planilha manda"), e uma célula vazia mantém o que o produto já tem (nome, descrição, imagem, marca, categoria, código de barras...). Para limpar um campo, use a tela do produto. Produto novo sem nome (nem `nome` nem `PRODUTO`) é erro da linha.

**Código de barras:** só dígitos, com 8, 12, 13 ou 14; com 11 dígitos (o Excel tirou o zero da frente do UPC-A) é aceito e gravado com o zero (12). O dígito verificador do EAN-13 e do EAN-8 é conferido. Código inválido, repetido no arquivo ou já usado por **outro** produto é erro da linha (as demais entram). `GET /produtos?busca=` também acha pelo código (equipe e público).

**Coluna CATEGORIA ambígua:** quando a planilha tem só `CATEGORIA` (sem `CATEGORIA - Cad. ERP` nem `SUBCATEGORIA`), a importação compara os valores distintos (sem acento/maiúsculas) com (a) o mapa do ERP e (b) os nomes das categorias e subcategorias do site: (a) ≥ 60% e (a) > (b) → lê como ERP (passa pelo mapa); (b) ≥ 60% e (b) ≥ (a) → lê como categoria do site; senão `interpretacao_categoria = "ambigua"`. Na importação completa a prévia pede a escolha (`categoria_como`); no fluxo antigo (`/produtos/importar` e jobs) a ambígua é lida como categoria do site, com aviso. `relatorio.interpretacao_categoria` e `estatistica_categoria` mostram o resultado.

**Nome de exibição:** o original fica em `produtos.nome_erp` e o `nome` é gerado pelo dicionário de abreviações **do banco** (tabela `abreviacoes`, editável em `/mapas/abreviacoes`; `config/abreviacoes.json` é só a carga inicial) (`SAB.` → Sabonete, `SH` → Shampoo, `LOC.HID.` → Loção Hidratante...), com capitalização de título (preposições em minúsculas), unidades e `C/8` mantidos e o `*` final removido. As abreviações **ambíguas** (`ED.`, `RP.`, `P.`, `PRES.`, `CHUP.`, `AP.`, listadas em `ambiguas` no JSON) e qualquer outra abreviação terminada em ponto que não esteja no dicionário **não são expandidas**: vão para `relatorio.abreviacoes_pendentes` para a equipe decidir e acrescentar ao dicionário (a edição vale na próxima importação, sem reiniciar). Se a planilha já trouxer a coluna `nome`, ele não é alterado pela geração. Num produto existente, o `nome` só é trocado se ainda for igual ao gerado a partir do `nome_erp` anterior (ninguém o editou à mão); o `nome_erp` sempre acompanha a planilha.

**Categoria e subcategoria na planilha:** as colunas `categoria` e `subcategoria` do site criam o que faltar (a subcategoria fica sob a categoria da mesma linha; com a coluna `categoria` presente, `subcategoria` sem `categoria` é erro da linha) e o produto aponta para a subcategoria quando houver. **A subcategoria da planilha vence o mapa:** sem a coluna `categoria`, a `SUBCATEGORIA` usa a subcategoria existente com esse nome (de preferência sob a categoria que o mapa do ERP daria) ou é criada sob a categoria do mapa; sem mapa e sem subcategoria existente, a linha fica sem categoria e o relatório avisa. Sem categoria/subcategoria do site, a coluna `CATEGORIA - Cad. ERP` passa pelo **mapa de categorias do ERP no banco** ([seção 22](#22-mapas-do-erp-categorias-fabricantes-e-abreviações)). Categoria do ERP **sem mapa**: o produto novo entra **ativo e sem categoria** (aparece no aviso "produtos sem categoria"), o existente mantém a que tem, **nenhuma categoria é criada**, o valor vai para `relatorio.categorias_sem_mapa` e vira uma **entrada pendente** do mapa. Quando a equipe mapear, `aplicar_aos_produtos` categoriza os produtos que ficaram sem categoria.

**Fabricante:** `FABRICANTE` passa pelo mapa de fabricantes. Mapeado: usa a marca do mapa. Sem mapa: vira (ou reutiliza) uma marca **com o mesmo nome** do fabricante, como antes dos mapas, e uma entrada pendente do mapa é criada (escolhemos "mesmo nome" e não "Outras marcas" porque é o comportamento que o código já tinha e não junta fabricantes diferentes numa marca só). Ao mapear depois, `aplicar_aos_produtos` move para a marca escolhida os produtos que estão sem marca ou com a marca automática de mesmo nome.

**Estoque ausente:** sem a coluna de estoque, produtos **novos** entram com estoque 0 (indisponíveis) e o relatório avisa (`produtos_sem_estoque_inicial`); os existentes mantêm o estoque.

**Estoque sem perder pedidos recentes (`gerado_em`):** as planilhas de estoque são preparadas pela equipe e podem ficar horas até serem importadas; nesse intervalo entram pedidos. Por isso, em toda importação com a coluna `estoque`, dentro da transação e com as linhas de produto bloqueadas, o estoque gravado é `max(0, estoque_da_planilha − soma das quantidades dos itens de pedidos NÃO cancelados criados DEPOIS de gerado_em, para aquele produto)`. A coluna opcional `gerado_em` (horário de São Paulo; texto `AAAA-MM-DD HH:MM[:SS]` ou `DD/MM/AAAA HH:MM[:SS]`, ou data do Excel) vale por linha; sem ela usa-se a **data de modificação do arquivo** nos jobs de pasta e o **horário do envio** no upload manual (importações por script, como o `seed:catalogo`, não descontam). A movimentação de estoque registra na observação o estoque da planilha e o desconto aplicado; o relatório traz `total_descontado`, `produtos_com_desconto` e `gerado_em_padrao`, e `sincronizacoes_log.estoque_descontado` guarda o total (migration 023). Pedido cancelado não conta (o cancelamento já devolveu o estoque). Um `gerado_em` no futuro é erro da linha.

**Consistência com pedidos simultâneos:** o checkout grava o pedido e depois bloqueia as linhas de produto; a importação bloqueia as linhas dos produtos da planilha antes de somar os pedidos. Um pedido que ainda não confirmou espera o bloqueio, não aparece na soma e, depois da importação, baixa o estoque já importado; um pedido já confirmado entra no desconto. Nos dois casos o resultado é o mesmo: planilha − todos os pedidos posteriores a `gerado_em`.

**Limitação:** o desconto só enxerga pedidos criados depois de `gerado_em`. Se a coluna não vier, um pedido feito entre a preparação da planilha e o horário usado como padrão (envio ou modificação do arquivo) **não** é descontado e sua baixa é desfeita; ajustes manuais de estoque feitos no painel depois de `gerado_em` também são sobrescritos pelo valor da planilha. Preencha `gerado_em` com o instante em que a contagem foi feita, e copie o arquivo para `importacao/entrada/` preservando a data de modificação (ou use a coluna).

**Códigos só com dígitos:** `GET /produtos/:id` procura o número primeiro como id e, não havendo produto com esse id, como SKU.

| Coluna | Conteúdo |
|---|---|
| `sku` | Identificador do produto (upsert por SKU) |
| `codigo_barras` | EAN/GTIN: 8, 12, 13 ou 14 dígitos (11 vira 12), único |
| `nome` | Obrigatório para produto novo (ou `PRODUTO`/`nome_erp`, de onde o nome é gerado) |
| `categoria`, `subcategoria`, `marca` | Nome; criadas automaticamente se não existirem (a subcategoria fica sob a `categoria`) |
| `descricao` | Texto |
| `destaques` | Itens separados por `\|` |
| `imagem_url` | Caminho do front (`/img/x.webp`) ou URL |
| `ativo` | `sim` ou `nao` |
| `estoque_minimo`, `multiplo_venda` | Inteiros |
| `preco` | Opcional; nunca aparece para clientes |
| `estoque` | Quantidade atual; vazio mantém o estoque. Mudanças viram movimentações `importacao` |
| `nome_erp` | Nome original do portfólio (vem de `PRODUTO`) |
| `categoria_erp`, `fabricante_erp` | Categoria e fabricante do ERP (vêm de `CATEGORIA - Cad. ERP` e `FABRICANTE`); passam pelos mapas |
| `sku_antigo` | Opcional: o produto que hoje tem esse SKU troca para o `sku` da linha (mesmo id e pedidos) |
| `gerado_em` | Opcional: quando a planilha de estoque foi gerada (horário de São Paulo); pedidos posteriores são descontados do `estoque` |

- Cada linha é validada separadamente: as boas são gravadas e as com problema voltam em `relatorio.erros` (`linha`, `sku`, `campo`, `mensagem`).
- `status`: `sucesso`, `parcial` (algumas linhas rejeitadas) ou `falha` (arquivo ilegível ou todas as linhas com erro).
- **Proteção:** a carga completa só desativa produtos ausentes quando o arquivo não tem nenhum erro; um arquivo vazio ou truncado não esvazia o catálogo.
- Cada importação (upload ou job) fica em `sincronizacoes_log`, consultável em `GET /produtos/importacoes`.
- O relatório traz também `formato` (`csv` ou `xlsx`), `abreviacoes_pendentes`, `categorias_sem_mapa`, `pendencias_mapa` (entradas pendentes dos mapas usadas pela planilha, com ids), `produtos_sem_estoque_inicial`, `interpretacao_categoria`, `colunas_reconhecidas` e `colunas_ignoradas`.
- **Fluxo antigo e novo usam o mesmo código:** `POST /produtos/importar`, os jobs de pasta, o `seed:catalogo` e a [importação completa](#21-importação-completa-planilha--fotos-em-etapas) chamam o mesmo `importarCatalogo`, com os mesmos mapas do banco e as mesmas regras ("vazio não apaga", "planilha manda").
- **Modelos para download:** `GET /api/v1/importacoes/modelos/completo.xlsx` e `/estoque.xlsx` (equipe) trazem o cabeçalho aceito, 2 linhas de exemplo e uma aba "Instruções".

**Arquivos de exemplo** para demonstração ficam em `importacao/exemplos/` (fora das pastas lidas pelos jobs):
- `catalogo_exemplo.csv`: o catálogo completo com 1 produto novo e 4 alterações, seguro para a carga completa.
- `estoque_exemplo.csv`: 4 atualizações e 1 SKU inexistente, para mostrar o relatório de erros.

Para testar um job, copie o arquivo para `importacao/entrada/`.

---

## 8. Jobs agendados

Fuso `America/Sao_Paulo`. A API lê arquivos colocados em `importacao/entrada/` (pasta configurável em `IMPORTACAO_DIR`):

| Job | Quando | Arquivos | O que faz |
|---|---|---|---|
| `catalogo` | De hora em hora | `catalogo*.csv` ou `.xlsx` | Carga incremental: cria e atualiza, **sem desativar** os ausentes |
| `carga-completa` | Meia-noite | `carga_completa*.csv` ou `.xlsx` | Importa tudo e desativa produtos ausentes (só se o arquivo não tiver erro) |
| `estoque` | A cada 30 min | `estoque*.csv` ou `.xlsx` | Aplica só `sku` e `estoque` (outras colunas são ignoradas) |
| `limpeza-eventos` | 3h | — | Apaga eventos de uso com mais de 12 meses e links de [redefinição de senha](#18-redefinição-de-senha) expirados ou usados há mais de 7 dias |
| `limpeza-importacoes` | De hora em hora (min 15) | — | Prévias da [importação completa](#21-importação-completa-planilha--fotos-em-etapas) com mais de 24 h viram `cancelada` e a planilha e o ZIP temporários são apagados; lotes presos em `processando` há mais de 6 h (API reiniciada no meio) viram `falha`; pastas temporárias sem lote ativo e uploads interrompidos com mais de 24 h são apagados |

Os arquivos são preparados e colocados na pasta pela própria equipe. Os horários dos três primeiros vêm das variáveis `JOB_CATALOGO_CRON`, `JOB_CARGA_COMPLETA_CRON` e `JOB_ESTOQUE_CRON` (cron de 5 campos, fuso de São Paulo; padrões `0 * * * *`, `0 0 * * *` e `*/30 * * * *`). Uma expressão inválida impede a API de subir, com a mensagem apontando a variável.

- **Arquivos sendo copiados:** os jobs ignoram arquivos modificados nos últimos 60 segundos (podem estar no meio da cópia); eles ficam na entrada e são lidos na execução seguinte, e aparecem com `"status": "ignorado"` no `ultimo_resultado` do job. Mesmo assim, o recomendado é **gravar com a extensão `.tmp` e renomear para `.csv` ou `.xlsx` ao terminar** (ex.: copiar `estoque_20261026_1430.tmp` e depois renomear para `estoque_20261026_1430.csv`): só arquivos `.csv` e `.xlsx` são lidos, e renomear dentro da mesma pasta é instantâneo, então o job nunca pega um arquivo pela metade.
- Os arquivos são processados em ordem alfabética (use data/hora no nome, ex.: `estoque_20261026_1430.csv`) e depois movidos para `processados/` ou `rejeitados/`, com um `.relatorio.json` ao lado.
- Cada execução fica em `sincronizacoes_log` (tipos `catalogo`, `carga_completa` e `estoque`).
- **Saúde dos jobs:** `/saude/detalhado` mostra por job a última execução, status, duração, próxima execução e falhas seguidas. O status geral vira `degradado` se um job falhar 2 vezes seguidas ou não rodar por mais de 2 intervalos (o intervalo é calculado da expressão cron).
- **Nova tentativa:** em falha transitória (conexão perdida, timeout, deadlock) o job tenta de novo após 1 minuto; só se a segunda tentativa falhar a falha conta nas "falhas seguidas".
- **Execução manual:** `POST /admin/jobs/:nome/executar` (equipe) roda o job na hora, com a mesma trava do MySQL, e devolve o relatório.
- Uma trava do MySQL (`GET_LOCK`) garante que, com várias instâncias da API, só uma rode cada job, e que job e upload não importem ao mesmo tempo.
- `JOBS_ATIVOS=false` desliga os jobs (nos testes eles já vêm desligados).

---

## 9. Saúde

- **`GET /saude`** (público, fora de `/api/v1`): só `status` e `banco`. Responde `200` com `{ "status": "ok", "banco": "conectado" }` ou `503` com `{ "status": "degradado", "banco": "indisponivel" }` quando o banco não responde. Fica fora do limite de requisições, para servir de health check do balanceador.
- **`GET /saude/detalhado`** (equipe): versão da API, banco (latência e migrations pendentes), processo (data de início, uptime, memória, versão do Node), jobs (última e próxima execução, último resultado ou erro), pasta de uploads (gravável e quantidade de arquivos) data da última sincronização de cada tipo e o bloco `rede`: `trust_proxy` (número configurado ou `false`), `recebeu_x_forwarded_for`, `site_url_definida` e `avisos` em português (proxy sem `TRUST_PROXY`; produção sem `SITE_URL`). Os avisos **não alteram** o `status` geral e o bloco nunca traz valores de variáveis, só booleanos e o número de `TRUST_PROXY`. Na subida em produção sem `SITE_URL`, a API registra um único `warn` no log.

Os exemplos de resposta estão em [API.md](API.md#12-saúde).

---

## 10. Primeiro acesso em produção

Num ambiente novo (ex.: EC2 com banco no RDS), com o `.env` de produção já preenchido ([variáveis](#1-variáveis-de-ambiente)):

```bash
npm run preparar        # cria as tabelas e carrega os mapas do ERP
npm run seed:catalogo   # opcional: só se quiser o catálogo inicial
npm run criar-admin     # cria o primeiro administrador
```

> **Não rode `npm run seed:dev` nem `npm run seed:demo` em produção.** Eles criam usuários com senha conhecida e dados de demonstração (pedidos, banners, campanha, contatos fictícios). Os dois já se recusam a rodar com `NODE_ENV=production` ou contra o RDS; não defina `SEED_DEV_PERMITIR_REMOTO` em produção.

O `criar-admin`:
1. Mostra o banco de destino (nome, host e `NODE_ENV`).
2. Pergunta nome e e-mail (ou use `npm run criar-admin -- --nome "Maria Silva" --email maria@empresa.com.br`).
3. Pede a senha duas vezes, **sem mostrar o que é digitado**. A senha nunca vem por argumento nem por variável de ambiente e não é escrita na tela nem no log. Regras do cadastro: e-mail válido e senha de 8 a 72 caracteres.
4. Pede para digitar `sim` antes de criar. Qualquer outra resposta cancela sem gravar nada.
5. Cria um usuário `equipe`, ativo, com `pode_gerenciar_equipe = true` e sem CNPJ. Só o hash bcrypt da senha é gravado.
6. Mostra o e-mail criado. Entre por `POST /api/v1/auth/login` com esse e-mail e a senha.

Ele recusa (sem criar nada) se:
- já existir algum usuário **ativo** que pode gerenciar a equipe: o comando é só para o primeiro acesso. As outras contas da equipe são criadas por esse administrador em `POST /api/v1/admin/usuarios`;
- o e-mail já estiver em uso;
- a senha vier por `--senha`;
- não houver um terminal interativo para digitar a senha (ex.: entrada por pipe). No Git Bash do Windows, rode `winpty npm.cmd run criar-admin`; no PowerShell, cmd ou ssh funciona direto.

Se o administrador for desativado e ninguém mais puder gerenciar a equipe, o `criar-admin` volta a funcionar para recuperar o acesso.

---

## 11. Serviços externos (CEP e CNPJ)

A API consulta serviços públicos com o `fetch` nativo do Node (sem dependência nova). Cada consulta tem tempo máximo e as respostas ficam num cache em memória (perdido ao reiniciar a API e separado em cada instância).

### CEP (`GET /api/v1/cep/:cep`)
| Ordem | Serviço | Endereço consultado |
|---|---|---|
| 1 | BrasilAPI | `https://brasilapi.com.br/api/cep/v1/{cep}` (campos `street`, `neighborhood`, `city`, `state`) |
| 2 | ViaCEP | `https://viacep.com.br/ws/{cep}/json/` (campos `logradouro`, `bairro`, `localidade`, `uf`; CEP inexistente vem com `"erro": true`) |

- O ViaCEP é usado quando a BrasilAPI falha (erro de rede, mais de 4 s, resposta 5xx) **ou** responde 404. O 404 da BrasilAPI só significa que os provedores dela não acharam, então o ViaCEP ainda é consultado.
- Tempo máximo: **4 segundos por serviço** (até 8 s no pior caso, com os dois lentos).
- Cache: **24 horas** para CEP encontrado e **5 minutos** para "não encontrado" (um CEP novo pode passar a existir). Falha dos dois serviços não fica em cache. Máximo de 5.000 CEPs na memória; os mais antigos saem primeiro.
- `404 CEP_NAO_ENCONTRADO` quando algum serviço diz que o CEP não existe e nenhum o encontra; `503 SERVICO_INDISPONIVEL` quando os dois falham.
- Limite de **30 consultas por minuto por IP** (vale também nos testes).
- Funciona com o banco fora do ar, e o cadastro não depende dela: o endereço digitado à mão continua aceito.
- Falhas de cada serviço vão para o log como aviso (`warn`), com o nome do serviço.

### CNPJ (`servicos/receita.js`)
| Ordem | Serviço | Endereço consultado |
|---|---|---|
| 1 | BrasilAPI | `https://brasilapi.com.br/api/cnpj/v1/{cnpj}` |
| 2 | Minha Receita | `https://minhareceita.org/{cnpj}` |

- Os dois devolvem os mesmos campos: `razao_social`, `nome_fantasia`, `descricao_situacao_cadastral`, `municipio` e `uf`. CNPJ inexistente: `404`.
- A Minha Receita é usada quando a BrasilAPI falha (erro de rede, mais de 5 s, 5xx), responde `404` ou recusa o formato (`400`). Um serviço que ainda não aceite CNPJ alfanumérico não impede a consulta no outro.
- Tempo máximo: **5 segundos por serviço**. Cache: **24 horas** para CNPJ encontrado e 10 minutos para "não encontrado" (empresa recém-aberta pode demorar a aparecer na base). Falha dos dois não fica em cache.
- Usado em `GET /api/v1/cnpj/:cnpj` (público, **20 consultas por minuto por IP**) e no cadastro (`POST /api/v1/auth/register`) quando `VALIDAR_CNPJ_RECEITA=true`.

**`VALIDAR_CNPJ_RECEITA`** (padrão `true` em produção, `false` em desenvolvimento e testes):
- `true`: o cadastro só aceita CNPJ que existe e está `ATIVA` na Receita e grava a razão social de lá. Não encontrado ou inativo: `422`. Serviços fora do ar: `503`, e o cliente tenta de novo depois.
- **Exceção para CNPJ alfanumérico** (`validarCnpjParaCadastro`): com letras no CNPJ, "não encontrado" ou formato recusado (`400`) **não bloqueia** o cadastro. O cliente é gravado sem `razao_social`, a API registra um aviso no log com o motivo e a equipe revisa em `GET /clientes?novos_dias=N`. Se a Receita encontrar o CNPJ, vale a regra normal (inativo: `422 CNPJ_INATIVO`; ativo: grava a razão social dela). CNPJ só com números não tem exceção. **Esta exceção deve ser revista quando os serviços de consulta passarem a indexar CNPJ alfanumérico**; nesse momento, "não encontrado" deve voltar a bloquear.
- `false`: o cadastro aceita qualquer CNPJ com dígito verificador válido, sem consulta externa.
- **Numa demonstração**, se o serviço externo estiver fora do ar, defina `VALIDAR_CNPJ_RECEITA=false` no `.env` e reinicie a API: o cadastro volta a funcionar sem a consulta. Volte para `true` depois.
- Não há aprovação manual: com o CNPJ ativo, a conta já pode entrar. Para acompanhar os novos cadastros, a equipe consulta quando quiser o `clientes_novos_7_dias` de `GET /painel/contadores` e a lista em `GET /clientes?novos_dias=7` ([API.md](API.md#9-painel)).

---

## 12. Riscos aceitos

### `uuid` dentro do `sequelize` (npm audit, severidade moderada)
- **Aviso:** `uuid <11.1.1`, falta de verificação de limites no buffer nas funções v3/v5/v6 ([GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq)). Está em `sequelize@6.37.8` → `uuid@8.3.2`.
- **Por que fica:** o aviso só vale quando se passa um buffer (`buf`) ao `uuid`, e o projeto não faz isso. O Sequelize só gera UUIDs sem buffer.
- **Por que não se corrige agora:** a correção que o npm sugere (`npm audit fix --force`) instala o `sequelize@3.30.0`, uma versão muito antiga e incompatível com esta API. Não usar `--force`.
- **Registrado em:** 30/10/2026.
- **Revisão:** sempre que sair uma nova versão do Sequelize, rodar `npm update sequelize` e `npm audit --omit=dev`; se o `uuid` já estiver corrigido, remover este item.

### Login travado por terceiros
<a id="login-travado-por-terceiros"></a>Além do limite por IP, o login tem limite **por identificador** (`LOGIN_LIMITE_IDENTIFICADOR`, padrão 10 falhas em 15 min; `middlewares/seguranca.js`, chave em `lib/chaveLogin.js`: minúsculas e, sem `@`, só letras e números). Ele impede adivinhar a senha de uma conta trocando de IP, mas **quem souber o CNPJ de um cliente (ou o e-mail de alguém da equipe) pode travar o login dessa pessoa por 15 minutos** errando de propósito. Aceito porque: a trava é temporária, não muda a senha nem expõe dados, e o `429` é igual para conta existente ou não. Um login certo zera o contador; a contagem fica na memória (reiniciar a API zera). Desde esta versão o limite `LOGIN_LIMITE` conta por **par IP + identificador** (antes era só por IP, o que travava todos os clientes de uma mesma rede), com uma trava larga por IP (`LOGIN_LIMITE_IP`, 100). O limite só por identificador continua (é ele que impede trocar de IP para adivinhar a senha), então o risco acima continua aceito; se virar problema, a evolução é exigir um desafio (captcha) depois de algumas falhas.

---

## 13. Regras de negócio

### Estoque por faixa e rastreio de erros
- **Estoque exato só para a equipe.** Visitantes e clientes recebem `disponibilidade` e `faixa_estoque` (`acima_do_limite`, `disponivel`, `ultimas_unidades` ou `indisponivel`) em toda rota que mostra produto (vitrine, produto, campanhas, repetir pedido), e o 409 `ITENS_INDISPONIVEIS` do checkout traz só o motivo e a disponibilidade. A função `faixaEstoque` (`servicos/estoque.js`) é o único ponto que decide a faixa.
- **Limite da faixa alta:** configuração `estoque_faixa_alta` (padrão 50, inteiro de 1 a 10000), editável pela rota de configurações.
- **`request_id` nos erros:** todo corpo de erro leva o `request_id`, igual ao cabeçalho `X-Request-Id` da resposta e ao campo `request_id` dos logs. O suporte usa esse valor para achar a linha do log. O middleware `padronizarErros` (`middlewares/requisicao.js`) acrescenta o campo em qualquer erro.

### Pop-up e destinos
- O pop-up é o bloco `popup` de `blocos_cms`; a coluna JSON `dados` guarda imagem, destino e janela de exibição (migration 014). A chave é reservada: o público só lê pelo `GET /cms/popup`.
- `servicos/destinos.js` é o mecanismo de destino (`tipo_destino`, `id_destino`, `link`) compartilhado por banners e pop-up: valida se o alvo existe e resolve o link interno no formato das rotas do site.
- Banners guardam `tipo_destino` e `id_destino` (migration 015); `servicos/destinos.js` resolve o link em lote para a lista inteira. O alvo não tem chave estrangeira (um destino excluído só deixa o `link` resolvido `null`).
- Campanhas têm `slug` único (migration 015), gerado do título na criação. `GET /produtos?campanha={slug}` usa uma subconsulta com o período da campanha, então só campanhas ativas listam produtos.

### Visitantes
- O evento `visita` (migration 016) usa a coluna `dia_visita` e o índice único `(sessao, dia_visita)` para gravar no máximo uma visita por sessão por dia, mesmo com requisições simultâneas; a repetição é ignorada (`registrado: false`). Nenhum IP é guardado. As métricas de visitantes contam sessões únicas por dia (horário de Brasília).

### Carrinho e favoritos
- Tabelas `carrinhos` (uma linha por cliente, `itens` em JSON) e `favoritos` (chave composta), migration 018. Ficam no banco da API, então funcionam igual em banco local e na nuvem.
- `PUT /carrinho` substitui a lista inteira e grava `atualizado_em` sempre (mesmo com a mesma lista): essa data é a "última atividade" usada nos carrinhos abandonados. O pedido apaga a linha do carrinho dentro da transação do checkout (`servicos/pedidos.js`).

### Carrinhos abandonados
- Calculados na hora a partir de `carrinhos` (`servicos/carrinhosAbandonados.js`): itens, `atualizado_em` mais antigo que `carrinho_abandonado_dias` e nenhum pedido do cliente depois dessa data. Não há job nem tabela de "abandonos": o contato fica em `carrinho_contatos` (migration 019) e vale enquanto for posterior à última atualização do carrinho. O contador do painel conta só os que ainda não tiveram contato.

### Suporte: notas e auditoria
- `notas_cliente` e `auditoria` (migration 020). A auditoria é gravada por `registrarAuditoria` (`servicos/auditoria.js`), chamado **depois** que a operação principal conclui. O helper captura qualquer erro (só vai para o log), remove chaves com `senha`, `password`, `hash`, `token`, `segredo`, `secret` ou `authorization` em qualquer nível, corta textos em 200 caracteres e não grava quando nada mudou. Preço de produto fica de fora dos campos auditados.
- Para auditar uma nova ação: tire um `instantaneo(registro, CAMPOS)` antes e depois e chame `registrarAuditoria({ usuario, acao, entidade, idEntidade, antes, depois, detalhe })`.

### Histórico do cliente
- `GET /clientes/:id/historico` (`servicos/historicoCliente.js`) lê as fontes numa só consulta `UNION ALL` (cadastro, pedidos, `pedido_historico`, carrinho, contatos do carrinho, eventos do cliente e notas), ordena e pagina no banco e monta título e detalhe em JavaScript. Não há tabela própria de histórico: ele sempre reflete o estado atual das tabelas de origem. Usa `JSON_TABLE` (MySQL 8) para somar as unidades do carrinho.

### Pedidos não vistos (selo do menu)
- O visto é **compartilhado**: quando qualquer pessoa da equipe abre o pedido (`GET /pedidos/:id_pedido`) ou age sobre ele (muda o status ou cancela), `visto_em` e `visto_por` são gravados uma única vez e o pedido sai da contagem de **toda** a equipe. O status do pedido é independente do visto.
- A marcação é atômica (`UPDATE ... WHERE visto_em IS NULL`, em `marcarVisto` de `servicos/pedidos.js`): em acessos simultâneos o primeiro vence e quem vê depois não troca `visto_por`. Usa `silent: true`, então não altera `atualizado_em`.
- Cliente nunca marca e nunca recebe `visto`/`visto_em`. A listagem não marca nada. O ato de ver não vai para a auditoria.
- `pedidos_novos` de `GET /painel/contadores` conta `visto_em IS NULL` (qualquer status, inclusive um pedido que o cliente cancelou antes de a equipe abrir). `pedidos_pendentes` segue contando por status.

### Checkout: itens com problema (409)
- `ITENS_INDISPONIVEIS` traz, por item, `motivo`, `disponibilidade` e uma `mensagem` pronta para o cliente. Para `estoque_insuficiente`: "Não temos essa quantidade disponível agora. Reduza a quantidade ou fale com a equipe." **Nenhum campo nem texto revela a quantidade em estoque** (há teste que procura chaves de estoque e números nas mensagens).

### Pedidos parados
- Configuração `horas_pedido_parado` (padrão 24, de 1 a 720). Um pedido está parado quando está em `Aguardando Separação` ou `Em Separação` e a **última mudança de status** (o `criado_em` mais novo de `pedido_historico`; sem histórico, `data_pedido`) é mais antiga que o limite. Calculado na hora por subconsulta (`sqlPedidoParado` em `servicos/pedidos.js`), usada no filtro `GET /pedidos?parado=true`, no campo `parado`, em `pedidos_parados` dos contadores e no aviso `pedido_parado` de `GET /painel/avisos`.

### Caixa "O que precisa de atenção" (`GET /painel/avisos`)
- Junta estoque baixo, pedidos parados, cadastros dos últimos 7 dias e pedidos de nova senha pendentes, cada um com a rota da tela do gestor que resolve. Só entram os que têm quantidade > 0; `total` é o número de avisos (igual a `avisos_total` dos contadores). Não há tabela: é calculado a cada chamada.

### Datas de entrega (dias úteis)
- `lib/feriados.js` calcula os feriados **nacionais**: fixos (1/1, 21/4, 1/5, 7/9, 12/10, 2/11, 15/11, 20/11, 25/12) e móveis a partir da Páscoa (Carnaval segunda e terça, Sexta-feira Santa, Corpus Christi). Estaduais e municipais não entram.
- "Hoje" é a data de São Paulo (UTC−3). A primeira data é `prazo_minimo_dias_uteis` dias úteis **depois** de hoje (configuração, padrão 2, de 1 a 15); a lista vai até 90 dias corridos. `GET /pedidos/datas-entrega` devolve a lista e o `POST /pedidos` aceita só datas dela (campo opcional).

### Catálogo: "Já comprei" e "Mais pedidos"
- `ja_comprei=true` (só cliente) filtra com `id_produto IN (subconsulta dos itens dos pedidos não cancelados do cliente)`. `ordenar=mais_pedidos` (público) e `meus_mais_pedidos` (só cliente) ordenam por uma subconsulta correlacionada que soma `itens_pedido.quantidade` dos pedidos não cancelados, coberta pelo índice da migration 029; empate pelo nome. Funcionam com todos os filtros e com a paginação. Sem token: `401`; equipe: `403`.

### Lista de separação
- `GET /pedidos/lista-separacao?status=` soma por produto as quantidades dos pedidos nos status pedidos (padrão `Aguardando Separação`), em duas consultas SQL. Itens por categoria principal, subcategoria e nome; pedidos do mais antigo para o mais novo. Não marca visto. A folha de um pedido só usa `GET /pedidos/:id_pedido`.

### Categorias em dois níveis
- `categorias.id_pai` (migration 022) liga a subcategoria à categoria principal. O índice único `(chave_pai, nome)`, em que `chave_pai` é uma coluna gerada (`IFNULL(id_pai, 0)`), garante nome único dentro do mesmo pai, inclusive entre as principais; a migration renomeia (`" (2)"`) nomes repetidos que já existissem. A profundidade máxima (2) é validada na API (`taxonomiaControlador`).
- O produto guarda só `id_categoria` (a subcategoria quando houver, senão a categoria); `categoria` e `subcategoria` das respostas saem do join com o pai. `GET /produtos?categoria=` também casa o pai (`$categoria.pai.slug$`).

---

## 14. Fotos enviadas (uploads)

As fotos de produtos, banners e pop-up ficam numa única pasta, definida por **`UPLOADS_DIR`** (caminho absoluto ou relativo; a API resolve para absoluto). Sem a variável, vale `publico/uploads` (só para desenvolvimento). **Em produção, use uma pasta fora do projeto** (ex.: `/var/mantiqueira/uploads`), para as fotos não sumirem numa nova publicação do código. O banco continua guardando `/arquivos/uploads/<uuid>.<ext>`: as URLs não mudam. O caminho é montado só em `lib/uploads.js`.

Na subida, a API cria a pasta, confirma que dá para gravar e registra um aviso no log se estiver em produção sem `UPLOADS_DIR` ou se a pasta acabou de ser criada vazia (sinal de disco novo ou caminho trocado). O `GET /saude/detalhado` mostra se a pasta é gravável e quantos arquivos ela tem (sem o caminho). As fotos são servidas com cache de 30 dias (`immutable`), porque o nome é UUID e o conteúdo nunca muda.

### Mover as fotos já existentes
```bash
# 1. defina UPLOADS_DIR no .env (pasta fora do projeto)
npm run uploads:mover -- --simular   # mostra o que seria copiado
npm run uploads:mover                # copia publico/uploads para UPLOADS_DIR
```
Copia (não move), não sobrescreve arquivo que já existe e pode rodar várias vezes. Mostra copiados, já existentes e total. Depois de conferir, reinicie a API (`pm2 restart`) e, quando tudo estiver certo, apague `publico/uploads` à mão.

### Cópia de segurança
```bash
npm run backup:fotos
```
Gera `fotos-AAAAMMDD-HHMMSS.zip` em `BACKUP_DIR` (padrão `../backups-fotos`, irmã do projeto) e mantém só as últimas `BACKUP_FOTOS_MANTER` cópias (padrão 7). Grava em fluxo, sem carregar o ZIP na memória, mostra a quantidade de arquivos e o tamanho e termina com código diferente de zero se falhar. Exemplo de agendamento diário às 3h (`crontab -e`, no usuário que roda a API):
```cron
0 3 * * * cd /caminho/da/api && /usr/bin/npm run backup:fotos >> /var/log/mantiqueira-backup.log 2>&1
```

### Restaurar
```bash
unzip -n /caminho/backups-fotos/fotos-20260101-030000.zip -d "$UPLOADS_DIR"
```
(`-n` não sobrescreve arquivos que já existem.) Não é preciso reiniciar a API.

> **Atenção:** o backup na mesma máquina e no mesmo disco **não protege contra a perda da máquina** (disco corrompido, instância apagada). Leve uma cópia para fora, por exemplo enviando o ZIP mais recente para um bucket S3 (`aws s3 cp`) ou baixando-o periodicamente.

---

## 15. Cópia de imagem a partir de um link

`POST /api/v1/produtos/:id/imagem/link` (equipe) recebe `{ "url": "https://..." }`, baixa a imagem no servidor, valida e **guarda uma cópia** em `UPLOADS_DIR`, com a mesma substituição, auditoria e exclusão da imagem anterior do upload comum. É a rota que guarda uma cópia: o cadastro e a edição do produto continuam aceitando uma URL externa em `imagem_url` e apenas guardam o endereço, sem baixar nada. A lógica de gravar, atualizar `imagem_url`, auditar e apagar a anterior está em `servicos/imagemProduto.js`.

### Segurança da rota (SSRF)
Como o servidor faz a chamada, a rota só pode alcançar a internet pública. O código está em `servicos/baixarImagem.js`:
- Só `http` e `https`, até 2048 caracteres, sem usuário e senha na URL.
- O nome é resolvido pela opção `lookup` da própria conexão, então o endereço validado é exatamente o usado para conectar (não há segunda resolução; isso impede rebinding de DNS). IPs escritos na URL são conferidos antes de conectar.
- Bloqueia loopback, redes privadas, link-local (inclusive `169.254.169.254`, dos metadados da AWS), CGNAT, multicast, reservados e não especificados, em IPv4 e IPv6, inclusive IPv4 embutido em IPv6 (`::ffff:127.0.0.1`, NAT64, 6to4). Se um nome resolver para qualquer endereço interno, a conexão é recusada.
- No máximo 3 redirecionamentos, cada um revalidado. Tempo total de 10 s e no máximo 5 MB (o download é interrompido ao passar disso). Com `Content-Type` JPEG, PNG, WEBP ou GIF, o tipo declarado precisa bater com a assinatura do arquivo. Com `Content-Type` ausente, `application/octet-stream` ou `binary/octet-stream`, o tipo e a extensão saem da assinatura. Qualquer outro tipo (`text/html`, `image/svg+xml`, JSON...) é recusado sem baixar o corpo.
- Não envia cookies nem cabeçalhos de autenticação. O conteúdo e os detalhes da resposta remota nunca voltam para quem chamou; os erros são `422` com `URL_INVALIDA`, `URL_NAO_PERMITIDA`, `IMAGEM_INVALIDA`, `IMAGEM_MUITO_GRANDE` ou `IMAGEM_INACESSIVEL`.
- Limite de 30 requisições por minuto por usuário. A auditoria guarda a URL de origem **sem a query string** (links assinados podem conter tokens).
- Nos testes (`NODE_ENV=test`), e só neles, o loopback pode ser liberado para um servidor HTTP local; em qualquer outro ambiente isso é impossível.

### Para a infraestrutura
- Exija **IMDSv2** na instância EC2 (`HttpTokens=required`) com limite de saltos em 1 (`HttpPutResponseHopLimit=1`), como defesa extra caso alguma proteção falhe:
  ```bash
  aws ec2 modify-instance-metadata-options --instance-id <id> --http-tokens required --http-put-response-hop-limit 1 --http-endpoint enabled
  ```
- Testes manuais (logado como equipe, com um produto existente). Todos devem ser **recusados** com `422 URL_NAO_PERMITIDA`:
  - `{ "url": "http://169.254.169.254/latest/meta-data/" }`
  - `{ "url": "http://localhost:3000/saude" }`
  - `{ "url": "http://127.0.0.1" }`
  - E, para conferir o caminho feliz, uma imagem pública (`https://...jpg`) deve ser aceita e servida em `/arquivos/uploads/...`.

---

## 16. Envio em massa de fotos por ZIP

`POST /api/v1/produtos/imagens/lote` (equipe, multipart): campo `arquivo` com um `.zip` e campo opcional `substituir` (`sim` ou `nao`, padrão `nao`). Cada foto vira a imagem de um produto, com a mesma substituição, auditoria e exclusão do upload anterior da troca individual (`servicos/imagemProduto.js`).

- **Casamento:** o nome do arquivo, sem pasta, sem a extensão e sem espaços nas pontas, é o SKU do produto (sem diferenciar maiúsculas) **ou**, se nenhum SKU casar, o código de barras (8 a 14 dígitos). O casamento é somente com o que está gravado no banco; nenhum arquivo de seed é lido. Uma foto por produto: vale a primeira, na ordem do ZIP, que for uma imagem válida e dentro do limite; as demais do mesmo produto (outra extensão ou o mesmo nome em outra pasta) vão para `duplicadas`. Foto inválida ou grande demais não reserva o produto: vai para `formato_invalido` ou `grande_demais` e a próxima foto válida pode ser aplicada.
- **Produtos que já têm imagem** (inclusive os caminhos locais `/img/...`) são ignorados e contados em `ignoradas_ja_tem_imagem`, a menos que `substituir=sim`.
- **Segurança do ZIP:** o nome interno nunca é usado para gravar (os arquivos levam nome UUID); só o último trecho serve para casar. Ignora pastas, `__MACOSX/`, `.DS_Store` e arquivos ocultos. Confere a extensão (jpg, jpeg, png, webp, gif) e a assinatura do arquivo (`lib/imagem.js`).
- **Limites:** ZIP de até 20 MB, 200 arquivos, 5 MB por imagem e 100 MB descompactados (proteção contra ZIP bomba, conferida pelos tamanhos declarados antes de gravar qualquer coisa e reforçada na descompactação). Passou disso: `422 ZIP_MUITO_GRANDE`, pedindo para dividir em mais de um ZIP.
- **Memória:** o ZIP é gravado em disco (pasta oculta `.lote` dentro de `UPLOADS_DIR`, e não em `/tmp`, que em algumas distribuições é memória) e apagado ao fim da requisição; sobras de uma queda (arquivos com mais de 1 hora em `.lote`) são removidas na subida da API e no início de cada lote. A pasta e os demais arquivos ocultos nunca são servidos, contados, copiados pelo `uploads:mover` nem incluídos no backup. O diretório do ZIP é lido sem carregar o arquivo; cada imagem é descompactada e tratada uma por vez (`lib/zip.js`).
- **Relatório (200):** `total_arquivos`, `aplicadas`, `ignoradas_ja_tem_imagem`, `sem_produto`, `formato_invalido`, `grande_demais`, `duplicadas`, `falhas` (nomes), `arquivos_ignorados_do_sistema` e `listas_cortadas`. Cada lista de nomes tem no máximo 200 itens; se passar, `listas_cortadas` diz quais. Uma imagem com problema não derruba as outras.
- Usa o mesmo limitador das rotas de importação: o limite global por IP de `/api/v1` (as rotas de importação não têm limitador próprio).

---

## 17. Dados pessoais e privacidade (LGPD)

Esta seção descreve o que a API guarda e as medidas adotadas. Ela **não afirma conformidade total** com a LGPD: várias decisões dependem da empresa (veja [Pendências para uso real](#pendências-para-uso-real-pela-empresa)).

### Dados guardados e finalidade

| Dado | Onde fica | Finalidade |
|---|---|---|
| Nome, razão social, e-mail, CNPJ e telefone | `usuarios` | Cadastro e contato comercial |
| Endereços de entrega | `enderecos` | Entrega dos pedidos |
| Senha | `usuarios`, **somente o hash bcrypt** (a senha em si nunca é guardada) | Login |
| Pedidos, carrinho e favoritos | `pedidos`, `itens_pedido`, `carrinhos`, `favoritos` | Compra, histórico e "repetir pedido" |
| Eventos de navegação | `eventos` | Métricas: identificador de sessão anônimo, termo buscado, produto visto; `id_usuario` só se a pessoa estiver logada. **Não há IP nem user-agent.** |
| Auditoria | `auditoria` | Quem fez o quê, com os campos alterados. Chaves de senha, hash, token e segredo nunca entram |
| Notas da equipe sobre clientes e registro de contato de carrinho abandonado | `notas_cliente`, `carrinho_contatos` | Atendimento: texto livre, autor e data |
| Pedidos de nova senha do cliente | `pedidos_redefinicao_senha` | Avisar a equipe de que o cliente pediu uma nova senha: só o id do cliente, o status e as datas (nunca token nem link); pendentes viram `expirado` em 7 dias e os resolvidos são apagados em 30 |
| Links de redefinição de senha | `redefinicoes_senha` | Recuperar o acesso: **só o hash (SHA-256) do token**, nunca o token; validade curta (60 min), uso único, apagados pela limpeza diária 7 dias depois de expirarem ou serem usados (e junto com o usuário) |

O CNPJ identifica pessoa jurídica, mas **e-mail, telefone e nome de contato podem ser dados de pessoas físicas**, e o texto livre das notas e das observações de contato também pode conter dados pessoais.

### Medidas já existentes
- **Senha:** bcrypt. A API nunca devolve o hash.
- **Token JWT:** tem validade (8 h, ou `JWT_EXPIRES_IN`) e é conferido no banco a cada requisição: é recusado se o usuário foi desativado ou se a senha foi trocada depois da emissão do token.
- **Acesso:** a lista, os detalhes, o histórico e as notas de clientes são só da equipe (`/clientes/...`). O cliente acessa apenas a própria conta (`/minha-conta`) e os próprios pedidos; o pedido de outro cliente aparece como inexistente. Eventos são gravados sem IP.
- **Logs:** cada requisição registra apenas método, rota **sem query string**, status, duração e id do usuário, além do id da requisição. Não há corpo, senha nem IP.
- **Segredos:** o `.env` fica fora do Git. Cabeçalhos de segurança com `helmet` e limites de requisição por IP (e por usuário em rotas específicas).
- **HTTPS:** fica por conta da infraestrutura (proxy, balanceador); a API não termina TLS.

### Direitos do titular: como funciona hoje
- **Correção:** o cliente corrige nome, e-mail, telefone e endereços em `/minha-conta`. CNPJ e razão social só a equipe altera (`PUT /clientes/:id`).
- **Desativação:** a equipe desativa um cliente com `PUT /clientes/:id` e `ativo=false`. O cliente deixa de entrar e o histórico de pedidos é preservado.
- **Exclusão definitiva: não existe endpoint.** Se o titular pedir a eliminação dos dados, o procedimento é **manual**, feito por quem administra o banco, e **deve ser registrado** (quem pediu, quando, o que foi apagado ou anonimizado e por quem). Atenção aos pedidos, que têm valor de registro comercial, e às notas e à auditoria, que podem citar a pessoa.
- **Acesso e portabilidade:** não há exportação automática dos dados do titular; também é uma consulta manual no banco.

### Pendências para uso real pela empresa
Decisões da empresa, não do código:
1. Definir quem é o **responsável pelo tratamento** (e o contato do encarregado, se houver).
2. Definir o **prazo de retenção** dos dados (clientes inativos, eventos, auditoria, notas) e como a limpeza será feita; hoje só os eventos têm limpeza automática (job `limpeza-eventos`, apaga o que tem mais de 12 meses).
3. Publicar o texto da **política de privacidade** no site e, se couber, o aviso no cadastro.

---

## 18. Redefinição de senha

Quem esquece a senha não recebe e-mail: a equipe gera um **link de uso único** e o envia por WhatsApp; a própria pessoa escolhe a nova senha. Contrato das rotas em [API.md, seção 20](API.md#20-redefinição-de-senha-por-link-equipe-e-público).

### Fluxo
1. A equipe confirma quem é o cliente (por WhatsApp) e usa "Gerar link" (`POST /clientes/:id/redefinicao-senha`; para a equipe, o gestor usa `POST /admin/usuarios/:id/redefinicao-senha`). A API devolve **uma única vez** o `token` e `expira_em`.
2. A equipe envia o link. O front monta `/redefinir-senha?token=...`; a API só devolve o token e a validade.
3. O usuário abre o link (o front chama `POST /auth/redefinir-senha/validar`) e escolhe a nova senha (`POST /auth/redefinir-senha`). Não há login automático.

### Decisões de segurança
- **Token aleatório:** `crypto.randomBytes(32)` em base64url (43 caracteres, 256 bits), impossível de adivinhar; por isso o SHA-256 simples basta no banco.
- **Só o hash no banco:** `redefinicoes_senha.token_hash` (SHA-256 em hexadecimal, migration 024). Quem lê o banco ou um backup não consegue usar um link. O token em texto existe só na resposta de quem gera.
- **Uso único, inclusive com concorrência:** a transação bloqueia a linha do token (`FOR UPDATE`) e a do usuário; de duas requisições simultâneas, só uma troca a senha. Ao concluir (ou ao gerar um link novo), os outros links pendentes do usuário são marcados como usados.
- **Validade curta:** 60 minutos por padrão (`REDEFINICAO_SENHA_MINUTOS`, de 5 a 1440).
- **Sem diferenciar o motivo:** inexistente, expirado, já usado ou usuário inativo geram a mesma resposta (`422 TOKEN_INVALIDO`, mesma mensagem), e a validação devolve só `{ valido }`, sem nome nem dados do usuário.
- **Sessões antigas derrubadas:** a troca grava `senha_alterada_em` (mesmo helper da troca de senha), e os JWT emitidos antes passam a receber `401`.
- **Token fora da URL e dos logs:** viaja no corpo do POST; o log de requisições guarda só método, rota sem query string, status, duração e id do usuário (nada do corpo). A auditoria nunca recebe token nem hash (o helper descarta chaves com `token` e `hash`; há teste).
- **Limites:** gerar link, 20 por minuto por usuário; rotas públicas, 10 tentativas com falha a cada 15 minutos por IP (as duas dividem o contador; `valido: false` conta como falha). Como os demais limites, ficam na memória de cada instância.
- **Identidade:** a API não verifica quem pediu o link; quem confirma a identidade é a equipe, por WhatsApp. Gestor não gera link para a própria conta (usa a troca de senha normal).

### Administrador que perdeu a senha
Se o único gestor da equipe esquecer a senha, ninguém consegue gerar o link pela API. Quem tem acesso ao servidor (EC2, com o `.env` de produção, também contra o RDS) roda:
```bash
npm run redefinir-senha-admin -- --email maria@empresa.com.br
```
O comando **não pede nem recebe senha** (nem digitada, nem por argumento, nem por variável de ambiente; `--senha` é recusado). Ele gera um token de redefinição pelo **mesmo mecanismo e a mesma tabela** das rotas da equipe (só o hash no banco, validade de 60 minutos ou `REDEFINICAO_SENHA_MINUTOS`, uso único) e imprime **apenas o token e a validade**:
```
Token: q3Zc0m9J1x7bT2p8Hk5Wn4RvYd6LsAeUfGi_OjMtXyE
Validade: 2026-11-17T15:30:00.000Z (60 minutos)
```
Quem rodou o comando repassa o token ao administrador, que abre `/redefinir-senha?token=...` e escolhe a própria senha (a senha nunca passa pelo terminal nem por quem tem acesso ao servidor). Sem `--email`, o comando pergunta o e-mail. As mensagens de aviso saem no erro padrão, então a saída padrão traz só as duas linhas acima.
- Só vale para usuário **ativo** da equipe com `pode_gerenciar_equipe`; qualquer outro e-mail é recusado sem gravar nada.
- Invalida os tokens pendentes anteriores do administrador. A senha atual não muda até o token ser usado; ao usá-lo, as sessões abertas são encerradas, como em qualquer redefinição.
- Fica no log e na auditoria (`usuario.redefinicao_senha_gerada_por_terminal`, sem `id_usuario`, pois quem age é o terminal; `criado_por` fica nulo), com a validade e **nunca com o token**. O uso do token fica registrado como `usuario.senha_redefinida_por_link`.
- Quem digita o comando vê o token: rode só em sessão de terminal confiável e não deixe o token em histórico compartilhado ou chat além do necessário (ele vale 60 minutos e uma única vez).

### Pedido de nova senha pelo cliente (migrations 025 e 026)
Fecha o ciclo "cliente esqueceu a senha": **pedido registrado, aviso no painel e envio do link com um clique**. Contrato em [API.md, seção 20](API.md#20-redefinição-de-senha-por-link-equipe-e-público).

1. Na tela de login, o cliente informa o CNPJ (`POST /auth/redefinicao-senha/solicitar { documento }`).
2. O pedido fica **pendente** em `pedidos_redefinicao_senha` e o contador `redefinicoes_pendentes` de `GET /painel/contadores` acende o selo do menu.
3. A equipe abre a lista (`GET /redefinicoes-senha/pedidos`) e usa `POST /redefinicoes-senha/pedidos/:id/enviar-link`: **numa só transação** a API gera o link (reutilizando `gerarLink`, que invalida os links pendentes do cliente) e marca o pedido como atendido. A resposta traz o link, a validade, o telefone no formato do WhatsApp (só dígitos, DDI 55) e a mensagem pronta; o front abre o `wa.me` e a pessoa só aperta enviar. Pedido que a equipe não reconhece vira `dispensado`.

**Por que o último passo é de uma pessoa:** mandar a mensagem sozinho exigiria a **API oficial do WhatsApp Business** (conta verificada, modelos de mensagem aprovados pela Meta e custo por conversa). Fica como evolução futura; hoje o sistema gera tudo e deixa a conversa pronta.

**Decisões de segurança**
- **Resposta idêntica, sempre:** mesmo status e mesmo corpo para CNPJ existente, inexistente, de cliente inativo e de conta da equipe/gestor. Só **cliente ativo** gera pedido; equipe e gestor nunca (eles recuperam a senha pelo gestor ou por `npm run redefinir-senha-admin`). O formato inválido responde `422`, o que não revela existência.
- **Tempo:** a rota responde em no mínimo ~250 ms nos dois caminhos, para a latência não distinguir "achou" de "não achou". Nenhum log de erro ou resposta cita o CNPJ.
- **Limites de taxa** (`middlewares/seguranca.js`): **5 por IP a cada 15 min** e **3 por CNPJ por hora**, ajustáveis por `PEDIDO_SENHA_LIMITE_IP` e `PEDIDO_SENHA_LIMITE_CNPJ`. O limite por CNPJ vale também para CNPJ que não existe. A chave lê só o campo `documento` (`lib/chavePedidoSenha.js`): `seguranca.js` continua sem ler `req.body`.
- **Um pedido pendente por cliente:** garantido pelo banco (coluna gerada `pendente_de` com índice único), mesmo com pedidos simultâneos; pedido repetido só renova o `criado_em`.
- **Nada sensível guardado:** a tabela e a auditoria nunca têm token nem link; a trilha (`pedido_senha.criado`, `pedido_senha.link_enviado`, `pedido_senha.dispensado`) guarda só o id do pedido e a validade, e nem o CNPJ.
- **Link só na resposta de quem envia:** a listagem nunca devolve token nem link. O endereço usa `SITE_URL` (ou a origem do front, ou o host da API).

### Variáveis opcionais
| Variável | Padrão | Para que serve |
|---|---|---|
| `REDEFINICAO_SENHA_MINUTOS` | `60` | Validade do link, de 5 a 1440; fora disso a API não sobe |
| `PEDIDO_SENHA_LIMITE_IP` | `5` | Pedidos de nova senha por IP a cada 15 minutos (inteiro maior que zero) |
| `PEDIDO_SENHA_LIMITE_CNPJ` | `3` | Pedidos de nova senha por CNPJ informado por hora (inteiro maior que zero) |
| `SITE_URL` | — | Endereço público do site (sem caminho, ex.: `https://www.mantiqueira.com.br`) para montar o link; sem ela vale a origem de quem chama |

### Mensagem de credencial errada
Todo login que falha responde `401 CREDENCIAIS_INVALIDAS` com "CNPJ ou senha incorretos.", também quando quem tentou é da equipe (e-mail): a mensagem não cita e-mail e é a mesma para conta inexistente, senha errada ou conta inativa.

### Limpeza
O job `limpeza-eventos` (3h) também apaga, em lotes, os links expirados ou usados há mais de 7 dias (`limparRedefinicoesAntigas`, em `servicos/redefinicaoSenha.js`), marca como `expirado` os pedidos de nova senha pendentes há mais de 7 dias e apaga os pedidos resolvidos há mais de 30 dias (`pedidos_expirados` e `pedidos_removidos` no relatório). O `ultimo_resultado` do job traz `redefinicoes_senha.removidos`. Os links também caem junto com o usuário (`ON DELETE CASCADE`).

### Publicação
A migration 024 cria `redefinicoes_senha`; a 025 criou a tabela dos pedidos do cliente e a **026** a evolui para `pedidos_redefinicao_senha` (status e um único pendente por cliente), preservando os pedidos que já existirem. Depois de publicar o código, rode `npm run migrar` na nuvem, na ordem e com o snapshot do RDS descritos em [Na nuvem](#na-nuvem) (a 026 depende da 025 e DDL não é transacional).

---

## 19. Avisos ao cliente: notificações e WhatsApp

O aviso de mudança de status tem **duas camadas**:

1. **Notificação no site (automática).** `notificar(pedido, transacao)` em `servicos/pedidos.js` chama `notificarStatusPedido` (`servicos/notificacoes.js`) **dentro da mesma transação** de `avancarStatus` e `cancelarPedido`: se a mudança falhar, não sobra notificação; se a gravação da notificação falhar, a mudança de status é desfeita. Cada mudança cria uma linha em `notificacoes_cliente` ("Seu pedido #123 está Em Separação."). Criar o pedido não notifica. O cliente lê e marca como lida em `/minha-conta/notificacoes`. Não há push, e-mail nem SMS.
2. **WhatsApp (semiautomático).** `POST /pedidos/:id_pedido/avisar-cliente` monta a mensagem do status atual e o link `https://wa.me/55DDDNUMERO?text=...`; o front abre o link e a pessoa da equipe aperta enviar. Grava `pedidos.cliente_avisado_em` e `ultimo_status_avisado` e a auditoria `pedido.cliente_avisado`. `cliente_avisado` nas respostas é `ultimo_status_avisado = status` (mudou o status, volta a `false`). Telefone inválido: `422 TELEFONE_INVALIDO`.

**Ponto de extensão para envio automático (futuro).** `servicos/notificacoes.js` tem o mapa `PROVEDORES`, escolhido por `WHATSAPP_PROVIDER` (hoje só `nenhum`, o padrão; nenhum provedor externo é chamado). Para ligar a API oficial do WhatsApp Business: (1) implemente um módulo com `enviar({ telefone, mensagem, pedido })` que devolve uma Promise; (2) registre-o em `PROVEDORES` e acrescente o nome em `PROVEDORES_WHATSAPP` de `config/ambiente.js`; (3) defina as credenciais por variável de ambiente (nunca no código). O envio roda **depois do commit** (`transacao.afterCommit`), e uma falha do provedor só vai para o log: nunca desfaz a mudança de status. A notificação no site continua existindo com qualquer provedor.

---

## 20. Decisões do projeto

- **Valores financeiros fora do escopo.** Nenhuma resposta tem preço, total ou faturamento (pedidos, métricas, lista de separação, notificações). A negociação de valores acontece fora do site.
- **Cadastro de cliente 100% automático, sem aprovação.** Com o CNPJ válido (e ativo na Receita, quando `VALIDAR_CNPJ_RECEITA=true`), a conta já compra. A equipe acompanha os novos cadastros pelo painel. Tudo o que o cliente faz fica registrado (auditoria, histórico do pedido e histórico do cliente).
- **Carrinho, favoritos e pedido só com login.** O visitante navega no catálogo; carrinho (`/carrinho`) e favoritos (`/favoritos`) ficam no servidor, na conta do cliente.
- **O cliente nunca vê a quantidade exata em estoque**, nem em mensagens de erro: só a disponibilidade e a faixa. Só a equipe vê quantidades.
- **Aviso de status em duas camadas**: notificação no site automática + WhatsApp semiautomático; a API oficial do WhatsApp Business fica para o futuro ([seção 19](#19-avisos-ao-cliente-notificações-e-whatsapp)).
- **A senha dos usuários de teste não fica no repositório**: o `seed:dev` usa `SEED_SENHA` ou gera uma senha aleatória, mostrada uma vez no terminal.

---

## 21. Importação completa (planilha + fotos, em etapas)

Rotas em `/api/v1/importacoes` (só equipe; contrato em [API.md](API.md#21-importação-completa)). Código: `servicos/importacaoCompleta.js` (lote, etapas, desfazer, limpeza), `servicos/fotosImportacao.js` (fotos do ZIP) e o mesmo `servicos/importadorCatalogo.js` do fluxo antigo.

**Etapas:** `POST /previa` (envia planilha + ZIP opcional) → **prévia** (nada do catálogo é gravado) → resolver pendências (mapas, abreviações, nome por linha) e `POST /:id/reanalisar` → `POST /:id/confirmar` (roda em segundo plano) → opcional `POST /:id/desfazer`.

- **Prévia sem gravar:** a análise é a própria importação em modo simulação (transação desfeita no fim), então mostra exatamente o que a confirmação vai fazer. A única gravação da prévia são as **entradas pendentes** dos mapas (categorias do ERP e fabricantes novos), para a equipe poder mapeá-las antes de confirmar. Em `GET /:id`, as pendências já resolvidas somem na hora; `reanalisar` relê os arquivos guardados com os mapas e abreviações **atuais**.
- **Nome por linha:** `PATCH /:id/linhas/:linha { nome }` guarda o nome escolhido em `opcoes.nomes`; ele vale na reanálise e na confirmação.
- **Confirmação:** segura a mesma trava do MySQL das outras importações (`mantiqueira:importacao`); com outra rodando, `409 IMPORTACAO_EM_ANDAMENTO` e o lote continua em prévia. Responde `202` assim que o processamento começa. Etapa `produtos` (uma transação; antes do commit grava `importacoes_itens` com o estado anterior de cada produto criado ou alterado) e etapa `fotos` (uma por vez). `progresso` é atualizado no banco a cada 25 itens ou 500 ms. No fim, `concluida` (ou `falha` com `mensagem`), auditoria `importacao.confirmar` / `importacao.concluir` e os arquivos temporários são apagados.
- **Desfazer:** só o **último** lote concluído e ainda não desfeito (e sem outra importação de planilha concluída depois dele); senão `409 NAO_PODE_DESFAZER` com o motivo. Restaura **só os campos de catálogo** (`sku`, `nome`, `nome_erp`, `descricao`, `destaques`, `imagem_url`, `id_categoria`, `id_marca`, `estoque_minimo`, `multiplo_venda`, `ativo`, `codigo_barras`, `categoria_erp`, `fabricante_erp`) dos produtos alterados; remove os produtos **criados** pelo lote (o que já tem pedido é só **desativado**, com aviso) e apaga as fotos gravadas pelo lote. **Nunca** altera quantidade em estoque nem pedidos. Auditoria `importacao.desfazer`.
- **Fotos substituídas:** com `substituir_fotos=true`, a foto anterior (se era um upload) não é apagada na hora, para o desfazer poder voltar a ela; é apagada quando o lote deixa de ser o último (na conclusão do lote seguinte), se nenhum produto a usar.
- **Arquivos temporários:** ficam em `UPLOADS_DIR/.importacoes_tmp/<id_importacao>/` (planilha e `fotos.zip`); o envio é recebido em disco em `.importacoes_tmp/.recebendo/`. A pasta começa com ponto: o `express.static` não a serve, e o backup/`uploads:mover` não a copiam. Prévia esquecida expira em 24 h (job `limpeza-importacoes`).

**Limites:** planilha `.xlsx`/`.csv` até **10 MB** e 20.000 linhas; ZIP até **200 MB**, **5.000** arquivos de foto, 1 GB descompactado e 5 MB por imagem. Fotos JPG, PNG ou WEBP (extensão **e** assinatura conferidas); as mesmas proteções do envio em lote (ZIP bomba pelos tamanhos declarados, nomes internos nunca usados para gravar, `__MACOSX/` e ocultos ignorados). No Nginx, libere `client_max_body_size 215m` na rota da prévia ([Na nuvem](#na-nuvem)).

**Fotos do ZIP:** o nome do arquivo (sem pasta e sem extensão, sem diferenciar maiúsculas) casa primeiro com o **SKU** e depois com o **código de barras**, incluindo os produtos novos e os códigos que a própria planilha traz. Uma foto por produto (a primeira válida; as outras contam em `duplicadas`). Com `substituir_fotos=false` (padrão), produto que já tem foto não muda (`ja_tem_foto`). Produto sem foto continua publicado: `imagem_url: null` e `sem_foto: true` em todas as respostas, e o front desenha a imagem padrão.

**Redimensionamento:** o `sharp` **não** é dependência do projeto e não foi adicionado (é um pacote nativo pesado). As fotos são gravadas como vieram (até 5 MB cada). Melhoria futura: com `sharp`, reduzir para no máximo 1200 px e converter para WEBP antes de gravar.

**Avisos do painel:** `produto_sem_foto`, `produto_sem_categoria`, `mapa_pendente` e `importacao_aguardando` entram em `GET /painel/avisos` (e em `avisos_total`) quando a quantidade é maior que zero.

---

## 22. Mapas do ERP (categorias, fabricantes e abreviações)

Tabelas da migration 031, editáveis em `/api/v1/mapas` (equipe; contrato em [API.md](API.md#22-mapas-do-erp)). Toda alteração é auditada com `entidade = 'mapa_erp'`.

- **Leitura com cache curto:** o importador (upload, jobs, seed e importação completa) e a geração do nome leem os mapas e o dicionário do banco por `servicos/mapasErp.js`, com cache de 30 s **invalidado a cada edição** pela API (a mudança vale na hora).
- **Chave:** o nome do ERP normalizado (sem acento, minúsculas, espaços simples). Variantes de texto do ERP continuam separadas: "SABONETE LIQ." e "SABONETE LIQUIDO" são duas entradas.
- **Pendentes:** categoria do ERP ou fabricante que aparece numa importação e não está no mapa vira entrada com `id_categoria`/`id_marca` nulo (`pendente: true`). Pendências nunca bloqueiam a importação.
- **Carga inicial:** `seeds/mapa_categorias.csv` (colunas `categoria_erp;categoria;subcategoria`, caminho em `MAPA_CATEGORIAS`) e `config/abreviacoes.json` só são lidos pela migration 031 e por `npm run preparar` (ou `npm run mapas:carregar`). Editar esses arquivos depois **não muda nada** no sistema: use a tela de mapas.
- **Abreviações:** `tipo` `expandir` (palavra inteira vira a `expansao`), `ambigua` (nunca expandida; aparece nas pendências de nome) ou `minuscula` (fica em minúsculas no meio do nome). A `palavra` é guardada em maiúsculas, sem espaços.
