# Atualizações para o Guia em PDF

Lista curta, por seção, do que mudou nesta versão (dezembro/2026). Use para atualizar o Guia em PDF; o detalhe está em [`API.md`](API.md), [`GUIA_TECNICO.md`](GUIA_TECNICO.md) e [`MAPA_FRONT_API.md`](MAPA_FRONT_API.md).

## Decisões do projeto (registrar no Guia)
- Valores financeiros continuam fora do escopo: nenhuma resposta tem preço, total ou faturamento.
- Cadastro de cliente 100% automático, sem aprovação; tudo o que o cliente faz fica registrado (auditoria e histórico).
- Carrinho, favoritos e pedido só com login de cliente (carrinho e favoritos ficam no servidor).
- O cliente nunca vê a quantidade exata em estoque, nem em mensagens de erro.
- Aviso de status em duas camadas: notificação no site (automática) + WhatsApp (semiautomático, a equipe aperta enviar). API oficial do WhatsApp Business: evolução futura.

## Instalação e primeiro uso
- A senha fixa dos usuários de teste foi **retirada de toda a documentação**. O `seed:dev` usa `SEED_SENHA` (se definida no `.env`) ou gera uma senha aleatória e a mostra **uma vez** no terminal: "a senha aparece no terminal ao rodar o seed".
- Novas migrations **028** e **029**: rodar `npm run preparar` ao atualizar (snapshot do RDS antes, na nuvem).

## Variáveis de ambiente
- `LOGIN_LIMITE_IDENTIFICADOR` (padrão 10): falhas de login por CNPJ/e-mail a cada 15 min.
- `WHATSAPP_PROVIDER` (padrão `nenhum`): ponto de extensão para envio automático; hoje só `nenhum`.
- `SEED_SENHA`: agora sem valor padrão (comentada no `.env.example`).

## Banco de dados
- 028: tabela `notificacoes_cliente`; colunas `pedidos.cliente_avisado_em` e `pedidos.ultimo_status_avisado`.
- 029: índice `idx_itens_pedido_produto` em `itens_pedido` (ordenação "Mais pedidos").

## Configurações (tela de configurações do gestor)
- `horas_pedido_parado` (padrão 24, de 1 a 720).
- `prazo_minimo_dias_uteis` (padrão 2, de 1 a 15).

## Loja (cliente)
- Catálogo: ordenação "Mais pedidos" (todos); "Já comprei" e "Meus mais pedidos" (cliente logado).
- Checkout: a data de entrega desejada só aceita dias úteis (sem sábados, domingos e feriados nacionais), a partir do prazo mínimo e até 90 dias (`GET /pedidos/datas-entrega`).
- Checkout: cada item com problema traz uma mensagem pronta; para falta de estoque: "Não temos essa quantidade disponível agora. Reduza a quantidade ou fale com a equipe." Nenhuma quantidade de estoque aparece.
- Login: mensagem de erro única "CNPJ ou senha incorretos."; bloqueio de 15 min também depois de 10 falhas no mesmo CNPJ/e-mail.
- Minha conta: **Notificações** (sino com o número de não lidas, lista, marcar como lida, marcar todas).

## Área do gestor
- Painel: caixa **"O que precisa de atenção"** (estoque baixo, pedidos parados, novos cadastros, pedidos de nova senha), cada item levando à tela certa. Contadores novos: `pedidos_parados` e `avisos_total`.
- Pedidos: filtro e destaque de **pedidos parados**; botão **"Avisar cliente"** pelo WhatsApp (mensagem e link prontos) com a marca "Cliente avisado"; **lista de separação** de vários pedidos para imprimir; a folha de um pedido usa o detalhe do pedido.
- Métricas: bloco novo **Produtos parados** (produtos com estoque sem pedido há X dias). Mapa dos blocos: resumo, visitantes, funil, produtos vistos, banners/campanhas, pedidos por dia, ciclo do pedido, buscas, mais pedidos, clientes inativos (com telefone e último pedido) e produtos parados, cada um com sua rota em `/metricas/...`.

## Segurança
- Limite de login por identificador, além do limite por IP. Limitação conhecida: quem souber o CNPJ de um cliente consegue travar o login dele por 15 minutos.
- Mensagem de credencial errada não cita e-mail.

## Limitações conhecidas (atualizar a lista do Guia)
- "A notificação de status é só um registro no log" **deixou de valer**: agora há notificação no site e aviso por WhatsApp semiautomático (sem push, e-mail ou SMS).
- Datas de entrega consideram só feriados nacionais.
- Login travável por 15 minutos por terceiros (limite por identificador).

