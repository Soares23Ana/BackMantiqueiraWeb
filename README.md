# Mantiqueira Distribuidora - API e Banco de Dados

API REST (Node.js/Express) e banco de dados (MySQL) da plataforma B2B da distribuidora Mantiqueira.
Qualquer visitante vê o catálogo; clientes entram com CNPJ para fazer pedidos, e a equipe entra com e-mail para gerenciar produtos, estoque, pedidos, clientes e conteúdo do site.

**Decisões do projeto**
* **Valores financeiros estão fora do escopo**: nenhuma resposta tem preço, total ou faturamento. A negociação de valores acontece fora do site.
* **Cadastro de cliente 100% automático, sem aprovação**: o cliente se cadastra com CNPJ e já pode comprar; a equipe só acompanha os novos cadastros (painel e `GET /clientes?novos_dias=7`). Tudo o que o cliente faz fica registrado (auditoria e histórico do pedido).
* **Carrinho, favoritos e pedido só com login**: o visitante vê o catálogo; carrinho e favoritos ficam no servidor, na conta do cliente.
* **O cliente nunca vê a quantidade exata em estoque**: só `disponivel`/`ultimas_unidades`/`indisponivel` e a faixa ("Mais de 50 disponíveis"), inclusive nas mensagens de erro. Só a equipe vê quantidades.
* **Aviso de status em duas camadas**: a notificação no site é automática (cada mudança de status); o WhatsApp é semiautomático (a API monta a mensagem e o link `wa.me`, a equipe aperta enviar). O envio pela API oficial do WhatsApp Business fica para o futuro (ponto de extensão `WHATSAPP_PROVIDER`).

## Tecnologias
* **Backend**: Node.js 20+, Express 5
* **Banco de dados**: MySQL 8 com Sequelize ORM (`mysql2` como driver) e migrations SQL numeradas
* **Segurança**: JWT (`jsonwebtoken`), criptografia de senhas (`bcrypt`), `helmet`, limite de requisições
* **Testes**: `node:test` + `supertest`

## Pré-requisitos
* Node.js 20 ou superior
* MySQL Server 8 (local) ou AWS RDS

## Instalação e `.env`
Copie o `.env.example` para `.env` e preencha. A API valida as variáveis ao iniciar e não sobe se algo estiver errado.

| Variável | Obrigatória |
|---|---|
| `JWT_SECRET` | Sempre. Pelo menos 32 caracteres, longa e aleatória |
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Em produção (em desenvolvimento, o padrão é `localhost`, `root`, senha vazia e `mantiqueira_db`) |

