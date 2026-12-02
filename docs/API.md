# API Mantiqueira — contrato para o front-end

Versão da API: **v1**. Os exemplos abaixo foram capturados da API rodando com o catálogo do seed.
Para ter banners, campanha, contatos e pedidos em todos os status no ambiente local, rode `npm run seed:catalogo`, `npm run seed:dev` e `npm run seed:demo` (detalhes no [guia técnico](GUIA_TECNICO.md#3-dados-de-teste-seeds)).

## Sumário
1. [Convenções](#1-convenções)
2. [Autenticação e conta](#2-autenticação-e-conta)
3. [Produtos (vitrine e gestão)](#3-produtos)
4. [Categorias e marcas](#4-categorias-e-marcas)
5. [Importação de catálogo](#5-importação-de-catálogo)
6. [Pedidos](#6-pedidos)
7. [Clientes (área do gestor)](#7-clientes)
8. [Gestão da equipe](#8-gestão-da-equipe)
9. [Painel](#9-painel)
10. [CMS: banners e blocos](#10-cms)
11. [Configurações](#11-configurações)
12. [Saúde](#12-saúde)
13. [Limitações conhecidas](#13-limitações-conhecidas)
14. [Campanhas](#14-campanhas)
15. [Eventos e métricas](#15-eventos-e-métricas)
16. [Consultas externas (CEP e CNPJ)](#16-consultas-externas)
17. [Carrinho e favoritos](#17-carrinho-e-favoritos)
18. [Carrinhos abandonados](#18-carrinhos-abandonados-equipe)
19. [Suporte: notas e auditoria](#19-suporte-notas-do-cliente-e-auditoria-equipe)
20. [Redefinição de senha por link](#20-redefinição-de-senha-por-link-equipe-e-público)
21. [Importação completa (planilha + fotos)](#21-importação-completa)
22. [Mapas do ERP](#22-mapas-do-erp)

---

## 1. Convenções

### URL base
- API: `http://localhost:3000/api/v1` (em produção, o domínio da EC2/Nginx + `/api/v1`).
- Exceções fora de `/api/v1`: `GET /saude`, `GET /saude/detalhado` e os arquivos enviados em `GET /arquivos/uploads/...`.
- CORS: liberadas por padrão `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`, `http://localhost:3000` e `http://localhost:3001`, com credenciais; outras origens entram por `CORS_ORIGINS` no servidor (ver [guia técnico](GUIA_TECNICO.md#6-cors)). Cabeçalhos aceitos: `Authorization`, `Content-Type`, `X-Request-Id`, `Idempotency-Key`.
- Imagens: `imagem_url` começando com `/img/` é do **front** (pasta pública do React); começando com `/arquivos/` é da **API** (prefixe com o endereço da API).

### Autenticação
Envie o token do login em todas as rotas protegidas:
```
Authorization: Bearer <token>
```
O token vale **8 horas** (configurável no servidor por `JWT_EXPIRES_IN`). A cada requisição a API confere se o usuário existe e está ativo; usuário desativado perde o acesso na hora (`401`). Trocar a senha (em `PATCH /minha-conta/senha`, pelo link de [redefinição](#20-redefinição-de-senha-por-link-equipe-e-público), pela senha temporária de `PUT /clientes/:id/senha` ou pelo gestor em `PATCH /admin/usuarios/:id`) invalida todos os tokens emitidos antes da troca (`401 NAO_AUTENTICADO`).

### Perfis
| Perfil (`usuario.tipo`) | Entra com | Acesso |
|---|---|---|
| `cliente` | CNPJ + senha | Vitrine, checkout, os próprios pedidos e a própria conta |
| `equipe` | e-mail + senha | Toda a área do gestor. `cargo` é texto livre e não muda permissões |
| `equipe` com `pode_gerenciar_equipe: true` | e-mail + senha | Tudo da equipe + gestão de usuários (`/admin`) |

Todos os usuários da equipe têm as mesmas permissões na área do gestor (produtos, estoque, categorias e marcas, pedidos, clientes, painel e CMS); a única exceção é a gestão de usuários, que exige `pode_gerenciar_equipe` (devolvido no login e em `/auth/me` para o front decidir se mostra o menu). Desativar alguém ou mudar o perfil vale na próxima requisição, sem esperar o token expirar.

Na coluna **Perfil** das tabelas: **público** (sem token), **logado** (qualquer perfil), **cliente**, **equipe**, **gestor da equipe** (equipe com `pode_gerenciar_equipe`), **exclusão** (equipe com `pode_excluir` + senha; ver abaixo).

### Exclusões: permissão `pode_excluir` e senha de confirmação
Excluir **banners, campanhas, blocos do CMS (inclusive página inicial e pop-up), entradas dos mapas do ERP (categorias, fabricantes, regras de marca, abreviações), notas de cliente, categorias, subcategorias e marcas, a foto de um produto (pelo `DELETE /produtos/:id/imagem` ou tirando-a no `PUT`/`PATCH`) e um produto de vez** exige:
1. a permissão **`pode_excluir`** do usuário (equipe). Vem `true` para quem já gerencia a equipe (migration 035) e é concedida ou retirada só por quem gerencia a equipe, em `PATCH /admin/usuarios/:id` ([seção 8](#8-gestão-da-equipe)). Vem no login e em `/auth/me`, para o front mostrar ou esconder os botões de excluir;
2. a **senha de login** de quem está excluindo, conferida no back, em `senha_confirmacao` no corpo JSON **ou** no cabeçalho `X-Senha-Confirmacao` (o cabeçalho `senha_confirmacao` também é aceito, mas o Nginx descarta cabeçalhos com "_" por padrão: prefira `X-Senha-Confirmacao` ou o corpo). A senha nunca vai para a auditoria.

| Situação | Resposta |
|---|---|
| Sem token / cliente | `401 NAO_AUTENTICADO` / `403 ACESSO_NEGADO` (como antes) |
| Equipe sem `pode_excluir` | `403 SEM_PERMISSAO_EXCLUIR` "Você não tem permissão para excluir. Peça a quem gerencia a equipe para liberar na tela Equipe." (a senha nem é conferida) |
| Sem a senha | `401 SENHA_CONFIRMACAO_INVALIDA` "Para excluir, confirme com a sua senha de login." (`detalhes[0].campo`: `senha_confirmacao`) |
| Senha errada | `401 SENHA_CONFIRMACAO_INVALIDA` "Senha incorreta. A exclusão não foi feita." |
| Senhas erradas demais | `429 MUITAS_TENTATIVAS` "Muitas tentativas com a senha errada. Tente novamente em alguns minutos." Mesmo limite do login (`LOGIN_LIMITE`, 10 em 15 min), por usuário; a senha certa não conta e zera o contador |

`401 SENHA_CONFIRMACAO_INVALIDA` **não** é sessão expirada: o front mostra o erro no campo de senha e não desloga. Depois da senha certa, a rota responde como sempre (`404` se já não existe etc.).

### Formato de erro
Todo erro segue o mesmo formato (`detalhes` é opcional). `request_id` é o `X-Request-Id` da requisição (o mesmo cabeçalho da resposta): informe-o ao suporte para achar o log.
```json
{ "sucesso": false, "mensagem": "Texto para mostrar ao usuário.", "codigo": "CODIGO_ESTAVEL", "detalhes": [], "request_id": "3f0c8e0e-7a55-4f1c-9d2b-0a1b2c3d4e5f" }
```
Erros de validação de formulário (`422 VALIDACAO`) trazem **todos** os campos com problema:
```json
{
  "sucesso": false,
  "mensagem": "CNPJ inválido.",
  "codigo": "VALIDACAO",
  "detalhes": [
    { "campo": "cnpj", "mensagem": "CNPJ inválido." },
    { "campo": "telefone", "mensagem": "Informe o telefone com DDD (10 ou 11 dígitos)." },
    { "campo": "endereco", "mensagem": "O endereço é obrigatório." }
  ]
}
```

| Status | Códigos mais comuns |
|---|---|
| 400 | `REQUISICAO_INVALIDA`, `JSON_INVALIDO`, `FILTRO_INVALIDO`, `PAGINACAO_INVALIDA` |
| 401 | `NAO_AUTENTICADO` (token ausente, expirado ou usuário inativo), `CREDENCIAIS_INVALIDAS` (login), `SENHA_CONFIRMACAO_INVALIDA` (exclusão sem a senha ou com a senha errada; não desloga) |
| 403 | `ACESSO_NEGADO` (mensagem sempre "Acesso negado."), `SEM_PERMISSAO_EXCLUIR` (exclusão sem `pode_excluir`) |
| 404 | `NAO_ENCONTRADO`, `ROTA_NAO_ENCONTRADA`, `PRODUTO_NAO_ENCONTRADO`, `PEDIDO_NAO_ENCONTRADO`, `ENDERECO_NAO_ENCONTRADO`, `USUARIO_NAO_ENCONTRADO`, `CEP_NAO_ENCONTRADO`, `CNPJ_NAO_ENCONTRADO` |
| 409 | `CONFLITO` e os específicos de cada rota (ex.: `ITENS_INDISPONIVEIS`, `TRANSICAO_INVALIDA`) |
| 413 | `CORPO_MUITO_GRANDE` |
| 422 | `VALIDACAO`, `CSV_INVALIDO`, `ENDERECO_OBRIGATORIO`, `CNPJ_NAO_ENCONTRADO` e `CNPJ_INATIVO` (cadastro com consulta à Receita) |
| 429 | `LIMITE_REQUISICOES`, `MUITAS_TENTATIVAS` (login/cadastro) |
| 500 | `ERRO_INTERNO` (a mensagem nunca expõe detalhes internos) |
| 503 | `BANCO_INDISPONIVEL`, `SERVICO_INDISPONIVEL` (serviço externo de CEP ou CNPJ fora do ar) |

### Listas paginadas
Parâmetros `pagina` (padrão 1) e `limite` (padrão e máximo variam por rota). Resposta:
```json
{ "produtos": [ ... ], "paginacao": { "total": 38, "pagina": 1, "limite": 24, "total_paginas": 2 } }
```

### Outros
- Datas e horas nas respostas: ISO 8601 em UTC (`2026-10-26T23:27:34.000Z`). Campos só de data (`data_entrega_desejada`): `AAAA-MM-DD`.
- Envie JSON em UTF-8 (`Content-Type: application/json`). Corpo máximo: 200 KB.
- Toda resposta tem o cabeçalho `X-Request-Id`; informe-o ao relatar um erro.
- Limite geral: 600 requisições por minuto por IP em `/api/v1` (configurável por `LIMITE_GLOBAL`). Login tem limite próprio (10 tentativas com falha a cada 15 min) e cadastro também (10 por hora).
- **Nenhuma resposta tem valores financeiros** (preço, total, desconto). O `preco` do produto só aparece para a equipe.
- Campos sempre em `snake_case`. CNPJ sempre formatado nas respostas (`11.222.333/0001-81` ou `12.ABC.345/01DE-35`); nas requisições, aceito com ou sem pontuação e em maiúsculas ou minúsculas.
- **CNPJ alfanumérico**: desde julho de 2026 a Receita emite CNPJs com letras nas 12 primeiras posições; os 2 dígitos verificadores continuam numéricos. A API aceita os dois tipos em cadastro, login, `PUT /clientes/:id` e buscas. Normaliza para maiúsculas sem pontuação (`12.abc.345/01de-35` → `12ABC34501DE35`) e confere o dígito verificador por módulo 11, com cada caractere valendo o código ASCII − 48. No front, o campo de CNPJ precisa aceitar letras.
- Clientes (em `/clientes` e no `cliente` dos pedidos) trazem `nome_exibicao`: a razão social quando houver, senão o nome do responsável. Use esse campo para exibir o cliente.

---

## 2. Autenticação e conta

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| POST | `/auth/register` | público | Cadastro de cliente |
| POST | `/auth/login` | público | Login de cliente (CNPJ) ou equipe (e-mail) |
| POST | `/auth/redefinir-senha/validar` | público | Confere se o link de redefinição ainda vale ([seção 20](#20-redefinição-de-senha-por-link-equipe-e-público)) |
| POST | `/auth/redefinir-senha` | público | Troca a senha com o link de uso único (seção 20) |
| GET | `/auth/me` | logado | Dados do usuário do token |
| GET | `/minha-conta` | logado | Perfil e endereços |
| PATCH | `/minha-conta` | logado | Altera nome, e-mail e telefone |
| PATCH | `/minha-conta/senha` | logado | Troca a senha |
| GET | `/minha-conta/enderecos` | cliente | Lista endereços |
| POST | `/minha-conta/enderecos` | cliente | Adiciona endereço |
| PATCH | `/minha-conta/enderecos/:id_endereco` | cliente | Edita endereço |
| DELETE | `/minha-conta/enderecos/:id_endereco` | cliente | Remove endereço |
| GET | `/minha-conta/notificacoes` | cliente | Notificações no site (status dos pedidos) |
| GET | `/minha-conta/notificacoes/contador` | cliente | Só o número de não lidas |
| PATCH | `/minha-conta/notificacoes/:id/lida` | cliente | Marca uma como lida |
| POST | `/minha-conta/notificacoes/marcar-todas-lidas` | cliente | Marca todas como lidas |

### POST /auth/register
Sempre cria um **cliente**. Todos os campos são obrigatórios, exceto `complemento` e `referencia` do endereço. O CNPJ (numérico ou alfanumérico) pode vir com ou sem pontuação e em minúsculas, precisa ter dígitos verificadores válidos e é gravado normalizado (14 caracteres, maiúsculas, sem pontuação). A senha tem de 8 a 72 caracteres. O endereço vira o principal; outros são adicionados em `/minha-conta/enderecos`. Limite: 10 cadastros por hora por IP.
```json
{
  "cnpj": "11.222.333/0001-81",
  "nome": "Maria Souza",
  "email": "compras@mercadinho.com",
  "telefone": "(19) 99999-0000",
  "senha": "Senha@Forte1",
  "endereco": {
    "cep": "13870-000", "logradouro": "Rua das Flores", "numero": "100", "complemento": "Sala 2",
    "bairro": "Centro", "cidade": "São João da Boa Vista", "estado": "SP", "referencia": "Ao lado da padaria"
  }
}
```
`201`:
```json
{ "mensagem": "Cadastro realizado com sucesso. Entre com o CNPJ e a senha.", "id_usuario": 2 }
```
Erros: `422 VALIDACAO` (campos com prefixo `endereco.` para o endereço, ex.: `endereco.cep`), `409 CNPJ_JA_CADASTRADO`, `409 EMAIL_JA_CADASTRADO`, `429 MUITAS_TENTATIVAS`. Campos fora da lista (ex.: `tipo`, `razao_social`) são recusados com `422`.

**Consulta à Receita Federal** (ligada em produção pela variável `VALIDAR_CNPJ_RECEITA`; desligada em desenvolvimento e testes). Depois de validar o formato, a API consulta o CNPJ e:
- grava a `razao_social` vinda da Receita (o cliente não envia razão social);
- `422 CNPJ_NAO_ENCONTRADO` "CNPJ não encontrado na Receita Federal." (campo `cnpj`);
- `422 CNPJ_INATIVO` quando a situação não é `ATIVA`, informando a situação na mensagem (ex.: `"BAIXADA"`, `"SUSPENSA"`, `"INAPTA"`);
- `503 SERVICO_INDISPONIVEL` "Não foi possível validar o CNPJ agora. Tente novamente em instantes." quando os serviços de consulta estão fora do ar. Nada é gravado.
- **CNPJ alfanumérico (com letras)**: se a Receita não o encontrar ou os serviços recusarem o formato (HTTP 400), o cadastro **não é bloqueado**, pois os serviços podem ainda não indexar esse formato. O cliente é gravado normalmente, sem `razao_social`, e a equipe pode revisá-lo em `GET /clientes?novos_dias=N`. Se a Receita encontrar o CNPJ alfanumérico, vale a regra normal: inativo é recusado (`422 CNPJ_INATIVO`) e ativo grava a razão social dela. CNPJ só com números segue as regras acima, sem exceção.

Para mostrar o nome da empresa antes de enviar o cadastro, use `GET /cnpj/:cnpj` ([consultas externas](#16-consultas-externas)). Não há aprovação manual: com o CNPJ ativo, a conta já entra.

### POST /auth/login
```json
{ "identificador": "11.222.333/0001-81", "senha": "Senha@Forte1" }
```
- Com `@`: procura o e-mail **só na equipe**. Sem `@`: exige CNPJ válido e procura **só nos clientes**.
- `200`:
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "usuario": { "id": 2, "nome": "Maria Souza", "email": "compras@mercadinho.com", "tipo": "cliente", "pode_gerenciar_equipe": false, "pode_excluir": false }
}
```
- **Qualquer falha** (formato, usuário inexistente, perfil errado, senha errada, inativo) devolve o mesmo `401`, no mesmo tempo de resposta (não revela quais CNPJs ou e-mails existem). A mensagem é a mesma também para o e-mail da equipe (não cita e-mail):
```json
{ "sucesso": false, "mensagem": "CNPJ ou senha incorretos.", "codigo": "CREDENCIAIS_INVALIDAS" }
```
- **Três limites de falhas**, todos com a mesma resposta `429 MUITAS_TENTATIVAS` "Muitas tentativas de login. Tente novamente em alguns minutos." (inclusive com a senha certa) até a janela de 15 minutos passar:
  - **por par IP + identificador**: 10 falhas em 15 minutos para o mesmo CNPJ ou e-mail **vindo do mesmo IP** (`LOGIN_LIMITE`). Assim, vários clientes atrás do mesmo IP (mesma rede, mesmo provedor) **não se bloqueiam**: só aquele CNPJ naquele IP fica travado. Um login certo zera o par;
  - **trava larga por IP**: 100 falhas em 15 minutos do mesmo IP, somando todos os identificadores (`LOGIN_LIMITE_IP`). Só para quem testa muitos CNPJs diferentes; logins certos não contam;
  - **por identificador**: 10 falhas em 15 minutos para o mesmo CNPJ ou e-mail digitado, de qualquer IP (`LOGIN_LIMITE_IDENTIFICADOR`). A chave é o identificador em minúsculas; sem `@`, só letras e números (`11.222.333/0001-81` e `11222333000181` são a mesma). Vale para identificador que não existe, então o `429` não revela se a conta existe. Um login certo **zera** o contador daquele identificador; outro identificador no mesmo IP continua podendo tentar.
  - **Limitação conhecida:** quem souber o CNPJ de um cliente consegue travar o login dele por 15 minutos errando a senha de propósito ([limitações](#13-limitações-conhecidas)).
- O front decide o destino pelo `tipo` e mostra o menu de gestão de usuários se `pode_gerenciar_equipe` for `true`.

### GET /auth/me
```json
{ "id": 1, "nome": "Administrador", "email": "admin@mantiqueira.com", "tipo": "equipe", "pode_gerenciar_equipe": true, "pode_excluir": true }
```

### GET /minha-conta
```json
{
  "conta": {
    "id_usuario": 2, "nome": "Maria Souza", "email": "compras@mercadinho.com", "telefone": "19999990000",
    "tipo": "cliente", "razao_social": null, "cnpj": "11.222.333/0001-81", "cargo": null,
    "criado_em": "2026-10-26T23:27:34.000Z",
    "enderecos": [
      { "id_endereco": 1, "cep": "13870-000", "logradouro": "Rua das Flores", "numero": "100", "complemento": null,
        "bairro": "Centro", "cidade": "São João da Boa Vista", "estado": "SP", "referencia": null, "principal": true }
    ]
  }
}
```

### PATCH /minha-conta
Corpo com um ou mais de `nome`, `email`, `telefone`. CNPJ e razão social só pela equipe (`422` se enviados). `200`: `{ "mensagem": "Dados atualizados.", "conta": { ... } }`. `409 EMAIL_JA_CADASTRADO`.

### PATCH /minha-conta/senha
```json
{ "senha_atual": "Senha@Forte1", "nova_senha": "NovaSenha@2" }
```
`200`: `{ "mensagem": "Senha alterada." }`. Senha atual errada: `422 VALIDACAO` no campo `senha_atual`.
Depois da troca, **todos os tokens emitidos antes dela deixam de valer, inclusive o da sessão atual**: as próximas requisições com ele recebem `401 NAO_AUTENTICADO`. Mande o usuário para o login (agora com a senha nova).

### Notificações no site (cliente)
Criadas automaticamente a cada mudança de status e cancelamento dos pedidos do cliente (nunca pela criação do pedido). Cada cliente vê **só as próprias**; equipe recebe `403`.

**`GET /minha-conta/notificacoes?pagina=&limite=`** (padrão 20, máximo 100), mais recentes primeiro:
```json
{
  "notificacoes": [
    { "id_notificacao": 8, "id_pedido": 31, "tipo": "status_pedido", "titulo": "Pedido #31: Em Separação",
      "mensagem": "Seu pedido #31 está Em Separação.", "lida": false, "lida_em": null, "criado_em": "2026-12-01T13:00:00.000Z" }
  ],
  "nao_lidas": 3,
  "paginacao": { "total": 12, "pagina": 1, "limite": 20, "total_paginas": 1 }
}
```
`tipo` hoje é sempre `status_pedido`. Textos: "Seu pedido #N está Aguardando Separação." / "está Em Separação." / "Saiu para Entrega." / "foi Entregue." / "foi cancelado. Motivo: ..." (títulos "Pedido #N: <status>" e "Pedido #N cancelado").

**`GET /minha-conta/notificacoes/contador`**: `{ "nao_lidas": 3 }` (para o selo do sino; consulta leve).

**`PATCH /minha-conta/notificacoes/:id/lida`** (sem corpo): `200 { "mensagem": "Notificação marcada como lida.", "notificacao": { ... }, "nao_lidas": 2 }`. Repetir não muda o `lida_em`. Notificação de outro cliente ou inexistente: `404 NAO_ENCONTRADO`.

**`POST /minha-conta/notificacoes/marcar-todas-lidas`** (sem corpo): `200 { "mensagem": "Notificações marcadas como lidas.", "marcadas": 2, "nao_lidas": 0 }`.

### Endereços (cliente)
- `POST /minha-conta/enderecos`: mesmos campos do endereço do cadastro, mais `principal` (boolean). O primeiro endereço é sempre o principal; marcar `principal: true` desmarca os outros. Máximo 20 (`409 LIMITE_ENDERECOS`). `201`: `{ "mensagem": "Endereço adicionado.", "endereco": { ... } }`.
- `PATCH /minha-conta/enderecos/:id_endereco`: só os campos enviados. Para trocar o principal, marque outro com `principal: true`.
- `DELETE /minha-conta/enderecos/:id_endereco`: não remove o último (`409 ULTIMO_ENDERECO`). Se remover o principal, o mais antigo assume.
- `GET /minha-conta/enderecos`: `{ "enderecos": [ ... ] }`, o principal primeiro.

---

## 3. Produtos

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/produtos` | público | Vitrine com busca, filtros, ordenação e paginação |
| GET | `/produtos/sugestoes?busca=` | público | Autocomplete |
| GET | `/produtos/filtros` | público | Contagens para os filtros |
| GET | `/produtos/:id` | público | Um produto (id numérico ou SKU) |
| POST | `/produtos` | equipe | Cadastra |
| PUT | `/produtos/:id` | equipe | Substitui os dados |
| PATCH | `/produtos/:id` | equipe | Altera os campos enviados |
| DELETE | `/produtos/:id` | equipe | Desativa (não apaga; sem senha, como antes) |
| DELETE | `/produtos/:id/imagem` | exclusão | Exclui a foto (o produto fica com a imagem padrão) e apaga o arquivo. Sem foto: `404`. Auditoria `produto.excluir_foto` |
| DELETE | `/produtos/:id/definitivo` | exclusão | Exclui o produto **de vez**, só se ele nunca entrou num pedido; senão `409 PRODUTO_TEM_PEDIDOS` "Este produto tem pedidos. Use desativar.". Apaga junto as movimentações de estoque, os favoritos, a presença em campanhas e a foto. `200 { mensagem, id_produto }`. Auditoria `produto.excluir_definitivo` (com o produto como era) |

**Foto e PUT/PATCH:** tirar a foto de um produto que **tem** foto é uma exclusão também pelo `PUT`/`PATCH`: `imagem_url: null` ou `""`, ou `imagem_url` omitida no `PUT` (que zera o campo), pede [`pode_excluir` + senha](#exclusões-permissão-pode_excluir-e-senha-de-confirmação) (`senha_confirmacao` no corpo ou `X-Senha-Confirmacao`), com as mesmas respostas `403`/`401`/`429`. Com a senha certa, a foto sai, o arquivo do servidor é apagado e a auditoria `produto.editar` registra `imagem_url` antes e depois. **Continuam livres** (sem senha): trocar a foto por outra (`imagem_url` com outro endereço, upload, link ou lote), editar outros campos e `imagem_url: null` num produto sem foto. Corpo inválido dá o `422` de sempre antes de pedir a senha; `senha_confirmacao` enviada sem haver exclusão é ignorada.
| POST | `/produtos/:id/imagem` | equipe | Envia imagem (multipart) |
| POST | `/produtos/:id/imagem/link` | equipe | Baixa a imagem de um link e guarda uma cópia |
| POST | `/produtos/imagens/lote` | equipe | Envia fotos de vários produtos num ZIP (nome do arquivo = SKU ou código de barras) |
| GET | `/produtos/sem-foto` | equipe | Fila de produtos sem foto |
| PATCH | `/produtos/:id/estoque` | equipe | Ajusta estoque com observação |
| GET | `/produtos/:id/movimentacoes` | equipe | Histórico de estoque |

### O que cada perfil vê
| Campo | Público | Cliente logado | Equipe |
|---|---|---|---|
| `id_produto`, `sku`, `codigo_barras`, `nome`, `descricao`, `destaques`, `imagem_url`, `sem_foto`, `categoria`, `subcategoria`, `marca`, `multiplo_venda`, `disponibilidade`, `faixa_estoque` | ✓ | ✓ | ✓ |
| `nome_erp`, `categoria_erp`, `fabricante_erp` (textos originais do portfólio) | | | ✓ |
| `estoque` (quantidade exata) | | | ✓ |
| `preco`, `estoque_minimo`, `ativo`, `id_fornecedor`, `criado_em`, `atualizado_em` | | | ✓ |

**Foto:** produto sem foto vem com `imagem_url: null` e `sem_foto: true` (em qualquer perfil e também no carrinho, nos pedidos e nas sugestões); o front desenha a imagem padrão. A API não devolve imagem padrão. `codigo_barras` é o EAN/GTIN (só dígitos) ou `null`.

Visitantes e clientes **nunca** recebem a quantidade exata em estoque, em nenhuma rota (vitrine, produto, campanhas, repetir pedido, erros de checkout). Só a equipe vê `estoque`.

`categoria` é sempre o nível principal e `subcategoria` o segundo nível (ou `null`), cada um com `{ id_categoria, nome, slug }`; produto sem categoria traz os dois `null`.

`disponibilidade`: `indisponivel` (estoque abaixo do múltiplo de venda), `ultimas_unidades` (estoque até o `estoque_minimo`) ou `disponivel`.

`faixa_estoque`: `{ "codigo": "...", "rotulo": "..." }`, com `codigo` `acima_do_limite` ("Mais de 50 disponíveis"), `disponivel` ("Disponível"), `ultimas_unidades` ("Últimas unidades") ou `indisponivel` ("Indisponível"). O limite de `acima_do_limite` é a configuração `estoque_faixa_alta` (padrão 50, inteiro de 1 a 10000, editável em `PUT /configuracoes/estoque_faixa_alta`); o número do rótulo acompanha o limite.

### GET /produtos
| Parâmetro | Descrição |
|---|---|
| `busca` (ou `q`) | Termos separados por espaço; **todos** precisam aparecer em nome, nome do ERP (`nome_erp`, ex.: `ABS.INTIMUS`; ele não aparece na resposta pública), SKU, código de barras, descrição, marca ou categoria. Ignora acentos e maiúsculas (`locao` encontra "Loção"). Até 100 caracteres. `q` é apelido de `busca`; se vierem os dois, vale `busca`. |
| `categoria`, `marca` | Slug ou id; vários separados por vírgula (`marca=bic,risque`). `categoria` **inclui os produtos das suas subcategorias** |
| `subcategoria` | Slug ou id de uma subcategoria: só os produtos dela (um slug de categoria principal não filtra nada) |
| `campanha` | Slug de uma campanha **ativa** (dentro do período): lista só os produtos dela; slug desconhecido ou campanha encerrada/agendada não lista nada |
| `disponibilidade` | `disponivel`, `ultimas_unidades`, `indisponivel` ou `em_estoque` (as duas primeiras) |
| `ja_comprei=true` | **Só cliente logado**: só os produtos que aparecem em pedidos **não cancelados** dele ("Já comprei"). Sem token (ou token inválido): `401 NAO_AUTENTICADO`; equipe: `403 ACESSO_NEGADO`. `ja_comprei=false` não filtra; outro valor: `400 FILTRO_INVALIDO` |
| `ordenar` | `relevancia` (padrão com busca), `nome` (padrão sem busca), `nome_desc`, `recentes`, `mais_pedidos` (público); cliente logado também `meus_mais_pedidos`; equipe também `estoque`, `estoque_desc` |
| `pagina`, `limite` | Padrão 24, máximo 100 |
| `incluir_inativos=true` | Só equipe |
| `sem_foto=true` | Só equipe: produtos sem foto (`imagem_url` nula ou vazia). Para os outros perfis é ignorado |
| `sem_categoria=true` | Só equipe: produtos sem categoria. Para os outros perfis é ignorado |

- **`ordenar=mais_pedidos`** ("Mais pedidos", público): soma das unidades em pedidos não cancelados de todos os clientes, da maior para a menor; empate (inclusive os nunca pedidos, com 0) pelo nome.
- **`ordenar=meus_mais_pedidos`** (só cliente logado; sem token `401`, equipe `403`): a mesma soma, só com os pedidos do cliente. Produtos que ele nunca pediu vêm depois, por nome. Para listar **só** o que ele já comprou, combine com `ja_comprei=true`.
- Os dois e o `ja_comprei` combinam com todos os outros filtros e com a paginação (a soma é feita no banco, por agregação com índice).

Só estes parâmetros são lidos; qualquer outro é ignorado (não dá erro). `GET /produtos/filtros` lê os mesmos filtros (`busca`/`q`, `categoria`, `subcategoria`, `marca`, `campanha`, `disponibilidade`, `incluir_inativos`, `ja_comprei`).

Resposta (visitante):
```json
{
  "produtos": [
    {
      "id_produto": 15,
      "sku": "SKU-115",
      "nome": "Anti-séptico bucal Colgate Plax sem álcool Melancia 750 ml",
      "descricao": "Enxaguante bucal Colgate Plax Respira e Refresca, sem álcool, com sabor Melancia Splash.",
      "destaques": ["Sem álcool", "Sabor Melancia Splash", "Elimina até 99,9% das bactérias", "Frasco de 750 ml"],
      "imagem_url": "/img/colgate-plax.webp",
      "categoria": { "id_categoria": 1, "nome": "Higiene e beleza", "slug": "higiene-e-beleza" },
      "subcategoria": { "id_categoria": 8, "nome": "Higiene bucal", "slug": "higiene-bucal" },
      "marca": { "id_marca": 7, "nome": "Colgate-Palmolive", "slug": "colgate-palmolive" },
      "multiplo_venda": 1,
      "disponibilidade": "disponivel",
      "faixa_estoque": { "codigo": "disponivel", "rotulo": "Disponível" }
    }
  ],
  "paginacao": { "total": 1, "pagina": 1, "limite": 24, "total_paginas": 1 }
}
```
Cliente logado: o mesmo objeto do visitante. Equipe: + `"estoque": 25, "preco": null, "estoque_minimo": 10, "ativo": true, "id_fornecedor": null, "criado_em": "...", "atualizado_em": "..."`.
Erros: `400 FILTRO_INVALIDO`, `400 PAGINACAO_INVALIDA`.

### GET /produtos/sugestoes?busca=gran
Aceita só `busca` (ou o apelido `q`; com os dois, vale `busca`); outros parâmetros são ignorados. Exige 2 caracteres ou mais (menos que isso devolve listas vazias).
```json
{
  "produtos": [
    { "id_produto": 36, "sku": "SKU-136", "nome": "Cera nutritiva Granado 7 g Unhas e Cutículas", "imagem_url": "/img/granado-cera-nutritiva.webp", "marca": "Granado" }
  ],
  "categorias": [],
  "marcas": [{ "id_marca": 5, "nome": "Granado", "slug": "granado" }]
}
```
Até 8 produtos, 3 categorias e 3 marcas.

### GET /produtos/filtros
Aceita os mesmos filtros da listagem. Cada contagem considera os **outros** filtros (com `marca=granado`, as categorias mostram quantos produtos Granado há em cada uma, e a lista de marcas continua completa para permitir trocar de marca). As categorias vêm em árvore: o `total` da principal soma os produtos dela e das subcategorias (`subcategorias: []` quando não há); a contagem de categorias não aplica o próprio filtro de categoria/subcategoria.
```json
{
  "categorias": [
    { "id_categoria": 3, "nome": "Farmácia", "slug": "farmacia", "total": 5,
      "subcategorias": [{ "id_categoria": 9, "nome": "Higiene bucal", "slug": "higiene-bucal", "total": 2 }] }
  ],
  "marcas": [{ "id_marca": 2, "nome": "Baruel", "slug": "baruel", "total": 7 }],
  "disponibilidade": { "disponivel": 33, "ultimas_unidades": 3, "indisponivel": 2, "em_estoque": 36 }
}
```

### GET /produtos/:id
`:id` pode ser o id numérico ou o SKU (`/produtos/SKU-115`). `200`: `{ "produto": { ... } }`. Produto desativado só aparece para a equipe (`404 PRODUTO_NAO_ENCONTRADO` para os demais).

### POST /produtos (equipe)
```json
{
  "sku": "SKU-200", "nome": "Fralda Teste M c/ 30",
  "descricao": "Opcional", "destaques": ["Tamanho M", "30 unidades"], "imagem_url": "/img/fralda.webp",
  "id_categoria": 2, "id_marca": 4, "id_fornecedor": null, "preco": 12.5,
  "estoque_minimo": 10, "multiplo_venda": 6, "ativo": true, "quantidade_estoque": 60
}
```
Só `sku` e `nome` são obrigatórios. Padrões: `estoque_minimo` 10, `multiplo_venda` 1. `quantidade_estoque` é o estoque inicial (gera movimentação). Opcional `codigo_barras` (texto só com dígitos: 8, 12, 13 ou 14; 11 dígitos ganha o zero da frente; EAN-13 e EAN-8 com dígito verificador conferido; `null` limpa). `201`: `{ "mensagem": "Produto cadastrado com sucesso.", "id_produto": 39, "produto": { ... } }`.
Erros: `422 VALIDACAO` (todos os campos em `detalhes`), `409 SKU_DUPLICADO`, `409 CODIGO_BARRAS_DUPLICADO`.

### PUT / PATCH /produtos/:id (equipe)
- `PUT`: exige `sku` e `nome`; campos opcionais omitidos voltam ao padrão (`codigo_barras` omitido vira `null`).
- `PATCH`: só os campos enviados (ex.: `{ "ativo": true }` reativa).
- Nenhum dos dois altera o estoque (`422` se enviar `quantidade_estoque`).
- `200`: `{ "mensagem": "Produto atualizado.", "produto": { ... } }`.

### DELETE /produtos/:id (equipe)
Desativa: some da vitrine e do checkout, mas continua no histórico e para a equipe. `200`: `{ "mensagem": "Produto desativado.", "produto": { ... } }`.

### POST /produtos/:id/imagem (equipe)
`multipart/form-data` com o arquivo no campo `imagem` (JPEG, PNG, WEBP ou GIF, até 5 MB; o conteúdo é conferido). Substitui `imagem_url` por `/arquivos/uploads/<uuid>.<ext>` e apaga o upload anterior. `200`: `{ "mensagem": "Imagem atualizada.", "produto": { ... } }`.

### POST /produtos/:id/imagem/link (equipe)
Body JSON: `{ "url": "https://..." }`. O servidor baixa a imagem e guarda uma cópia em `/arquivos/uploads/<uuid>.<ext>` (mesma regra do envio por arquivo: substitui `imagem_url` e apaga o upload anterior).
- Aceita JPEG, PNG, WEBP e GIF, até 5 MB. SVG é recusado. O tipo é decidido pelo conteúdo (assinatura do arquivo), não só pelo `Content-Type`.
- Só `http`/`https` (até 2048 caracteres, sem usuário e senha), até 3 redirecionamentos, tempo máximo de 10 s. Endereços internos são bloqueados (localhost, 127.x, redes privadas, 169.254.x.x etc.).
- Limite: 30 requisições por minuto por usuário.
- `200`: `{ "mensagem": "Imagem atualizada.", "produto": { ... } }`.
- Erros `422` (campo `codigo`): `URL_INVALIDA`, `URL_NAO_PERMITIDA`, `IMAGEM_INVALIDA`, `IMAGEM_MUITO_GRANDE`, `IMAGEM_INACESSIVEL`. `404 PRODUTO_NAO_ENCONTRADO`. `429` se passar do limite.
- A auditoria guarda só a URL de origem, sem a query string.

### POST /produtos/imagens/lote (equipe)
`multipart/form-data`: campo `arquivo` (`.zip`, até 20 MB) e campo `substituir` (`sim` ou `nao`; padrão `nao`).
- O nome de cada foto, sem a extensão, deve ser o SKU do produto (ex.: `110606.jpg`) ou, se nenhum SKU casar, o código de barras (ex.: `7896512911391.jpg`). Pastas dentro do ZIP são aceitas (vale o último nome do caminho); maiúsculas/minúsculas não importam.
- Limites: até 200 arquivos candidatos, 100 MB descompactados, 5 MB por imagem. Formatos: JPEG, PNG, WEBP, GIF (extensão e conteúdo são conferidos).
- Se o mesmo SKU aparecer em mais de um arquivo, vale o primeiro válido e os outros vão para `duplicadas`. Produto que já tem imagem é ignorado, a menos que `substituir=sim` (os produtos do catálogo inicial já vêm com `/img/...`, então precisam de `substituir=sim`).
- `200`: `{ "mensagem": "Envio em lote concluído.", "relatorio": { total_arquivos, aplicadas, ignoradas_ja_tem_imagem (número, conta cada arquivo), sem_produto[], formato_invalido[], grande_demais[], duplicadas[], falhas[], arquivos_ignorados_do_sistema (número), listas_cortadas[] } }`. Cada lista mostra no máximo 200 nomes; os nomes das listas que foram cortadas aparecem em `listas_cortadas`. Pastas, `__MACOSX/`, `.DS_Store` e arquivos ocultos não contam como candidatos (só entram em `arquivos_ignorados_do_sistema`).
- Erros `422`: `ZIP_INVALIDO` (arquivo que não é `.zip` ou ZIP corrompido), `ZIP_MUITO_GRANDE` (mais de 20 MB, mais de 200 arquivos ou mais de 100 MB descompactados), `VALIDACAO` (arquivo ausente ou `substituir` inválido).

### GET /produtos/sem-foto (equipe)
`?busca=&pagina=&limite=` (padrão 50, máximo 200). Produtos sem foto, ativos primeiro e depois por nome (inclui inativos). `busca` funciona como na vitrine (nome, SKU, código de barras...).
```json
{
  "produtos": [
    { "id_produto": 85, "sku": "112532", "codigo_barras": "7891035003035", "nome": "Luftal Max 150MG Cereja 15ML em Gotas",
      "marca": "OTC - RECKITT", "categoria": "Saúde", "subcategoria": null, "ativo": true }
  ],
  "paginacao": { "total": 1, "pagina": 1, "limite": 50, "total_paginas": 1 }
}
```
`marca`, `categoria` e `subcategoria` são os **nomes** (ou `null`); `subcategoria` é um campo a mais em relação ao pedido original.

### PATCH /produtos/:id/estoque (equipe)
Envie **um** de `quantidade` (novo valor) ou `ajuste` (soma/subtrai), sempre com `observacao` (3 a 500 caracteres):
```json
{ "ajuste": -1, "observacao": "Avaria" }
```
`200`:
```json
{
  "mensagem": "Estoque atualizado.",
  "produto": { "id_produto": 15, "sku": "SKU-115", "estoque": 24, "...": "..." },
  "movimentacao": {
    "id_movimentacao": 37, "id_produto": 15, "tipo": "ajuste", "quantidade": -1,
    "estoque_anterior": 25, "estoque_novo": 24, "observacao": "Avaria", "id_usuario": 1, "id_pedido": null,
    "criado_em": "2026-10-26T23:27:34.818Z"
  }
}
```
Nunca deixa negativo: `409 ESTOQUE_INSUFICIENTE`.

### GET /produtos/:id/movimentacoes (equipe)
Mais recentes primeiro (`limite` padrão 50, máximo 200). `tipo`: `ajuste`, `pedido`, `cancelamento` ou `importacao`.
```json
{
  "movimentacoes": [
    { "id_movimentacao": 37, "id_produto": 15, "tipo": "ajuste", "quantidade": -1, "estoque_anterior": 25, "estoque_novo": 24,
      "observacao": "Avaria", "id_usuario": 1, "id_pedido": null, "criado_em": "2026-10-26T23:27:34.000Z",
      "usuario": { "id_usuario": 1, "nome": "Administrador" } }
  ],
  "paginacao": { "total": 2, "pagina": 1, "limite": 50, "total_paginas": 1 }
}
```

---

## 4. Categorias e marcas

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/categorias`, `/marcas` | público | Ativas, com `total_produtos` ativos (equipe: `?incluir_inativos=true`). Categorias vêm em árvore (`?plano=true`: lista plana) |
| POST | `/categorias`, `/marcas` | equipe | Cria |
| PUT/PATCH | `/categorias/:id`, `/marcas/:id` | equipe | Edita |
| DELETE | `/categorias/:id`, `/marcas/:id` | exclusão | Exclui (só sem produtos e, nas categorias, sem subcategorias). Pede [`pode_excluir` + senha](#exclusões-permissão-pode_excluir-e-senha-de-confirmação). Auditoria `categoria.excluir`, `subcategoria.excluir` (categoria com pai) ou `marca.excluir` |

**Categoria e subcategoria (2 níveis).** A categoria tem `id_pai` (nulo nas **principais**). A profundidade máxima é 2: uma subcategoria não tem filhas. O **nome é único dentro do mesmo pai** (sem diferenciar maiúsculas nem acentos) e o **slug é único no geral**; ao criar uma subcategoria sem informar o slug, um nome repetido em outro pai ganha um slug próprio (`casa-outros`). O produto aponta para a **subcategoria quando houver, senão para a categoria**.

`GET /categorias` devolve as categorias principais, cada uma com `subcategorias` e com `total_produtos` somando as subcategorias; com `?plano=true`, a lista plana de todas (principais e subcategorias, com `id_pai`):
```json
{
  "categorias": [
    { "id_categoria": 3, "nome": "Higiene e Beleza", "slug": "higiene-e-beleza", "id_pai": null, "ordem": 0, "ativo": true,
      "criado_em": "2026-10-26T23:27:33.000Z", "atualizado_em": "2026-10-26T23:27:33.000Z", "total_produtos": 5,
      "subcategorias": [
        { "id_categoria": 8, "nome": "Sabonetes", "slug": "sabonetes", "id_pai": 3, "ordem": 0, "ativo": true, "criado_em": "...", "atualizado_em": "...", "total_produtos": 2 }
      ] }
  ]
}
```
`GET /marcas` devolve `{ "marcas": [ ... ] }` (sem `ordem`).

Criar/editar: `{ "nome": "Perfumaria", "slug": "opcional", "ordem": 5, "ativo": true, "id_pai": 3 }` (`ordem` e `id_pai` só em categorias; `id_pai: null` torna a categoria principal). O slug é gerado do nome (`Loja do bebê` → `loja-do-bebe`). Respostas: `{ "mensagem": "...", "categoria": { ... } }` ou `{ "mensagem": "...", "marca": { ... } }`.
Erros: `409 SLUG_DUPLICADO`; `409 NOME_DUPLICADO` (já existe uma categoria com esse nome no mesmo pai); `422 VALIDACAO` em `id_pai` (pai inexistente, pai que já é subcategoria, categoria pai dela mesma, ou categoria que tem subcategorias virando subcategoria); exclusão com produtos ou, nas categorias, com subcategorias: `409 EM_USO` (use `PATCH { "ativo": false }`).

---

## 5. Importação de catálogo

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| POST | `/produtos/importar` | equipe | Importa planilha `.xlsx` ou CSV (multipart, campo `arquivo`) |
| GET | `/produtos/importacoes` | equipe | Histórico (uploads e jobs) |
| GET | `/produtos/importacoes/:id` | equipe | Detalhe com o relatório de erros |

O formato das planilhas e as colunas estão no [guia técnico](GUIA_TECNICO.md#7-importação-de-catálogo-planilhas-xlsx-e-csv), e os jobs em [Jobs agendados](GUIA_TECNICO.md#8-jobs-agendados). Exemplos prontos em `importacao/exemplos/`.

**Arquivos na pasta `importacao/entrada/` (jobs):** arquivos modificados nos últimos 60 segundos são ignorados (podem estar sendo copiados) e lidos na execução seguinte; no `ultimo_resultado` do job (em `/saude/detalhado`) aparecem com `"status": "ignorado"`. Recomendado: grave o arquivo como `.tmp` e renomeie para `.csv` ou `.xlsx` ao terminar a cópia; só `.csv` e `.xlsx` são lidos (um `.xls`, `.xlsm` ou `.xlsb` com o nome de um job vai para `rejeitados/` com o aviso para salvar como `.xlsx` ou CSV). O upload (`POST /produtos/importar`) não tem essa espera.

### POST /produtos/importar
`multipart/form-data`: `arquivo` (**`.xlsx` ou `.csv`**, até 5 MB e 20.000 linhas). Do `.xlsx` só a **primeira aba** é lida. Query: `simular=true` (não grava), `carga_completa=true` (desativa produtos ausentes, só se o arquivo não tiver erros).
```json
{
  "mensagem": "Simulação concluída. Nada foi gravado.",
  "id_sincronizacao": 1,
  "status": "parcial",
  "relatorio": {
    "simulado": true, "linhas": 2, "criados": 0, "atualizados": 1, "inalterados": 0, "desativados": 0,
    "com_erro": 1, "categorias_criadas": 0, "marcas_criadas": 0, "movimentacoes_estoque": 1,
    "formato": "xlsx",
    "skus_trocados": 0, "total_descontado": 7, "produtos_com_desconto": 1, "gerado_em_padrao": "2026-10-26T23:41:10.000Z",
    "abreviacoes_pendentes": [{ "abreviacao": "ED.", "ocorrencias": 3, "exemplo": "ESM. ED. LIMITADA RISQUE 8ML" }],
    "categorias_sem_mapa": [],
    "pendencias_mapa": { "categorias": [{ "id": 12, "nome_erp": "OTC", "quantidade_produtos": 4 }], "fabricantes": [] },
    "produtos_sem_estoque_inicial": 0,
    "interpretacao_categoria": "erp",
    "colunas_reconhecidas": ["CÓDIGO", "PRODUTO", "FABRICANTE", "CÓDIGO DE BARRAS", "CATEGORIA - Cad. ERP", "saldo"],
    "colunas_ignoradas": ["OBSERVAÇÃO"],
    "erros": [{ "linha": 3, "sku": "SKU-XYZ", "campo": "nome", "mensagem": "Produto novo exige o nome." }],
    "avisos": ["Colunas ignoradas: OBSERVAÇÃO."]
  }
}
```
`status`: `sucesso`, `parcial` ou `falha`. **Estoque e pedidos recentes:** a planilha pode ter a coluna opcional `gerado_em` (data e hora no horário de São Paulo, ex.: `2026-11-10 08:30` ou `10/11/2026 08:30`; no Excel, uma célula de data). O estoque gravado é `max(0, estoque da planilha − unidades de pedidos não cancelados feitos depois de gerado_em)`, e a movimentação registra o desconto na observação. Sem a coluna, vale a data de modificação do arquivo nos jobs de pasta e o horário do envio no `POST /produtos/importar`. `total_descontado` (unidades abatidas), `produtos_com_desconto` e `gerado_em_padrao` ficam no relatório; o log guarda `estoque_descontado`. `gerado_em` inválido ou no futuro é erro da linha. A regra e a limitação estão no [guia técnico](GUIA_TECNICO.md#7-importação-de-catálogo-planilhas-xlsx-e-csv).

A coluna opcional `sku_antigo` troca o SKU do produto existente (`skus_trocados` no relatório; o id e os pedidos ficam). O relatório tem também `abreviacoes_pendentes` (abreviações do nome do produto que a importação **não** expandiu, por serem ambíguas), `categorias_sem_mapa`, `pendencias_mapa` (entradas pendentes dos [mapas do ERP](#22-mapas-do-erp) usadas pela planilha), `interpretacao_categoria` (`erp`, `site`, `ambigua` ou `null`; a ambígua é lida como categoria do site nesta rota) e `colunas_ignoradas` (colunas não reconhecidas: ignoradas sem erro). **Célula vazia nunca apaga** o que o produto já tem; valor preenchido substitui. Esta rota e os jobs continuam valendo; para planilha + fotos com prévia, use a [importação completa](#21-importação-completa).

A planilha pode ser o portfólio da empresa (`CÓDIGO`, `PRODUTO`, `FABRICANTE`, `CATEGORIA - Cad. ERP`...) ou o formato atual do CSV; os cabeçalhos aceitos estão no [guia técnico](GUIA_TECNICO.md#7-importação-de-catálogo-planilhas-xlsx-e-csv). Linha com célula de erro do Excel (`#N/D`, `#REF!`) vira linha com erro no relatório (`"Célula com erro (#N/D)."`) e as demais entram.

Erros: `422 VALIDACAO` (sem arquivo; extensão diferente de `.csv`/`.xlsx`; `.xls`, `.xlsm` e `.xlsb`: "Salve o arquivo como .xlsx ou CSV."), `422 PLANILHA_INVALIDA` ("Arquivo de planilha inválido.": `.xlsx` corrompido, que não é planilha ou cujo conteúdo não começa com a assinatura de `.xlsx`; a falha fica registrada em `sincronizacoes_log`), `422 CSV_INVALIDO` (ilegível ou sem coluna `sku`/`código`), `422 LIMITE_DE_LINHAS` (mais de 20.000 linhas), `422 ARQUIVO_MUITO_GRANDE` (mais de 5 MB), `409 IMPORTACAO_EM_ANDAMENTO`.

### GET /produtos/importacoes
`?tipo=importacao_manual|catalogo|carga_completa|estoque&pagina=&limite=`. Cada item: `id_sincronizacao`, `tipo`, `origem`, `simulado`, `status`, `linhas`, `criados`, `atualizados`, `inalterados`, `desativados`, `com_erro`, `movimentacoes_estoque`, `estoque_descontado`, `mensagem`, `iniciado_em`, `finalizado_em`, `duracao_ms`, `usuario` (`null` nos jobs). O detalhe (`/:id`) inclui `relatorio: { erros, avisos }`.

---

## 6. Pedidos

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| POST | `/pedidos` | cliente | Checkout (aceita `Idempotency-Key`) |
| GET | `/pedidos/datas-entrega` | cliente | Dias úteis aceitos em `data_entrega_desejada` |
| GET | `/pedidos/meus` | cliente | Pedidos do cliente |
| GET | `/pedidos` | equipe | Todos, com filtros (inclusive `parado`) |
| GET | `/pedidos/lista-separacao` | equipe | Folha de separação de vários pedidos (para imprimir) |
| GET | `/pedidos/contagens` | equipe | Números da faixa de status da tela de Pedidos (período e busca) |
| GET | `/pedidos/:id_pedido` | equipe, ou cliente dono | Detalhe com histórico |
| GET | `/pedidos/:id_pedido/repetir` | cliente dono | Sugestão para repetir o pedido |
| PUT/PATCH | `/pedidos/:id_pedido/status` | equipe | Avança o status |
| POST | `/pedidos/:id_pedido/cancelar` | equipe, ou cliente dono | Cancela e devolve o estoque |
| POST | `/pedidos/:id_pedido/avisar-cliente` | equipe | Aviso de status pelo WhatsApp (link `wa.me` com a mensagem pronta) |

Ciclo: `Aguardando Separação` → `Em Separação` → `Saiu para Entrega` → `Entregue`. Cancelamento (`Cancelado`): o cliente só em `Aguardando Separação`; a equipe até `Em Separação`.

**Aviso de status em duas camadas.** (1) **Notificação no site, automática:** cada mudança de status e cada cancelamento grava, na mesma transação, uma notificação para o cliente ([`/minha-conta/notificacoes`](#notificações-no-site-cliente)). Criar o pedido não gera notificação. (2) **WhatsApp, semiautomático:** a equipe usa `POST /pedidos/:id_pedido/avisar-cliente` e envia a mensagem pronta pelo `wa.me`. O envio automático pela API oficial do WhatsApp Business é evolução futura (ponto de extensão `WHATSAPP_PROVIDER`, [guia técnico](GUIA_TECNICO.md#19-avisos-ao-cliente-notificações-e-whatsapp)).

### POST /pedidos (cliente)
```json
{
  "itens": [{ "id_produto": 15, "quantidade": 2 }],
  "id_endereco": 1,
  "observacao": "Entregar pela manhã",
  "data_entrega_desejada": "2026-11-05"
}
```
- `id_endereco` opcional (padrão: o principal); precisa ser do cliente. Uma cópia do endereço fica no pedido.
- `data_entrega_desejada` opcional (`AAAA-MM-DD`). Só vale uma data da lista de [`GET /pedidos/datas-entrega`](#get-pedidosdatas-entrega-cliente): dia útil (segunda a sexta, fora dos feriados nacionais), a partir do prazo mínimo e até 90 dias. Fora da lista: `422 VALIDACAO` no campo `data_entrega_desejada`, com "Escolha um dia útil a partir de DD/MM." (fim de semana, feriado ou antes do prazo) ou "Escolha uma data de entrega até DD/MM." (depois da última data). Formato errado: "Use o formato AAAA-MM-DD."
- Itens repetidos são somados. Até 100 itens.

**Idempotência (recomendado).** Envie o cabeçalho opcional `Idempotency-Key` com um valor novo por checkout (ex.: `crypto.randomUUID()` gerado ao abrir a tela de finalização) e repita **o mesmo valor** se precisar reenviar (timeout, duplo clique, queda de rede):
```
Idempotency-Key: 9b2f6c1e-4a7d-4c1b-9e1f-2d3a4b5c6d7e
```
- De 8 a 64 caracteres visíveis, sem espaços nem acentos; diferencia maiúsculas. Fora disso: `400 REQUISICAO_INVALIDA`.
- A chave vale por cliente. Se ela já gerou um pedido, a API devolve **`200`** com `"mensagem": "Este pedido já foi criado."` e o mesmo objeto `pedido`, sem validar o corpo de novo e sem baixar estoque outra vez. Requisições simultâneas com a mesma chave também resultam em um único pedido.
- Um checkout que falhou (`409`, `422`) não grava a chave: corrija e reenvie com a mesma.

`201`:
```json
{
  "mensagem": "Pedido criado com sucesso.",
  "pedido": {
    "id_pedido": 1,
    "status": "Aguardando Separação",
    "data_pedido": "2026-10-26T23:27:34.000Z",
    "data_entrega_desejada": null,
    "data_entrega": null,
    "observacao": "Entregar pela manhã",
    "motivo_cancelamento": null,
    "endereco_entrega": {
      "id_endereco": 1, "cep": "13870-000", "logradouro": "Rua das Flores", "numero": "100", "complemento": null,
      "bairro": "Centro", "cidade": "São João da Boa Vista", "estado": "SP", "referencia": null, "principal": true
    },
    "itens": [
      { "id_produto": 15, "sku": "SKU-115", "nome": "Anti-séptico bucal Colgate Plax sem álcool Melancia 750 ml",
        "imagem_url": "/img/colgate-plax.webp", "quantidade": 2 }
    ],
    "total_itens": 2,
    "pode_cancelar": true
  }
}
```
Se algum item tiver problema, **nada é gravado** e vem a lista completa:
```json
{
  "sucesso": false,
  "mensagem": "1 item(ns) do pedido precisa(m) de ajuste.",
  "codigo": "ITENS_INDISPONIVEIS",
  "detalhes": [
    { "id_produto": 15, "sku": "SKU-115", "nome": "Anti-séptico bucal Colgate Plax sem álcool Melancia 750 ml",
      "solicitado": 500, "multiplo_venda": 1, "disponibilidade": "ultimas_unidades", "motivo": "estoque_insuficiente",
      "mensagem": "Não temos essa quantidade disponível agora. Reduza a quantidade ou fale com a equipe." }
  ]
}
```
`motivo` e o texto de `mensagem` de cada item (pronto para mostrar ao lado do item):

| `motivo` | `mensagem` |
|---|---|
| `produto_inexistente` | "Este produto não está mais no catálogo. Remova-o do pedido." |
| `produto_inativo` | "Este produto não está mais à venda. Remova-o do pedido." |
| `multiplo_de_venda` | "Este produto é vendido em múltiplos de N unidades. Ajuste a quantidade." |
| `estoque_insuficiente` | "Não temos essa quantidade disponível agora. Reduza a quantidade ou fale com a equipe." |

`disponibilidade` é `disponivel`, `ultimas_unidades` ou `indisponivel`. **A quantidade em estoque nunca é informada**: nenhum campo (`estoque`, `quantidade_estoque`, `estoque_atual`...) nem número de estoque nas mensagens (há teste).
Outros erros: `422 VALIDACAO`, `422 ENDERECO_OBRIGATORIO` (cliente sem endereço).

Pedido, itens, baixa de estoque, movimentações e histórico são gravados na mesma transação, e pedidos simultâneos não usam o mesmo estoque. Todo pedido nas respostas traz `pode_cancelar`, calculado para quem fez a requisição.

### GET /pedidos/datas-entrega (cliente)
Dias úteis que o cliente pode escolher em `data_entrega_desejada`, de agora até 90 dias. "Hoje" é a data de São Paulo. O prazo mínimo conta dias úteis **depois** de hoje (com prazo 2, pedido na quarta: a primeira data é a sexta). Sábado, domingo e feriados nacionais ficam de fora (fixos e móveis: Carnaval segunda e terça, Sexta-feira Santa e Corpus Christi; feriados estaduais e municipais não entram).
```json
{ "prazo_minimo_dias_uteis": 2, "primeira_data": "2026-12-03", "ultima_data": "2027-03-01",
  "datas": ["2026-12-03", "2026-12-04", "2026-12-07", "..."] }
```
O prazo é a configuração `prazo_minimo_dias_uteis` (padrão 2, de 1 a 15; [configurações](#11-configurações)). Equipe: `403`.

### GET /pedidos/meus (cliente)
`?status=&pagina=&limite=` (padrão 20, máximo 100). `{ "pedidos": [ ... ], "paginacao": { ... } }`, com o mesmo objeto de pedido do checkout.

### GET /pedidos (equipe)
| Parâmetro | Descrição |
|---|---|
| `status` | Um ou vários separados por vírgula |
| `id_cliente` | Pedidos de um cliente |
| `de`, `ate` | Data do pedido, `AAAA-MM-DD` (inclusive) |
| `busca` | Número do pedido, ou nome, razão social, e-mail ou CNPJ do cliente |
| `visto` | `false`: só os não vistos pela equipe; `true`: só os já vistos. Outro valor: `400 FILTRO_INVALIDO` |
| `parado` | `true`: só os [parados](#pedido-parado); `false`: os demais. Outro valor: `400 FILTRO_INVALIDO`. Combina com os outros filtros |
| `pagina`, `limite` | Padrão 20, máximo 100 |

Cada pedido traz, além dos campos do checkout, `cliente`, `funcionario` (quem mudou o status por último), `proximo_status`, o visto da equipe (`visto`, `visto_em`), o aviso por WhatsApp (`cliente_avisado`, `cliente_avisado_em`) e `parado`:
```json
{
  "cliente": { "id_usuario": 2, "nome": "Maria Souza", "razao_social": null, "nome_exibicao": "Maria Souza",
               "cnpj": "11.222.333/0001-81", "email": "compras@mercadinho.com", "telefone": "19999990000" },
  "funcionario": { "id_usuario": 1, "nome": "Administrador", "cargo": "Administrador" },
  "proximo_status": "Saiu para Entrega",
  "visto": true,
  "visto_em": "2026-10-26T23:30:00.000Z",
  "cliente_avisado": false,
  "cliente_avisado_em": null,
  "parado": false
}
```

**`cliente_avisado`** é `true` quando o último aviso por WhatsApp (`POST /pedidos/:id_pedido/avisar-cliente`) foi feito **no status em que o pedido está agora**; ao mudar o status, volta a `false` até a equipe avisar de novo. `cliente_avisado_em` é a data do último aviso (de qualquer status). Só a equipe recebe esses campos.

<a id="pedido-parado"></a>**`parado`**: `true` quando o pedido está em `Aguardando Separação` ou `Em Separação` há mais horas que a configuração `horas_pedido_parado` (padrão 24), contando da **última mudança de status** (o registro mais novo do `historico`; sem histórico, a data do pedido). Outros status nunca ficam parados. Só a equipe recebe o campo (também no detalhe).

**Visto da equipe:** `visto` (boolean) e `visto_em` (ISO 8601, ou `null` quando `visto` é `false`) existem só para a equipe, na listagem e no detalhe; o cliente nunca recebe esses campos. O visto é **compartilhado**: o pedido novo nasce `visto: false`; quando alguém da equipe abre o detalhe (`GET /pedidos/:id_pedido`), muda o status ou cancela, ele vira `visto: true` para todos e o primeiro `visto_em` nunca é sobrescrito. A listagem não marca nada, e o status do pedido é independente do visto.

### GET /pedidos/:id_pedido
Equipe vê qualquer pedido; cliente só os próprios (o de outro cliente responde `404 PEDIDO_NAO_ENCONTRADO`). **Para a equipe, abrir o detalhe marca o pedido como visto** (a resposta já vem com `visto: true` e `visto_em`; cliente nunca marca). Inclui o `historico`:
```json
"historico": [
  { "status_anterior": null, "status_novo": "Aguardando Separação", "observacao": null,
    "data": "2026-10-26T23:27:34.000Z", "usuario": { "id_usuario": 2, "nome": "Maria Souza", "tipo": "cliente" } },
  { "status_anterior": "Aguardando Separação", "status_novo": "Em Separação", "observacao": null,
    "data": "2026-10-26T23:27:34.000Z", "usuario": { "id_usuario": 1, "nome": "Administrador", "tipo": "equipe" } }
]
```

**Folha individual de separação:** o detalhe da equipe já traz tudo o que a folha precisa: `cliente` (`nome_exibicao`, `cnpj`, `telefone`), `endereco_entrega`, `observacao`, `data_entrega_desejada` e `itens` com `sku`, `nome` e `quantidade`. Não há valores financeiros.

### GET /pedidos/contagens (equipe)
Números da faixa de status da tela de Pedidos. Aceita os mesmos filtros de **período e busca** de `GET /pedidos` (`de`, `ate` no formato `AAAA-MM-DD`, horário de Brasília; `busca` por nome, razão social, e-mail, CNPJ do cliente ou número do pedido) e **ignora** `status`, `visto` e `parado`: a faixa mostra sempre todos os números do período, qualquer que seja o status escolhido na lista.
```json
{
  "por_status": { "Aguardando Separação": 3, "Em Separação": 1, "Saiu para Entrega": 1, "Entregue": 2, "Cancelado": 1 },
  "total": 8,
  "novos": 5,
  "parados": 3
}
```
- `por_status` traz sempre os 5 status, com `0` quando não houver pedidos. `total` é a soma.
- `novos`: pedidos que ninguém da equipe abriu ainda (`visto: false`), de qualquer status. `parados`: como o filtro `parado=true` (Aguardando/Em Separação há mais de `horas_pedido_parado` horas desde a última mudança).
- Uma única consulta agregada no banco. Erros: `400 FILTRO_INVALIDO` (data fora do formato), `401` visitante, `403` cliente.

### GET /pedidos/lista-separacao (equipe)
Folha de separação de vários pedidos, para imprimir. `?status=` aceita um ou mais status separados por vírgula (padrão `Aguardando Separação`; status inválido: `400 FILTRO_INVALIDO`). Não marca nada como visto e não tem valores financeiros.
```json
{
  "gerado_em": "2026-12-01T13:00:00.000Z",
  "total_pedidos": 2,
  "itens": [
    { "id_produto": 15, "sku": "110606", "nome": "Escova dental...", "marca": "Colgate-Palmolive", "categoria": "Higiene e beleza",
      "quantidade_total": 18, "multiplo_venda": 6,
      "pedidos": [{ "id_pedido": 31, "quantidade": 12 }, { "id_pedido": 32, "quantidade": 6 }] }
  ],
  "pedidos": [
    { "id_pedido": 31, "cliente": "Mercadinho da Esquina LTDA", "data_entrega_desejada": "2026-12-03", "observacao": "Entregar pela manhã" }
  ]
}
```
- `itens`: um por produto, com a soma das quantidades (`quantidade_total`) e de quais pedidos ela vem. Ordem: categoria principal, subcategoria e nome do produto (produtos sem categoria por último). `categoria` é o nome da categoria principal (ou `null`); `marca` é o nome (ou `null`).
- `pedidos`: os pedidos incluídos, do mais antigo para o mais novo; `cliente` é o `nome_exibicao`.

### GET /pedidos/:id_pedido/repetir (cliente dono)
Sugere os itens de um pedido anterior (de qualquer status) ajustados ao catálogo de agora. **Não reserva estoque**: o checkout valida tudo de novo. A quantidade do pedido anterior é mantida para o cliente ajustar; o item sem estoque suficiente vem marcado em `ajuste`.
```json
{
  "id_pedido_origem": 12,
  "itens": [
    { "id_produto": 15, "sku": "SKU-115", "nome": "Anti-séptico bucal Colgate Plax ...", "imagem_url": "/img/colgate-plax.webp",
      "multiplo_venda": 1, "disponibilidade": "disponivel", "faixa_estoque": { "codigo": "disponivel", "rotulo": "Disponível" },
      "quantidade_anterior": 4, "quantidade_sugerida": 4, "ajuste": null },
    { "id_produto": 7, "sku": "SKU-107", "nome": "Fralda Huggies ...", "imagem_url": "/img/huggies.webp",
      "multiplo_venda": 1, "disponibilidade": "ultimas_unidades", "faixa_estoque": { "codigo": "ultimas_unidades", "rotulo": "Últimas unidades" },
      "quantidade_anterior": 10, "quantidade_sugerida": 10, "ajuste": "estoque_parcial" }
  ],
  "itens_para_checkout": [{ "id_produto": 15, "quantidade": 4 }],
  "itens_ajustados": 1
}
```
| `ajuste` | Significado |
|---|---|
| `null` | Mesma quantidade do pedido anterior |
| `ajustado_ao_multiplo` | O múltiplo de venda mudou; arredondado para baixo, com no mínimo um múltiplo |
| `estoque_parcial` | O estoque de agora não cobre a quantidade (parcial); a quantidade original fica para o cliente ajustar |
| `indisponivel` | Sem estoque agora; a quantidade original fica para o cliente decidir |
| `produto_inativo` | Produto fora de linha |

`itens_para_checkout` já vem no formato de `POST /pedidos` e traz só os itens que o estoque cobre por inteiro (`ajuste` `null` ou `ajustado_ao_multiplo`). Pedido de outro cliente ou inexistente: `404`.

### PUT /pedidos/:id_pedido/status (equipe)
```json
{ "status": "Em Separação", "observacao": "opcional" }
```
`200`:
```json
{ "mensagem": "Status do pedido atualizado.", "pedido": { "id_pedido": 1, "status": "Em Separação", "data_entrega": null, "id_funcionario": 1 } }
```
Só aceita o próximo passo; pular ou voltar dá:
```json
{ "sucesso": false, "mensagem": "Não é possível mudar de \"Em Separação\" para \"Entregue\".", "codigo": "TRANSICAO_INVALIDA",
  "detalhes": { "status_atual": "Em Separação", "proximo_permitido": "Saiu para Entrega" } }
```
`"status": "Cancelado"` aqui dá `422` (use a rota de cancelamento). Grava quem mudou em `id_funcionario` e no histórico; ao entregar, registra `data_entrega`.

### POST /pedidos/:id_pedido/cancelar
```json
{ "motivo": "Cliente desistiu" }
```
`200`:
```json
{ "mensagem": "Pedido cancelado. O estoque dos itens foi devolvido.", "pedido": { "id_pedido": 1, "status": "Cancelado", "motivo_cancelamento": "Cliente desistiu" } }
```
O estoque de todos os itens volta na mesma transação, com movimentação do tipo `cancelamento`. Erros: `422 VALIDACAO` (motivo com 3 a 500 caracteres), `409 CANCELAMENTO_NAO_PERMITIDO` (`detalhes.status_atual`), `404` para cliente que não é dono.

Avançar o status e cancelar (pela equipe ou pelo próprio cliente) criam a notificação no site do cliente na mesma transação: se a mudança falhar, não sobra notificação; se a notificação falhar, a mudança é desfeita.

### POST /pedidos/:id_pedido/avisar-cliente (equipe)
Aviso semiautomático pelo WhatsApp, no mesmo estilo de [`enviar-link`](#post-redefinicoes-senhapedidosidenviar-link-equipe): a API monta tudo e o front abre o `link`; a pessoa da equipe só aperta enviar. Sem corpo. `200`:
```json
{
  "telefone_whatsapp": "5519999990000",
  "mensagem": "Olá, Mercadinho! Aqui é a equipe da Mantiqueira Distribuidora. O seu pedido #31 está em separação.\nVocê também acompanha o pedido em \"Minha conta\", no site. Qualquer dúvida, é só responder esta mensagem.",
  "link": "https://wa.me/5519999990000?text=Ol%C3%A1%2C%20Mercadinho!..."
}
```
- `telefone_whatsapp`: o telefone do cadastro só com dígitos e com DDI 55 (mesma normalização do `enviar-link`). `link` já traz a `mensagem` codificada.
- `mensagem`: conforme o **status atual** do pedido (aguardando separação, em separação, saiu para entrega, entregue ou cancelado, com o motivo). Saudação com o primeiro nome da razão social (ou do responsável).
- Grava `cliente_avisado_em` e `ultimo_status_avisado` no pedido (sem mudar `atualizado_em`), registra a auditoria `pedido.cliente_avisado` (`detalhe: { status, canal: "whatsapp" }`) e conta como "agir sobre o pedido" (marca como visto). Pode ser chamado de novo (ex.: a equipe fechou a janela).
- Cliente sem telefone válido: `422 TELEFONE_INVALIDO` "O cliente não tem um telefone válido para WhatsApp no cadastro. Corrija o telefone em Clientes ou avise o cliente de outro jeito." (`detalhes: [{ campo: "telefone" }]`); nada é gravado. Pedido inexistente: `404 PEDIDO_NAO_ENCONTRADO`.

---

## 7. Clientes

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/clientes` | equipe | Lista com busca, ordenação e paginação |
| GET | `/clientes/contagens` | equipe | Números dos chips da tela de Clientes (respeita a busca) |
| GET | `/clientes/:id/detalhes` | equipe | Dados, endereços, histórico, produtos mais pedidos, carrinho atual e último evento |
| GET | `/clientes/:id/historico` | equipe | Linha do tempo do cliente (cadastro, pedidos, carrinho, acessos e notas) |
| PUT | `/clientes/:id` | equipe | Atualiza dados operacionais |
| PUT | `/clientes/:id/senha` | equipe | Define uma senha temporária |
| POST | `/clientes/:id/redefinicao-senha` | equipe | Gera o link de redefinição de senha ([seção 20](#20-redefinição-de-senha-por-link-equipe-e-público)) |

### GET /clientes
`?busca=&ordenar=&novos_dias=&pagina=&limite=&sem_cnpj=true&ativo=true|false` (padrão 20, máximo 100).
- `busca` procura em nome, razão social, e-mail, CNPJ (com ou sem pontuação, letras em maiúsculas ou minúsculas) e na **cidade do endereço principal**.
- `ordenar`: `nome` (padrão), `mais_pedidos` (quem tem mais pedidos não cancelados primeiro; empate por nome) ou `recentes` (cadastro mais recente primeiro). Outro valor: `400 FILTRO_INVALIDO`.
- `novos_dias` (1 a 365): só os clientes cadastrados nos últimos N dias, do mais recente para o mais antigo (a menos que `ordenar` seja enviado). Ex.: `?novos_dias=7` lista os novos cadastros da semana. Fora do intervalo: `400 FILTRO_INVALIDO`.
- `sem_cnpj=true` lista quem não consegue entrar por falta de CNPJ válido.
- `ativo=true` só os ativos; `ativo=false` só os desativados; sem o parâmetro, todos. Combina com `busca`, `novos_dias` e `sem_cnpj`. Outro valor: `400 FILTRO_INVALIDO`. O cartão "Clientes ativos" do painel (`clientes_ativos` de `GET /painel`) é o `paginacao.total` de `GET /clientes?ativo=true`.
- Cada cliente traz `cidade` (do endereço principal; `null` se não tiver endereço) e `total_pedidos` (pedidos **não cancelados**).
```json
{
  "clientes": [
    { "id_usuario": 2, "nome": "Maria Souza", "razao_social": null, "nome_exibicao": "Maria Souza", "cnpj": "11.222.333/0001-81",
      "cnpj_original": null, "email": "compras@mercadinho.com", "telefone": "19999990000", "ativo": true,
      "criado_em": "2026-10-26T23:27:34.000Z", "cidade": "São João da Boa Vista", "total_pedidos": 4 }
  ],
  "paginacao": { "total": 1, "pagina": 1, "limite": 20, "total_paginas": 1 }
}
```

### GET /clientes/contagens
Números dos chips da tela de Clientes. Aceita a mesma `busca` de `GET /clientes` (nome, razão social, e-mail, cidade do endereço principal ou CNPJ, até 100 caracteres) e **ignora** os chips (`novos_dias`, `sem_cnpj`, `ativo`) e `ordenar`: os números são sempre do resultado da busca inteiro.
```json
{ "total": 5, "novos_7_dias": 3, "sem_cnpj": 3, "com_pedido_senha": 1, "inativos": 1 }
```
- `total`: clientes que casam com a busca (ativos e inativos). `novos_7_dias`: cadastrados nas últimas 7 × 24 h (mesmo corte de `clientes_novos_7_dias` do painel e de `GET /clientes?novos_dias=7`). `sem_cnpj`: sem CNPJ (mesmo que `?sem_cnpj=true`). `com_pedido_senha`: com pedido de nova senha **pendente**. `inativos`: `ativo = false`.
- Uma única consulta agregada no banco. Erros: `400 FILTRO_INVALIDO` (busca com mais de 100 caracteres), `401` visitante, `403` cliente.

### GET /clientes/:id/detalhes
```json
{
  "cliente": { "id_usuario": 2, "nome": "Maria Souza", "razao_social": null, "nome_exibicao": "Maria Souza", "cnpj": "11.222.333/0001-81",
               "email": "...", "telefone": "...", "ativo": true, "criado_em": "...", "enderecos": [ ... ] },
  "historico_pedidos": [ { "id_pedido": 1, "status": "Entregue", "data_pedido": "...", "itens": [ ... ] } ],
  "produtos_mais_solicitados": [ { "id_produto": 15, "nome": "...", "quantidade_solicitada": 12 } ],
  "carrinho_atual": {
    "itens": [ { "id_produto": 15, "sku": "SKU-115", "nome": "...", "quantidade": 2 } ],
    "total_unidades": 2, "ultimo_movimento_em": "...", "dias_parado": 5, "abandonado": true, "contatado_em": null
  },
  "ultimo_evento_em": "2026-10-26T23:41:10.000Z"
}
```
`produtos_mais_solicitados` ignora pedidos cancelados. `carrinho_atual` é `null` quando o cliente não tem carrinho com itens; `abandonado` segue a regra de [carrinhos abandonados](#18-carrinhos-abandonados-equipe) e `contatado_em` é o último contato da equipe depois da última atualização do carrinho. `ultimo_evento_em` é a data do último evento de uso do cliente (`null` se nunca houve).

### GET /clientes/:id/historico
Linha do tempo do cliente, do **mais recente para o mais antigo**, unindo o cadastro, os pedidos (criação, mudanças de status e cancelamentos), o carrinho (última atualização, abandono e contatos da equipe), os acessos (eventos `produto_visto`, `carrinho_adicionar`, `checkout_iniciado` e `pedido_concluido` do cliente) e as notas de suporte.

Filtros: `tipo` (`pedido`, `carrinho`, `acesso`, `nota` ou `cadastro`), `de` e `ate` (`AAAA-MM-DD`, inclusivos, horário de Brasília), `pagina` e `limite` (padrão 50, máximo 200).
```json
{
  "historico": [
    { "tipo": "nota", "data": "2026-10-26T23:41:10.000Z", "titulo": "Nota de Atendente", "detalhe": "Prefere entrega pela manhã.", "referencia": { "tipo": "nota", "id": 3 } },
    { "tipo": "carrinho", "data": "2026-10-26T18:00:00.000Z", "titulo": "Contato sobre o carrinho abandonado", "detalhe": "Por Atendente. Ligou e vai pedir", "referencia": { "tipo": "carrinho_contato", "id": 1 } },
    { "tipo": "pedido", "data": "2026-10-20T12:00:00.000Z", "titulo": "Pedido #7 cancelado", "detalhe": "Motivo: Cliente desistiu", "referencia": { "tipo": "pedido", "id": 7 } },
    { "tipo": "acesso", "data": "2026-10-20T11:50:00.000Z", "titulo": "Viu um produto", "detalhe": "Anti-séptico bucal Colgate Plax ...", "referencia": { "tipo": "produto", "id": 15 } },
    { "tipo": "cadastro", "data": "2026-10-01T09:00:00.000Z", "titulo": "Cadastro criado", "detalhe": null, "referencia": { "tipo": "cliente", "id": 2 } }
  ],
  "paginacao": { "total": 5, "pagina": 1, "limite": 50, "total_paginas": 1 }
}
```
Cada entrada: `tipo` (`cadastro`, `pedido`, `carrinho`, `acesso` ou `nota`), `data`, `titulo`, `detalhe` (texto ou `null`) e `referencia` (`{ "tipo", "id" }` do registro de origem — `cliente`, `pedido`, `produto`, `carrinho`, `carrinho_contato` ou `nota` — ou `null`, como no checkout iniciado). O `carrinho abandonado` aparece na data em que o carrinho completou o prazo de abandono e só enquanto o carrinho continua abandonado. Erros: `400 FILTRO_INVALIDO`, `400 PAGINACAO_INVALIDA`, `404` (cliente inexistente).

Clientes guardam só dados operacionais e comerciais (`razao_social`, `cnpj`, `telefone` e endereços de entrega). Nenhum dado bancário, de cartão ou limite de crédito é armazenado.

### PUT /clientes/:id
Um ou mais de: `razao_social`, `cnpj` (válido e único; corrigir limpa a pendência de `cnpj_original`), `telefone`, `ativo` (bloqueia/desbloqueia o login) e `enderecos` (lista; com `id_endereco` atualiza, sem ele cria; os omitidos não são removidos). `200`: `{ "mensagem": "Dados operacionais do cliente atualizados.", "cliente": { ... } }`. Erros: `422` (CNPJ inválido), `409 CNPJ_JA_CADASTRADO`, `404`.

### PUT /clientes/:id/senha
Para o cliente que esqueceu a senha (não há recuperação por e-mail). A equipe define uma senha temporária, informa ao cliente por telefone/WhatsApp e orienta a troca em `PATCH /minha-conta/senha`. Prefira o [link de redefinição](#20-redefinição-de-senha-por-link-equipe-e-público) (`POST /clientes/:id/redefinicao-senha`), em que o próprio cliente escolhe a senha e a equipe não a conhece.
```json
{ "senha": "Temporaria@2026" }
```
`200`: `{ "mensagem": "Senha temporária definida. Informe-a ao cliente e oriente a troca em \"Minha conta\"." }`. Só o hash é gravado. Erros: `422 VALIDACAO` (8 a 72 caracteres; nenhum outro campo), `404` (não é cliente). As sessões abertas do cliente são encerradas (tokens anteriores recebem `401`).

---

## 8. Gestão da equipe

Todas exigem **gestor da equipe** (`pode_gerenciar_equipe: true`); os demais recebem `403`.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/admin/usuarios` | Lista usuários (`?tipo=cliente\|equipe&ativo=true\|false&busca=&pagina=`) |
| POST | `/admin/usuarios` | Cria usuário da equipe |
| PATCH | `/admin/usuarios/:id` | Edita, concede/remove a marca e a permissão de excluir, desativa/reativa |
| POST | `/admin/usuarios/:id/redefinicao-senha` | Gera o link de redefinição de senha de um usuário da equipe ([seção 20](#20-redefinição-de-senha-por-link-equipe-e-público)) |

### POST /admin/usuarios
```json
{ "nome": "Carlos", "email": "carlos@mantiqueira.com", "senha": "Senha@Forte1", "cargo": "Estoquista", "telefone": "19988887777", "pode_gerenciar_equipe": false }
```
`201`:
```json
{
  "mensagem": "Usuário da equipe criado.",
  "usuario": { "id_usuario": 3, "nome": "Carlos", "email": "carlos@mantiqueira.com", "tipo": "equipe", "pode_gerenciar_equipe": false,
               "cargo": "Estoquista", "telefone": null, "razao_social": null, "cnpj": null, "ativo": true, "criado_em": "2026-10-26T23:27:35.000Z" }
}
```
`tipo` e `cnpj` não são aceitos (`422`). `409 EMAIL_JA_CADASTRADO`.

### PATCH /admin/usuarios/:id
Campos: `nome`, `email`, `senha`, `cargo`, `telefone`, `pode_gerenciar_equipe`, `pode_excluir`, `ativo` (`pode_excluir` também no `POST`; `true`/`false`, senão `422`; vem nas listas e respostas e a mudança vai para a auditoria `equipe.editar`). `pode_excluir: false` no último usuário ativo que tem a permissão (inclusive em si mesmo) dá `409 OPERACAO_NAO_PERMITIDA` "Este é o último usuário ativo que pode excluir. Dê essa permissão a outra pessoa antes." Para clientes, só `ativo` (cliente nunca tem `pode_excluir`). Regras (`409 OPERACAO_NAO_PERMITIDA`): ninguém desativa a si mesmo; a marca não sai do último usuário ativo que a tem. Com `senha`, as sessões abertas da pessoa são encerradas (tokens anteriores recebem `401`); editar os outros campos não encerra.

---

## 9. Painel

Todas: **equipe**. "Estoque baixo" = produto ativo com estoque menor ou igual ao `estoque_minimo` dele (padrão 10, editável no produto). `/painel/contadores` serve para os badges do menu.

| Método | Rota | Resposta |
|---|---|---|
| GET | `/painel` | `{ "pedidos_pendentes": 0, "estoque_baixo": 5, "clientes_ativos": 1 }` |
| GET | `/painel/contadores` | `{ "pedidos_pendentes": 0, "pedidos_novos": 3, "estoque_baixo": 5, "clientes_novos_7_dias": 2, "carrinhos_abandonados": 1, "redefinicoes_pendentes": 1, "pedidos_parados": 1, "avisos_total": 3 }` (`pedidos_novos`: pedidos que ninguém da equipe abriu ainda, é o selo "Pedidos" do menu; `redefinicoes_pendentes`: pedidos de nova senha dos clientes ainda sem atendimento; `pedidos_parados`: [pedidos parados](#pedido-parado); `avisos_total`: quantos avisos `GET /painel/avisos` mostra) |
| GET | `/painel/avisos` | Caixa "O que precisa de atenção" (ver abaixo) |
| GET | `/painel/alertas-reposicao` | Ver abaixo |

`pedidos_pendentes` conta `Aguardando Separação` + `Em Separação`; `pedidos_novos` conta os pedidos com `visto_em` nulo, de qualquer status (veja "Visto da equipe" em `GET /pedidos`); `clientes_ativos` conta clientes não bloqueados; `clientes_novos_7_dias` conta os clientes cadastrados nos últimos 7 dias (ativos ou não). É só informativo: não há aprovação de cadastro e nada fica bloqueado esperando revisão. Para ver quem são, use `GET /clientes?novos_dias=7`.

```json
{
  "meta_reposicao": 50,
  "alertas": [
    { "produto": { "id_produto": 12, "sku": "SKU-112", "nome": "Sabonete Palmolive Naturals Nutrição Intensiva 85 g c/ 3", "descricao": null },
      "estoque_atual": 0, "estoque_minimo": 10, "sugestao_compra": 50 }
  ]
}
```
`sugestao_compra` completa o estoque até a configuração `meta_reposicao`.

### GET /painel/avisos
O que precisa da atenção da equipe agora, com a rota da tela que resolve cada item:
```json
{
  "total": 3,
  "avisos": [
    { "tipo": "estoque_baixo", "quantidade": 5, "titulo": "Estoque baixo", "detalhe": "5 produtos estão no estoque mínimo ou abaixo dele.", "rota": "/gestor/produtos?atencao=repor" },
    { "tipo": "pedido_parado", "quantidade": 1, "titulo": "Pedidos parados", "detalhe": "1 pedido está aguardando ou em separação há mais de 24 horas.", "rota": "/gestor/pedidos?parado=true" },
    { "tipo": "novos_cadastros", "quantidade": 2, "titulo": "Novos cadastros", "detalhe": "2 clientes se cadastraram nos últimos 7 dias.", "rota": "/gestor/clientes?novos=7" }
  ]
}
```
| `tipo` | Conta | `rota` |
|---|---|---|
| `estoque_baixo` | Produtos ativos com estoque ≤ `estoque_minimo` (o mesmo de `estoque_baixo` dos contadores) | `/gestor/produtos?atencao=repor` |
| `pedido_parado` | [Pedidos parados](#pedido-parado) (configuração `horas_pedido_parado`) | `/gestor/pedidos?parado=true` |
| `novos_cadastros` | Clientes cadastrados nos últimos 7 dias (informativo: não há aprovação) | `/gestor/clientes?novos=7` |
| `redefinicao_senha` | Pedidos de nova senha pendentes | `/gestor/clientes` |
| `produto_sem_foto` | Produtos ativos sem foto | `/gestor/produtos?atencao=sem_foto` |
| `produto_sem_categoria` | Produtos ativos sem categoria | `/gestor/produtos?atencao=sem_categoria` |
| `mapa_pendente` | Categorias do ERP + fabricantes sem mapa | `/gestor/importacao?aba=mapas` |
| `importacao_aguardando` | Lotes de importação em prévia (aguardando confirmação) | `/gestor/importacao` |
| `contas_exemplo` | Usuários **ativos** da equipe com e-mail de exemplo do `seed:dev` (`admin@mantiqueira.com`, `funcionario@mantiqueira.com`, `gerente@mantiqueira.com`). Título "Contas de exemplo"; detalhe "Contas de exemplo ainda ativas. Troque a senha ou desative." | `/gestor/equipe` |
| `contatos_exemplo` | Contatos de Configurações (`email_contato`, `telefone_contato`, `whatsapp`) que contêm "exemplo" (ex.: `atendimento@mantiqueira-exemplo.com.br`) ou são os telefones de teste do `seed:demo` (`1936330000`, `5519999990000`). `quantidade` = quantos desses campos; o detalhe diz quais: "Contato de exemplo em Configurações (e-mail de contato, WhatsApp). Troque pelo contato real." Título "Contatos de exemplo" | `/gestor/configuracoes` |

Os dois avisos de dados de exemplo somem sozinhos quando a conta é desativada ou muda de e-mail e quando o contato é trocado ou apagado. São só avisos: **não bloqueiam o login** nem nada mais. Não há migration nem comando novo: a conta é feita na hora, a cada chamada.

Só entram os avisos com `quantidade` maior que 0, sempre nessa ordem. `total` é o **número de avisos** da lista (não a soma das quantidades) e é igual a `avisos_total` de `/painel/contadores`. `rota` é a rota da tela no front.

---

## 10. CMS

### Banners
| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/cms` | público | Banners no ar, na ordem |
| GET | `/cms/todos` | equipe | Todos, com `situacao` |
| POST | `/cms` | equipe | Cria (multipart) |
| PATCH | `/cms/:id` | equipe | Edita (JSON ou multipart) |
| PUT | `/cms/ordem` | equipe | Reordena |
| DELETE | `/cms/:id` | exclusão | Exclui banner e imagem |

- `GET /cms`: banners no ar (ativos e dentro da janela `inicio_em`/`fim_em`), na `ordem` definida. `{ "banners": [{ "id_banner": 1, "titulo": "Promo", "link": "/promocoes", "imagem_url": "/arquivos/uploads/<uuid>.png", "ordem": 1, "destino": { "tipo": "link", "id": null, "link": "/promocoes" } }] }`.
- `GET /cms/todos`: objetos completos (`tipo_destino`, `id_destino`, `ativo`, `inicio_em`, `fim_em`, `criado_em`, `atualizado_em`) + `destino` + `situacao`: `no_ar`, `agendado`, `expirado` ou `inativo`.
- `POST /cms` (multipart): `titulo` e `imagem` (JPEG, PNG, WEBP ou GIF; até 5 MB) obrigatórios; sem `ordem`, o banner vai para o fim da fila. Opcionais `tipo_destino`, `id_destino`, `link` ([destino do banner](#destino-do-banner-e-do-pop-up); só `link` informado vale como tipo `link`), `ordem`, `ativo`, `inicio_em`, `fim_em`. Datas sem fuso são horário de Brasília (`2026-11-01T08:00`). `201`: `{ "mensagem": "Banner salvo com sucesso.", "banner": { ... } }`.
- `PATCH /cms/:id`: os mesmos campos, todos opcionais; com nova `imagem`, a anterior é apagada; `{ "ativo": false }` desativa; `null` em `inicio_em`/`fim_em` remove a janela.
- `PUT /cms/ordem`: `{ "ids": [3, 1, 2] }` com **todos** os banners; devolve a lista completa reordenada.
- Erros: `422 VALIDACAO` (ex.: `fim_em` antes de `inicio_em`), `404`.

### Blocos de conteúdo
Textos editáveis do site, identificados por uma chave (ex.: `sobre`, `politica-de-entrega`).

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/cms/blocos` | público | Visitante e cliente: só os blocos ativos da [página inicial](#página-inicial-blocos-home) (`home.*`). Equipe: todos |
| GET | `/cms/blocos/:chave` | público | Um bloco (inativo só para a equipe) |
| PUT | `/cms/blocos/:chave` | equipe | Cria ou substitui |
| PATCH | `/cms/blocos/:chave` | equipe | Liga ou desliga (`{ "ativo": false }`) |
| DELETE | `/cms/blocos/:chave` | exclusão | Exclui |

`PUT /cms/blocos/politica-de-entrega`:
```json
{ "titulo": "Política de entrega", "conteudo": "Entregamos em até 2 dias úteis.", "ativo": true }
```
`200`: `{ "mensagem": "Bloco de conteúdo salvo.", "bloco": { "id_bloco": 1, "chave": "politica-de-entrega", "titulo": "...", "conteudo": "...", "ativo": true, "atualizado_em": "..." } }`. A chave usa só letras minúsculas, números e hífens.

`PATCH /cms/blocos/politica-de-entrega` com `{ "ativo": false }` liga ou desliga o bloco sem reenviar título e conteúdo (o botão de ativar da tela). Só aceita `ativo`, booleano; para mudar o conteúdo, use o `PUT`. `200`: `{ "mensagem": "Bloco desativado.", "bloco": { ... } }` (ou `"Bloco ativado."`). Erros: `422 VALIDACAO` (outro campo ou `ativo` que não seja `true`/`false`), `404` (chave inexistente).

**Mudança:** `GET /cms/blocos` para visitante e cliente devolve **só** os blocos `home.*` ativos (antes devolvia todos os ativos). Blocos internos não aparecem mais na lista pública; `GET /cms/blocos/:chave` de um bloco ativo continua público, como antes.

### Página inicial (blocos home.*)
A equipe edita a página inicial por três blocos de chave fixa, com o conteúdo em **JSON validado**. Os textos são **só texto puro**: qualquer `<` ou `>` é recusado (`422`, "use só texto, sem HTML"); o front deve exibir como texto, nunca como HTML. Os textos são aparados (espaços nas pontas); títulos e o texto do botão têm uma linha só.

| Chave | Conteúdo |
|---|---|
| `home.abertura` | `titulo` (**obrigatório**, até 90), `subtitulo` (até 220, aceita quebra de linha), `botao_texto` (até 30), `botao_destino` (`{ tipo_destino, id_destino?, link? }`, [mesmo formato dos banners](#destino-do-banner-e-do-pop-up): `produto`, `categoria`, `marca`, `campanha`, `link` ou `nenhum`), `imagens` (até 3 URLs) |
| `home.faixa` | `titulo` (**obrigatório**, até 90), `imagens` (até 3 URLs) |
| `home.beneficios` | `itens`: 1 a 3 de `{ titulo (obrigatório, até 40), texto (até 120) }` |
| `home.marcas` | `itens`: 1 a 12, **na ordem enviada**, de `{ marca_slug, texto?, cor, imagem?, ativo? }` (ver abaixo) |

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/cms/blocos` | público | Blocos `home.*` ativos (cache de 30 s, `Cache-Control: public, max-age=30`) |
| GET | `/cms/blocos/home.abertura` | público | Um bloco (inativo: `404` para o público) |
| PUT | `/cms/blocos/:chave` | equipe | `{ "conteudo": { ... }, "ativo"?: true }`: cria ou substitui |
| PATCH | `/cms/blocos/:chave` | equipe | Liga ou desliga (`{ "ativo": false }`) |
| DELETE | `/cms/blocos/:chave` | exclusão | Exclui (e apaga as imagens que nenhum outro bloco usa) |
| POST | `/cms/imagens` | equipe | Envia uma imagem (multipart, campo `arquivo`: JPG, PNG ou WEBP, até **2 MB**) → `201 { "url": "/arquivos/uploads/<uuid>.png" }` |

`PUT /cms/blocos/home.abertura`:
```json
{
  "conteudo": {
    "titulo": "Distribuidora para o seu negócio",
    "subtitulo": "Higiene, beleza e saúde com entrega na região.",
    "botao_texto": "Ver produtos",
    "botao_destino": { "tipo_destino": "categoria", "id_destino": 3 },
    "imagens": ["/arquivos/uploads/0b6f2d0e-....png"]
  },
  "ativo": true
}
```
`200` (e o mesmo formato em `GET /cms/blocos`):
```json
{ "mensagem": "Bloco de conteúdo salvo.", "bloco": { "chave": "home.abertura", "ativo": true, "atualizado_em": "...",
  "conteudo": { "titulo": "...", "subtitulo": "...", "botao_texto": "Ver produtos",
                "botao_destino": { "tipo": "categoria", "id": 3, "link": "/categoria/higiene" }, "imagens": ["..."] } } }
```
- Campo não enviado volta vazio (`null` ou `[]`): o `PUT` substitui o bloco inteiro. Campos desconhecidos dão `422`.
- **Botão:** `botao_texto` e `botao_destino` vão juntos (ou nenhum dos dois). Na resposta, `botao_destino` vem resolvido como nos banners (`{ tipo, id, link }`; `link: null` se o alvo foi excluído; sem botão, `{ "tipo": "nenhum", "id": null, "link": null }`).
- **Imagens:** só URLs devolvidas por `POST /cms/imagens` (`/arquivos/uploads/<uuid>.jpg|png|webp`, arquivo existente). Links de outros sites, caminhos forjados e repetidas dão `422`. A assinatura do arquivo é conferida como nas outras imagens (`400` se não for imagem de verdade). Imagem que sai de um bloco (no `PUT` ou `DELETE`) é apagada do disco quando nenhum outro bloco `home.*` a usa. Imagem enviada e nunca usada fica na pasta.
- Erros: `422 VALIDACAO` com `detalhes` por campo, com o caminho (`conteudo.titulo`, `conteudo.itens[1].texto`, `conteudo.botao_destino.id_destino`, `conteudo.imagens[0]`); chave `home.*` desconhecida: `422` (chaves aceitas: `home.abertura`, `home.faixa`, `home.beneficios`, `home.marcas`). Visitante `401`, cliente `403` em `PUT`, `PATCH`, `DELETE` e `POST /cms/imagens`.
- **`home.marcas`** (vitrine de marcas):
  - `marca_slug` (obrigatório): slug de uma marca **ativa** de `GET /marcas`, sem repetir no bloco. A marca é guardada pelo id: renomear a marca depois não quebra o bloco.
  - `texto`: texto puro até 140 (aceita quebra de linha). `cor` (obrigatório): um dos nomes `azul-escuro`, `azul`, `vermelho`, `verde`, `roxo` ou `grafite` (o front define a cor real de cada id) **ou** um código hexadecimal `#RRGGBB` (6 dígitos; guardado e devolvido em minúsculas, ex.: `#1A2B3C` vira `#1a2b3c`; `#fff` de 3 dígitos não vale). Os blocos já salvos com nomes continuam iguais. Cor inválida: `400 VALIDACAO` com a mensagem "cor deve ser um dos nomes da lista ou um código #RRGGBB" (`detalhes[].campo`: `conteudo.itens[N].cor`); os outros erros do bloco seguem em `422`.
  - `imagem`: URL do próprio upload (`POST /cms/imagens`) **ou** a foto (`imagem_url`) de um produto **da própria marca**; foto de outra marca ou link externo: `422`. A foto de produto nunca é apagada pelo CMS.
  - `ativo` (padrão `true`): item desligado continua salvo, mas **não aparece para o público**.
  - Resposta: cada item com `marca_slug` e `marca: { id_marca, nome, slug }` atuais (para a equipe, também `marca.ativo`). Para o público, saem os itens desligados e os de marca excluída ou desativada depois.
```json
{ "conteudo": { "itens": [
  { "marca_slug": "granado", "texto": "Tradição desde 1870.", "cor": "verde", "imagem": "/arquivos/uploads/....webp", "ativo": true },
  { "marca_slug": "palmolive", "cor": "azul-escuro" }
] } }
```
- **Cache:** a lista pública fica 30 s em memória (e no navegador, `max-age=30`); qualquer `PUT`, `PATCH` ou `DELETE` de bloco invalida o cache do servidor na hora. A equipe recebe sempre sem cache (`no-store`).
- **Auditoria:** `entidade: "bloco_cms"`, ações `bloco.salvar`, `bloco.ativar`/`bloco.desativar`, `bloco.excluir` (`id_entidade` = chave) e `bloco.imagem_enviar` (`id_entidade: "imagens"`).

### Pop-up
O pop-up do site é o bloco de conteúdo de chave reservada `popup`, editado pelas rotas de blocos. Ele **não aparece** em `GET /cms/blocos` nem em `GET /cms/blocos/popup` para o público (só para a equipe).

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/cms/popup` | público | O pop-up ativo e dentro da janela de datas, ou `{ "popup": null }` |
| PUT | `/cms/blocos/popup` | equipe | Cria ou substitui o pop-up |
| PATCH | `/cms/blocos/popup` | equipe | Liga ou desliga (`{ "ativo": false }`) |
| POST | `/cms/blocos/popup/imagem` | equipe | Envia a imagem (multipart, campo `imagem`: JPEG, PNG, WEBP ou GIF; até 5 MB) |
| DELETE | `/cms/blocos/popup` | exclusão | Exclui o pop-up e a imagem |

`PUT /cms/blocos/popup`: `titulo` (obrigatório, até 150), `texto` (até 2.000), destino (`tipo_destino`, `id_destino`, `link`: [mesmo formato dos banners](#destino-do-banner-e-do-pop-up)), `inicio_em`, `fim_em` (datas sem fuso são horário de Brasília) e `ativo` (padrão `true`). A imagem enviada antes é mantida ao salvar de novo; a imagem só é enviada depois que o pop-up existe (`404` antes disso).
`200`: `{ "mensagem": "Bloco de conteúdo salvo.", "bloco": { "chave": "popup", "titulo": "...", "conteudo": "<texto>", "ativo": true, "imagem_url": null, "destino": { "tipo": "nenhum", "id": null, "link": null }, "inicio_em": null, "fim_em": null, "atualizado_em": "..." } }`.

`GET /cms/popup`:
```json
{ "popup": { "titulo": "Novidade", "texto": "Venha conferir", "imagem_url": "/arquivos/uploads/<uuid>.png",
             "destino": { "tipo": "produto", "id": 15, "link": "/produto/15" }, "inicio_em": null, "fim_em": null } }
```
Fora da janela de datas, ou com `ativo: false`, ou sem pop-up salvo: `{ "popup": null }`. Erros do `PUT`: `422 VALIDACAO` (título ausente, destino inexistente, `fim_em` antes de `inicio_em`, campo não permitido).

### Destino do banner e do pop-up
`tipo_destino`: `nenhum`, `produto`, `categoria`, `marca`, `campanha` ou `link`. `id_destino` é obrigatório (e precisa existir) nos tipos `produto`, `categoria`, `marca` e `campanha`; `link` só vale no tipo `link` (caminho interno ou URL http/https). A resposta traz `"destino": { "tipo", "id", "link" }` com o link interno já resolvido: `produto` → `/produto/{id}`, `categoria` → `/categoria/{slug}`, `marca` → `/marca/{slug}`, `campanha` → `/produtos?campanha={slug}`, `link` → o texto digitado; `nenhum` → `link: null`. Se o alvo for excluído depois, o `link` resolvido vem `null`. Os banners que já tinham `link` passaram para o tipo `link`. O clique segue registrado pelo evento `banner_clique` (`POST /eventos`). `422 VALIDACAO` para tipo desconhecido, `id_destino` ausente ou inexistente, e `link` fora do tipo `link`.

---

## 11. Configurações

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/configuracoes/publicas` | público | Contatos, aviso do topo e dados da empresa (só as chaves públicas, sem descrição) |
| GET | `/configuracoes` | equipe | Todas, com descrição |
| PUT | `/configuracoes/:chave` | equipe | `{ "valor": ... }`; `null` limpa |

`GET /configuracoes/publicas`:
```json
{ "whatsapp": "5519999990000", "telefone_contato": null, "email_contato": null, "horario_atendimento": null, "aviso_topo": null,
  "nome_empresa": "Mantiqueira Distribuidora", "endereco_empresa": "Rua das Flores, 100 - Centro", "cnpj_empresa": "11222333000181",
  "instagram_url": "https://instagram.com/mantiqueira" }
```
Só as chaves marcadas como públicas aparecem (`meta_reposicao`, `horas_pedido_parado` e as outras internas nunca), sempre como texto ou `null`. Cache de 60 s (`Cache-Control: public, max-age=60`).

| Chave | Pública | Validação |
|---|---|---|
| `whatsapp` | sim | 12–13 dígitos (DDI + DDD); guardado só com dígitos |
| `telefone_contato` | sim | 10–11 dígitos |
| `email_contato` | sim | e-mail válido |
| `horario_atendimento` | sim | texto até 200 caracteres |
| `aviso_topo` | sim | texto até 200 caracteres |
| `nome_empresa` | sim | texto puro até 120 caracteres (sem HTML: `<` e `>` recusados; uma linha) |
| `endereco_empresa` | sim | texto puro até 200 caracteres (sem HTML; uma linha) |
| `cnpj_empresa` | sim | CNPJ válido pela mesma regra do cadastro (numérico ou **alfanumérico**, com dígitos verificadores); aceita com pontuação e é guardado sem ela, em maiúsculas |
| `instagram_url` | sim | só `https://instagram.com/<perfil>` ou `https://www.instagram.com/<perfil>` (sem `http`, outros domínios, porta ou usuário) |
| `meta_reposicao` | não | inteiro de 1 a 1.000.000 (padrão 50) |
| `carrinho_abandonado_dias` | não | inteiro de 1 a 365 (padrão 2): dias parado para um carrinho com itens ser abandonado |
| `estoque_faixa_alta` | não | inteiro de 1 a 10000 (padrão 50): acima dele o produto disponível aparece como "Mais de N disponíveis" |
| `horas_pedido_parado` | não | inteiro de 1 a 720 (padrão 24): horas sem mudar de status para um pedido em `Aguardando Separação` ou `Em Separação` ser [parado](#pedido-parado) |
| `prazo_minimo_dias_uteis` | não | inteiro de 1 a 15 (padrão 2): dias úteis depois de hoje até a primeira data de entrega aceita ([`GET /pedidos/datas-entrega`](#get-pedidosdatas-entrega-cliente)) |

Todas as chaves são opcionais: `""` ou `null` limpa (a leitura pública devolve `null`). Toda alteração fica na auditoria (`configuracao.editar`, com o valor antes e depois).

Erros: `422 VALIDACAO`, `404` (chave desconhecida), `401` visitante e `403` cliente no `PUT` e no `GET /configuracoes`.

---

## 12. Saúde

### GET /saude (público)
```json
{ "status": "ok", "banco": "conectado" }
```
`503` com `"status": "degradado"` e `"banco": "indisponivel"` quando o banco não responde.
Só esses dois campos. Versão, uptime, data de início e sincronizações ficam em `GET /saude/detalhado`.

### GET /saude/detalhado (equipe)
```json
{
  "status": "ok",
  "versao": "1.0.0",
  "banco": { "status": "conectado", "latencia_ms": 1, "migracoes_pendentes": [] },
  "uploads": { "gravavel": true, "arquivos": 312 },
  "processo": { "iniciado_em": "2026-10-26T23:27:33.479Z", "uptime_segundos": 4, "node": "v24.20.0", "memoria_mb": 108 },
  "jobs": [
    { "nome": "estoque", "descricao": "A cada 30 min: ...", "expressao": "*/30 * * * *", "fuso": "America/Sao_Paulo", "ativo": true,
      "proxima_execucao": "2026-10-26T23:30:00.000Z", "ultima_execucao": "2026-10-26T23:00:00.012Z", "ultimo_status": "sucesso",
      "ultima_duracao_ms": 142, "falhas_seguidas": 0, "nova_tentativa_em": null, "atrasado": false, "situacao": "ok",
      "ultimo_resultado": [], "ultimo_erro": null }
  ],
  "rede": { "trust_proxy": 1, "recebeu_x_forwarded_for": true, "site_url_definida": true, "avisos": [] },
  "sincronizacoes": { "ultima": null, "ultima_catalogo": null, "ultima_carga_completa": null, "ultima_estoque": null, "ultima_importacao_manual": null }
}
```
`rede`: diagnóstico de proxy e de endereço público, **só informativo: os avisos nunca mudam o `status` geral**. `trust_proxy` é o número configurado em `TRUST_PROXY` (ou `false` se não estiver definido); `recebeu_x_forwarded_for` diz se **esta** requisição trouxe o cabeçalho `X-Forwarded-For` (sinal de que há um proxy na frente); `site_url_definida` é só um boolean (o valor de `SITE_URL` não é exposto); `avisos` é uma lista de textos em português, vazia quando está tudo certo. Avisos possíveis:
- `"A API parece estar atrás de um proxy, mas TRUST_PROXY não está definido: todos os visitantes contam como um único IP nos limites."` (a requisição trouxe `X-Forwarded-For` e `TRUST_PROXY` não está definido);
- `"SITE_URL não definida: o link de redefinição de senha usa a origem de quem chama a API."` (`NODE_ENV=production` sem `SITE_URL`).

Na subida em produção sem `SITE_URL`, a API registra esse mesmo aviso uma vez no log.

`uploads`: estado da pasta de fotos enviadas: `gravavel` (boolean, a pasta aceita gravação?) e `arquivos` (quantos arquivos ela tem). O caminho não é exposto. Se `gravavel` for `false`, o `status` geral vira `degradado`.

Por job: `ultima_execucao`, `ultimo_status` (`sucesso`, `falha` ou `ignorado`, quando outra instância estava rodando o job), `ultima_duracao_ms`, `proxima_execucao`, `falhas_seguidas`, `nova_tentativa_em` (quando há uma nova tentativa agendada), `atrasado` e `situacao` (`ok` ou `degradado`). O `status` geral fica `degradado` se algum job falhou **2 vezes seguidas** ou, estando agendado, **não rodou por mais de 2 intervalos** (além de banco fora do ar ou migrations pendentes). Uma falha de conexão ou deadlock ganha **uma nova tentativa automática após 1 minuto**; só depois dela a falha conta.

### POST /admin/jobs/:nome/executar (equipe)
Roda um job na hora, com a mesma trava do MySQL do agendamento. `:nome`: `catalogo`, `carga-completa`, `estoque` ou `limpeza-eventos`. Funciona mesmo com `JOBS_ATIVOS=false`. Não faz nova tentativa automática.
```json
{
  "mensagem": "Job executado.",
  "job": "estoque",
  "iniciado_em": "2026-10-26T23:41:10.120Z",
  "duracao_ms": 85,
  "resultado": [{ "arquivo": "estoque_0800.csv", "status": "sucesso", "destino": "processados", "id_sincronizacao": 12 }]
}
```
`resultado` é o relatório do job (a lista de arquivos processados nos jobs de pasta). Erros: `404 JOB_NAO_ENCONTRADO`, `409 JOB_EM_EXECUCAO` (o job já está rodando), `500 JOB_FALHOU` (veja o log pelo `request_id`).

---

## 13. Limitações conhecidas

**Estoque e importação**
1. **O estoque importado substitui o valor atual**, mas descontando os pedidos feitos depois de `gerado_em` (a coluna do arquivo, a data de modificação do arquivo nos jobs ou o horário do envio no upload). Sem `gerado_em`, um pedido feito **entre a preparação da planilha e o envio** não é descontado: a baixa dele é "desfeita" no estoque (o pedido continua registrado). Para evitar, preencha `gerado_em` com o horário em que a planilha foi preparada.
2. O estoque é mantido pelo painel (ajustes com observação), pelos pedidos e cancelamentos e por planilhas que a própria equipe prepara: os arquivos precisam ser enviados pela tela (upload) ou copiados para `importacao/entrada/` no servidor.
3. No arquivo de estoque, um SKU que não existe é rejeitado (não cria produto). Na carga completa, produtos ausentes só são desativados quando o arquivo não tem nenhum erro.
4. O relatório de cada importação guarda no máximo 500 erros.
5. Uma linha com vários problemas pode aparecer mais de uma vez em `erros` (uma por campo).

**Contrato e formatos**
6. A razão social não é enviada pelo cliente: com `VALIDAR_CNPJ_RECEITA` ligado (produção), ela vem da Receita no cadastro; desligado (desenvolvimento, demonstração), clientes novos têm `razao_social: null` até a equipe preencher em `PUT /clientes/:id`. Use `nome_exibicao` para exibir.
7. Os objetos de pedido em `historico_pedidos` (detalhes do cliente) vêm no formato do banco, mais simples que o de `GET /pedidos` (sem `pode_cancelar`, `total_itens` nem `sku` nos itens).
8. Datas e horas vêm em UTC; converta para o fuso de Brasília na exibição.
9. Imagens do catálogo (`/img/...`) são servidas pelo front; imagens enviadas pela API (`/arquivos/uploads/...`) ficam na pasta definida por `UPLOADS_DIR` (em produção, fora do projeto), com cópia de segurança agendada (`npm run backup:fotos`).

**Autenticação**
10. Não há recuperação de senha por e-mail nem envio automático de WhatsApp: o cliente registra o pedido no login e a equipe envia o link (o sistema deixa a conversa pronta; enviar é um clique da pessoa). A recuperação passa sempre pela equipe. O caminho preferido é o [link de uso único](#20-redefinição-de-senha-por-link-equipe-e-público) gerado pela equipe (`POST /clientes/:id/redefinicao-senha` ou `POST /admin/usuarios/:id/redefinicao-senha`), em que a pessoa escolhe a nova senha; a equipe continua podendo definir uma temporária em `PUT /clientes/:id/senha` (o cliente troca em "Minha conta"; a troca não é obrigatória) e o gestor redefine a senha da equipe em `PATCH /admin/usuarios/:id`. Quem perdeu o acesso de **último administrador** pede a quem tem acesso ao servidor para rodar `npm run redefinir-senha-admin -- --email x@y.com`, que gera um token para ele escolher a senha. O link depende de a equipe confirmar a identidade (hoje, por WhatsApp): a API não verifica quem pediu. A tabela `redefinicoes_senha` veio na migration 024: a nuvem precisa rodar `npm run migrar`.
11. Não há refresh token: depois de 8 horas (ou o valor de `JWT_EXPIRES_IN`) o usuário precisa entrar de novo. "Sair" é só descartar o token no front (ele continua válido até expirar, a menos que o usuário seja desativado).
12. Os limites de requisições ficam na memória de cada instância: com várias instâncias, o limite efetivo é multiplicado; reiniciar a API zera as contagens.
12a. O limite de login **por identificador** permite que alguém que saiba o CNPJ de um cliente (ou o e-mail de alguém da equipe) **trave o login dessa pessoa por 15 minutos**, errando a senha de propósito 10 vezes. É a troca aceita para barrar a adivinhação de senha de uma conta a partir de vários IPs. A pessoa travada espera a janela passar (ou a API é reiniciada); a senha não muda e os dados não ficam expostos.

**Métricas**
13. As contagens de eventos (`resumo`, `visualizacoes`, `cliques`) contam eventos, não pessoas: duas visitas da mesma pessoa ao mesmo produto contam 2. Já `sessoes` (funil, produtos vistos, banners e campanhas) só identifica quem está logado ou quem o front marcou com `sessao`; a mesma pessoa antes e depois do login conta como duas sessões. `produto_visto`, `carrinho_adicionar`, `checkout_iniciado` e os cliques só existem se o front enviar `POST /eventos`. Eventos com mais de 12 meses são apagados.
14. Buscas da equipe e trocas de página não entram nas métricas de busca. O termo é guardado em minúsculas; termos com e sem acento são agrupados juntos.

**Pedidos e notificações**
15. O aviso de status tem duas camadas: a **notificação no site** é automática (o cliente vê ao entrar no site; não há push, e-mail nem SMS) e o **WhatsApp é semiautomático** (`POST /pedidos/:id_pedido/avisar-cliente` monta a mensagem; a pessoa da equipe aperta enviar). O envio automático pela API oficial do WhatsApp Business é evolução futura: o ponto de extensão existe (`WHATSAPP_PROVIDER`), mas nenhum provedor externo está ligado.
15a. As datas de entrega só pulam os **feriados nacionais**; feriados estaduais e municipais (ex.: 9 de julho em SP, aniversário da cidade) contam como dia útil.
16. Não há edição de pedido: para mudar itens, cancela-se e faz-se outro (enquanto o status permitir).

**Busca e catálogo**
17. A busca é por trechos de texto (sem tolerância a erros de digitação: "colgat" encontra, "golgate" não). Adequada para milhares de produtos.
18. Desativar uma categoria ou marca não esconde os produtos dela: ela some de `GET /categorias` / `GET /marcas`, mas os produtos continuam na vitrine e ela ainda aparece nas contagens de `GET /produtos/filtros`. Para tirar produtos da vitrine, desative os produtos.
19. `DELETE /produtos/:id` apenas desativa; não existe exclusão definitiva de produto. Já a exclusão de banner é definitiva e apaga a imagem.

**Dados pessoais**
20. Não existe endpoint de exclusão definitiva de cliente. `PUT /clientes/:id` com `ativo=false` desativa a conta e preserva o histórico de pedidos. Se o titular pedir a eliminação dos dados, o procedimento é manual, feito por quem administra o banco, e deve ser registrado (veja o [guia técnico](GUIA_TECNICO.md#17-dados-pessoais-e-privacidade-lgpd)). Os links de redefinição de senha do cliente (`redefinicoes_senha`, só o hash do token) são apagados junto com a conta e, de qualquer forma, pela limpeza diária 7 dias depois de expirarem ou serem usados.

**Ferramentas**
21. Testando com `curl` no Windows, acentos no corpo da requisição podem chegar fora do UTF-8 (`"Em Separação"` dá `422`). Use Insomnia/Postman ou envie o corpo de um arquivo UTF-8 (`--data-binary @arquivo.json`). O navegador não tem esse problema.

---

## 14. Campanhas

Campanhas **não aplicam desconto**: são um título, um selo de texto (ex.: "Leve 8 pague 6", só um rótulo), um período e os produtos vinculados. Não há aprovação, grupos de clientes nem limite por cliente. A situação vem das datas: `agendada` (antes do início), `ativa` (no período) ou `encerrada` (depois do fim).

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/campanhas/ativas` | público | Campanhas no período, com os produtos ativos |
| GET | `/campanhas?situacao=agendada|ativa|encerrada` | equipe | Todas, com situação |
| GET | `/campanhas/:id` | equipe | Uma campanha |
| POST | `/campanhas` | equipe | Cria |
| PATCH | `/campanhas/:id` | equipe | Edita |
| DELETE | `/campanhas/:id` | exclusão | Exclui |

### GET /campanhas/ativas (público)
Os produtos vêm no mesmo formato da vitrine (`GET /produtos`), com `faixa_estoque` (o estoque exato só aparece para a equipe). Produtos desativados não aparecem. Ordem: as que terminam primeiro vêm antes.
```json
{
  "campanhas": [
    {
      "id_campanha": 1,
      "titulo": "Semana da Higiene",
      "slug": "semana-da-higiene",
      "selo": "Leve 8 pague 6",
      "inicio_em": "2026-10-25T03:00:00.000Z",
      "fim_em": "2026-11-01T03:00:00.000Z",
      "produtos": [
        { "id_produto": 15, "sku": "SKU-115", "nome": "Anti-séptico bucal Colgate Plax ...", "imagem_url": "/img/colgate-plax.webp",
          "categoria": { "...": "..." }, "marca": { "...": "..." }, "multiplo_venda": 1, "disponibilidade": "disponivel" }
      ]
    }
  ]
}
```
Para mostrar o selo nos cards da vitrine, cruze os `id_produto` desta resposta com os produtos de `GET /produtos` (a listagem de produtos não traz campanhas). Um produto pode estar em mais de uma campanha ativa.

### POST /campanhas (equipe)
```json
{ "titulo": "Semana da Higiene", "selo": "Leve 8 pague 6", "inicio_em": "2026-11-01T00:00", "fim_em": "2026-11-08T00:00", "produtos": [15, 16, 17] }
```
- Obrigatórios: `titulo` (3 a 120 caracteres), `inicio_em`, `fim_em` (depois do início) e `produtos` (1 a 200 ids existentes, sem repetir). `selo` é opcional, até 40 caracteres.
- Datas sem fuso são horário de Brasília.
- `201`:
```json
{
  "mensagem": "Campanha criada.",
  "campanha": {
    "id_campanha": 1, "titulo": "Semana da Higiene", "slug": "semana-da-higiene", "selo": "Leve 8 pague 6",
    "inicio_em": "2026-11-01T03:00:00.000Z", "fim_em": "2026-11-08T03:00:00.000Z", "situacao": "agendada",
    "produtos": [{ "id_produto": 15, "sku": "SKU-115", "nome": "...", "imagem_url": "/img/colgate-plax.webp", "ativo": true }],
    "total_produtos": 3, "criado_em": "...", "atualizado_em": "..."
  }
}
```
- Erros: `422 VALIDACAO` (todos os campos em `detalhes`; produtos inexistentes são listados na mensagem).

O `slug` é gerado do título na criação (único: título repetido ganha `-2`, `-3`...) e não muda quando o título é editado. Ele vem também em `GET /campanhas/ativas`.

### PATCH /campanhas/:id (equipe)
Qualquer subconjunto dos campos do `POST`. `produtos`, quando enviado, **substitui a lista inteira**. Para encerrar antes do previsto, envie `fim_em` com a data/hora atual. `200`: `{ "mensagem": "Campanha atualizada.", "campanha": { ... } }`.

### DELETE /campanhas/:id (equipe)
Exclui a campanha e os vínculos (os produtos não são afetados). `200`: `{ "mensagem": "Campanha excluída." }`.

---

## 15. Eventos e métricas

### POST /eventos (público)
O front envia o que acontece na navegação. **A API não guarda IP.** Se houver token válido, o evento fica associado ao usuário; para visitantes, o front pode mandar `sessao` (um identificador aleatório que ele gera e guarda, de 8 a 64 caracteres `[A-Za-z0-9_-]`). Limite: 120 eventos por minuto por IP.

| `tipo` | Campos | Quando enviar |
|---|---|---|
| `produto_visto` | `id_produto` | Abriu a página do produto |
| `carrinho_adicionar` | `id_produto`, `quantidade` (opcional) | Adicionou ao carrinho |
| `checkout_iniciado` | — | Abriu o checkout |
| `banner_clique` | `id_banner` | Clicou num banner |
| `campanha_clique` | `id_campanha` | Clicou numa campanha |
| `visita` | — (`sessao` **obrigatória**) | Abriu o site (uma vez por visita) |

Todos aceitam `sessao` (opcional).
```json
{ "tipo": "carrinho_adicionar", "id_produto": 15, "quantidade": 6, "sessao": "a1b2c3d4e5f6" }
```
`202`: `{ "registrado": true }`. A `visita` é gravada no máximo **uma vez por sessão por dia** (horário de Brasília): repetições são ignoradas e respondem `202` com `{ "registrado": false }`. Erros: `422 VALIDACAO` (tipo não aceito, campo faltando ou a mais), `429`.

**Registrados pelo próprio servidor** (o front não envia e a API recusa): `busca` e `busca_sem_resultado` (na `GET /produtos` com `busca`, só na 1ª página e não para a equipe) e `pedido_concluido` (no `POST /pedidos`).

### Métricas (equipe)
Todas aceitam `de` e `ate` (`AAAA-MM-DD`, inclusive; padrão: últimos 30 dias até hoje; máximo 366 dias).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/metricas/resumo` | Visitantes, pedidos por status, unidades, clientes que compraram e contagem de eventos |
| GET | `/metricas/visitantes` | Sessões únicas, média diária e visitas por dia |
| GET | `/metricas/buscas?limite=10` | Termos mais buscados e buscas sem resultado |
| GET | `/metricas/produtos-mais-pedidos?limite=10` | Ranking em unidades |
| GET | `/metricas/clientes-inativos?dias=60&pagina=` | Clientes sem comprar há X dias (com `telefone` e `ultimo_pedido_em`) |
| GET | `/metricas/produtos-parados?dias=30&pagina=&limite=` | Produtos com estoque que ninguém pediu há X dias |
| GET | `/metricas/funil` | Sessões distintas em cada etapa da compra e a taxa entre etapas |
| GET | `/metricas/produtos-vistos?limite=10` | Produtos mais abertos (visualizações e sessões) |
| GET | `/metricas/banners-campanhas` | Cliques por banner e por campanha |
| GET | `/metricas/pedidos-por-dia` | Pedidos criados em cada dia do período |
| GET | `/metricas/ciclo-pedido` | Tempo médio entre as etapas do pedido |

`limite`: 1 a 50 (padrão 10). Unidades, clientes e produtos mais pedidos **não contam pedidos cancelados**. Nenhuma métrica traz valores financeiros.

**Sessão** (em `funil`, `produtos-vistos` e `banners-campanhas`): o usuário logado, quando o evento tem token; senão, o `sessao` enviado pelo front. Eventos sem nenhum dos dois contam como visualização/clique, mas não como sessão. Um visitante que entra no meio do caminho passa a ser contado como o usuário logado.

`GET /metricas/resumo`:
```json
{
  "periodo": { "de": "2026-09-27", "ate": "2026-10-26" },
  "visitantes": { "total_sessoes": 120, "media_diaria": 5.3 },
  "pedidos": {
    "total": 1,
    "por_status": { "Aguardando Separação": 1, "Em Separação": 0, "Saiu para Entrega": 0, "Entregue": 0, "Cancelado": 0 }
  },
  "unidades_pedidas": 5,
  "clientes_que_compraram": 1,
  "eventos": {
    "busca": 2, "busca_sem_resultado": 1, "produto_visto": 1, "carrinho_adicionar": 1,
    "checkout_iniciado": 1, "pedido_concluido": 1, "banner_clique": 1, "campanha_clique": 1, "visita": 160
  }
}
```

`GET /metricas/visitantes`: `total_sessoes` conta as sessões únicas do período; `media_diaria` é a soma das sessões de cada dia dividida pelos dias do período (1 casa); `por_dia` traz um item por dia (horário de Brasília), com os dias sem visita zerados. `clientes_logados` conta as sessões do dia que tinham usuário logado na visita. Não há IP: só o identificador de sessão enviado no evento `visita`.
```json
{
  "periodo": { "de": "2026-10-24", "ate": "2026-10-26" },
  "total_sessoes": 3,
  "media_diaria": 1.3,
  "por_dia": [
    { "data": "2026-10-24", "sessoes": 0, "clientes_logados": 0 },
    { "data": "2026-10-25", "sessoes": 1, "clientes_logados": 0 },
    { "data": "2026-10-26", "sessoes": 3, "clientes_logados": 1 }
  ]
}
```

`GET /metricas/buscas`:
```json
{
  "periodo": { "de": "2026-09-27", "ate": "2026-10-26" },
  "mais_buscadas": [
    { "termo": "sabonete", "total": 2, "sem_resultado": 0 },
    { "termo": "perfume importado", "total": 1, "sem_resultado": 1 }
  ],
  "sem_resultado": [{ "termo": "perfume importado", "total": 1, "ultima_vez": "2026-10-26T23:50:12.000Z" }]
}
```

`GET /metricas/produtos-mais-pedidos`:
```json
{ "periodo": { "...": "..." }, "produtos": [{ "id_produto": 1, "sku": "M-1", "nome": "Sabonete Lavanda", "unidades": 4, "pedidos": 1 }] }
```

`GET /metricas/produtos-parados?dias=30&pagina=&limite=` (`dias` de 7 a 365, padrão 30; fora disso `400 FILTRO_INVALIDO`; não usa `de`/`ate`): produtos **ativos**, com **estoque maior que 0** e **nenhuma unidade pedida** (pedidos não cancelados) nos últimos `dias` dias. Os nunca pedidos vêm primeiro; depois, quem está há mais tempo sem pedido. Paginado (padrão 20, máximo 100). A equipe vê o estoque aqui.
```json
{
  "dias": 30,
  "produtos": [
    { "id_produto": 40, "sku": "110700", "nome": "Sabonete...", "marca": "Palmolive", "estoque": 120, "ultimo_pedido_em": null },
    { "id_produto": 12, "sku": "110612", "nome": "Escova...", "marca": "Colgate-Palmolive", "estoque": 30, "ultimo_pedido_em": "2026-09-20T14:00:00.000Z" }
  ],
  "paginacao": { "total": 2, "pagina": 1, "limite": 20, "total_paginas": 1 }
}
```

`GET /metricas/clientes-inativos?dias=30` (`dias` de 1 a 730, padrão 60): clientes ativos sem pedido não cancelado no período, **incluindo quem nunca comprou**; quem está há mais tempo sem comprar vem primeiro.
```json
{
  "dias": 30,
  "clientes": [
    { "id_usuario": 3, "nome": "Cliente Sumido", "razao_social": "Sumido LTDA", "nome_exibicao": "Sumido LTDA",
      "cnpj": "11.222.333/0001-81", "email": "...", "telefone": "...", "criado_em": "...",
      "ultimo_pedido_em": null, "total_pedidos": 0 }
  ],
  "paginacao": { "total": 1, "pagina": 1, "limite": 20, "total_paginas": 1 }
}
```

`GET /metricas/funil`: cada etapa conta as sessões distintas que tiveram aquele evento no período, de forma independente (não exige que a sessão tenha passado pelas etapas anteriores). `pedido_concluido` vem do próprio checkout, então é sempre do usuário logado. `taxa_da_anterior` é a fração (0 a 1, 4 casas) em relação à etapa anterior; `null` na primeira etapa ou quando a anterior tem 0.
```json
{
  "periodo": { "de": "2026-09-27", "ate": "2026-10-26" },
  "etapas": [
    { "etapa": "produto_visto", "sessoes": 4, "taxa_da_anterior": null },
    { "etapa": "carrinho_adicionar", "sessoes": 2, "taxa_da_anterior": 0.5 },
    { "etapa": "checkout_iniciado", "sessoes": 2, "taxa_da_anterior": 1 },
    { "etapa": "pedido_concluido", "sessoes": 1, "taxa_da_anterior": 0.5 }
  ]
}
```

`GET /metricas/produtos-vistos` (`limite` de 1 a 50, padrão 10): em ordem de visualizações. `sku` e `nome` vêm `null` se o produto não existir mais.
```json
{ "periodo": { "...": "..." }, "produtos": [{ "id_produto": 1, "sku": "M-1", "nome": "Sabonete Lavanda", "visualizacoes": 3, "sessoes": 2 }] }
```

`GET /metricas/banners-campanhas`: só os itens com clique no período, em ordem de cliques. `titulo` vem `null` se o banner ou a campanha tiver sido excluído.
```json
{
  "periodo": { "...": "..." },
  "banners": [{ "id_banner": 2, "titulo": "Volta às aulas", "cliques": 3, "sessoes": 2 }],
  "campanhas": [{ "id_campanha": 1, "titulo": "Semana da higiene", "cliques": 1, "sessoes": 1 }]
}
```

`GET /metricas/pedidos-por-dia`: um item por dia do período (horário de Brasília), inclusive os dias sem pedido. `total` conta todos os pedidos criados no dia; `cancelados`, quantos deles estão cancelados hoje.
```json
{
  "periodo": { "de": "2026-10-01", "ate": "2026-10-03" },
  "dias": [
    { "data": "2026-10-01", "total": 0, "cancelados": 0 },
    { "data": "2026-10-02", "total": 2, "cancelados": 1 },
    { "data": "2026-10-03", "total": 1, "cancelados": 0 }
  ]
}
```

`GET /metricas/ciclo-pedido`: para os pedidos **feitos** no período, o tempo médio (em minutos, 1 casa) entre a entrada em cada status, pelo histórico do pedido. Cada etapa considera só os pedidos que já passaram pelos dois status (`pedidos`); sem nenhum, `media_minutos` vem `null`. Cancelamentos não entram.
```json
{
  "periodo": { "...": "..." },
  "etapas": [
    { "de": "Aguardando Separação", "para": "Em Separação", "pedidos": 2, "media_minutos": 120 },
    { "de": "Em Separação", "para": "Saiu para Entrega", "pedidos": 1, "media_minutos": 30 },
    { "de": "Saiu para Entrega", "para": "Entregue", "pedidos": 1, "media_minutos": 240 }
  ]
}
```

---

## 16. Consultas externas

Rotas públicas que consultam serviços de fora para ajudar o preenchimento do cadastro. Elas não usam o banco (respondem mesmo com `BANCO_INDISPONIVEL`) e o cadastro **não depende delas**: o endereço digitado à mão continua aceito. Detalhes de serviços, cache e tempo máximo no [guia técnico](GUIA_TECNICO.md#11-serviços-externos-cep-e-cnpj).

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| GET | `/cep/:cep` | público | Endereço de um CEP (limite: 30 por minuto por IP) |
| GET | `/cnpj/:cnpj` | público | Dados da empresa na Receita (limite: 20 por minuto por IP) |

### GET /cep/:cep
`:cep` com 8 dígitos, com ou sem hífen (`13870000` ou `13870-000`).
```json
{ "cep": "13870-000", "logradouro": "Rua das Flores", "bairro": "Centro", "cidade": "São João da Boa Vista", "estado": "SP" }
```
- O que o serviço não informar vem como texto vazio: cidades com CEP único não trazem `logradouro` nem `bairro`.
- `422 VALIDACAO`: formato inválido (campo `cep`).
- `404 CEP_NAO_ENCONTRADO`: o CEP não existe.
- `503 SERVICO_INDISPONIVEL`: os serviços de CEP estão fora do ar; peça para o usuário preencher à mão.
- `429 LIMITE_REQUISICOES`: mais de 30 consultas por minuto do mesmo IP.

### GET /cnpj/:cnpj
Para o front mostrar o nome da empresa antes de enviar o cadastro. Envie o CNPJ sem pontuação (`11222333000181`, `12ABC34501DE35`); com pontuação, codifique a barra (`encodeURIComponent`). Aceita CNPJ numérico e alfanumérico, em maiúsculas ou minúsculas.
```json
{ "cnpj": "11.222.333/0001-81", "razao_social": "MERCADINHO DA ESQUINA LTDA", "nome_fantasia": "MERCADINHO DA ESQUINA",
  "situacao": "ATIVA", "cidade": "SAO JOAO DA BOA VISTA", "estado": "SP" }
```
- `situacao` vem da Receita em maiúsculas (`ATIVA`, `BAIXADA`, `SUSPENSA`, `INAPTA`, `NULA`). Só `ATIVA` pode se cadastrar quando a consulta está ligada.
- O que a Receita não informar vem como texto vazio (ex.: `nome_fantasia`).
- `422 VALIDACAO`: CNPJ inválido (sem consultar a Receita).
- `404 CNPJ_NAO_ENCONTRADO`: o CNPJ não existe na Receita.
- `503 SERVICO_INDISPONIVEL`: os serviços de consulta estão fora do ar.
- `429 LIMITE_REQUISICOES`: mais de 20 consultas por minuto do mesmo IP.
- Funciona mesmo com `VALIDAR_CNPJ_RECEITA` desligado (a variável só controla o cadastro).

---

## 17. Carrinho e favoritos

Guardados na conta do cliente, no banco da API (valem em qualquer aparelho). **Só o perfil `cliente`**: visitante recebe `401` e a equipe `403`.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/carrinho` | Carrinho atual |
| PUT | `/carrinho` | Substitui o carrinho inteiro |
| DELETE | `/carrinho` | Esvazia (idempotente) |
| GET | `/favoritos` | Favoritos no formato da vitrine (`?pagina=&limite=`, padrão 24) |
| PUT | `/favoritos/:id_produto` | Adiciona (idempotente) |
| DELETE | `/favoritos/:id_produto` | Remove (idempotente) |

### Carrinho
`PUT /carrinho`: `{ "itens": [{ "id_produto": 15, "quantidade": 12 }] }`, de 0 a 200 itens, sem repetir produto. Cada item precisa de produto **ativo**, `quantidade` inteira positiva (até 100.000) e **múltipla** do `multiplo_venda` da embalagem. O estoque não é conferido aqui (o checkout confere). Lista vazia esvazia o carrinho.

`GET` e `PUT` respondem `200` com o carrinho, sem o estoque exato:
```json
{
  "itens": [
    {
      "id_produto": 15, "sku": "SKU-115", "nome": "Anti-séptico bucal Colgate Plax ...", "imagem_url": "/img/colgate-plax.webp",
      "quantidade": 12, "multiplo_venda": 6, "ativo": true,
      "disponibilidade": "disponivel", "faixa_estoque": { "codigo": "disponivel", "rotulo": "Disponível" }
    }
  ],
  "total_itens": 12,
  "atualizado_em": "2026-10-26T23:41:10.000Z"
}
```
Um produto desativado depois de entrar no carrinho continua na lista com `ativo: false` e `disponibilidade: "indisponivel"`. `DELETE` responde `{ "mensagem": "Carrinho esvaziado.", "itens": [], "total_itens": 0, "atualizado_em": null }`. Erros do `PUT`: `422 VALIDACAO` (todos os problemas em `detalhes`, com `campo` `itens[i]`), `400` (corpo que não é objeto).

**Ao criar um pedido (`POST /pedidos`), o carrinho do cliente é esvaziado na mesma transação.** Pedido recusado não mexe no carrinho.

### Favoritos
`GET /favoritos`: `{ "produtos": [ ...mesmo objeto de GET /produtos... ], "paginacao": { ... } }`, do mais recente para o mais antigo; produtos desativados não aparecem. `PUT` e `DELETE` respondem `200` com `{ "mensagem": "...", "id_produto": 15, "favorito": true }` (`false` no `DELETE`), mesmo quando nada mudou. Erros: `404 PRODUTO_NAO_ENCONTRADO` (no `PUT`, produto inexistente ou inativo), `400` (id inválido).

---

## 18. Carrinhos abandonados (equipe)

Um carrinho é **abandonado** quando tem itens, está parado há pelo menos N dias (configuração `carrinho_abandonado_dias`, inteiro de 1 a 365, padrão **2**) e o cliente (ativo) **não fez pedido depois da última atualização** do carrinho. Não há envio de e-mail nem valores em reais: a equipe fala com o cliente por conta própria (o `link_whatsapp` já vem com uma mensagem pronta).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/carrinhos-abandonados` | Lista paginada, do mais recente para o mais antigo |
| PATCH | `/carrinhos-abandonados/:id_cliente/contatado` | Registra que a equipe entrou em contato |

`GET /carrinhos-abandonados`: `pagina`, `limite` (padrão 20, máximo 100) e filtros `dias` (1 a 365; substitui a configuração nesta consulta), `busca` (nome, razão social, e-mail ou CNPJ) e `contatado=true|false`. "Contatado" significa que há um contato registrado **depois** da última atualização do carrinho: se o cliente mexer no carrinho e abandoná-lo de novo, ele volta a ficar sem contato.
```json
{
  "dias": 2,
  "carrinhos": [
    {
      "id_carrinho": 4,
      "cliente": { "id_usuario": 7, "cnpj": "11.222.333/0001-81", "nome_exibicao": "Mercado Antigo Ltda", "telefone": "35999991234", "email": "compras@mercado.com.br" },
      "ultimo_movimento_em": "2026-11-02T18:00:00.000Z",
      "dias_parado": 10,
      "total_unidades": 5,
      "itens": [{ "id_produto": 15, "sku": "SKU-115", "nome": "Anti-séptico bucal Colgate Plax ...", "quantidade": 2 }],
      "contatado_em": null,
      "contatado_por": null,
      "link_whatsapp": "https://wa.me/5535999991234?text=Ol%C3%A1%2C%20Mercado%20Antigo%20Ltda!%20..."
    }
  ],
  "paginacao": { "total": 1, "pagina": 1, "limite": 20, "total_paginas": 1 }
}
```
`link_whatsapp`: `https://wa.me/55` + telefone só com dígitos (DDD + número; o `55` não é duplicado se já vier no cadastro) + `?text=` com uma mensagem educada, sem valores; `null` quando o cliente não tem telefone válido. `contatado_por` é `{ id_usuario, nome }`. Erros: `400 FILTRO_INVALIDO`, `400 PAGINACAO_INVALIDA`.

`PATCH /carrinhos-abandonados/:id_cliente/contatado` com `{ "observacao": "Falei pelo WhatsApp." }` (opcional, até 500 caracteres) registra o contato (quem, quando e a observação). `200`: `{ "mensagem": "Contato registrado.", "contato": { "id_usuario": 7, "contatado_em": "...", "contatado_por": { "id_usuario": 1, "nome": "..." }, "observacao": "..." } }`. Erros: `422 VALIDACAO`, `404 CARRINHO_ABANDONADO_NAO_ENCONTRADO` (o cliente não tem carrinho abandonado agora), `400` (id inválido).

`GET /painel/contadores` ganhou `carrinhos_abandonados`: quantos carrinhos abandonados **ainda estão sem contato** da equipe.

---

## 19. Suporte: notas do cliente e auditoria (equipe)

### Notas por cliente
Anotações internas da equipe sobre um cliente (o cliente não vê).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/clientes/:id/notas` | Notas do cliente, da mais recente para a mais antiga (`?pagina=&limite=`, padrão 50) |
| POST | `/clientes/:id/notas` | Cria `{ "texto": "..." }` (1 a 1000 caracteres) |
| DELETE | `/clientes/:id/notas/:id_nota` | Exclui ([permissão `pode_excluir` + senha](#exclusões-permissão-pode_excluir-e-senha-de-confirmação)); além disso, só o **autor** da nota ou quem tem `pode_gerenciar_equipe`. Auditoria `nota_cliente.excluir` |

Nota: `{ "id_nota": 3, "texto": "Pediu retorno na segunda.", "autor": { "id_usuario": 2, "nome": "Equipe A" }, "criado_em": "...", "pode_excluir": true }`. `pode_excluir` já vem calculado para quem fez a requisição (autor ou gestor da equipe **e** com a permissão `pode_excluir` do usuário). `GET` responde `{ "notas": [...], "paginacao": { ... } }`; `POST` responde `201` com `{ "mensagem": "Nota registrada.", "nota": { ... } }`; `DELETE`, `{ "mensagem": "Nota excluída." }`. Erros: `422 VALIDACAO` (texto vazio, acima de 1000 ou campo a mais), `404` (cliente ou nota inexistente), `403 ACESSO_NEGADO` (excluir nota de outra pessoa sem a permissão), `400` (id inválido).

### GET /auditoria
Trilha de quem alterou o quê. Filtros: `entidade`, `id_entidade`, `id_usuario`, `de` e `ate` (`AAAA-MM-DD`, inclusive, horário de Brasília), `pagina` e `limite` (padrão 50, máximo 200). Do mais recente para o mais antigo.
```json
{
  "registros": [
    {
      "id_auditoria": 41,
      "usuario": { "id_usuario": 2, "nome": "Equipe A" },
      "acao": "produto.editar",
      "entidade": "produto",
      "id_entidade": "15",
      "resumo": { "alteracoes": { "nome": { "antes": "Produto antigo", "depois": "Produto novo" } } },
      "criado_em": "2026-10-26T23:41:10.000Z"
    }
  ],
  "paginacao": { "total": 1, "pagina": 1, "limite": 50, "total_paginas": 1 }
}
```
`resumo` traz só os campos que mudaram (`alteracoes`: `{ campo: { antes, depois } }`); na criação, `depois`; na exclusão, `antes`; `detalhe` guarda informações extras seguras (observação do ajuste, motivo do cancelamento). **Nunca há senha, hash ou token** (nem o valor da senha temporária: só `"credencial_redefinida": true`) e **nenhum preço**. Textos longos são cortados em 200 caracteres. O registro nunca derruba a operação: se a gravação da trilha falhar, a ação continua e o erro vai só para o log.

| `entidade` | `id_entidade` | `acao` |
|---|---|---|
| `produto` | id | `produto.criar`, `produto.editar`, `produto.ativar`, `produto.desativar`, `produto.estoque` (traz a `observacao` em `detalhe`) |
| `cliente` | id | `cliente.editar`, `cliente.bloquear`, `cliente.desbloquear`, `cliente.senha_temporaria`, `cliente.redefinicao_senha_gerada`; do pedido de nova senha: `pedido_senha.criado` (`usuario: null`: quem pede é o próprio cliente, sem login), `pedido_senha.link_enviado` e `pedido_senha.dispensado` (feitas pela equipe). Os três trazem `id_pedido` em `detalhe` (`link_enviado` também `expira_em`), nunca CNPJ, token ou link |
| `pedido` | id | `pedido.status`, `pedido.cancelar` (motivo em `detalhe`) |
| `banner` | id | `banner.criar`, `banner.editar`, `banner.excluir`, `banner.reordenar` |
| `popup` | `popup` | `popup.salvar`, `popup.ativar`, `popup.desativar`, `popup.imagem`, `popup.excluir` |
| `bloco_cms` | chave | `bloco.salvar`, `bloco.ativar`, `bloco.desativar`, `bloco.excluir` |
| `campanha` | id | `campanha.criar`, `campanha.editar`, `campanha.excluir` |
| `configuracao` | chave | `configuracao.editar` |
| `usuario` (contas da equipe) | id | `equipe.criar`, `equipe.editar`, `usuario.redefinicao_senha_gerada`, `usuario.senha_redefinida_por_link` (feita pelo próprio usuário), `usuario.redefinicao_senha_gerada_por_terminal` (gerada no servidor, sem `id_usuario`) |

**`usuario` pode ser `null`** e o front precisa tratar: acontece em `pedido_senha.criado` (pedido feito pelo cliente na tela de login) e em `usuario.redefinicao_senha_gerada_por_terminal` (ação feita pelo terminal do servidor). Não há filtro por `acao`: filtre por `entidade`/`id_entidade` e agrupe no front pelo prefixo da `acao` (o texto antes do ponto).

Erros: `400 FILTRO_INVALIDO` (data fora do formato, `id_usuario` inválido, `ate` antes de `de`), `400 PAGINACAO_INVALIDA`.

---

## 20. Redefinição de senha por link (equipe e público)

O usuário que esqueceu a senha não recebe e-mail. **Fluxo recomendado para o cliente:** ele pede a nova senha na tela de login (`POST /auth/redefinicao-senha/solicitar`), a equipe vê o pedido no painel (selo `redefinicoes_pendentes`) e usa `enviar-link`, que gera o link e deixa a conversa do WhatsApp pronta; a pessoa da equipe só aperta enviar (o envio automático exigiria a API oficial do WhatsApp Business). Nos demais casos, a equipe confirma quem é a pessoa (por WhatsApp), gera um **link de uso único** e o envia; a própria pessoa escolhe a nova senha. A API devolve só o `token` e a validade: o front monta o endereço `/redefinir-senha?token=...`. Em `PUT /clientes/:id/senha` a equipe continua podendo definir uma senha temporária (a equipe sabe qual é); o link é a alternativa em que ninguém além do usuário conhece a senha.

| Método | Rota | Perfil | Descrição |
|---|---|---|---|
| POST | `/clientes/:id/redefinicao-senha` | equipe | Gera o link para um **cliente** |
| POST | `/admin/usuarios/:id/redefinicao-senha` | gestor da equipe | Gera o link para um usuário da **equipe** (nunca a própria conta) |
| POST | `/auth/redefinir-senha/validar` | público | Diz se o token ainda vale |
| POST | `/auth/redefinir-senha` | público | Troca a senha com o token |
| POST | `/auth/redefinicao-senha/solicitar` | público | O **cliente** pede uma nova senha informando o CNPJ (a equipe é avisada no painel) |
| GET | `/redefinicoes-senha/pedidos` | equipe | Lista os pedidos de nova senha (padrão: só os pendentes) |
| POST | `/redefinicoes-senha/pedidos/:id/enviar-link` | equipe | Gera o link do pedido e devolve o telefone e a mensagem prontos para o WhatsApp |
| POST | `/redefinicoes-senha/pedidos/:id/dispensar` | equipe | Dá o pedido como dispensado (a equipe não reconhece o pedido) |

### POST /clientes/:id/redefinicao-senha e POST /admin/usuarios/:id/redefinicao-senha (equipe)
Sem corpo. `201`:
```json
{
  "mensagem": "Link gerado. O token aparece só desta vez: envie-o ao usuário agora.",
  "token": "q3Zc0m9J1x7bT2p8Hk5Wn4RvYd6LsAeUfGi_OjMtXyE",
  "expira_em": "2026-11-17T15:30:00.000Z"
}
```
- O **token só aparece nesta resposta**: no banco fica apenas o SHA-256 dele. Se a equipe perder o token, gera outro.
- Vale **60 minutos** (`REDEFINICAO_SENHA_MINUTOS`, de 5 a 1440). Gerar um novo link invalida os anteriores ainda pendentes do mesmo usuário.
- A rota de clientes só aceita usuário do tipo `cliente`; a de equipe só do tipo `equipe` e exige `pode_gerenciar_equipe`.
- Erros: `404 NAO_ENCONTRADO` (não existe ou é do tipo errado), `409 USUARIO_INATIVO` (reative antes), `409 OPERACAO_NAO_PERMITIDA` (gestor tentando gerar para a própria conta: use `PATCH /minha-conta/senha`), `403 ACESSO_NEGADO`, `429` (mais de 20 por minuto por usuário).
- Auditoria: `cliente.redefinicao_senha_gerada` e `usuario.redefinicao_senha_gerada`, com `expira_em` em `detalhe`. Nunca o token nem o hash.

### POST /auth/redefinicao-senha/solicitar (público)
O cliente que esqueceu a senha informa o CNPJ na tela de login. Corpo: `{ "documento": "11.222.333/0001-81" }` (CNPJ com ou sem pontuação; só esse campo). A resposta é **sempre a mesma** (`200`, mesmo corpo), exista o CNPJ ou não, esteja o cliente ativo ou inativo, e mesmo que seja uma conta da equipe ou do gestor:
```json
{ "mensagem": "Se o CNPJ estiver cadastrado, a equipe da Mantiqueira vai entrar em contato pelo WhatsApp para enviar o link." }
```
- Só **cliente ativo** gera pedido. Equipe e gestor **nunca** geram pedido por essa rota (a equipe recupera a senha pelo gestor ou por `npm run redefinir-senha-admin`).
- A resposta leva no mínimo ~250 ms em qualquer caso, para o tempo não revelar se o CNPJ existe.
- Cada cliente tem **no máximo um pedido pendente**: pedido repetido só **renova o `criado_em`** do pendente, sem duplicar.
- Erros: `422 VALIDACAO` (CNPJ com formato inválido, ausente, ou campo extra; isso não revela se o CNPJ existe) e `429 MUITAS_TENTATIVAS`.
- **Limites de taxa:** **5 pedidos a cada 15 minutos por IP** (`PEDIDO_SENHA_LIMITE_IP`) e **3 por hora por CNPJ informado** (`PEDIDO_SENHA_LIMITE_CNPJ`). Contam todos os pedidos, também os que dão certo, e o limite por CNPJ vale igual para CNPJ que não existe.
- Auditoria: `pedido_senha.criado` (sem usuário logado, sem CNPJ).

### GET /redefinicoes-senha/pedidos (equipe)
`?status=pendente|atendido|dispensado|expirado` (padrão `pendente`), `pagina` e `limite` (padrão 20, máximo 100). Do pedido mais antigo para o mais novo. `200`:
```json
{
  "pedidos": [
    {
      "id_pedido": 3,
      "status": "pendente",
      "criado_em": "2026-11-17T21:10:00.000Z",
      "atendido_em": null,
      "cliente": {
        "id_usuario": 7, "nome_exibicao": "Mercadinho LTDA", "razao_social": "Mercadinho LTDA", "nome": "Maria Souza",
        "cnpj": "11.222.333/0001-81", "telefone": "19999990000", "ativo": true
      }
    }
  ],
  "paginacao": { "total": 1, "pagina": 1, "limite": 20, "total_paginas": 1 }
}
```
Nunca traz token nem link. `400 REQUISICAO_INVALIDA` para um `status` desconhecido. `GET /painel/contadores` traz `redefinicoes_pendentes` (pedidos pendentes), para o selo do menu "Clientes".

### POST /redefinicoes-senha/pedidos/:id/enviar-link (equipe)
Sem corpo. Numa **única transação**, gera o link de uso único do cliente (os links pendentes dele deixam de valer) e marca o pedido como `atendido` (`atendido_em`, `atendido_por`). `201`:
Os campos são `link`, `expira_em`, `telefone_whatsapp` e `mensagem` (o texto pronto para o WhatsApp, com saudação, o link e a validade em minutos). Exemplo:
```json
{
  "mensagem": "Olá, Mercadinho! Aqui é a equipe da Mantiqueira Distribuidora. Segue o link para você criar uma nova senha: https://www.mantiqueira.com.br/redefinir-senha?token=q3Zc0m9J1x7bT2p8Hk5Wn4RvYd6LsAeUfGi_OjMtXyE\nO link vale por 60 minutos e só pode ser usado uma vez. Se você não pediu, é só ignorar esta mensagem.",
  "link": "https://www.mantiqueira.com.br/redefinir-senha?token=q3Zc0m9J1x7bT2p8Hk5Wn4RvYd6LsAeUfGi_OjMtXyE",
  "expira_em": "2026-11-17T22:10:00.000Z",
  "telefone_whatsapp": "5519999990000"
}
```
- **`telefone_whatsapp`**: só dígitos, com DDI 55 (normaliza o telefone cadastrado; aceita DDD + 8 ou 9 dígitos, com ou sem 55 e com zero na frente). Se não der para normalizar, vem `null` e a resposta ganha **`aviso`** pedindo para contatar o cliente de outro jeito (o link foi gerado e o pedido, atendido). O front abre `https://wa.me/<telefone_whatsapp>?text=<mensagem codificada>`.
- **Endereço do link:** `SITE_URL` (se definida), senão a origem de quem chamou (o front), senão o host da API. O link só existe nesta resposta: no banco fica apenas o hash do token.
- Erros: `404 NAO_ENCONTRADO` (pedido inexistente), `409 PEDIDO_NAO_PENDENTE` (já atendido, dispensado ou expirado), `409 USUARIO_INATIVO` (o cliente foi desativado depois do pedido; o pedido continua pendente), `403`, `401` e `429` (mais de 20 links por minuto por usuário).
- Auditoria: `pedido_senha.link_enviado` com `id_pedido` e `expira_em`. Nunca o token nem o link.

### POST /redefinicoes-senha/pedidos/:id/dispensar (equipe)
Sem corpo. Para o pedido que a equipe não reconhece. `200`: `{ "mensagem": "Pedido dispensado.", "id_pedido": 3, "status": "dispensado" }`. Erros: `404 NAO_ENCONTRADO`, `409 PEDIDO_NAO_PENDENTE`. Auditoria: `pedido_senha.dispensado`.

### Como o pedido é atendido e limpo
- Fica **atendido** quando a equipe usa `enviar-link`, e também quando gera o link pela rota antiga (`POST /clientes/:id/redefinicao-senha`), define uma senha temporária (`PUT /clientes/:id/senha`) ou o cliente troca a senha com um link. Depois de resolvido, um novo pedido do mesmo cliente volta a aparecer.
- O job `limpeza-eventos` marca como **`expirado`** os pedidos pendentes há mais de **7 dias** e apaga os resolvidos (atendidos, dispensados ou expirados) há mais de **30 dias**; os números saem em `redefinicoes_senha` do relatório do job (`pedidos_expirados`, `pedidos_removidos`).
- Os pedidos ficam na tabela `pedidos_redefinicao_senha` (migrations 025 e 026). O envio final pelo WhatsApp é feito por uma pessoa: o sistema só deixa a conversa pronta.

### POST /auth/redefinir-senha/validar (público)
O front chama ao abrir `/redefinir-senha`, para mostrar o formulário ou o aviso de link vencido.
```json
{ "token": "q3Zc0m9J1x7bT2p8Hk5Wn4RvYd6LsAeUfGi_OjMtXyE" }
```
`200`: `{ "valido": true }` ou `{ "valido": false }` (inexistente, expirado, já usado ou usuário inativo: não diferencia). **Não devolve nome nem dados do usuário.** `422 VALIDACAO` se o corpo não trouxer `token`.

### POST /auth/redefinir-senha (público)
```json
{ "token": "q3Zc0m9J1x7bT2p8Hk5Wn4RvYd6LsAeUfGi_OjMtXyE", "nova_senha": "NovaSenha@2026" }
```
`200`: `{ "mensagem": "Senha alterada. Entre com a nova senha." }`. **Não faz login automático**: o front leva a pessoa a `/login`.
- A nova senha segue a regra das demais (8 a 72 caracteres). Senha inválida: `422 VALIDACAO` com `detalhes` por campo (`nova_senha`) e o token continua valendo.
- Token inexistente, expirado, já usado ou de usuário inativo: **sempre a mesma resposta**, sem dizer o motivo:
```json
{ "sucesso": false, "mensagem": "Link inválido ou expirado. Peça um novo link à equipe.", "codigo": "TOKEN_INVALIDO" }
```
(`422`, com o `request_id` de toda resposta de erro.)
- O link é de **uso único**, inclusive com duas requisições ao mesmo tempo: só uma vence. Ao trocar, as sessões abertas do usuário são encerradas (tokens anteriores recebem `401`) e os outros links pendentes dele são invalidados.
- As duas rotas públicas dividem um limite por IP: depois de **10 tentativas com falha em 15 minutos** (token inválido, `valido: false` ou senha recusada), o IP recebe `429 MUITAS_TENTATIVAS`. Quem acerta não conta.
- O token viaja no **corpo** do POST, nunca na URL da API, para não aparecer em logs de acesso. (A página `/redefinir-senha?token=...` é do front: ele deve ler o token da URL, enviar à API e tirar o token do endereço.)
- Auditoria: `usuario.senha_redefinida_por_link`, sem token.

Administrador que perdeu a senha e não tem outro gestor para gerar o link: `npm run redefinir-senha-admin -- --email x@y.com` no servidor gera o mesmo token e o imprime (sem pedir senha), para quem tem acesso ao servidor repassá-lo ao administrador, que escolhe a senha em `/redefinir-senha` (veja o [guia técnico](GUIA_TECNICO.md#18-redefinição-de-senha)).

---

## 21. Importação completa

A planilha e o ZIP de fotos são processados **em etapas**: enviar → **prévia** (nada do catálogo é gravado) → resolver pendências → confirmar → (opcional) desfazer. Todas as rotas são **só da equipe** (visitante `401`, cliente `403`). As regras da planilha (colunas, apelidos, "célula vazia não apaga", mapas) são as mesmas do `POST /produtos/importar` e estão no [guia técnico](GUIA_TECNICO.md#7-importação-de-catálogo-planilhas-xlsx-e-csv); a operação, os limites e o Nginx em [Importação completa](GUIA_TECNICO.md#21-importação-completa-planilha--fotos-em-etapas).

| Método | Rota | Descrição |
|---|---|---|
| POST | `/importacoes/previa` | Envia planilha (+ ZIP) e cria a prévia |
| GET | `/importacoes` | Histórico dos lotes |
| GET | `/importacoes/:id` | Estado do lote (prévia, progresso, resultado) |
| GET | `/importacoes/:id/linhas` | Linhas da análise, com filtro e paginação |
| PATCH | `/importacoes/:id/linhas/:linha` | Define o nome de exibição de uma linha (só prévia) |
| POST | `/importacoes/:id/reanalisar` | Relê os arquivos com os mapas atuais (só prévia) |
| POST | `/importacoes/:id/confirmar` | Grava em segundo plano (`202`) |
| POST | `/importacoes/:id/cancelar` | Cancela a prévia |
| POST | `/importacoes/:id/desfazer` | Desfaz o último lote concluído (só catálogo) |
| GET | `/importacoes/:id/relatorio.csv` | Erros e avisos em CSV (BOM, `;`) |
| GET | `/importacoes/modelos/completo.xlsx` | Modelo da planilha completa |
| GET | `/importacoes/modelos/estoque.xlsx` | Modelo da planilha de estoque |

### POST /importacoes/previa
`multipart/form-data`:
| Campo | Obrigatório | Descrição |
|---|---|---|
| `planilha` | sim | `.xlsx` (só a primeira aba) ou `.csv`, até **10 MB** e 20.000 linhas |
| `zip` | não | `.zip` de fotos, até **200 MB** e **5.000** fotos (JPG, PNG ou WEBP, até 5 MB cada) |
| `substituir_fotos` | não | `true`/`false` (padrão `false`): com `false`, produto que já tem foto não muda |
| `categoria_como` | não | `erp` ou `site`: como ler uma coluna `CATEGORIA` sozinha (ver abaixo) |

`201` com o **estado** do lote (mesmo formato do `GET /importacoes/:id`, `status: "previa"`). A análise roda na hora (planilha de 1.764 linhas: poucos segundos).
Erros `422`: `VALIDACAO` (sem planilha, campo desconhecido, `categoria_como` inválido), `FORMATO_NAO_SUPORTADO` (planilha que não é `.xlsx`/`.csv`), `ARQUIVO_MUITO_GRANDE`, `PLANILHA_INVALIDA`, `CSV_INVALIDO` (sem coluna de SKU), `LIMITE_DE_LINHAS`, `ZIP_INVALIDO`, `ZIP_MUITO_GRANDE` ("Divida as fotos em mais de um ZIP"). Com erro de arquivo, nenhum lote fica criado. `409 IMPORTACAO_EM_ANDAMENTO` se outra importação ocupar a trava por mais de 15 s.

**Coluna `CATEGORIA` ambígua:** se a planilha tiver só `CATEGORIA` (sem `CATEGORIA - Cad. ERP` nem `SUBCATEGORIA`), a API compara os valores com o mapa do ERP e com as categorias do site: ≥ 60% no mapa (e mais que no site) → `erp`; ≥ 60% no site (e pelo menos tanto quanto no mapa) → `site`; senão `ambigua`, e a tela pergunta como ler (`POST /:id/reanalisar { "categoria_como": "erp" | "site" }`). Com `ambigua`, `confirmar` devolve `422 CATEGORIA_AMBIGUA`.

### GET /importacoes/:id (estado)
```json
{
  "id_importacao": 7,
  "status": "previa",
  "arquivo_planilha": "Portfolio.xlsx",
  "arquivo_zip": "fotos.zip",
  "opcoes": { "substituir_fotos": false, "categoria_como": null, "carga_completa": false },
  "criado_em": "2026-12-01T13:10:00.000Z", "confirmado_em": null, "concluido_em": null, "desfeito_em": null,
  "pode_desfazer": false,
  "interpretacao_categoria": "erp",
  "estatistica_categoria": null,
  "colunas_reconhecidas": ["CÓDIGO", "PRODUTO", "FABRICANTE", "CÓDIGO DE BARRAS", "CATEGORIA - Cad. ERP"],
  "colunas_ignoradas": [],
  "resumo": {
    "linhas": 1764, "novos": 1700, "atualizados": 40, "inalterados": 20, "com_erro": 4,
    "renomeados_por_sku_antigo": 0, "produtos_sem_estoque_inicial": 1700, "categorias_criadas": 0, "marcas_criadas": 3,
    "marcas_criadas_nomes": ["COTY", "PRO NOVA", "IMPOWER"],
    "origem_marca": { "planilha": 0, "regra_nome": 1210, "mapa_fabricante": 300, "fabricante": 250 },
    "fotos": { "total_arquivos": 1500, "casadas": 1420, "ja_tem_foto": 30, "sem_produto": 25, "formato_invalido": 15,
               "duplicadas": 10, "grande_demais": 0, "produtos_sem_foto_apos": 310 }
  },
  "pendencias": {
    "categorias_erp": [{ "id": 12, "nome_erp": "OTC", "quantidade_produtos": 35 }],
    "fabricantes": [{ "id": 3, "nome_erp": "OTC - HYPERA PHARMA", "quantidade_produtos": 31 }],
    "abreviacoes": [{ "palavra": "ED.", "quantidade": 12, "exemplos": ["ESM. ED. LIMITADA RISQUE 8ML"] }]
  },
  "erros": [{ "linha": 15, "sku": "1234", "campo": "codigo_barras", "mensagem": "Código de barras inválido: o dígito verificador do EAN-13 não confere." }],
  "avisos": ["A planilha não tem a coluna de estoque: 1700 produto(s) novo(s) entram com estoque 0 (indisponíveis) até o estoque ser importado. O estoque dos produtos que já existem não muda."],
  "progresso": { "etapa": null, "feito": 0, "total": 0 },
  "mensagem": null
}
```
- `status`: `previa`, `processando`, `concluida`, `falha` (`mensagem` explica), `cancelada` ou `desfeita`.
- `interpretacao_categoria`: `erp`, `site`, `ambigua` ou `null` (planilha sem coluna de categoria). `estatistica_categoria` (`{ valores_distintos, no_mapa_erp, no_site }`, em %) só quando a coluna `CATEGORIA` foi analisada.
- `pendencias`: entradas pendentes dos mapas usadas pela planilha. As que a equipe mapear **somem na hora** do `GET`; para ver o efeito nas linhas, chame `reanalisar`. Pendências **nunca bloqueiam** a confirmação: produto com categoria do ERP sem mapa entra ativo e sem categoria; fabricante sem mapa vira uma marca com o mesmo nome.
- `erros`: no máximo 500. `progresso.etapa`: `produtos`, `fotos` ou `null`; acompanhe com `GET` a cada 1 a 2 s enquanto `status` for `processando`.
- `resumo.fotos.produtos_sem_foto_apos`: produtos ativos que continuarão sem foto. Depois da confirmação, o `resumo` traz também `desativados`, `movimentacoes_estoque` e `fotos.aplicadas`.
- `resumo.origem_marca`: quantas linhas válidas tiveram a marca definida por cada origem (ver `origem_marca` nas linhas). `resumo.marcas_criadas_nomes` (`[string]`, até 30): nomes das marcas que **serão criadas** na confirmação (na prévia) ou que foram criadas (depois); `resumo.marcas_criadas` continua sendo o número total. Quando há marcas novas, `avisos` traz "N marca(s) nova(s) será(ão) criada(s): ..." para a equipe criar uma regra ou mapear o fabricante antes de confirmar.
- Campos a mais em relação ao pedido original: `arquivo_planilha`, `arquivo_zip`, `opcoes`, `estatistica_categoria`, `mensagem`, `resumo.categorias_criadas`, `resumo.marcas_criadas`, `resumo.fotos.grande_demais` (também somado em `formato_invalido`).

### GET /importacoes/:id/linhas
`?filtro=todas|novos|atualizados|erros|nome_pendente|sem_foto&pagina=&limite=` (padrão 50, máximo 200).
```json
{
  "itens": [{
    "linha": 2, "sku": "1391", "codigo_barras": "7896512911391", "nome_erp": "COND.GRANADO BEBE 250ML TRADICIONAL",
    "nome_gerado": "Condicionador Granado Bebe 250ML Tradicional", "nome_definido": false, "abreviacoes_pendentes": [],
    "categoria_erp": "CONDICIONADOR", "fabricante_erp": "GRANADO",
    "categoria_final": "Cabelos", "subcategoria_final": "Condicionador", "marca_final": "Granado",
    "origem_marca": "regra_nome", "origem_categoria": "mapa_erp", "foto": "casada", "acao": "criar", "erros": []
  }],
  "paginacao": { "total": 1764, "pagina": 1, "limite": 50, "total_paginas": 36 }
}
```
- `acao`: `criar`, `atualizar`, `inalterado` ou `erro` (com `erros`: mensagens). `foto`: `casada` (vai receber a foto do ZIP), `ja_tem` ou `sem`.
- `origem_categoria`: `planilha` (categoria/subcategoria vinda da planilha), `mapa_erp` (pelo mapa de categorias do ERP), `mantida` (produto existente que só manteve a categoria que já tinha) ou `sem_categoria`.
- `origem_marca` (de onde veio `marca_final`, nesta ordem de precedência): `planilha` (coluna `marca`), `regra_nome` (regra de marca por palavra no nome do ERP, `/mapas/marcas-nome`), `mapa_fabricante` (mapa de fabricantes) ou `fabricante` (fabricante sem mapa: marca com o mesmo nome, criada se não existir). **Sempre um desses quatro valores**, em toda linha: nas linhas com erro, é a origem que valeria; linha sem marca, sem regra e sem fabricante vem como `fabricante` (com `marca_final` `null` ou, em produto existente, a marca que ele já tem).
- `nome_pendente`: linhas com abreviação não expandida. `sem_foto`: linhas que ficarão sem foto.
- Campos a mais: `nome_definido`, `categoria_erp`, `fabricante_erp`.

### PATCH /importacoes/:id/linhas/:linha
`{ "nome": "Condicionador Granado Bebê 250 ml" }` (1 a 150 caracteres). Só em `previa`. Devolve a linha atualizada (`nome_gerado` = nome escolhido, `nome_definido: true`, sem pendências). O nome vale na reanálise e na confirmação. `404` linha inexistente, `409 LINHA_COM_ERRO`, `409 STATUS_INVALIDO` fora da prévia.

### POST /importacoes/:id/reanalisar
`{ "categoria_como": "erp" | "site" }` (opcional; fica guardado). Só em `previa`: relê a planilha e o ZIP guardados com os mapas e abreviações **atuais** e devolve o estado.

### POST /importacoes/:id/confirmar
`{ "carga_completa": false }` (opcional; `true` também desativa os produtos ausentes da planilha, só se ela não tiver erros). `202`: `{ "id_importacao": 7, "status": "processando" }`. Roda em segundo plano: produtos (etapa `produtos`) e depois as fotos (etapa `fotos`); ao final `concluida` e os arquivos temporários são apagados.
Erros: `409 IMPORTACAO_EM_ANDAMENTO` (outra importação rodando, inclusive upload antigo ou job: nunca duas ao mesmo tempo; o lote continua em prévia), `409 STATUS_INVALIDO`, `422 CATEGORIA_AMBIGUA`.

### POST /importacoes/:id/cancelar
Só em `previa`: `status: "cancelada"`, arquivos apagados; devolve o estado. Prévias esquecidas expiram sozinhas em 24 h.

### POST /importacoes/:id/desfazer
Só o **último** lote `concluida` ainda não desfeito. Restaura **só o catálogo**: os campos de catálogo dos produtos alterados (nome, nome_erp, descrição, destaques, imagem, categoria, subcategoria, marca, estoque mínimo, múltiplo de venda, ativo, código de barras, SKU), remove os produtos **criados** pelo lote (o que já tem pedido é só **desativado**) e apaga as fotos gravadas pelo lote. **Nunca** altera quantidade em estoque nem pedidos.
`200`: o estado (`status: "desfeita"`) mais `resultado: { restaurados, removidos, desativados_com_pedido: [sku], avisos: [] }`.
`409 NAO_PODE_DESFAZER` com o motivo em `mensagem` e em `detalhes.motivo` ("Só a última importação concluída pode ser desfeita.", "Esta importação já foi desfeita.", "Houve outra importação de planilha depois desta..."). **O desfazer volta um passo só (intencional):** depois de desfazer o lote 2, o lote 1 continua sem poder ser desfeito, com a mensagem "Só a última importação concluída pode ser desfeita, uma vez: a importação #2, feita depois desta, já foi desfeita. Para voltar mais, importe de novo a planilha desejada." (O estado guardado de cada lote é o de antes **dele**; voltar dois passos encadeados poderia restaurar um estado que não existe mais.) `pode_desfazer` no estado diz se o botão deve aparecer.

### GET /importacoes
`?pagina=&limite=`. `{ "importacoes": [{ id_importacao, status, arquivo_planilha, arquivo_zip, usuario: { id_usuario, nome } | null, criado_em, confirmado_em, concluido_em, desfeito_em, pode_desfazer, resumo, progresso, mensagem }], "paginacao": {...} }`, mais recentes primeiro.

### GET /importacoes/:id/relatorio.csv
CSV com BOM (abre direto no Excel) e `;`: colunas `tipo;linha;sku;campo;mensagem`, uma linha por erro (`tipo = erro`) e por aviso (`tipo = aviso`).

### Modelos
`GET /importacoes/modelos/completo.xlsx`: aba "Produtos" com `CÓDIGO | PRODUTO | FABRICANTE | CÓDIGO DE BARRAS | CATEGORIA - Cad. ERP | SUBCATEGORIA | DESCRIÇÃO | QUANTIDADE` e 2 linhas de exemplo; aba "Instruções" em português. `GET /importacoes/modelos/estoque.xlsx`: `CÓDIGO | QUANTIDADE`. Outro nome: `404`.

### Formato completo da planilha
| Coluna (qualquer um dos nomes) | Campo | Observação |
|---|---|---|
| `CÓDIGO`, `COD`, `codigo`, `sku` | `sku` | **Obrigatória** |
| `PRODUTO`, `nome_erp` | `nome_erp` | O nome de exibição é gerado dele (abreviações do banco) |
| `nome` | `nome` | Nome de exibição pronto (não é gerado) |
| `FABRICANTE` | `fabricante_erp` → marca | Pelo mapa de fabricantes; sem mapa, marca com o mesmo nome |
| `marca` | marca | Direto, sem mapa |
| `CATEGORIA - Cad. ERP`, `categoria_erp` | `categoria_erp` → categoria | Pelo mapa de categorias do ERP |
| `CATEGORIA` | categoria do site ou do ERP | Ver "Coluna CATEGORIA ambígua" |
| `SUBCATEGORIA` | subcategoria | Vence o mapa |
| `CÓDIGO DE BARRAS`, `EAN`, `GTIN`, `COD BARRAS`, `codigo_barras` | `codigo_barras` | 8, 12, 13 ou 14 dígitos (11 vira 12); único |
| `DESCRIÇÃO`, `descricao` | `descricao` | |
| `QUANTIDADE`, `SALDO`, `estoque` | `estoque` | Sem a coluna: produto novo entra com 0; existente mantém |
| `destaques`, `imagem_url`, `ativo`, `estoque_minimo`, `multiplo_venda`, `gerado_em`, `sku_antigo` | iguais | Como no `POST /produtos/importar` |

Cabeçalhos sem diferenciar maiúsculas, acentos e espaços nas pontas. Outras colunas são ignoradas (listadas em `colunas_ignoradas`). Célula vazia nunca apaga; preenchida substitui. Valores financeiros ficam fora (a coluna `preco` continua aceita só para a equipe, como antes).

---

## 22. Mapas do ERP

Tradução dos textos do ERP para o site, editável pela equipe (só equipe). Toda alteração vale na hora para as importações e é auditada (`entidade: "mapa_erp"`). Entradas novas aparecem sozinhas, **pendentes**, quando uma importação encontra uma categoria do ERP ou um fabricante desconhecido.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/mapas/categorias-erp?pendentes=true\|false&busca=&pagina=&limite=` | Lista |
| POST | `/mapas/categorias-erp` | `{ nome_erp, id_categoria, id_subcategoria?, aplicar_aos_produtos? }` → `201` |
| PUT | `/mapas/categorias-erp/:id` | `{ id_categoria, id_subcategoria?, aplicar_aos_produtos? }` |
| DELETE | `/mapas/categorias-erp/:id` | `204` (as quatro exclusões de mapas pedem [`pode_excluir` + senha](#exclusões-permissão-pode_excluir-e-senha-de-confirmação)) |
| GET | `/mapas/fabricantes?pendentes=&busca=&pagina=&limite=` | Lista |
| POST | `/mapas/fabricantes` | `{ nome_erp, id_marca \| nome_marca_nova, aplicar_aos_produtos? }` → `201` |
| PUT | `/mapas/fabricantes/:id` | `{ id_marca }` ou `{ nome_marca_nova }`, `aplicar_aos_produtos?` |
| DELETE | `/mapas/fabricantes/:id` | `204` |
| GET | `/mapas/marcas-nome?ativo=&busca=&pagina=&limite=` | Lista, na ordem de decisão |
| POST | `/mapas/marcas-nome` | `{ palavra, id_marca, prioridade?, ativo?, aplicar_aos_produtos? }` → `201` |
| PUT | `/mapas/marcas-nome/:id` | Campos enviados, `aplicar_aos_produtos?` |
| DELETE | `/mapas/marcas-nome/:id` | `204` |
| GET | `/mapas/abreviacoes?tipo=&busca=&pagina=&limite=` | Lista |
| POST | `/mapas/abreviacoes` | `{ palavra, expansao, tipo, aplicar_aos_produtos? }` → `201` |
| PUT | `/mapas/abreviacoes/:id` | Campos enviados (`aplicar_aos_produtos?` também) |
| DELETE | `/mapas/abreviacoes/:id` | `204` |

**Categorias do ERP** (`GET`):
```json
{
  "itens": [{ "id": 12, "nome_erp": "OTC", "id_categoria": 3, "id_subcategoria": null, "categoria": "Saúde", "subcategoria": null,
              "pendente": false, "total_produtos": 35, "criado_em": "...", "atualizado_em": "..." }],
  "paginacao": { "total": 89, "pagina": 1, "limite": 50, "total_paginas": 2 }
}
```
- `id_categoria` é uma categoria **principal**; `id_subcategoria` (opcional) precisa ser filha dela. `PUT` com `id_categoria: null` volta a entrada para pendente.
- `aplicar_aos_produtos: true` põe na categoria do mapa os produtos com essa categoria do ERP que **ainda estão sem categoria**; a resposta traz a entrada e `atualizados: N`.
- `nome_erp` não muda no `PUT` (apague e crie outra). Variantes do ERP ("SABONETE LIQ." e "SABONETE LIQUIDO") são entradas separadas; repetir um nome (sem diferenciar maiúsculas/acentos) dá `409 MAPA_DUPLICADO` com `detalhes.id` da entrada existente.
- `total_produtos`: produtos com essa categoria do ERP. Padrão 50 por página, máximo 200.

**Fabricantes:** mesmo formato, com `id_marca` e `marca` (nome) no lugar de categoria/subcategoria. `nome_marca_nova` cria a marca (ou usa a que já tem esse nome). `aplicar_aos_produtos: true` move para a marca escolhida os produtos desse fabricante que estão sem marca ou com a marca criada automaticamente com o mesmo nome do fabricante.

**Regras de marca por palavra no nome** (migration 033). Resolvem a marca quando o fabricante do ERP é um grupo (ex.: RISQUE sob COTY, PHEBO sob GRANADO, HUGGIES sob KIMBERLY-CLARK). Na importação a marca segue: coluna `marca` da planilha > **regra por nome** > mapa de fabricantes > marca com o nome do fabricante.
```json
{
  "itens": [{ "id": 1, "palavra": "RISQUE", "id_marca": 7, "marca": "Risqué", "marca_slug": "risque", "prioridade": 20, "ativo": true,
              "criado_em": "...", "atualizado_em": "..." }],
  "paginacao": { "total": 21, "pagina": 1, "limite": 100, "total_paginas": 1 }
}
```
- Casamento por **palavra inteira** no nome do ERP, sem acento e sem diferenciar maiúsculas; pontos e hífens separam palavras (`SAB.PHEBO` casa com PHEBO; `BOZZANOX` não casa com BOZZANO). `palavra` pode ter mais de uma palavra (`PHILIPS AVENT`).
- Várias regras no mesmo nome: vence a de **maior `prioridade`**; empate, a mais antiga. A carga inicial usa 20 para sub-marcas (RISQUE, HUGGIES, TENYS...) e 10 para marcas da casa (GRANADO, BARUEL, COLGATE...), então "TENYS PE BARUEL" fica Tenys. Regra com `ativo: false` é ignorada.
- `palavra`: 1 a 60 caracteres com letras ou números (guardada em maiúsculas). `id_marca` precisa existir. `prioridade`: inteiro de -1000 a 1000 (padrão 0). Mesma palavra (sem diferenciar acento/maiúsculas): `409 MAPA_DUPLICADO`. Lista padrão 100, máximo 500; `busca` procura na palavra; `ativo=true|false` filtra.
- `aplicar_aos_produtos: true` reclassifica os produtos existentes cujo nome do ERP tem a palavra e para os quais esta regra é a vencedora, **menos os que tiveram a marca trocada à mão** (edição de produto que mudou `id_marca`, registrada na auditoria). A resposta traz a regra e `atualizados`, `ignorados_editados_a_mao` e `aviso`. Sem `aplicar_aos_produtos`, `atualizados: 0` e os produtos só mudam na próxima importação.
- Carga inicial (`npm run preparar` ou `npm run mapas:carregar`, arquivo `seeds/marcas_por_nome.json`): cria as marcas que faltam (pelo slug; nunca renomeia), as regras que faltam (nunca muda uma regra existente) e o mapa dos fabricantes COLGATE, KIMBERLY-CLARK, OTC - HYPERA PHARMA, OTC - RECKITT, FARMAX (Farmax), IMPOWER (Powerdent), BITUFO (Bitufo) e PRO NOVA (Giovanna Baby) (só insere ou completa pendentes; nunca troca um mapeamento da equipe).

**Abreviações:** `{ id, palavra, expansao, tipo, criado_em, atualizado_em }`. `tipo`: `expandir` (exige `expansao`), `ambigua` (nunca expande; vira pendência de nome) ou `minuscula` (fica em minúsculas no meio do nome). `palavra` (1 a 60 caracteres) é guardada em maiúsculas e pode ter espaço (ex.: `SAB.LIQ.`, `C/A` ou `GEL D.`). Repetida: `409 ABREVIACAO_DUPLICADA`. Lista padrão 100, máximo 500; `busca` procura na palavra e na expansão.
- **`aplicar_aos_produtos: true`** (opcional, no `POST` e no `PUT`; um `PUT` só com ele reaplica sem mudar nada): gera de novo o nome de exibição dos produtos já cadastrados cujo `nome_erp` tem a palavra, **menos os que têm nome editado à mão**. A resposta traz também `atualizados` (quantos nomes mudaram); sem o campo, a resposta é a de sempre e os produtos só mudam na próxima importação. Fora de `true`/`false`: `422`.
- **Como o nome é gerado:** o nome do ERP é dividido por espaço **e** por `.`, `/` e `-` (`ABS.INTIMUS` vira `ABS.` + `INTIMUS`; `C/A` é uma chave); a chave mais longa do dicionário vence (`ED. LIMITADA` antes de `ED.`). `C/8` vira "8 unidades" (`C/1`, "1 unidade"); tamanhos (`P/M`, `XXG`) ficam em maiúsculas; números com `.` ou `/` (`3.0`, `125/260ML`) e "/" entre palavras inteiras (`ROXO/AZUL`) ficam como vieram. Abreviação ambígua ou desconhecida **fica como está** (não bloqueia a publicação) e entra em "abreviações a revisar" (`pendencias.abreviacoes`).
- **Nome editado à mão nunca é trocado** pela importação nem por `aplicar_aos_produtos`: vale para o nome mudado na tela (`PUT`/`PATCH /produtos/:id`), o produto cadastrado à mão, a coluna `nome` da planilha e o nome definido na prévia. `nome_erp` segue sempre o da planilha.

Erros comuns: `422 VALIDACAO` (com `detalhes` por campo), `404 NAO_ENCONTRADO`, `400 FILTRO_INVALIDO`.
