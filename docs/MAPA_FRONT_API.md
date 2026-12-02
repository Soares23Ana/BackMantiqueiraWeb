# Mapa front ↔ API

Situação de cada tela do front (`mantiqueira-react-front/mantiqueira-react`, em 30/10/2026) em relação à API: qual endpoint ela usa hoje, o que já está ligado, o que ainda é fixo no código e o que precisa mudar. O contrato completo de cada rota está em [`API.md`](API.md).

Todas as rotas abaixo ficam sob `/api/v1`, exceto quando indicado.

> **Revisado em 01/12/2026 contra o código da API.** A coluna "Usa hoje" descreve o front como estava em 30/10/2026 (o repositório do front não foi conferido nesta revisão). Onde a API mudou desde então, o item está marcado como **Mudar**. Correções desta revisão: carrinho e favoritos **não** ficam mais no navegador (a API tem `/carrinho` e `/favoritos` desde a migration 018); o cliente **não** recebe `estoque` (só a faixa); a mensagem de login errado é "CNPJ ou senha incorretos."; todas as métricas têm rota (a tela decide o que mostrar).

## Resumo

O front **já está ligado à API** em quase tudo: `src/api/client.ts` envia o token, trata erros no formato da API e um `401` leva ao login. Os dados simulados de `src/data/` foram removidos, exceto `brands.ts` (texto editorial das marcas, que continua no front de propósito). O que falta é recente na API e ainda não chegou ao front:

