const { Op, QueryTypes } = require('sequelize');
const sequelize = require('../db/conn');
const { Usuario, Produto, Pedido, ImportacaoLote } = require('../models');
const { contarPendentes: contarMapasPendentes } = require('../servicos/mapasErp');
const configuracoes = require('../servicos/configuracoes');
const { contarAbandonados } = require('../servicos/carrinhosAbandonados');
const { contarPendentes: contarPedidosDeSenha } = require('../servicos/pedidosRedefinicaoSenha');
const { sqlPedidoParado, lerHorasPedidoParado } = require('../servicos/pedidos');
const { EMAILS_EQUIPE_EXEMPLO, CONTATOS, contatoDeExemplo } = require('../lib/dadosExemplo');

const DIA_MS = 24 * 60 * 60 * 1000;
const DIAS_NOVOS_CADASTROS = 7;

// Estoque baixo: produto ativo com estoque menor ou igual ao estoque mínimo do próprio produto.
const ESTOQUE_BAIXO = {
    ativo: true,
    quantidade_estoque: { [Op.lte]: sequelize.col('estoque_minimo') }
};

async function contarIndicadoresOperacionais() {
    const [pedidosPendentes, estoqueBaixo] = await Promise.all([
        Pedido.count({
            where: { status: { [Op.in]: ['Aguardando Separação', 'Em Separação'] } }
        }),
        Produto.count({ where: ESTOQUE_BAIXO })
    ]);
    return { pedidos_pendentes: pedidosPendentes, estoque_baixo: estoqueBaixo };
}

// Clientes cadastrados nos últimos 7 dias (inclui inativos; só informativo, não há aprovação de cadastro).
function contarClientesNovos() {
    return Usuario.count({ where: { tipo: 'cliente', criado_em: { [Op.gte]: new Date(Date.now() - DIAS_NOVOS_CADASTROS * DIA_MS) } } });
}

// Pedidos em "Aguardando Separação" ou "Em Separação" sem mudar de status há mais que horas_pedido_parado.
async function contarPedidosParados(horas) {
    const [{ total }] = await sequelize.query(`SELECT COUNT(*) AS total FROM pedidos p WHERE ${sqlPedidoParado('p', horas)}`,
        { type: QueryTypes.SELECT });
    return Number(total);
}

const plural = (n, singular, pluralTexto) => (n === 1 ? singular : pluralTexto);

// Contas ATIVAS da equipe com o e-mail de exemplo do seed (admin@, funcionario@, gerente@mantiqueira.com).
function contarContasExemplo() {
    return Usuario.count({
        where: {
            tipo: 'equipe',
            ativo: true,
            [Op.and]: [sequelize.where(sequelize.fn('LOWER', sequelize.col('email')), { [Op.in]: EMAILS_EQUIPE_EXEMPLO })]
        }
    });
}

// Contatos salvos em Configurações que ainda são de exemplo (nomes dos campos, na ordem da tela).
async function contatosDeExemplo() {
    const valores = new Map((await configuracoes.listar()).map((item) => [item.chave, item.valor]));
    return CONTATOS.filter(({ chave }) => contatoDeExemplo(valores.get(chave))).map(({ nome }) => nome);
}

/**
 * Central de avisos do gestor (substitui o e-mail): o que precisa de atenção agora. Reaproveita as mesmas regras
 * dos contadores. Só entram avisos com quantidade > 0. "rota" é o caminho da tela no front.
 */