## Correções de documentação
- O mapa front ↔ API dizia que carrinho e favoritos ficam no navegador: a API guarda os dois no servidor desde a migration 018.
- O mapa dizia que o cliente recebe `estoque` no catálogo: o cliente recebe só disponibilidade e faixa.
- O mapa listava métricas "sem tela": agora traz qual rota serve cada bloco da tela de métricas.

## Importação completa e mapas do ERP (nova)
- **Decisões (registrar no Guia):** a planilha manda no que está preenchido e **célula vazia nunca apaga**; a subcategoria da planilha vence o mapa do ERP; pendências nunca bloqueiam a importação (categoria do ERP sem mapa: produto entra ativo e sem categoria; fabricante sem mapa: vira uma marca com o mesmo nome); produto sem foto continua publicado (`imagem_url: null`, `sem_foto: true`, o front mostra a imagem padrão); sem coluna de estoque, produto novo entra com estoque 0; **desfazer** vale só para o catálogo e só para a última importação concluída (nunca mexe em estoque nem em pedidos).
- **Gestor > Importação:** importação em etapas: enviar a planilha (`.xlsx`/`.csv` até 10 MB) e, se quiser, um ZIP de fotos (até 200 MB e 5.000 fotos; o nome de cada foto é o código ou o código de barras) → **prévia** (nada é gravado) com resumo, pendências, erros e linha a linha → resolver pendências (mapas, nomes) e reanalisar → confirmar (acompanha o progresso) → desfazer, se precisar. Modelos de planilha para baixar e relatório de erros em CSV.
- **Gestor > Importação > Mapas:** a equipe mapeia categorias do ERP para categoria/subcategoria do site, fabricantes para marcas, e mantém o dicionário de abreviações do nome dos produtos. Os arquivos `seeds/mapa_categorias.csv` e `config/abreviacoes.json` passaram a ser **só a carga inicial**.
- **Coluna "CATEGORIA" sozinha:** o sistema descobre se é a categoria do ERP ou do site (60% dos valores); se não der para saber, pergunta.
- **Código de barras (EAN/GTIN)** nos produtos: aceito na planilha e no cadastro, conferido (dígito verificador do EAN-13 e EAN-8), único, e a busca acha o produto pelo código (loja e gestor).
- **Painel:** quatro avisos novos em "O que precisa de atenção": produtos sem foto, produtos sem categoria, mapas do ERP pendentes e importação aguardando confirmação.
- **Gestor > Produtos:** filtros "sem foto" e "sem categoria" e fila de produtos sem foto.
- **Banco de dados:** migrations **030** (código de barras e textos do ERP em `produtos`), **031** (mapas e abreviações no banco, com a carga inicial) e **032** (lotes de importação). Rodar **`npm run preparar`** (um comando só: migrations + mapas; pode rodar várias vezes), também depois de restaurar o `BancoMantiqueira.sql`; na nuvem, snapshot do RDS antes.
- **Infraestrutura:** no Nginx, `client_max_body_size 215m` na rota `/api/v1/importacoes/previa`. Job novo **`limpeza-importacoes`** (de hora em hora): prévias com mais de 24 h são canceladas e os arquivos temporários apagados.
- **Limitação conhecida:** as fotos não são redimensionadas nem convertidas (o `sharp` não foi adicionado por ser uma dependência nativa pesada); melhoria futura: reduzir para 1200 px e converter para WEBP.
- **Prévia da importação, coluna "origem da categoria":** `planilha`, `mapa_erp`, `mantida` (produto existente que manteve a categoria que já tinha) ou `sem_categoria`.
- **Saúde do sistema:** se faltar migration, `GET /saude/detalhado` avisa "migrations pendentes: rode npm run preparar" e as telas mostram um erro claro (`503 MIGRATIONS_PENDENTES`) em vez de erro interno.
- **Garantia testada:** produto inativo nunca aparece para visitante ou cliente (lista, busca por SKU/código de barras, detalhe, sugestões, filtros, campanhas, contagens de marcas e categorias); no carrinho e no pedido ele aparece só como indisponível / `produto_inativo`.
- **Gestor > Pedidos:** faixa com o número de pedidos de cada status, total, novos e parados do período e da busca (`GET /pedidos/contagens`).
- **Gestor > Clientes:** números nos chips (total, novos 7 dias, sem CNPJ, com pedido de senha, inativos), respeitando a busca (`GET /clientes/contagens`).