| Pendência | Onde | Prioridade |
|---|---|---|
| `Idempotency-Key` no `POST /pedidos` | Checkout | [1](#prioridades) |
| CNPJ alfanumérico (máscara, validação, login) | `utils/cnpj.ts`, Login, Cadastro | [2](#prioridades) |
| Desconectar depois de trocar a senha | Minha conta | [3](#prioridades) |
| Consulta de CEP e de CNPJ no cadastro | Cadastro | [4](#prioridades) |
| Novos cadastros (contador, filtro) | Layout do gestor, Clientes, Painel | [5](#prioridades) |
| Métricas ainda sem tela | Métricas | [6](#prioridades) |
| Carrinho e favoritos no servidor (`/carrinho`, `/favoritos`) | Carrinho, Favoritos, botões de favoritar | [7](#prioridades) |
| Datas de entrega só em dias úteis (`GET /pedidos/datas-entrega`) e `mensagem` por item no 409 | Checkout | [8](#prioridades) |
| Notificações no site (sino) | Header, Minha conta | [9](#prioridades) |
| Painel "O que precisa de atenção", pedidos parados, aviso por WhatsApp, lista de separação | Painel, Pedidos | [10](#prioridades) |
| "Já comprei", "Mais pedidos", "Meus mais pedidos" | Catálogo | [11](#prioridades) |
| Produtos parados | Métricas | [12](#prioridades) |
| Importação completa em etapas (planilha + ZIP), mapas do ERP, `sem_foto`/`codigo_barras`, 4 avisos novos | Importação, Produtos, Painel, todas as imagens de produto | [13](#prioridades) |

## Decisões já tomadas

| Assunto | Decisão | Situação no front |
|---|---|---|
| Valores financeiros | A API **não devolve valores** em pedidos, clientes, painel nem métricas. O `preco` do produto aparece só para a equipe. | Feito: painel, pedidos e exportações não têm valores. |
| Grupo do cliente | Não existe no back (não há tabela de preço). | Feito: sem filtro nem coluna "Grupo". |
| Favoritos | **Na conta do cliente, no servidor** (`GET /favoritos`, `PUT`/`DELETE /favoritos/:id_produto`). Só com login de cliente. | **Mudar:** o front (30/10) ainda guardava em `mantiqueira.favoritos` no navegador. |
| Exportar CSV | Montado no front, com os dados que ele já carregou. | Feito: `fetchAllPages` percorre as páginas (100 por vez) em Pedidos, Clientes e Produtos. |
| Comentários no pedido | Não há rota de comentários. | Feito: `observacao` ao avançar o status, `motivo` no cancelamento, ambos no `historico`. |
| Carrinho | **Na conta do cliente, no servidor** (`GET`/`PUT`/`DELETE /carrinho`). Só com login de cliente; é a base dos carrinhos abandonados. | **Mudar:** o front (30/10) ainda guardava em `mantiqueira.carrinho`. |
| Pedido | Só com login de cliente. | Feito. |
| Cadastro de cliente | 100% automático, sem aprovação; tudo o que o cliente faz fica registrado (auditoria e histórico). | Feito. |
| Estoque para o cliente | Nunca a quantidade exata: só `disponibilidade` e `faixa_estoque`, inclusive nas mensagens de erro. Só a equipe vê quantidades. | Conferir: não mostrar `estoque` ao cliente (a API não manda). |
| Aviso de status do pedido | Duas camadas: **notificação no site automática** + **WhatsApp semiautomático** (a API monta mensagem e link; a equipe aperta enviar). API oficial do WhatsApp Business: futuro. | **Mudar:** telas novas (sino do cliente, botão "Avisar cliente" no gestor). |
| Texto das marcas | A API não guarda conteúdo editorial. | `data/brands.ts` continua no front; os `id` já são os slugs da API. |

## O que vale para todas as telas

- **Endereço da API**: em desenvolvimento o Vite encaminha `/api`, `/arquivos` e `/saude` para `http://localhost:3000` (sem CORS). Em produção, defina `VITE_API_URL` (veja `.env.example`) e libere a origem do front no CORS da API ([Guia técnico, seção 6](GUIA_TECNICO.md#6-cors)).
- **Token**: guardado em `mantiqueira.token` e enviado como `Authorization: Bearer`. `401 NAO_AUTENTICADO` com token limpa a sessão e leva ao login com "Sua sessão expirou." Já feito.
- **Erros**: `ApiError` lê `{ sucesso: false, mensagem, codigo, detalhes? }`; `fieldErrors` transforma `detalhes` em `{ campo: mensagem }` (inclusive `endereco.cep`). Já feito.
- **Imagens**: `imageUrl()` prefixa `/arquivos/...` com a API e deixa `/img/...` no front. Já feito.
- **Métricas de navegação**: `utils/events.ts` envia `POST /eventos` (`produto_visto`, `carrinho_adicionar`, `checkout_iniciado`, `banner_clique`, `campanha_clique`), com `sessao` aleatória; falha nunca atrapalha a tela. Já feito.
- **Status do pedido**: o front já usa os nomes da API (`Aguardando Separação`, `Em Separação`, `Saiu para Entrega`, `Entregue`, `Cancelado`).
- **Marcas**: os `id` de `brands.ts` e os slugs da API coincidem (`risque`, `kimberly-clark`, `bic`, `baruel`, `granado`, `colgate-palmolive`; as demais são `outras-marcas`).

## Loja

### Header, Footer e aviso do topo (`components/Header.tsx`, `Footer.tsx`, `context/StoreContext.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Telefone, WhatsApp, e-mail, horário, aviso do topo | `GET /configuracoes/publicas` |
| **Novo (Footer):** nome, endereço e CNPJ da empresa, link do Instagram | `GET /configuracoes/publicas` → `nome_empresa`, `endereco_empresa`, `cnpj_empresa` (sem pontuação: formatar com `utils/cnpj.ts`, que já aceita o alfanumérico), `instagram_url` (abrir em nova aba). Cada um pode ser `null`: esconder o item |
| Categorias do menu | `GET /categorias` |
| Marcas | `GET /marcas` |
| Campanhas ativas (selos e vitrine) | `GET /campanhas/ativas` |
| Busca com sugestões | `GET /produtos/sugestoes?busca=` |
| Sino de notificações (cliente logado) | `GET /minha-conta/notificacoes/contador` → `{ nao_lidas }` |

- **Ligado:** tudo acima, menos o sino. O botão "Gestor" só aparece para a equipe.
- **Mudar:** para o cliente logado, um **sino** com o selo `nao_lidas` (consultar ao carregar e ao trocar de rota; é leve). Clicar leva à lista em Minha conta ([Notificações](#minha-conta-pagesaccount)). Visitante e equipe não chamam (a rota devolve `401`/`403`).
- **Fixo no código:** os contatos padrão do Footer (usados só enquanto a configuração não carrega ou está vazia) e o logotipo.
- **Mudar:** nada.

### Home (`pages/Home.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Banners | `GET /cms` |
| Campanhas ativas | `GET /campanhas/ativas` (via `StoreContext`) |
| Destaques | `GET /produtos?disponibilidade=em_estoque&ordenar=recentes&limite=8` |
| Cliques em banner e campanha | `POST /eventos` |

- **Ligado:** tudo. Sem banners no ar, mostra a abertura padrão (`Hero`).
- **Fixo no código:** nada obrigatório; `BrandPanels` passa a poder vir de `home.marcas`.
- **Mudar (novo): página inicial editável.** `GET /cms/blocos` (público, sem login) → `{ blocos: [{ chave, ativo, atualizado_em, conteudo }] }`, só com os blocos `home.*` ativos ([API: Página inicial](API.md#página-inicial-blocos-home)):
  - `home.abertura` → `Hero`: `titulo`, `subtitulo`, botão (`botao_texto` + `botao_destino.link`, já no formato das rotas do site; `tipo: "link"` pode ser URL externa: abrir em nova aba) e até 3 `imagens` (carrossel ou a primeira).
  - `home.faixa` → `ZoomBanner`: `titulo` e até 3 `imagens`.
  - `home.beneficios` → `Benefits`: `itens` (1 a 3, `{ titulo, texto }`).
  - `home.marcas` → `BrandPanels`: `itens` (até 12, já na ordem certa e só os ligados) de `{ marca_slug, marca: { id_marca, nome, slug }, texto, cor, imagem }`. Usar `marca.nome` como título do painel e `/marca/<marca.slug>` como link. `cor` é um id (`azul-escuro`, `azul`, `vermelho`, `verde`, `roxo`, `grafite`), que o front mapeia para as cores do tema, **ou** um código `#rrggbb` (sempre em minúsculas). **Mudar:** se começar com `#`, usar direto como cor (estilo inline); no editor do gestor, oferecer os 6 nomes e um seletor de cor livre. Cor inválida ao salvar: `400 VALIDACAO` "cor deve ser um dos nomes da lista ou um código #RRGGBB" (mostrar no campo `conteudo.itens[N].cor`). `imagem` pode ser `null` (usar o padrão). Sem o bloco, manter os painéis fixos de hoje (o texto editorial de `data/brands.ts` pode virar o padrão).
  - Bloco ausente (ou desligado) → manter o conteúdo padrão que já está no código. Campo vazio (`null`/`[]`) → esconder aquele elemento (ou usar o padrão).
  - **Exibir sempre como texto** (`{texto}` no React, nunca `dangerouslySetInnerHTML`); a API já recusa HTML, mas o front não deve confiar só nisso. `subtitulo` e `texto` podem ter quebra de linha (`white-space: pre-line`).
  - A resposta tem cache de 30 s: uma edição pode levar até 30 s para aparecer para quem já abriu a página.

### Catálogo (`pages/Catalog.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Lista, busca, categoria, marca, disponibilidade, ordenação e paginação | `GET /produtos` |
| Contagens dos filtros | `GET /produtos/filtros` |

- **Ligado:** tudo, com filtros na URL. **Correção:** o cliente **não** recebe `estoque`; só `disponibilidade` e `faixa_estoque` (a equipe recebe `estoque`).
- **Mudar (novo):**
  - Ordenação **"Mais pedidos"** (`ordenar=mais_pedidos`, para todos).
  - Para cliente logado: filtro **"Já comprei"** (`ja_comprei=true`) e ordenação **"Meus mais pedidos"** (`ordenar=meus_mais_pedidos`). Não mostrar esses dois para visitante (a API responde `401`) nem para a equipe (`403`). `ja_comprei` também vale em `GET /produtos/filtros`, para as contagens baterem.

### Marca (`pages/Brand.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Produtos da marca | `GET /produtos?marca=<slug>&limite=100` |

- **Ligado:** produtos. **Fixo no código (decisão):** textos e cores de `data/brands.ts`.
- **Mudar:** nada.

### Detalhe do produto (`pages/ProductDetail.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Produto | `GET /produtos/:id` |
| Relacionados | `GET /produtos?marca=<slug>&limite=9` |
| Visita | `POST /eventos` `produto_visto` |

- **Ligado:** tudo, com múltiplo de venda e disponibilidade.
- **Mudar:** nada.

### Favoritos (`pages/Favorites.tsx`)
- **Usa hoje (30/10):** ids no `localStorage` e `GET /produtos/:id` para cada um.
- **Mudar:** usar a API: `GET /favoritos?pagina=&limite=` (já vem no formato da vitrine), `PUT /favoritos/:id_produto` para favoritar e `DELETE /favoritos/:id_produto` para tirar (os dois idempotentes). Favoritar exige login de cliente: visitante vai para o login. Vale em qualquer aparelho.

### Carrinho (`pages/Cart.tsx`)
- **Usa hoje (30/10):** carrinho no `localStorage`, `GET /produtos/:id` para conferir múltiplo e disponibilidade; `POST /eventos` `carrinho_adicionar`.
- **Mudar:** usar a API: `GET /carrinho` ao abrir, `PUT /carrinho` `{ itens: [{ id_produto, quantidade }] }` a cada mudança (substitui a lista inteira; `422` se o produto estiver inativo ou fora do múltiplo) e `DELETE /carrinho` para esvaziar. O checkout já apaga o carrinho do servidor. Pede login de cliente; a equipe vê um aviso em vez do botão. Sem isso, os **carrinhos abandonados** do gestor nunca aparecem.

### Checkout (`pages/Checkout.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Endereços do cliente | `GET /minha-conta/enderecos` |
| Enviar o pedido | `POST /pedidos` `{ itens, id_endereco?, observacao?, data_entrega_desejada? }` |
| Abertura do checkout | `POST /eventos` `checkout_iniciado` |

- **Ligado:** tudo, inclusive `409 ITENS_INDISPONIVEIS` (lista os itens e oferece "Ajustar para N"/"Remover"). O 409 nunca traz a quantidade em estoque: "Ajustar para N" só faz sentido para `multiplo_de_venda` (N vem do `multiplo_venda`). **Mudar (novo):** mostrar o texto de `mensagem` de cada item ( para `estoque_insuficiente`: "Não temos essa quantidade disponível agora. Reduza a quantidade ou fale com a equipe.").
- **Mudar (novo): data de entrega.** Carregar `GET /pedidos/datas-entrega` → `{ prazo_minimo_dias_uteis, primeira_data, ultima_data, datas }` e oferecer **só** as `datas` (dias úteis, sem feriados nacionais). O campo continua opcional. Data fora da lista: `422 VALIDACAO` no campo `data_entrega_desejada` ("Escolha um dia útil a partir de DD/MM.").
- **Mudar:** **enviar o cabeçalho `Idempotency-Key`**. Hoje `api.post` não aceita cabeçalhos e o pedido vai sem a chave; se a rede falhar depois de o servidor gravar o pedido, o cliente reenvia e o pedido duplica. Gerar `crypto.randomUUID()` ao abrir o checkout, reenviar o mesmo valor nas novas tentativas e trocar só depois de um sucesso. Com a chave repetida, a API devolve o pedido já criado (`200`).

### Login (`pages/Login.tsx`, `context/AuthContext.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Entrar | `POST /auth/login` `{ identificador, senha }` |
| Sessão salva | `GET /auth/me` |
| Esqueci a senha | `POST /auth/redefinicao-senha/solicitar` `{ documento }` (CNPJ com ou sem pontuação) → sempre a mesma mensagem (`200`); o pedido aparece no painel da equipe. Depois a pessoa recebe o link pelo WhatsApp e usa a página [Redefinir senha](#redefinir-senha-pagesresetpasswordtsx-rota-nova-redefinir-senha) |

- **Ligado:** tela única; a equipe vai para `/gestor`, o cliente para `/minha-conta` (ou para onde estava). `429 MUITAS_TENTATIVAS` tem mensagem própria. "Esqueci a senha" orienta a falar com a equipe.
- **Mudou na API:** a mensagem de credencial errada agora é "CNPJ ou senha incorretos." (mesmo `401 CREDENCIAIS_INVALIDAS`). O `429` agora também acontece depois de 10 falhas **no mesmo CNPJ/e-mail**, de qualquer IP, com a mesma resposta: o front não precisa mudar nada. O limite por IP passou a contar por **par IP + CNPJ** (clientes na mesma rede não se travam mais), com uma trava larga de 100 falhas por IP; mesma resposta, nada muda no front.
- **Mudar:** a regra de e-mail ou CNPJ. Hoje `Login.tsx` trata como e-mail qualquer texto com letra (`/[@a-z]/i`), então um **CNPJ alfanumérico** seria tratado como e-mail e perderia a máscara. A regra da API é só o `@`: com `@` é e-mail da equipe; sem `@` é CNPJ. Ver [CNPJ alfanumérico](#cnpj-alfanumérico).

### Redefinir senha (`pages/ResetPassword.tsx`, rota nova `/redefinir-senha`)
Página **pública**, aberta pelo link que a equipe manda por WhatsApp (`/redefinir-senha?token=...`).

| Ação | Endpoint |
|---|---|
| Ao abrir: o link ainda vale? | `POST /auth/redefinir-senha/validar` `{ token }` → `{ valido }` |
| Enviar a nova senha | `POST /auth/redefinir-senha` `{ token, nova_senha }` |

- **Mudar (tela nova):** ler o `token` da query string, **tirá-lo do endereço** (`history.replaceState`) e guardá-lo só em memória; o token vai no corpo do POST, nunca na URL da API. Com `valido: false`, mostrar "Link inválido ou expirado. Peça um novo link à equipe." (com o botão do WhatsApp). Com `valido: true`, formulário com nova senha e confirmação (8 a 72 caracteres; `422 VALIDACAO` traz o erro em `detalhes`, campo `nova_senha`, e o link continua valendo). Em `200`, mostrar a mensagem e levar a `/login`: **não há login automático**. `422 TOKEN_INVALIDO` (link usou/venceu no meio do caminho) mostra a mesma mensagem de link inválido; `429 MUITAS_TENTATIVAS`, mensagem de tentar mais tarde. A API não diz o nome da pessoa, então a tela não mostra nome.

### Cadastro (`pages/Register.tsx`, `components/AddressFields.tsx`)
| Usa hoje | Endpoint |
|---|---|
| Criar conta | `POST /auth/register` `{ cnpj, nome, email, telefone, senha, endereco }` |

- **Ligado:** o formulário já tem todos os campos que a API exige, marca o campo de cada erro `422` e leva ao login com a mensagem de sucesso. Um `503` aparece como mensagem do formulário, sem apagar o que foi digitado.
- **Mudar:** (1) CNPJ alfanumérico; (2) preencher o endereço pelo CEP; (3) mostrar o nome da empresa pelo CNPJ. Detalhes abaixo.

#### CNPJ alfanumérico
Desde julho de 2026 a Receita emite CNPJs com letras nas 12 primeiras posições; os 2 últimos (dígitos verificadores) continuam números. A API aceita os dois tipos. Em `src/utils/cnpj.ts` (usado no Login e no Cadastro):

- **Máscara**: `formatCnpj` apaga as letras (`replace(/\D/g, '')`). Precisa aceitar letras e números nas 12 primeiras posições e só números nas 2 últimas, convertendo para maiúsculas enquanto a pessoa digita.
- **Teclado**: o campo do Cadastro usa `inputMode="numeric"`; trocar para `text`, para o celular mostrar letras.
- **Validação**: `isValidCnpj` usa `Number(d[i])` e `\D`. Precisa usar o valor de cada caractere = código ASCII − 48 (números continuam valendo 0 a 9; `A` vale 17). Ou só conferir o formato e deixar a API validar (ela responde `422` no campo `cnpj`).
- **Login**: ver acima (só o `@` decide).
- Exemplo de máscara (os nomes são só sugestão):
  ```ts
  const normalizarCnpj = (v: string) => v.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 14);
  function formatarCnpj(v: string) {
    const n = normalizarCnpj(v);
    const c = n.slice(0, 12) + n.slice(12).replace(/\D/g, ''); // os 2 últimos só aceitam números
    return c.replace(/^(.{2})(.{1,3})?(.{1,3})?(.{1,4})?(\d{1,2})?$/, (_, a, b, c2, d, e) =>
      [a, b && `.${b}`, c2 && `.${c2}`, d && `/${d}`, e && `-${e}`].filter(Boolean).join(''));
  }
  ```

#### Endereço pelo CEP
`GET /cep/:cep` (público, 30 consultas por minuto por IP). Hoje `AddressFields` só formata o CEP; nada é consultado.
- Quando o CEP tiver 8 dígitos (com ou sem hífen), consultar uma vez (não a cada tecla) e preencher `logradouro`, `bairro`, `cidade` e `estado`. A pessoa continua podendo editar tudo e completa `numero` e `complemento`. Como o componente também é usado em "Meus endereços", o ganho vale nos dois lugares.
- Campos que vierem vazios (cidade com CEP único não tem rua nem bairro) ficam para a pessoa digitar.
- `404 CEP_NAO_ENCONTRADO` ou `503 SERVICO_INDISPONIVEL`: **a pessoa digita o endereço à mão**. O cadastro não depende dessa consulta e aceita o endereço digitado. Texto sugerido:
  - 404: "Não encontramos esse CEP. Confira o número ou preencha o endereço à mão."
  - 503: "Não conseguimos buscar o endereço agora. Preencha os campos à mão."
- `422`: CEP com formato errado (marcar o campo CEP).

#### Nome da empresa pelo CNPJ
`GET /cnpj/:cnpj` (público, 20 consultas por minuto por IP). Hoje não é usado.
- Quando o CNPJ estiver completo e válido, consultar uma vez e mostrar a `razao_social` (e o `nome_fantasia`, se houver) antes de enviar o cadastro, para a pessoa conferir. Resposta: `{ cnpj, razao_social, nome_fantasia, situacao, cidade, estado }`.
- **Envie o CNPJ sem pontuação** (`/cnpj/12ABC34501DE35`): com a pontuação, a `/` do CNPJ quebraria o caminho da rota. Use a mesma `normalizarCnpj` da máscara.
- A consulta é só informativa e não deve impedir o envio: quem valida é o `POST /auth/register`. Se `situacao` não for `ATIVA`, já avisar que o cadastro será recusado. Em `404`, avisar "CNPJ não encontrado na Receita Federal"; em `503`, não mostrar nada e deixar a pessoa seguir.

#### Novos erros do cadastro
Em produção, a API consulta o CNPJ na Receita antes de criar a conta; a razão social passa a vir de lá.

| Erro | Quando | Texto sugerido |
|---|---|---|
| `422 CNPJ_NAO_ENCONTRADO` (campo `cnpj`) | O CNPJ não existe na Receita | "Não encontramos este CNPJ na Receita Federal. Confira os números e letras digitados." |
| `422 CNPJ_INATIVO` (campo `cnpj`) | A situação na Receita não é `ATIVA` (ex.: `BAIXADA`, `SUSPENSA`, `INAPTA`) | Mostrar a `mensagem` da API, que já traz a situação, ou: "Este CNPJ está com situação {situação} na Receita Federal. Só empresas com CNPJ ativo podem se cadastrar." |
| `503 SERVICO_INDISPONIVEL` | O serviço de consulta da Receita está fora do ar | "Não foi possível validar o CNPJ agora. Tente novamente em instantes." Manter o que foi digitado no formulário, para a pessoa só reenviar. |

Os dois `422` vêm com `detalhes: [{ campo: "cnpj", mensagem }]`. **O front já mostra isso no campo de CNPJ**, porque `fieldErrors` trata todo `422` do mesmo jeito, e o `503` aparece como mensagem do formulário com o texto da API. Só falta, se quiserem, trocar pelos textos sugeridos. Não há aprovação manual: com o CNPJ ativo, a conta já pode entrar.

### Minha conta (`pages/account/*`)
| Tela | Endpoint |
|---|---|
| Meus pedidos | `GET /pedidos/meus?status=&pagina=&limite=` |
| Detalhe do pedido | `GET /pedidos/:id`, `POST /pedidos/:id/cancelar` `{ motivo }` |
| Repetir pedido | `GET /pedidos/:id/repetir` → `itens_para_checkout` (vai para o carrinho) |
| Dados | `GET`/`PATCH /minha-conta` |
| Endereços | `GET`/`POST /minha-conta/enderecos`, `PATCH`/`DELETE /minha-conta/enderecos/:id` (inclui tornar principal) |
| Senha | `PATCH /minha-conta/senha` `{ senha_atual, nova_senha }` |
| Notificações (nova) | `GET /minha-conta/notificacoes?pagina=&limite=` → `{ notificacoes, nao_lidas, paginacao }`; `PATCH /minha-conta/notificacoes/:id/lida`; `POST /minha-conta/notificacoes/marcar-todas-lidas` |

- **Ligado:** tudo, menos as notificações.
- **Mudar (novo):** tela **Notificações**: lista (`titulo`, `mensagem`, `criado_em`, destaque quando `lida` é `false`), cada item leva ao pedido `id_pedido` e marca como lido (`PATCH .../lida`, que devolve o novo `nao_lidas` para o sino); botão "Marcar todas como lidas". As notificações nascem sozinhas a cada mudança de status do pedido.
- **Mudar:** a troca de senha. Depois do `200`, **o token atual deixa de valer** (todos os emitidos antes da troca). Hoje `Password.tsx` mostra "Senha alterada." e continua na tela; a próxima requisição recebe `401` e a pessoa cai no login com "Sua sessão expirou", sem entender por quê. Melhor: depois do sucesso, chamar `logout()` e levar a `/entrar` com a mensagem "Senha alterada. Entre novamente com a senha nova."

## Área do gestor

Todas as rotas exigem token da **equipe** (`RequireRole` no front). A tela Equipe só aparece para `pode_gerenciar_equipe`.

### Barra lateral (`pages/manager/ManagerLayout.tsx`)
- **Usa hoje:** `GET /painel/contadores` a cada troca de rota, para os selos de Pedidos e Produtos (`estoque_baixo`). **Mudar:** o selo de Pedidos passa a ler `pedidos_novos` (pedidos ainda não vistos pela equipe; cai quando alguém abre o pedido) em vez de `pedidos_pendentes`, que continua na API para o Painel.
- **Mudar:** ler também `clientes_novos_7_dias` e mostrá-lo como selo de "Clientes" (a interface `Contadores` só declara os dois campos antigos).
- **Novos campos em `/painel/contadores`:** `pedidos_parados` e `avisos_total` (número de itens da caixa "O que precisa de atenção"; bom para um selo no "Painel").

### Painel (`pages/manager/Overview.tsx`)
| Bloco | Endpoint |
|---|---|
| Pedidos pendentes, estoque baixo, clientes ativos | `GET /painel` (`clientes_ativos`; o clique no card "Clientes ativos" leva à lista com `GET /clientes?ativo=true`) |
| Pedidos para separar | `GET /pedidos?status=Aguardando Separação,Em Separação&limite=6` |
| Alertas de reposição (com sugestão de compra) | `GET /painel/alertas-reposicao` |

- **Ligado:** tudo, sem valores financeiros.
- **Mudar:** incluir um card "Novos cadastros (7 dias)" com `clientes_novos_7_dias` de `GET /painel/contadores`, levando a `/gestor/clientes` com o filtro de novos.
- **Mudar (novo):** caixa **"O que precisa de atenção"** com `GET /painel/avisos` → `{ total, avisos: [{ tipo, quantidade, titulo, detalhe, rota }] }`. Mostrar `titulo`, `quantidade` e `detalhe`; o clique navega para `rota` (já é a rota do front: `/gestor/produtos?atencao=repor`, `/gestor/pedidos?parado=true`, `/gestor/clientes?novos=7`, `/gestor/clientes`). Lista vazia: "Tudo em dia". As telas de destino precisam ler esses parâmetros da URL (`atencao=repor`, `parado=true`, `novos=7`). **Dois tipos novos** (mesmo formato; o front só precisa saber navegar): `contas_exemplo` (contas de exemplo do seed ainda ativas; `rota: "/gestor/equipe"`) e `contatos_exemplo` (e-mail ou telefone de exemplo em Configurações; `rota: "/gestor/configuracoes"`). Somem sozinhos quando a conta é desativada ou o contato é trocado; não bloqueiam o login.
- **Mudar (novo, importação completa):** 4 tipos a mais na mesma lista, só quando houver: `produto_sem_foto` (rota `/gestor/produtos?atencao=sem_foto`), `produto_sem_categoria` (`/gestor/produtos?atencao=sem_categoria`), `mapa_pendente` (`/gestor/importacao?aba=mapas`) e `importacao_aguardando` (`/gestor/importacao`). `avisos_total` de `/painel/contadores` já os inclui.

### Pedidos (`pages/manager/Orders.tsx`)
| Ação | Endpoint |
|---|---|
| Lista, busca, status e paginação | `GET /pedidos?status=&busca=&visto=&pagina=&limite=` (cada pedido traz `visto` e `visto_em`; `visto=false` lista só os não vistos; destacar os não vistos na lista) |
| Faixa de status com os números (abas/chips) | `GET /pedidos/contagens?de=&ate=&busca=` → `{ por_status: { "Aguardando Separação": N, ... }, total, novos, parados }` |
| Detalhe com linha do tempo | `GET /pedidos/:id` (`historico`, `proximo_status`, `pode_cancelar`). Abrir o detalhe marca o pedido como visto para toda a equipe: depois de abrir, o front deve rebuscar `GET /painel/contadores` para o selo cair |
| Avançar status (com observação opcional) | `PATCH /pedidos/:id/status` `{ status, observacao? }` |
| Cancelar (motivo obrigatório) | `POST /pedidos/:id/cancelar` `{ motivo }` |
| Exportar CSV | `GET /pedidos` em todas as páginas |

- **Ligado:** tudo. A API aceita `PUT` e `PATCH` no status; o front usa `PATCH`.
- **Mudar (novo):**
  - **Faixa de contagens:** mostrar os números de cada status, `total`, `novos` (não vistos) e `parados` com `GET /pedidos/contagens`, passando o mesmo `de`, `ate` e `busca` da lista (sem o `status`: a faixa mostra sempre todos os status do período). Rebuscar ao mudar período/busca, depois de avançar ou cancelar um pedido e depois de abrir um pedido não visto.
  - **Pedidos parados:** filtro `parado=true` em `GET /pedidos` (combina com os outros) e campo `parado` em cada pedido (destacar). A tela deve abrir com o filtro quando a URL tiver `?parado=true` (vem do painel).
  - **Avisar cliente pelo WhatsApp:** botão no detalhe → `POST /pedidos/:id/avisar-cliente` → `{ telefone_whatsapp, mensagem, link }`; abrir `link` numa nova aba. Mostrar "Cliente avisado" quando `cliente_avisado` for `true` (vale para o status atual; muda o status, volta a `false`). `422 TELEFONE_INVALIDO`: mostrar a `mensagem` da API.
  - **Folha de separação de vários pedidos:** botão "Imprimir lista de separação" → `GET /pedidos/lista-separacao?status=` (padrão `Aguardando Separação`) → `{ gerado_em, total_pedidos, itens, pedidos }`; imprimir itens (sku, nome, marca, `quantidade_total`, múltiplo, de quais pedidos) e a lista de pedidos (cliente, data desejada, observação).
  - **Folha de um pedido:** tudo já vem em `GET /pedidos/:id` (cliente com `nome_exibicao`, CNPJ e telefone; endereço; observação; data desejada; itens com sku, nome e quantidade).

### Produtos (`pages/manager/Products.tsx`, `Taxonomies.tsx`)
| Ação | Endpoint |
|---|---|
| Lista (inclusive inativos), busca, filtros e paginação | `GET /produtos?incluir_inativos=true&...` |
| Categorias e marcas (listar, criar, renomear, ativar, excluir) | `/categorias` e `/marcas` (`GET`, `POST`, `PATCH`, `DELETE`, com `incluir_inativos=true`) |
| Criar e editar produto | `POST /produtos`, `PATCH /produtos/:id` |
| Foto do produto | `POST /produtos/:id/imagem` (multipart); colar link: `POST /produtos/:id/imagem/link` (`{ url }`); envio em lote por ZIP (nome do arquivo = SKU ou código de barras): `POST /produtos/imagens/lote` (multipart: `arquivo`, `substituir`) |
| Fila de produtos sem foto | `GET /produtos/sem-foto?busca=&pagina=&limite=` → `{ produtos: [{ id_produto, sku, codigo_barras, nome, marca, categoria, subcategoria, ativo }], paginacao }` |
| Ativar/desativar | `PATCH /produtos/:id` `{ ativo }` |
| Ajustar estoque (observação obrigatória) | `PATCH /produtos/:id/estoque` |
| Histórico de estoque | `GET /produtos/:id/movimentacoes?limite=30` |
| Exportar CSV | `GET /produtos` em todas as páginas |

- **Ligado:** tudo. O ajuste exige observação de 3 a 500 caracteres, como a API pede.
- **Mudar:** abrir já filtrado nos produtos para repor quando a URL tiver `?atencao=repor` (vem do painel; use `GET /painel/alertas-reposicao` ou a ordenação `ordenar=estoque`).
- **Mudar (novo):** `?atencao=sem_foto` → `GET /produtos?incluir_inativos=true&sem_foto=true` (ou a fila `GET /produtos/sem-foto`); `?atencao=sem_categoria` → `GET /produtos?incluir_inativos=true&sem_categoria=true`. Campo `codigo_barras` no formulário (`POST`/`PATCH /produtos`, texto só com dígitos; `409 CODIGO_BARRAS_DUPLICADO`, `422` com a mensagem do dígito verificador); a busca já acha pelo código. A equipe recebe também `categoria_erp` e `fabricante_erp` (só leitura).
- **Todas as imagens de produto (loja e gestor):** produto sem foto vem com `imagem_url: null` e `sem_foto: true` (vitrine, detalhe, sugestões, carrinho, pedidos). O front desenha a imagem padrão; a API não manda imagem padrão.

### Importação (`pages/manager/Imports.tsx`)
| Ação | Endpoint |
|---|---|
| Enviar CSV (simulação ou carga completa) | `POST /produtos/importar?simular=&carga_completa=` (multipart) |
| Histórico | `GET /produtos/importacoes?tipo=&pagina=&limite=` |
| Detalhe de uma importação | `GET /produtos/importacoes/:id` |

- **Ligado:** o fluxo antigo acima (continua valendo, com as mesmas regras).
- **Mudar (novo): importação completa em etapas** ([API §21](API.md#21-importação-completa)). Sugestão de abas: "Nova importação", "Histórico" e "Mapas" (`?aba=mapas`, destino do aviso `mapa_pendente`).

| Etapa | Endpoint |
|---|---|
| Baixar modelos | `GET /importacoes/modelos/completo.xlsx`, `/importacoes/modelos/estoque.xlsx` |
| Enviar | `POST /importacoes/previa` (multipart: `planilha`, `zip?`, `substituir_fotos?`, `categoria_como?`) → `201` estado |
| Prévia (resumo, pendências, erros, avisos) | `GET /importacoes/:id` |
| Linhas (abas por filtro) | `GET /importacoes/:id/linhas?filtro=todas\|novos\|atualizados\|erros\|nome_pendente\|sem_foto&pagina=&limite=` |
| Corrigir nome de uma linha | `PATCH /importacoes/:id/linhas/:linha` `{ nome }` |
| Resolver pendências | mapas abaixo; depois `POST /importacoes/:id/reanalisar` (`{ categoria_como }` quando `interpretacao_categoria = "ambigua"`) |
| Confirmar | `POST /importacoes/:id/confirmar` `{ carga_completa? }` → `202`; acompanhar `GET /importacoes/:id` (`progresso: { etapa, feito, total }`) a cada 1 a 2 s até `concluida`/`falha` |
| Cancelar prévia | `POST /importacoes/:id/cancelar` |
| Excluir (todas as telas) | **Mudar:** toda exclusão de banner, campanha, bloco do CMS (página inicial, pop-up), mapas do ERP, nota de cliente, categoria, subcategoria, marca e foto de produto pede a **senha de login** num diálogo de confirmação. Mandar no cabeçalho `X-Senha-Confirmacao` (o `api.del` de `client.ts` não manda corpo; aceitar um 3º parâmetro de cabeçalhos) ou em `senha_confirmacao` no corpo. Mostrar o botão só se `usuario.pode_excluir` (login e `/auth/me`). Erros: `403 SEM_PERMISSAO_EXCLUIR` (mensagem pronta), `401 SENHA_CONFIRMACAO_INVALIDA` (mostrar no campo de senha; **não** deslogar: o tratamento de `401` do `client.ts` só desloga em `NAO_AUTENTICADO`), `429 MUITAS_TENTATIVAS`. Tirar a foto pelo formulário do produto (`PATCH` com `imagem_url: null`) também pede a senha; trocar a foto não. Novos: `DELETE /produtos/:id/imagem` ("Excluir foto") e `DELETE /produtos/:id/definitivo` ("Excluir de vez", só para produto sem pedidos; `409 PRODUTO_TEM_PEDIDOS` "Este produto tem pedidos. Use desativar."). "Desativar" (`DELETE /produtos/:id`) não muda e não pede senha |
| Equipe: permissão de excluir | **Mudar:** na tela Equipe, um liga/desliga "Pode excluir" (`pode_excluir` em `PATCH /admin/usuarios/:id`, só para quem gerencia a equipe); a lista já traz o campo. Tirar do último usuário ativo que pode excluir dá `409 OPERACAO_NAO_PERMITIDA` (mostrar a mensagem) |
| Desfazer | `POST /importacoes/:id/desfazer` (mostrar o botão só com `pode_desfazer: true`; `409 NAO_PODE_DESFAZER` traz o motivo em `mensagem`, que deve ser mostrado). Volta **um passo só**: depois de desfazer um lote, o anterior não pode ser desfeito (intencional; a mensagem explica) |
| Relatório | `GET /importacoes/:id/relatorio.csv` |
| Histórico dos lotes | `GET /importacoes?pagina=&limite=` |
| Mapas | `GET/POST /mapas/categorias-erp`, `PUT/DELETE /mapas/categorias-erp/:id`; `GET/POST /mapas/fabricantes`, `PUT/DELETE /mapas/fabricantes/:id` (`id_marca` ou `nome_marca_nova`); `GET/POST /mapas/abreviacoes`, `PUT/DELETE /mapas/abreviacoes/:id`; **regras de marca por nome** `GET/POST /mapas/marcas-nome`, `PUT/DELETE /mapas/marcas-nome/:id` (`{ palavra, id_marca, prioridade?, ativo? }`; com `aplicar_aos_produtos` a resposta traz também `ignorados_editados_a_mao` e `aviso`, que deve ser mostrado). `aplicar_aos_produtos: true` corrige os produtos já importados (resposta com `atualizados`). **Abreviações:** a palavra pode ter espaço (`GEL D.`); ao salvar, oferecer "reaplicar nos produtos já importados" (`aplicar_aos_produtos: true`, também num `PUT` só com ele): gera de novo o nome de quem **não** teve o nome editado à mão e devolve `atualizados` |

- **Mudar (novo):** coluna "Origem da marca" nas linhas: `origem_marca` = `planilha`, `regra_nome` (regra por palavra no nome), `mapa_fabricante`, `fabricante` (marca com o nome do fabricante; destacar); vem sempre preenchido, em toda linha. No resumo, mostrar `resumo.origem_marca` (contagem por origem), `resumo.marcas_criadas` (número) e `resumo.marcas_criadas_nomes` (até 30 nomes das marcas que serão criadas); o aviso correspondente já vem em `avisos`. Nova aba "Regras de marca" em Mapas, com a lista em `GET /mapas/marcas-nome` (já na ordem de decisão).
- Coluna "Origem da categoria" nas linhas: `origem_categoria` = `planilha` (veio da planilha), `mapa_erp` (pelo mapa do ERP), `mantida` (produto existente que manteve a categoria que já tinha) ou `sem_categoria` (destacar).
- Pendências **não bloqueiam** a confirmação: mostrar como alerta ("35 produtos ficarão sem categoria"), não como erro. Só `interpretacao_categoria = "ambigua"` impede confirmar (`422 CATEGORIA_AMBIGUA`): perguntar "A coluna CATEGORIA é do ERP ou do site?".
- `409 IMPORTACAO_EM_ANDAMENTO`: "Outra importação está em andamento"; o lote continua em prévia.
- Envio grande (ZIP de até 200 MB): mostrar progresso do upload no navegador; o Nginx precisa liberar o tamanho (guia técnico).

### Clientes (`pages/manager/Customers.tsx`)
| Ação | Endpoint |
|---|---|
| Lista, busca, "só CNPJ pendente" e ativos/inativos | `GET /clientes?busca=&sem_cnpj=true&ativo=true|false&pagina=&limite=` (`ativo` combina com `busca`, `novos_dias` e `sem_cnpj`; chip "Inativos" = `ativo=false`) |
| Números dos chips (Todos, Novos 7 dias, Sem CNPJ, Pedido de senha, Inativos) | `GET /clientes/contagens?busca=` → `{ total, novos_7_dias, sem_cnpj, com_pedido_senha, inativos }`. Passar a mesma `busca` da lista e **não** o chip escolhido; rebuscar ao mudar a busca, ativar/desativar um cliente e atender/dispensar um pedido de senha |
| Ativar/desativar | `PUT /clientes/:id` `{ ativo }` |
| Detalhes e edição | `GET /clientes/:id/detalhes`, `PUT /clientes/:id` |
| Senha temporária | `PUT /clientes/:id/senha` `{ senha }` |
| Gerar link de redefinição | `POST /clientes/:id/redefinicao-senha` (devolve `token` e `expira_em`) |
| Pedidos de nova senha (faixa no topo) | `GET /redefinicoes-senha/pedidos?status=pendente` |
| Enviar link do pedido | `POST /redefinicoes-senha/pedidos/:id/enviar-link` → `{ link, expira_em, telefone_whatsapp, mensagem }`; o front abre `https://wa.me/<telefone_whatsapp>?text=<mensagem>` |
| Dispensar pedido | `POST /redefinicoes-senha/pedidos/:id/dispensar` |
| Selo do menu "Clientes" | `GET /painel/contadores` → `redefinicoes_pendentes` |
| Exportar CSV (sem "Grupo" nem "Receita") | `GET /clientes` em todas as páginas |

- **Ligado:** tudo, com `nome_exibicao`. A busca por CNPJ aceita letras, com ou sem pontuação.
- **Mudar:** botão **"Gerar link de redefinição"** (na linha ou nos detalhes do cliente; some se o cliente estiver inativo, o que a API recusa com `409 USUARIO_INATIVO`). Mostra o link `${origem}/redefinir-senha?token=${token}` com o botão "Copiar" e o botão "Enviar pelo WhatsApp" (`wa.me/55<telefone>?text=...`), mais o horário de `expira_em`. **O token só aparece nesta resposta**: se a equipe fechar a janela, gera outro (o anterior deixa de valer). Confirmar a identidade do cliente antes de gerar. O `PUT /clientes/:id/senha` continua disponível.
- **Mudar:** **novos cadastros**. Oferecer o filtro "Novos (7 dias)", que chama `GET /clientes?novos_dias=7` (do mais recente para o mais antigo; aceita de 1 a 365 e combina com `busca`), e o selo do menu e o card do painel descritos acima. O contador inclui clientes inativos. É só para a equipe consultar quando quiser: **não existe aprovação de cadastro** e nada fica bloqueado esperando revisão.

### Conteúdo (`pages/manager/Cms.tsx`)
| Ação | Endpoint |
|---|---|
| Banners (todos) | `GET /cms/todos` |
| Criar e editar banner (com imagem) | `POST /cms`, `PATCH /cms/:id` (multipart) |
| Ativar/desativar banner | `PATCH /cms/:id` `{ ativo }` |
| Reordenar | `PUT /cms/ordem` `{ ids }` |
| Excluir banner | `DELETE /cms/:id` |
| Blocos de conteúdo | `GET /cms/blocos`, `PUT /cms/blocos/:chave`, `DELETE /cms/blocos/:chave` |
| Editor da página inicial | `GET /cms/blocos` (com token da equipe: todos, sem cache), `PUT /cms/blocos/home.abertura` | `home.faixa` | `home.beneficios` `{ conteudo, ativo? }`, `PATCH` `{ ativo }`, `DELETE`; imagens: `POST /cms/imagens` (multipart `arquivo`, JPG/PNG/WEBP até 2 MB) → `{ url }`, depois mandar a `url` em `conteudo.imagens` |
| Configurações (contatos, aviso do topo, meta de reposição, `horas_pedido_parado`, `prazo_minimo_dias_uteis`) | `GET /configuracoes`, `PUT /configuracoes/:chave` |

- **Ligado:** tudo (banners, blocos, configurações).
- **Mudar (novo):** formulário "Marcas da página inicial" (`PUT /cms/blocos/home.marcas`): lista reordenável (a ordem enviada é a exibida) de até 12 itens com marca (seletor de `GET /marcas`, enviar o `slug`), texto (até 140), cor (6 opções fixas), imagem (`POST /cms/imagens` ou escolher a foto de um produto da marca: `GET /produtos?marca=<slug>` e enviar o `imagem_url` dele) e um liga/desliga por item. Erros: `conteudo.itens[N].marca_slug` (marca inexistente, inativa ou repetida), `.cor`, `.imagem`.
- **Mudar (novo):** em Configurações, os campos "Nome da empresa" (até 120), "Endereço" (até 200), "CNPJ da empresa" (máscara do CNPJ alfanumérico) e "Instagram" (só `https://instagram.com/...` ou `https://www.instagram.com/...`), todos opcionais, com `PUT /configuracoes/:chave` `{ valor }`. Se a tela lista chaves fixas, incluir as quatro.
- **Mudar (novo):** tela "Página inicial" com três formulários (Abertura, Faixa, Benefícios). Limites para mostrar no formulário: títulos 90 (benefício 40), subtítulo 220, botão 30, texto do benefício 120; até 3 imagens por bloco e 3 benefícios. Destino do botão: o mesmo seletor dos banners (`tipo_destino` + `id_destino` ou `link`). Erros `422` trazem `detalhes[].campo` com o caminho (ex.: `conteudo.itens[1].titulo`) para marcar o campo certo. Os caracteres `<` e `>` são recusados.
- **Mudar:** as duas configurações novas aparecem sozinhas em `GET /configuracoes` (com descrição); se a tela lista chaves fixas, incluir `horas_pedido_parado` (1 a 720 horas) e `prazo_minimo_dias_uteis` (1 a 15 dias úteis).

### Campanhas (`pages/manager/Campaigns.tsx`)
- **Usa hoje:** `GET /campanhas?situacao=`, `POST /campanhas`, `PATCH /campanhas/:id` (editar e encerrar, com `fim_em`), `DELETE /campanhas/:id`, e `GET /produtos?busca=` para escolher os produtos.
- **Ligado:** tudo. **Mudar:** nada.

### Métricas (`pages/manager/Metrics.tsx`)
Cada bloco da tela e a rota que o serve (todas existem na API e aceitam `de`/`ate`, exceto as que usam `dias`):

| Bloco | Endpoint |
|---|---|
| Resumo (indicadores e navegação) | `GET /metricas/resumo?de=&ate=` |
| Visitantes por dia | `GET /metricas/visitantes` |
| Funil de compra | `GET /metricas/funil` |
| Produtos vistos | `GET /metricas/produtos-vistos?limite=` |
| Banners e campanhas | `GET /metricas/banners-campanhas` |
| Pedidos por dia | `GET /metricas/pedidos-por-dia` |
| Ciclo do pedido | `GET /metricas/ciclo-pedido` |
| Buscas (termos e sem resultado) | `GET /metricas/buscas?limite=` |
| Mais pedidos | `GET /metricas/produtos-mais-pedidos?limite=` |
| Clientes inativos (com `telefone` e `ultimo_pedido_em`) | `GET /metricas/clientes-inativos?dias=&pagina=` |
| Produtos parados (novo) | `GET /metricas/produtos-parados?dias=30&pagina=&limite=` (`dias` de 7 a 365) → `{ dias, produtos: [{ sku, nome, marca, estoque, ultimo_pedido_em }], paginacao }` |

- **Ligado (30/10):** resumo, buscas, mais pedidos e clientes inativos.
- **Mudar:** ligar os blocos que a tela tiver e ainda não usam a API, e o bloco novo "Produtos parados" (`ultimo_pedido_em: null` = nunca pedido). Nenhuma métrica tem valores financeiros.

### Equipe (`pages/manager/Team.tsx`)
- **Usa hoje:** `GET /admin/usuarios?tipo=equipe`, `POST /admin/usuarios`, `PATCH /admin/usuarios/:id`. Exige `pode_gerenciar_equipe`.
- **Mudar:** botão **"Gerar link de redefinição"** em cada usuário da equipe, menos na própria conta (a API devolve `409 OPERACAO_NAO_PERMITIDA`; ali vale a troca de senha em "Minha conta") → `POST /admin/usuarios/:id/redefinicao-senha`. Mesmo comportamento do botão de Clientes (link, copiar, WhatsApp, validade).
- **Ligado:** o restante. (A rota antiga `GET /auth/users` foi removida; o front nunca a usou.)

### Saúde do sistema (`pages/manager/SystemHealth.tsx`)
- **Usa hoje:** `GET /saude/detalhado` (fora de `/api/v1`). O campo novo `uploads` (`{ gravavel, arquivos }`) mostra se a pasta de fotos aceita gravação e quantos arquivos ela tem; com `gravavel: false`, o `status` geral vira `degradado`.
- **Ligado:** tudo. **Mudar (opcional):** exibir o bloco novo `rede` (`trust_proxy`, `recebeu_x_forwarded_for`, `site_url_definida`, `avisos`). Mostre cada texto de `avisos` como um alerta amarelo; ele **não** muda o `status` geral, então não pinte a página de "degradado" por causa dele. Sem avisos, não mostre nada.

### Atividade da equipe (tela nova, ex.: `pages/manager/Activity.tsx`)
- **Rota:** `GET /auditoria` (equipe). Filtros: `entidade`, `id_entidade`, `id_usuario`, `de` e `ate` (`AAAA-MM-DD`, inclusive, horário de Brasília), `pagina` e `limite` (padrão 50, máximo 200); do mais recente para o mais antigo. **Não há filtro por `acao`**: se quiser filtrar por tipo de ação, faça no front sobre a página carregada.
- **Linha:** `{ id_auditoria, usuario, acao, entidade, id_entidade, resumo, criado_em }`. **`usuario` pode ser `null`** (pedido de nova senha feito pelo cliente no login e ações feitas pelo terminal do servidor): mostre "Cliente (sem login)" ou "Servidor".
- **`resumo`** (pode ser `null`): `alteracoes` = `{ campo: { antes, depois } }` em edições; `depois` = objeto criado; `antes` = objeto excluído; `detalhe` = extras seguros (motivo, observação, `id_pedido`, `expira_em`). Mostre `alteracoes` como "campo: antes → depois". Nunca vem senha, hash, token, link nem preço; textos longos chegam cortados em 200 caracteres.
- **Entidades:** `produto`, `cliente`, `pedido`, `banner`, `popup`, `bloco_cms`, `campanha`, `configuracao`, `usuario`. Para o filtro "Entidade", use esta lista. O `id_entidade` é texto (pode ser uma chave, como `popup`). Lista completa de `acao` na [tabela da API](API.md#get-auditoria).
- **Pedido de nova senha** aparece como `pedido_senha.criado`, `pedido_senha.link_enviado` e `pedido_senha.dispensado` (entidade `cliente`, `id_entidade` = id do cliente, `detalhe.id_pedido`).
- **Paginação:** `paginacao: { total, pagina, limite, total_paginas }`. Datas em UTC (ISO): converta para Brasília ao exibir.

## Prioridades

Do que mais bloqueia ao que menos bloqueia:

1. **`Idempotency-Key` no checkout.** Único risco de dados incorretos: um reenvio por falha de rede cria pedido duplicado e baixa o estoque duas vezes. É pequeno: `api.post` precisa aceitar cabeçalhos e o Checkout gera a chave.
2. **CNPJ alfanumérico (máscara, validação e regra do login).** Quando a Receita emitir os primeiros CNPJs com letras, essas empresas **não conseguem se cadastrar nem entrar**: a máscara apaga as letras e o login as trata como e-mail. Ainda não bloqueia ninguém, porque a emissão está só começando, mas é o que mais bloqueia quando acontecer.
3. **Logout depois de trocar a senha.** Hoje a pessoa troca a senha e, na próxima ação, é derrubada sem explicação. Não bloqueia, mas parece defeito.
4. **Consulta de CEP e de CNPJ no cadastro.** Não bloqueia (o cadastro aceita o endereço digitado à mão), mas reduz erros de digitação, deixa a pessoa conferir a empresa antes de enviar e evita um `422` à toa. Os textos sugeridos para os erros novos podem entrar junto.
5. **Novos cadastros no gestor** (selo do menu, card do painel e filtro em Clientes). A equipe consegue trabalhar sem, mas hoje não vê quem acabou de se cadastrar.
6. **Telas para as outras métricas** e **blocos do CMS na loja**. A API já entrega; falta decidir se a equipe quer ver ou editar isso.
7. **Carrinho e favoritos no servidor.** Hoje (front de 30/10) ficam no navegador: somem ao trocar de aparelho e os carrinhos abandonados do gestor nunca aparecem.
8. **Checkout: datas úteis e `mensagem` do 409.** Sem a lista de `GET /pedidos/datas-entrega`, o cliente escolhe sábado ou feriado e recebe `422`. O texto `mensagem` de cada item do 409 já vem pronto.
9. **Notificações no site** (sino e tela em Minha conta).
10. **Gestor: caixa "O que precisa de atenção", pedidos parados, "Avisar cliente" e lista de separação.**
11. **Catálogo: "Já comprei", "Mais pedidos" e "Meus mais pedidos".**
12. **Métricas: produtos parados.**
13. **Importação completa e mapas do ERP** (nova): tela de importação em etapas, aba de mapas, fila de fotos, filtros `atencao=sem_foto`/`sem_categoria`, campo `codigo_barras` e imagem padrão quando `sem_foto`. Não bloqueia a loja; sem ela a equipe continua com o `POST /produtos/importar`.