async function montarAvisos() {
    const horas = await lerHorasPedidoParado();
    const [estoqueBaixo, pedidosParados, clientesNovos, redefinicoes, semFoto, semCategoria, mapas, previas, contasExemplo, contatosExemplo] = await Promise.all([
        Produto.count({ where: ESTOQUE_BAIXO }),
        contarPedidosParados(horas),
        contarClientesNovos(),
        contarPedidosDeSenha(),
        Produto.count({ where: { ativo: true, [Op.or]: [{ imagem_url: null }, { imagem_url: '' }] } }),
        Produto.count({ where: { ativo: true, id_categoria: null } }),
        contarMapasPendentes(),
        ImportacaoLote.count({ where: { status: 'previa' } }),
        contarContasExemplo(),
        contatosDeExemplo()
    ]);
    const mapasPendentes = mapas.categorias + mapas.fabricantes;
    const avisos = [
        {
            tipo: 'estoque_baixo',
            quantidade: estoqueBaixo,
            titulo: 'Estoque baixo',
            detalhe: `${estoqueBaixo} ${plural(estoqueBaixo, 'produto está', 'produtos estão')} no estoque mínimo ou abaixo dele.`,
            rota: '/gestor/produtos?atencao=repor'
        },
        {
            tipo: 'pedido_parado',
            quantidade: pedidosParados,
            titulo: 'Pedidos parados',
            detalhe: `${pedidosParados} ${plural(pedidosParados, 'pedido está', 'pedidos estão')} aguardando ou em separação há mais de ${horas} ${plural(horas, 'hora', 'horas')}.`,
            rota: '/gestor/pedidos?parado=true'
        },
        {
            tipo: 'novos_cadastros',
            quantidade: clientesNovos,
            titulo: 'Novos cadastros',
            detalhe: `${clientesNovos} ${plural(clientesNovos, 'cliente se cadastrou', 'clientes se cadastraram')} nos últimos ${DIAS_NOVOS_CADASTROS} dias.`,
            rota: `/gestor/clientes?novos=${DIAS_NOVOS_CADASTROS}`
        },
        {
            tipo: 'redefinicao_senha',
            quantidade: redefinicoes,
            titulo: 'Pedidos de nova senha',
            detalhe: `${redefinicoes} ${plural(redefinicoes, 'cliente pediu', 'clientes pediram')} uma nova senha e ${plural(redefinicoes, 'aguarda', 'aguardam')} o link.`,
            rota: '/gestor/clientes'
        },
        {
            tipo: 'produto_sem_foto',
            quantidade: semFoto,
            titulo: 'Produtos sem foto',
            detalhe: `${semFoto} ${plural(semFoto, 'produto ativo está', 'produtos ativos estão')} sem foto (aparecem com a imagem padrão).`,
            rota: '/gestor/produtos?atencao=sem_foto'
        },
        {
            tipo: 'produto_sem_categoria',
            quantidade: semCategoria,
            titulo: 'Produtos sem categoria',
            detalhe: `${semCategoria} ${plural(semCategoria, 'produto ativo está', 'produtos ativos estão')} sem categoria e não ${plural(semCategoria, 'aparece', 'aparecem')} nos filtros da vitrine.`,
            rota: '/gestor/produtos?atencao=sem_categoria'
        },
        {
            tipo: 'mapa_pendente',
            quantidade: mapasPendentes,
            titulo: 'Mapas do ERP pendentes',
            detalhe: `${mapas.categorias} ${plural(mapas.categorias, 'categoria', 'categorias')} e ${mapas.fabricantes} ${plural(mapas.fabricantes, 'fabricante', 'fabricantes')} do ERP sem mapeamento.`,
            rota: '/gestor/importacao?aba=mapas'
        },
        {
            tipo: 'importacao_aguardando',
            quantidade: previas,
            titulo: 'Importação aguardando confirmação',
            detalhe: `${previas} ${plural(previas, 'prévia de importação aguarda', 'prévias de importação aguardam')} revisão e confirmação (expiram em 24 horas).`,
            rota: '/gestor/importacao'
        },
        {
            tipo: 'contas_exemplo',
            quantidade: contasExemplo,
            titulo: 'Contas de exemplo',
            detalhe: 'Contas de exemplo ainda ativas. Troque a senha ou desative.',
            rota: '/gestor/equipe'
        },
        {
            tipo: 'contatos_exemplo',
            quantidade: contatosExemplo.length,
            titulo: 'Contatos de exemplo',
            detalhe: `Contato de exemplo em Configurações (${contatosExemplo.join(', ')}). Troque pelo contato real.`,
            rota: '/gestor/configuracoes'
        }
    ].filter((aviso) => aviso.quantidade > 0);
    return { total: avisos.length, avisos, pedidosParados };
}

// GET /painel/avisos (equipe): { total, avisos: [{ tipo, quantidade, titulo, detalhe, rota }] }.
async function obterAvisos(req, res) {
    const { total, avisos } = await montarAvisos();
    return res.status(200).json({ total, avisos });
}

async function obterEstatisticas(req, res) {
    const [indicadores, clientesAtivos] = await Promise.all([
        contarIndicadoresOperacionais(),
        Usuario.count({ where: { tipo: 'cliente', ativo: true } })
    ]);
    return res.status(200).json({
        ...indicadores,
        clientes_ativos: clientesAtivos
    });
}

// GET /painel/contadores: badges do menu, incluindo os clientes cadastrados nos últimos 7 dias (só informativo)
// e os carrinhos abandonados ainda sem contato da equipe.
async function obterContadores(req, res) {
    const [indicadores, pedidosNovos, clientesNovos, carrinhosAbandonados, redefinicoesPendentes, central] = await Promise.all([
        contarIndicadoresOperacionais(),
        // Selo "Pedidos": pedidos que ninguém da equipe abriu ainda (visto_em nulo), de qualquer status.
        Pedido.count({ where: { visto_em: null } }),
        contarClientesNovos(),
        contarAbandonados({ contatado: false }),
        contarPedidosDeSenha(),
        montarAvisos()
    ]);
    return res.status(200).json({
        ...indicadores,
        pedidos_novos: pedidosNovos,
        clientes_novos_7_dias: clientesNovos,
        carrinhos_abandonados: carrinhosAbandonados,
        redefinicoes_pendentes: redefinicoesPendentes,
        // Mesmas regras de GET /painel/avisos: pedidos parados e o número de avisos da central (selo do sino).
        pedidos_parados: central.pedidosParados,
        avisos_total: central.total
    });
}

/**
 * GET /painel/alertas-reposicao: produtos com estoque no mínimo ou abaixo dele, com a sugestão
 * de compra para chegar à meta de reposição (configuração "meta_reposicao", padrão 50).
 */
async function obterAlertasReposicao(req, res) {
    const meta = await configuracoes.obterNumero('meta_reposicao');
    const produtos = await Produto.findAll({
        where: ESTOQUE_BAIXO,
        attributes: ['id_produto', 'sku', 'nome', 'descricao', 'quantidade_estoque', 'estoque_minimo'],
        order: [['quantidade_estoque', 'ASC'], ['nome', 'ASC']]
    });
    const alertas = produtos.map((produto) => ({
        produto: {
            id_produto: produto.id_produto,
            sku: produto.sku,
            nome: produto.nome,
            descricao: produto.descricao
        },
        estoque_atual: produto.quantidade_estoque,
        estoque_minimo: produto.estoque_minimo,
        sugestao_compra: Math.max(meta - produto.quantidade_estoque, 0)
    }));
    return res.status(200).json({ meta_reposicao: meta, alertas });
}

module.exports = { obterEstatisticas, obterContadores, obterAlertasReposicao, obterAvisos };
