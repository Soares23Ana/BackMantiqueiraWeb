const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepararApp, criarUsuario } = require('./ajuda');
const feriados = require('../lib/feriados');

describe('lib/feriados.js', () => {
    test('Páscoa calculada (Meeus/Jones/Butcher)', () => {
        assert.equal(feriados.pascoa(2024), '2024-03-31');
        assert.equal(feriados.pascoa(2025), '2025-04-20');
        assert.equal(feriados.pascoa(2026), '2026-04-05');
        assert.equal(feriados.pascoa(2027), '2027-03-28');
        assert.equal(feriados.pascoa(2038), '2038-04-25');
    });

    test('feriados nacionais de 2026: fixos + Carnaval (seg e ter), Sexta-feira Santa e Corpus Christi', () => {
        assert.deepEqual(feriados.feriadosNacionais(2026).map((f) => f.data), [
            '2026-01-01', '2026-02-16', '2026-02-17', '2026-04-03', '2026-04-21', '2026-05-01', '2026-06-04',
            '2026-09-07', '2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20', '2026-12-25'
        ]);
        assert.ok(feriados.ehFeriado('2027-02-09'), 'terça de Carnaval de 2027');
        assert.equal(feriados.ehFeriado('2026-02-18'), false, 'Quarta-feira de Cinzas não é feriado');
    });

    test('dia útil: segunda a sexta, fora dos feriados', () => {
        assert.equal(feriados.ehDiaUtil('2026-12-04'), true); // sexta
        assert.equal(feriados.ehDiaUtil('2026-12-05'), false); // sábado
        assert.equal(feriados.ehDiaUtil('2026-12-06'), false); // domingo
        assert.equal(feriados.ehDiaUtil('2026-12-25'), false); // Natal, sexta
        assert.equal(feriados.ehDiaUtil('2026-06-04'), false); // Corpus Christi, quinta
    });

    test('datasDeEntrega: prazo mínimo em dias úteis (hoje não conta), até 90 dias, sem fins de semana e feriados', () => {
        // Quarta, 23/12/2026: 24 (qui) é o 1º dia útil; 25 é Natal; 28 (seg) é o 2º.
        const { primeira, ultima, datas } = feriados.datasDeEntrega({ hoje: '2026-12-23', prazoMinimoDiasUteis: 2 });
        assert.equal(primeira, '2026-12-28');
        assert.equal(ultima, '2027-03-23'); // 23/12 + 90 dias, uma terça
        assert.equal(datas[0], primeira);
        assert.equal(datas[datas.length - 1], ultima);
        for (const fora of ['2027-01-01', '2027-01-02', '2027-01-03', '2027-02-08', '2027-02-09']) {
            assert.equal(datas.includes(fora), false, fora);
        }
        assert.ok(datas.includes('2027-02-10'));
        assert.ok(datas.every((data) => feriados.ehDiaUtil(data)));
        // Sexta à tarde com prazo 1: a próxima segunda.
        assert.equal(feriados.datasDeEntrega({ hoje: '2026-12-04', prazoMinimoDiasUteis: 1 }).primeira, '2026-12-07');
        assert.equal(feriados.datasDeEntrega({ hoje: '2026-12-04', prazoMinimoDiasUteis: 15 }).primeira, '2026-12-28');
    });

    test('hoje em São Paulo vira o dia às 3h UTC', () => {
        assert.equal(feriados.hojeEmSaoPaulo(Date.parse('2026-12-02T02:59:00Z')), '2026-12-01');
        assert.equal(feriados.hojeEmSaoPaulo(Date.parse('2026-12-02T03:00:00Z')), '2026-12-02');
        assert.equal(feriados.diaMes('2026-12-28'), '28/12');
    });
});

