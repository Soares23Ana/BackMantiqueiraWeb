const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const multer = require('multer');
const { garantirPasta } = require('../lib/uploads');
const { PASTA_IMPORTACOES, LIMITE_PLANILHA_BYTES, LIMITE_ZIP_BYTES } = require('../servicos/importacaoCompleta');

// Importação completa (POST /importacoes/previa): planilha (.xlsx/.csv, até 10 MB) e ZIP de fotos opcional (até 200 MB),
// gravados em DISCO em UPLOADS_DIR/.importacoes_tmp/.recebendo/ (pasta oculta, nunca servida). O serviço move os arquivos
// para a pasta do lote; o que sobrar (erro no envio) é apagado ao fim da resposta.
const PASTA_RECEBENDO = path.join(PASTA_IMPORTACOES, '.recebendo');
const EXTENSOES = { planilha: /\.(xlsx|csv|xls|xlsm|xlsb)$/i, zip: /\.zip$/i };

const multerImportacao = multer({
    storage: multer.diskStorage({
        destination: (req, arquivo, callback) => {
            fsPromises.mkdir(PASTA_RECEBENDO, { recursive: true }).then(() => callback(null, PASTA_RECEBENDO), callback);
        },
        filename: (req, arquivo, callback) => callback(null, `${randomUUID()}.tmp`)
    }),
    // O limite do multer é o maior (ZIP); o da planilha é conferido depois.
    limits: { fileSize: LIMITE_ZIP_BYTES, files: 2, fields: 10 },
    fileFilter: (req, arquivo, callback) => {
        const padrao = EXTENSOES[arquivo.fieldname];
        if (!padrao) return callback(Object.assign(new Error('Envie só os campos "planilha" e "zip".'), { codigo: 'VALIDACAO' }));
        if (!padrao.test(arquivo.originalname || '')) {
            return callback(Object.assign(new Error(arquivo.fieldname === 'zip'
                ? 'As fotos devem vir num arquivo .zip.'
                : 'A planilha deve ser .xlsx ou .csv.'), { codigo: arquivo.fieldname === 'zip' ? 'ZIP_INVALIDO' : 'FORMATO_NAO_SUPORTADO' }));
        }
        return callback(null, true);
    }
});

const responder = (res, codigo, mensagem) => res.status(422).json({ mensagem, codigo });

function receberArquivosImportacao(req, res, next) {
    garantirPasta().then(() => {
        multerImportacao.fields([{ name: 'planilha', maxCount: 1 }, { name: 'zip', maxCount: 1 }])(req, res, (erro) => {
            const recebidos = Object.values(req.files || {}).flat();
            res.once('close', () => {
                for (const arquivo of recebidos) fs.rm(arquivo.path, { force: true }, () => {});
            });
            if (erro) {
                if (erro instanceof multer.MulterError && erro.code === 'LIMIT_FILE_SIZE') {
                    return responder(res, 'ARQUIVO_MUITO_GRANDE', 'O ZIP de fotos deve ter no máximo 200 MB e a planilha, 10 MB. Divida as fotos em mais de um ZIP.');
                }
                if (erro instanceof multer.MulterError) return responder(res, 'VALIDACAO', 'Envie só a planilha (campo "planilha") e o ZIP (campo "zip").');
                return responder(res, erro.codigo || 'VALIDACAO', erro.message);
            }
            const [planilha] = (req.files && req.files.planilha) || [];
            if (planilha && planilha.size > LIMITE_PLANILHA_BYTES) {
                return responder(res, 'ARQUIVO_MUITO_GRANDE', 'A planilha deve ter no máximo 10 MB.');
            }
            return next();
        });
    }, next);
}

module.exports = { receberArquivosImportacao, PASTA_RECEBENDO };