## Marcas pelo nome do produto e filtro de clientes ativos (nova)
- **Importação, marca do produto:** muitos fabricantes do ERP são grupos (COTY, KIMBERLY-CLARK, GRANADO...). Agora a marca segue esta ordem: coluna "marca" da planilha > **regra por palavra no nome** (ex.: nome com RISQUE vira Risqué mesmo sob COTY; PHEBO sob GRANADO vira Phebo) > mapa de fabricantes > marca com o nome do fabricante.
- **Gestor > Importação > Mapas > Regras de marca:** a equipe cria, edita, desliga e apaga regras (palavra, marca e prioridade; vence a maior prioridade). Ao salvar pode escolher "aplicar aos produtos já cadastrados": muda os produtos que têm a palavra no nome, **menos os que alguém trocou a marca à mão** (o sistema avisa quantos ficaram de fora).
- **Prévia da importação:** coluna "origem da marca" (`planilha`, `regra_nome`, `mapa_fabricante`, `fabricante`), sempre preenchida em toda linha; no resumo, contagem por origem e a lista com os nomes das marcas novas que serão criadas (até 30), além do aviso.
- **Carga inicial:** `npm run preparar` cria as regras (RISQUE, HUGGIES, INTIMUS, PLENITUD, KLEENEX, SCOTT, PHEBO, GRANADO, TENYS, BARUEL, COLGATE, PALMOLIVE, BIC, MONANGE, KOLESTON, WELLA, OLLA, VEET, JONTEX, AVENT), as marcas que faltarem e o mapa dos fabricantes COLGATE, KIMBERLY-CLARK, OTC - HYPERA PHARMA e OTC - RECKITT. Pode rodar várias vezes: não duplica nem desfaz o que a equipe mudou.
- **Gestor > Clientes:** filtro ativos/inativos (`GET /clientes?ativo=true|false`), junto com busca, novos e sem CNPJ; o card "Clientes ativos" do painel leva à lista dos ativos.
- **Banco de dados:** migration **033** (regras de marca por nome). Rodar **`npm run preparar`**.

## Permissão de excluir com confirmação de senha (nova)
- **Gestor > Equipe:** nova permissão **"Pode excluir"**, que só quem gerencia a equipe liga ou desliga. O administrador principal (quem já gerencia a equipe) já vem com ela. O sistema não deixa tirar a permissão do último usuário ativo que a tem.
- **Toda exclusão pede a senha de login** de quem está excluindo: banners, campanhas, blocos da página inicial e do pop-up, mapas do ERP (categorias, fabricantes, regras de marca, abreviações), notas de cliente, categorias, subcategorias e marcas, e fotos de produto (inclusive tirar a foto pela edição do produto; trocar a foto por outra não pede). Sem a permissão, o sistema avisa e não exclui; senha errada não exclui; depois de 10 senhas erradas em 15 minutos, é preciso esperar (como no login).
- **Produtos:** "Desativar" continua igual (sem senha) e é o normal. Novo **"Excluir de vez"**, só para produto que **nunca** entrou num pedido (com pedido: "Este produto tem pedidos. Use desativar."). Novo **"Excluir foto"** (o produto fica com a imagem padrão).
- **Auditoria (registrar no Guia):** toda exclusão fica registrada com quem excluiu e o que era (`produto.excluir_definitivo`, `produto.excluir_foto`, `nota_cliente.excluir` e as que já existiam, como `banner.excluir` e `campanha.excluir`). A senha nunca é registrada.
- **Banco de dados:** migration **035**. Rodar **`npm run preparar`**.