Para gerar o `JWT_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

> **O `.env` nunca vai para o Git.** Ele tem senhas e segredos e já está no `.gitignore`. Para mostrar à equipe quais variáveis existem, use o `.env.example`.

As variáveis opcionais (limites, CORS, jobs, logs etc.) estão no [guia técnico](docs/GUIA_TECNICO.md#1-variáveis-de-ambiente).

## Como rodar
```bash
npm install             # dependências
npm run preparar        # prepara o banco: migrations pendentes + mapas do ERP e abreviações (pode rodar várias vezes)
npm run seed:catalogo   # catálogo inicial (seeds/catalogo_inicial.csv)
npm run seed:dev        # usuários de teste (a senha aparece no terminal ao rodar o seed)
npm run seed:demo       # banners, campanha, contatos e pedidos de demonstração
npm run dev             # API em http://localhost:3000 (a API fica em /api/v1)
npm test                # testes (usam o banco mantiqueira_test, apagado e recriado a cada execução)
npm run uploads:mover   # copia as fotos de publico/uploads para a pasta definida em UPLOADS_DIR
npm run backup:fotos    # gera um ZIP com a cópia de segurança das fotos enviadas
npm run redefinir-senha-admin   # só no servidor: gera o token para um administrador que perdeu a senha escolher outra
```

Os seeds podem rodar várias vezes. O `seed:dev` e o `seed:demo` se recusam a rodar em produção ou contra o RDS.

Em produção (ex.: AWS), não use os seeds de teste: crie o primeiro administrador com `npm run criar-admin`, como descrito em [Primeiro acesso em produção](docs/GUIA_TECNICO.md#10-primeiro-acesso-em-produção).

Senha esquecida: o cliente pede a nova senha na tela de login (`POST /api/v1/auth/redefinicao-senha/solicitar`), a equipe vê o pedido no painel e usa `POST /api/v1/redefinicoes-senha/pedidos/:id/enviar-link`, que gera o link e deixa a conversa do WhatsApp pronta. Ou a equipe gera um link de uso único (`POST /api/v1/clientes/:id/redefinicao-senha`, ou `/admin/usuarios/:id/redefinicao-senha` para a equipe) e a própria pessoa escolhe a nova senha, sem e-mail ([Redefinição de senha](docs/GUIA_TECNICO.md#18-redefinição-de-senha)). Se o único administrador perder a senha, rode `npm run redefinir-senha-admin -- --email x@y.com` no servidor: o comando não pede senha, só imprime um token (e a validade, 60 minutos) para repassar ao administrador, que escolhe a própria senha em `/redefinir-senha?token=...`. Atualizando uma nuvem existente: as migrations 024 a 026 criam as tabelas `redefinicoes_senha` e `pedidos_redefinicao_senha`, então rode `npm run preparar` (aplica a 025 e a 026 em ordem; confira com `npm run migrar:status` e faça snapshot do RDS antes, pois DDL no MySQL não é transacional). Selo de pedidos do menu: a migration 027 adiciona `pedidos.visto_em`/`visto_por` e marca os pedidos existentes como vistos (o selo conta só os pedidos que a equipe ainda não abriu; veja o [Guia técnico](docs/GUIA_TECNICO.md#pedidos-não-vistos-selo-do-menu)). Notificações e aviso por WhatsApp: a migration 028 cria `notificacoes_cliente` e adiciona `pedidos.cliente_avisado_em`/`ultimo_status_avisado`; a 029 cria um índice em `itens_pedido` para as ordenações "Mais pedidos". Importação completa: as migrations 030 a 032 adicionam o código de barras e os textos do ERP em `produtos`, os mapas do ERP e as abreviações no banco e os lotes de importação.

**Preparar o banco é um comando só: `npm run preparar`** (migrations pendentes + carga dos mapas, idempotente). Use na instalação nova, ao atualizar a nuvem (faça **snapshot do RDS antes**: DDL no MySQL não é transacional) e depois de restaurar o `BancoMantiqueira.sql`. Se faltar alguma migration, `GET /saude/detalhado` avisa "migrations pendentes: rode npm run preparar" e as telas respondem `503 MIGRATIONS_PENDENTES` em vez de `500`. (`npm run migrar` e `npm run mapas:carregar` continuam existindo separados.) Na nuvem, atrás do Nginx, defina `TRUST_PROXY=1` e `SITE_URL` no `.env` (trecho do Nginx no [Guia técnico](docs/GUIA_TECNICO.md#na-nuvem)); `GET /saude/detalhado` avisa se faltarem.

## Fotos dos produtos
* As fotos enviadas ficam na pasta definida por `UPLOADS_DIR` (em produção, fora do projeto).
* O gestor troca a foto de um produto enviando o arquivo (`POST /produtos/:id/imagem`), colando o link da imagem (`POST /produtos/:id/imagem/link`, com proteção contra acesso à rede interna), enviando um ZIP com várias fotos nomeadas pelo SKU ou pelo código de barras (`POST /produtos/imagens/lote`) ou junto com a planilha na importação completa (`POST /importacoes/previa`).
* Produto sem foto continua publicado: a API devolve `imagem_url: null` e `sem_foto: true`, e o front mostra a imagem padrão. A fila de produtos sem foto é `GET /produtos/sem-foto`.
* As fotos não são redimensionadas (o `sharp` não faz parte das dependências); melhoria futura registrada no guia técnico.
* A cópia de segurança é gerada por `npm run backup:fotos`.
* Detalhes nas seções [14](docs/GUIA_TECNICO.md#14-fotos-enviadas-uploads), [15](docs/GUIA_TECNICO.md#15-cópia-de-imagem-a-partir-de-um-link) e [16](docs/GUIA_TECNICO.md#16-envio-em-massa-de-fotos-por-zip) do guia técnico.

## Usuários de teste
Criados pelo `seed:dev`. **A senha aparece no terminal ao rodar o seed**: sem `SEED_SENHA` no `.env`, o seed gera uma senha aleatória e a mostra uma única vez (anote); com `SEED_SENHA`, todos usam a senha definida ali. A senha só é aplicada aos usuários criados naquela execução; `npm run seed:dev -- --redefinir-senhas` troca a senha dos que já existiam.

| Perfil | Login | Observação |
|---|---|---|
| equipe | `admin@mantiqueira.com` | Administrador, pode gerenciar a equipe |
| equipe | `gerente@mantiqueira.com` | Gerente |
| equipe | `funcionario@mantiqueira.com` | Estoquista |
| cliente | CNPJ `11.222.333/0001-81` | Mercadinho da Esquina, com endereço e os pedidos do `seed:demo` |

> **Esses usuários são só para desenvolvimento.** Nunca os crie em produção (o seed se recusa a rodar em produção e contra o RDS).

## Novidades desta versão (resumo)
* **Importação completa em etapas** (`/importacoes`): planilha + ZIP de fotos → prévia sem gravar → pendências → confirmar em segundo plano (com progresso) → desfazer a última. Modelos `.xlsx` para baixar e relatório CSV. Formato da planilha e apelidos de colunas em [API §21](docs/API.md#21-importação-completa) e no [guia técnico](docs/GUIA_TECNICO.md#7-importação-de-catálogo-planilhas-xlsx-e-csv).
* **Mapas do ERP no banco** (`/mapas`): categorias do ERP, fabricantes e abreviações editáveis pela equipe; os arquivos do `seeds/` e do `config/` viraram só a carga inicial.
* **Código de barras** (EAN/GTIN) nos produtos, com busca; `sem_foto` em todo produto; filtros `sem_foto`/`sem_categoria`; 4 avisos novos no painel; job `limpeza-importacoes`.
* Notificações no site para o cliente (`/minha-conta/notificacoes`) a cada mudança de status, e aviso por WhatsApp montado pela API (`POST /pedidos/:id/avisar-cliente`).
* Painel: caixa "O que precisa de atenção" (`GET /painel/avisos`) e pedidos parados (`GET /pedidos?parado=true`, configuração `horas_pedido_parado`).
* Catálogo: "Já comprei" (`ja_comprei=true`), "Mais pedidos" (`ordenar=mais_pedidos`) e "Meus mais pedidos" (`ordenar=meus_mais_pedidos`).
* Entrega: só dias úteis (`GET /pedidos/datas-entrega`, configuração `prazo_minimo_dias_uteis`, feriados nacionais).
* Separação: folha para vários pedidos (`GET /pedidos/lista-separacao`).
* Métricas: produtos parados (`GET /metricas/produtos-parados`).
* Login: limite também por CNPJ/e-mail (`LOGIN_LIMITE_IDENTIFICADOR`) e mensagem única "CNPJ ou senha incorretos.".
* O que mudou para atualizar o Guia em PDF: [`docs/ATUALIZACOES_GUIA.md`](docs/ATUALIZACOES_GUIA.md).

## Documentação
* [`docs/API.md`](docs/API.md): contrato completo da API, com convenções, exemplos de requisição e resposta de cada endpoint e limitações conhecidas.
* [`docs/GUIA_TECNICO.md`](docs/GUIA_TECNICO.md): variáveis opcionais, migrations, seeds, servidor, CORS, importação de CSV, importação completa e mapas do ERP (limites e Nginx), jobs agendados, saúde, fotos enviadas, backup das fotos, dados pessoais e privacidade (LGPD) e redefinição de senha.
* [`docs/MAPA_FRONT_API.md`](docs/MAPA_FRONT_API.md): cada tela do front, os endpoints que ela usa e o que o front precisa mudar.
* [`docs/ATUALIZACOES_GUIA.md`](docs/ATUALIZACOES_GUIA.md): lista, por seção, do que mudou nesta versão (para atualizar o Guia em PDF).