describe('GET /pedidos/datas-entrega e a validação do POST /pedidos', () => {
    let app;
    let sequelize;
    let cliente;
    let equipe;
    let idProduto;

    const pedir = (dataEntrega) => request(app).post('/api/v1/pedidos').set('Authorization', cliente.auth)
        .send({ itens: [{ id_produto: idProduto, quantidade: 1 }], ...(dataEntrega !== undefined && { data_entrega_desejada: dataEntrega }) });
    const datas = async () => (await request(app).get('/api/v1/pedidos/datas-entrega').set('Authorization', cliente.auth).expect(200)).body;

    before(async () => {
        ({ app, sequelize } = await prepararApp());
        const { Produto, Endereco } = require('../models');
        idProduto = (await Produto.create({ sku: 'DE-1', nome: 'Produto das datas', quantidade_estoque: 1000 })).id_produto;
        cliente = await criarUsuario('cliente');
        await Endereco.create({
            id_usuario: cliente.usuario.id_usuario, cep: '13870-000', logradouro: 'Rua A', numero: '1',
            bairro: 'Centro', cidade: 'São João da Boa Vista', estado: 'SP', principal: true
        });
        equipe = await criarUsuario('equipe');
    });

    after(async () => {
        await sequelize.close();
    });

    test('devolve o prazo, a primeira e a última data e a lista de dias úteis de agora até 90 dias', async () => {
        const corpo = await datas();
        assert.deepEqual(Object.keys(corpo).sort(), ['datas', 'prazo_minimo_dias_uteis', 'primeira_data', 'ultima_data']);
        assert.equal(corpo.prazo_minimo_dias_uteis, 2);
        const esperado = feriados.datasDeEntrega({ prazoMinimoDiasUteis: 2 });
        assert.deepEqual(corpo.datas, esperado.datas);
        assert.equal(corpo.primeira_data, esperado.primeira);
        assert.equal(corpo.ultima_data, esperado.ultima);
        assert.ok(corpo.datas.every((data) => /^\d{4}-\d{2}-\d{2}$/.test(data) && feriados.ehDiaUtil(data)));
        assert.ok(corpo.ultima_data <= feriados.somarDias(feriados.hojeEmSaoPaulo(), 90));
    });

    test('só cliente: equipe 403, sem token 401', async () => {
        await request(app).get('/api/v1/pedidos/datas-entrega').set('Authorization', equipe.auth).expect(403);
        await request(app).get('/api/v1/pedidos/datas-entrega').expect(401);
    });

    test('POST aceita uma data da lista e continua aceitando sem data', async () => {
        const { datas: lista } = await datas();
        const escolhida = lista[lista.length - 1];
        const resposta = await pedir(escolhida).expect(201);
        assert.equal(resposta.body.pedido.data_entrega_desejada, escolhida);
        const semData = await pedir(undefined).expect(201);
        assert.equal(semData.body.pedido.data_entrega_desejada, null);
        await pedir(null).expect(201);
    });

    test('POST recusa fim de semana, feriado, antes do prazo e depois de 90 dias, com 422 no campo', async () => {
        const { datas: lista, primeira_data: primeira, ultima_data: ultima } = await datas();
        const deCampo = (resposta) => {
            assert.equal(resposta.body.codigo, 'VALIDACAO');
            assert.deepEqual(resposta.body.detalhes.map((d) => d.campo), ['data_entrega_desejada']);
            return resposta.body.detalhes[0].mensagem;
        };
        const aPartir = `Escolha um dia útil a partir de ${feriados.diaMes(primeira)}.`;

        assert.equal(deCampo(await pedir(feriados.hojeEmSaoPaulo()).expect(422)), aPartir);
        const naoUtil = [];
        for (let data = primeira; data <= ultima; data = feriados.somarDias(data, 1)) {
            if (!lista.includes(data)) naoUtil.push(data);
        }
        const fimDeSemana = naoUtil.find((data) => [0, 6].includes(new Date(`${data}T12:00:00Z`).getUTCDay()));
        assert.equal(deCampo(await pedir(fimDeSemana).expect(422)), aPartir);
        const feriadoEmDiaDeSemana = naoUtil.find((data) => feriados.ehFeriado(data) && ![0, 6].includes(new Date(`${data}T12:00:00Z`).getUTCDay()));
        if (feriadoEmDiaDeSemana) assert.equal(deCampo(await pedir(feriadoEmDiaDeSemana).expect(422)), aPartir);
        const depois = feriados.somarDias(ultima, 7);
        assert.equal(deCampo(await pedir(depois).expect(422)), `Escolha uma data de entrega até ${feriados.diaMes(ultima)}.`);
        assert.equal(deCampo(await pedir('2026-13-01').expect(422)), 'Use o formato AAAA-MM-DD.');
    });

    test('o prazo mínimo vem da configuração prazo_minimo_dias_uteis (1 a 15)', async () => {
        const configurar = (valor) => request(app).put('/api/v1/configuracoes/prazo_minimo_dias_uteis').set('Authorization', equipe.auth).send({ valor });
        for (const ruim of [0, 16, 2.5, 'x']) await configurar(ruim).expect(422);
        await configurar(5).expect(200);
        const corpo = await datas();
        assert.equal(corpo.prazo_minimo_dias_uteis, 5);
        assert.equal(corpo.primeira_data, feriados.datasDeEntrega({ prazoMinimoDiasUteis: 5 }).primeira);
        // Uma data que valia com prazo 2 e não vale mais com 5.
        const antes = feriados.datasDeEntrega({ prazoMinimoDiasUteis: 2 }).primeira;
        await pedir(antes).expect(422);
        await configurar(null).expect(200);
        assert.equal((await datas()).prazo_minimo_dias_uteis, 2);
    });
});