## Nome de exibição dos produtos (correção)
- **Nome gerado do ERP:** o sistema agora separa também as abreviações coladas por ".", "/" e "-" ("ABS.INTIMUS" vira "Absorvente Intimus"; "C/A", "com Abas"; "C/14", "14 unidades"). O dicionário inicial ganhou as abreviações que estavam pendentes no portfólio (RP., PRES., LUBR., CREM., EMB.ECON., TRI.PROT., ROUP., MASC., ABS., C/A e outras). No portfólio atual (1.764 produtos): **nenhum nome com abreviação colada** (antes, cerca de 1.400) e só 3 nomes com abreviação a revisar (SENS. e GRAD.; "P.100DIAS" agora vira "Primeiros 100 Dias").
- **Marcas de Wella, Baruel e Philips Avent:** as linhas sem regra no nome (tinturas Soft Color, pó Blondor, creme Baruel e sacos de leite Avent) ficam com a marca do fabricante, que já é a marca certa. Nenhuma regra nova foi necessária.
- **Painel > O que precisa de atenção:** dois avisos novos: **contas de exemplo ainda ativas** (admin@, funcionario@ e gerente@mantiqueira.com, criadas pelos dados de teste; leva à tela Equipe) e **contatos de exemplo em Configurações** (e-mail com "exemplo" ou telefone de teste; leva a Configurações). Somem sozinhos quando a conta é desativada ou o contato é trocado; não bloqueiam o login.
- **Abreviação desconhecida:** fica como veio, não impede publicar e aparece em "abreviações a revisar". Ao cadastrar a palavra, a equipe pode **reaplicar** nos produtos já importados: só muda quem não teve o nome editado à mão.
- **Nome editado à mão nunca é trocado** por reimportação (inclui o nome escolhido na prévia e a coluna "nome" da planilha). O nome do ERP continua o da planilha.
- **Busca (loja e gestor):** acha o produto pelo nome do site **e** pelo nome do ERP ("ABS.INTIMUS" acha "Absorvente Intimus...").
- **Marcas:** regras novas por palavra no nome para os grupos COTY (Bozzano, Paixão, Biocolor, Adidas, Nylooks...), PRO NOVA (Giovanna Baby, Phytoervas), FARMAX (Farmax, Sunless, Hidraderm, Moskitoff), IMPOWER (Powerdent), EUROFARMA (Oaz, Valda, Rehidrat), BITUFO (Bitufo, Sanifill) e SUZANO (Neve, Mimmo, Kleenex, Scott). Nenhum produto desses 7 fabricantes fica mais com o nome do fabricante como marca.
- **Desfazer importação (registrar no Guia):** volta **um passo só**. Depois de desfazer a última importação, a anterior não pode ser desfeita; a mensagem explica e orienta a importar de novo a planilha desejada.
- **Login:** o limite de tentativas erradas passou a contar por **CNPJ + rede (IP)**: clientes na mesma rede não se bloqueiam mais. Uma trava larga (100 falhas por IP em 15 min, `LOGIN_LIMITE_IP`) continua contra quem testa muitos CNPJs.
- **Banco de dados:** migration **034** (marca de nome editado à mão). Rodar **`npm run preparar`** (também carrega o dicionário e as regras de marca novas). Ela informa quantos produtos marcou como "nome editado à mão" e por quê.
- **Banco que já tem produtos (nuvem):** depois do `preparar`, rodar **`npm run nomes:regerar -- --csv=nomes.csv`** (só simula e gera a lista para a equipe conferir), proteger com `--manter=SKU1,SKU2` os nomes que a equipe escolheu e que o sistema não tem como saber (editados direto no banco ou pela importação antiga com a coluna "nome") e então rodar com **`--aplicar`** (com snapshot do banco antes). Cada nome trocado fica na auditoria.

## Página inicial editável (nova)
- **Gestor > Página inicial:** a equipe edita a abertura (título, subtítulo, botão com destino e até 3 imagens), a faixa (título e até 3 imagens) e os benefícios (até 3, com título e texto). Cada bloco pode ser ligado, desligado ou excluído; sem bloco, a loja mostra o conteúdo padrão.
- **Regras (registrar no Guia):** só texto puro, sem HTML (os caracteres `<` e `>` são recusados); limites: títulos 90 caracteres (benefício 40), subtítulo 220, botão 30, texto do benefício 120. Imagens só enviadas pelo próprio sistema (JPG, PNG ou WEBP, até 2 MB, conferidas pela assinatura do arquivo); links de imagens de outros sites são recusados. O destino do botão usa as mesmas opções dos banners (produto, categoria, marca, campanha ou link).
- **Loja:** a página inicial lê os blocos em `GET /cms/blocos` (público). Uma edição pode levar até 30 segundos para aparecer (cache curto).
- **Mudança de comportamento:** a lista pública de blocos (`GET /cms/blocos`) passou a mostrar só os blocos da página inicial; blocos internos não aparecem mais nela.
- **Segurança e auditoria:** só a equipe edita (cliente e visitante só leem); toda alteração fica na auditoria (`bloco_cms`).
- **Banco de dados:** sem migration nova (usa a tabela `blocos_cms` que já existe).
- **Página inicial > Marcas:** a equipe monta a vitrine de marcas (até 12, na ordem escolhida), cada uma com texto curto (até 140 caracteres), uma cor entre seis opções fixas (azul-escuro, azul, vermelho, verde, roxo, grafite) ou qualquer cor livre no formato #RRGGBB (ex.: #1a2b3c), imagem própria ou a foto de um produto da marca, e um liga/desliga. Só marcas cadastradas e ativas são aceitas; o público não vê itens desligados.
- **Configurações > Dados da empresa:** nome da empresa (até 120), endereço (até 200), CNPJ da empresa (validado, inclusive o CNPJ alfanumérico) e link do Instagram (só `https://instagram.com/...` ou `https://www.instagram.com/...`). Todos opcionais, aparecem no rodapé do site (`GET /configuracoes/publicas`) e ficam na auditoria. A leitura pública continua mostrando só as configurações públicas.
