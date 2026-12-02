// Dados de exemplo dos seeds (scripts/seed-dev.js e scripts/seed-demo.js) que não devem ficar em produção.
// Usados pelos avisos "contas_exemplo" e "contatos_exemplo" de GET /painel/avisos. Os testes conferem que os seeds
// continuam batendo com estas listas.

// E-mails das contas de equipe criadas por npm run seed:dev.
const EMAILS_EQUIPE_EXEMPLO = ['admin@mantiqueira.com', 'funcionario@mantiqueira.com', 'gerente@mantiqueira.com'];

// Telefones de teste: os de npm run seed:demo (telefone_contato e whatsapp; o WhatsApp é também o exemplo da tela).
const TELEFONES_EXEMPLO = ['1936330000', '5519999990000'];

// Configurações de contato conferidas, com o nome mostrado no aviso.
const CONTATOS = [
    { chave: 'email_contato', nome: 'e-mail de contato' },
    { chave: 'telefone_contato', nome: 'telefone de contato' },
    { chave: 'whatsapp', nome: 'WhatsApp' }
];

// Valor de contato que é dado de exemplo: contém "exemplo" (sem diferenciar maiúsculas) ou é um telefone de teste.
function contatoDeExemplo(valor) {
    if (valor === null || valor === undefined || valor === '') return false;
    const texto = String(valor);
    return /exemplo/i.test(texto) || TELEFONES_EXEMPLO.includes(texto.replace(/\D/g, ''));
}

module.exports = { EMAILS_EQUIPE_EXEMPLO, TELEFONES_EXEMPLO, CONTATOS, contatoDeExemplo };
